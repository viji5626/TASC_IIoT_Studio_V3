import { AiProviderAdapter, ChatMessage, ImageAttachment, ToolDefinition, TOOLS_UNSUPPORTED_MARKER } from './aiProviders/types';
import {
  getRelevantAiTools,
  executeAiTool,
  getLiveContextSnapshot,
  getAiToolsContext,
  buildProjectIndex,
  getKnownProjectNames,
  getTagLive,
  AI_TOOL_DEFINITIONS
} from './aiTools';
import { TASC_SYSTEM_KNOWLEDGE, TASC_SCREEN_MENU, selectKnowledgeSections } from './aiKnowledgeBase';
import { gatherMultiAgentEvidence, emitAgentActivity } from './aiMultiAgentEngine';
import { recordQueryPattern } from './aiMemoryStore';
import { selectAdaptiveModel, verifyResponseRelevancy, AdaptiveRoutingDecision } from './aiAdaptiveRouter';
import { checkAnswerGrounding } from '../services/ai/answerGrounding';

export const MAX_TOOL_ITERATIONS = 6;

export let chatSession: ChatMessage[] = [];

export function clearChatSession(): void {
  chatSession = [];
}

// ─── Context budgeting ──────────────────────────────────────────────────────────
// Rough but safe token estimate for mixed English/identifier text.
const CHARS_PER_TOKEN = 3.5;
const estTokens = (text: string): number => Math.ceil((text || '').length / CHARS_PER_TOKEN);

/** Context window assumed when the adapter cannot report one. */
function defaultContextFor(adapter: AiProviderAdapter): number {
  if (adapter.contextLength && adapter.contextLength > 0) return adapter.contextLength;
  switch (adapter.id) {
    case 'ollama': return 8192;
    case 'lmstudio': return 4096;      // LM Studio's default load context
    case 'embedded_gguf': return 4096; // matches the daemon's default n_ctx
    default: return 32000;             // hosted models (Gemini, OpenAI, Groq, NIM)
  }
}

async function resolveContextLength(adapter: AiProviderAdapter): Promise<number> {
  try {
    const ctx = await adapter.getContextLength?.();
    if (ctx && ctx > 0) return ctx;
  } catch { /* fall through */ }
  return defaultContextFor(adapter);
}

/** Models/servers that rejected tool calling, remembered for the session. */
const toolsRejected = new Set<string>();
const toolKey = (a: AiProviderAdapter) => `${a.id}:${a.model || ''}`;

/** How many tool schemas to send for a given window (each schema is ~250–600 tokens). */
function maxToolsFor(ctx: number): number {
  if (ctx <= 4096) return 3;
  if (ctx <= 8192) return 5;
  return 6;
}

/**
 * Keeps the newest messages that fit `maxTokens`, never starting on a `tool` message or on an
 * assistant tool-call whose results were cut (orphaned tool messages make strict servers return 400).
 */
export function trimHistoryToBudget(history: ChatMessage[], maxTokens: number): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    const cost = estTokens(m.content || '') + estTokens(JSON.stringify(m.toolCalls || '')) + 8;
    if (used + cost > maxTokens && kept.length > 0) break;
    kept.unshift(m);
    used += cost;
  }
  // Drop leading messages until the window starts on a user message
  while (kept.length > 1 && kept[0].role !== 'user') kept.shift();
  return kept;
}

/** Drops messages from the front of the stored session so it never starts on an orphaned tool result. */
function capStoredSession(maxMessages: number): void {
  if (chatSession.length <= maxMessages + 1) return;
  const systemMsg = chatSession[0]?.role === 'system' ? chatSession[0] : null;
  let rest = chatSession.slice(systemMsg ? 1 : 0).slice(-maxMessages);
  while (rest.length > 1 && rest[0].role !== 'user') rest = rest.slice(1);
  chatSession = systemMsg ? [systemMsg, ...rest] : rest;
}

// ─── System prompt ──────────────────────────────────────────────────────────────

const CORE_RULES_WITH_TOOLS = `RULES:
1. Use ONLY names and values from PROJECT INDEX, LIVE SUMMARY, tool results, or KNOWLEDGE below. Never invent tag names, screen names, panel names, drivers, values or features.
2. If something is not in the context and no tool returns it, say "not found in this project" and, if useful, name the screen where the user can check it.
3. For a tag's live value, a tag not listed in the index, or history, call a tool (get_live_tag_value, get_driver_tags_detail, list_panels, query_historian) before answering.
4. Be concise. Start with the answer. Use a markdown table for 3+ items. No filler phrases. Do not show internal reasoning.
5. Reply in the user's language.`;

const CORE_RULES_NO_TOOLS = `RULES:
1. You cannot call tools in this conversation. Answer ONLY from PROJECT INDEX, LIVE SUMMARY and KNOWLEDGE below. Never invent tag names, screen names, panel names, drivers, values or features.
2. If the answer is not in the context, say "not in the context I was given" and name the screen where the user can find it (e.g. Driver Tag Manager, Historian & Trends).
3. Be concise. Start with the answer. Use a markdown table for 3+ items. No filler phrases. Do not show internal reasoning.
4. Reply in the user's language.`;

const EXTENDED_GUIDELINES = `REPORTS: When asked for a report, first call suggest_report_additions and offer exactly 3 suggestions; wait for the user's choice before calling generate_report.
3D / IMAGES: Only call generate_3d_asset or generate_industrial_image when the user explicitly asks to create a 3D model or draw a diagram. For standard machines send just assetName (+ dimensions); the built-in model is used. Set addToScene=true when the user wants it placed in the 3D scene.
SCREENS: To build an HMI screen call create_hmi_screen with exact tag names from the project index (or leave tags empty to auto-pick). Never claim a screen or 3D asset was created unless the tool returned success.
MEMORY: Use remember_plant_knowledge for SOPs the user asks you to remember, and learn_tag_alias for tag nicknames.`;

export interface GroundedPromptOptions {
  query: string;
  maxChars: number;
  toolsEnabled: boolean;
  evidence?: string;
}

/**
 * Builds the system prompt inside a character budget, most important content first:
 * rules → project index (real names) → screen list → live summary → specialist evidence →
 * knowledge sections relevant to the question → extended guidelines.
 * Nothing is chopped mid-way afterwards, so small context windows still get the project names.
 */
export function buildGroundedSystemPrompt(opts: GroundedPromptOptions): string {
  const { query, toolsEnabled, evidence } = opts;
  const maxChars = Math.max(1200, opts.maxChars);
  const parts: string[] = [];
  let used = 0;
  const add = (text: string, limit = maxChars - used) => {
    if (!text || limit <= 0) return;
    const chunk = text.length > limit ? text.slice(0, text.lastIndexOf('\n', limit) > 0 ? text.lastIndexOf('\n', limit) : limit) : text;
    if (!chunk.trim()) return;
    parts.push(chunk);
    used += chunk.length + 2;
  };

  const nowMs = Date.now();
  add(`You are the TASC IIoT Studio AI Copilot for THIS project: an industrial IoT / SCADA / Web-HMI engineering assistant.\nCURRENT SYSTEM TIME: ${new Date(nowMs).toISOString()} (Unix ms: ${nowMs}). Always use this timestamp when computing "last 24 hours", "past 7 days", etc.\n${toolsEnabled ? CORE_RULES_WITH_TOOLS : CORE_RULES_NO_TOOLS}`);

  // Without tools the index is the only source of names, so it gets a bigger share
  const indexShare = toolsEnabled ? 0.45 : 0.6;
  add(buildProjectIndex(query, Math.floor((maxChars - used) * indexShare)));
  add(`APP SCREENS (sidebar menu):\n${TASC_SCREEN_MENU}`);
  add(`LIVE SUMMARY:\n${getLiveContextSnapshot()}`, Math.floor((maxChars - used) * 0.5));
  if (evidence) add(`SPECIALIST EVIDENCE:\n${evidence}`, Math.floor((maxChars - used) * 0.5));
  const remaining = maxChars - used - (toolsEnabled ? EXTENDED_GUIDELINES.length + 4 : 0);
  const knowledge = selectKnowledgeSections(query, Math.max(0, remaining - 20));
  if (knowledge) add(`KNOWLEDGE (product documentation):\n${knowledge}`);
  if (toolsEnabled) add(EXTENDED_GUIDELINES);

  return parts.join('\n\n');
}

/** Kept for compatibility: full prompt for a large context window. */
export function buildDynamicSystemPrompt(extraLearnedEvidence?: string, query: string = ''): string {
  return buildGroundedSystemPrompt({ query, maxChars: 60000, toolsEnabled: true, evidence: extraLearnedEvidence });
}

/** Kept for compatibility: prompt sized for a 4k local model. */
export function buildCompactSlmSystemPrompt(extraLearnedEvidence?: string, query: string = ''): string {
  return buildGroundedSystemPrompt({ query, maxChars: 6000, toolsEnabled: false, evidence: extraLearnedEvidence });
}

/**
 * Plain-language answer built from this turn's tool results, used when the model returned no
 * visible text. Tools report their outcome in a `message` / `error` field (or as markdown).
 */
function summarizeToolOutputs(outputs: string[]): string {
  const lines: string[] = [];
  for (const out of outputs) {
    const s = (out || '').trim();
    if (!s) continue;
    try {
      const j = JSON.parse(s);
      if (j && typeof j === 'object') {
        if (j.message) lines.push(String(j.message));
        else if (j.error) lines.push(`Could not complete: ${String(j.error)}`);
        if (!j.message && Array.isArray(j.widgets) && j.widgets.length) lines.push(j.widgets.map((w: string) => `- ${w}`).join('\n'));
        if (Array.isArray(j.notFound) && j.notFound.length) lines.push(`Not found in this project: ${j.notFound.join(', ')}`);
        if (j.scene && typeof j.scene === 'string') lines.push(j.scene);
        continue;
      }
    } catch { /* markdown / text tool output */ }
    if (!s.startsWith('{')) lines.push(s.length > 1500 ? s.slice(0, 1500) + '…' : s);
  }
  return lines.join('\n\n').trim();
}

/** Appends a visible warning when the answer cites names or values that are not in the project. */
function applyGroundingCheck(userMessage: string, text: string, toolOutputText = ''): string {
  try {
    const { latestValues, appState } = getAiToolsContext();
    const liveValues: Record<string, number> = {};
    for (const t of appState.driverTags || []) {
      const v = Number(getTagLive(t, latestValues)?.val);
      if (Number.isFinite(v)) liveValues[t.tagName.toLowerCase()] = v;
    }
    const { footnote } = checkAnswerGrounding({
      answer: text,
      userQuery: userMessage,
      knownNames: getKnownProjectNames(),
      // Names a tool returned this turn (new asset ids, created screens, hook names) are grounded too
      referenceText: (TASC_SYSTEM_KNOWLEDGE + '\n' + TASC_SCREEN_MENU + '\n' + AI_TOOL_DEFINITIONS.map(t => t.name).join(' ') + '\n' + toolOutputText).toLowerCase(),
      liveValues
    });
    return footnote ? text + footnote : text;
  } catch {
    return text;
  }
}

export function sanitizeModelResponseText(text: string): { cleanText: string; thoughtProcess?: string } {
  if (!text) return { cleanText: '' };

  let thoughtProcess: string | undefined = undefined;
  let cleanText = text;

  // 1. Extract explicit <think>...</think> tags if present (e.g. DeepSeek R1, Nemotron, Qwen)
  const thinkMatch = cleanText.match(/<think>([\s\S]*?)<\/think>/i);
  if (thinkMatch) {
    thoughtProcess = thinkMatch[1].trim();
    cleanText = cleanText.replace(/<think>[\s\S]*?<\/think>/i, '').trim();
  }

  // 2. Handle unclosed <think> tag if stream was cut
  if (cleanText.includes('<think>')) {
    const parts = cleanText.split('<think>');
    cleanText = parts[0].trim();
    thoughtProcess = (thoughtProcess ? thoughtProcess + '\n' : '') + parts.slice(1).join('').trim();
  }

  // 3. Extract raw "Here's a thinking process:" / "Thinking process:" scratchpad blocks if model wrote it as markdown
  const rawThinkingMatch = cleanText.match(/^(?:Here's a thinking process|Thinking process|Thought process):[\s\S]*?\n\n([\s\S]+)$/i);
  if (rawThinkingMatch && rawThinkingMatch[1]?.trim()) {
    thoughtProcess = (thoughtProcess ? thoughtProcess + '\n' : '') + cleanText.slice(0, cleanText.indexOf(rawThinkingMatch[1])).trim();
    cleanText = rawThinkingMatch[1].trim();
  }

  return {
    cleanText: cleanText.trim() || text.trim(),
    thoughtProcess
  };
}


export interface RunAiTurnOptions {
  availableModels?: string[];
  isAutoAdaptive?: boolean;
  adapterFactory?: (modelName: string, tierConfig?: { temperature: number; contextLength: number }) => AiProviderAdapter;
}

export async function runAiTurn(
  userMessage: string,
  adapter: AiProviderAdapter,
  onDelta: (delta: string) => void,
  onToolActivity: (toolName: string | null) => void,
  signal?: AbortSignal,
  images?: ImageAttachment[],
  options?: RunAiTurnOptions
): Promise<void> {
  const turnStartMs = Date.now();
  const turnToolOutputs: string[] = [];
  const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // 1. Deterministic specialists collect evidence (<5ms)
  const ctx = getAiToolsContext();
  let multiAgentEvidence = '';
  if (ctx && userMessage.trim()) {
    try {
      multiAgentEvidence = await gatherMultiAgentEvidence(userMessage, ctx);
      recordQueryPattern(userMessage, 'general', []);
    } catch (e) {
      console.warn('[AiOrchestrator] Multi-agent gathering error:', e);
    }
  }

  // 2. Auto-adaptive model routing
  let activeAdapter = adapter;
  let routingDecision: AdaptiveRoutingDecision | null = null;
  const isAutoMode = options?.isAutoAdaptive || adapter.model === 'auto' || adapter.model === 'auto-adaptive';

  if (isAutoMode) {
    routingDecision = selectAdaptiveModel(
      adapter.id as any,
      adapter.model || 'auto',
      userMessage,
      options?.availableModels || [],
      Boolean(images && images.length > 0)
    );
    emitAgentActivity('supervisor', 'Auto-Adaptive Router', 'completed',
      `${routingDecision.tierLabel} → ${routingDecision.selectedModel} (${routingDecision.reason})`);
    if (options?.adapterFactory && routingDecision.selectedModel) {
      activeAdapter = options.adapterFactory(routingDecision.selectedModel, {
        temperature: routingDecision.temperature,
        contextLength: routingDecision.contextLength
      });
    }
  }

  // 3. Make sure the session starts with a system slot (filled per iteration below)
  if (chatSession.length === 0 || chatSession[0].role !== 'system') {
    chatSession = [{ role: 'system', content: '' }, ...chatSession.filter(m => m.role !== 'system')];
  }

  // 4. Append the user message
  if (userMessage.trim() || (images && images.length > 0)) {
    chatSession.push({
      role: 'user',
      content: userMessage.trim(),
      images: images && images.length > 0 ? images : undefined,
      timestamp: timeString
    });
  }
  capStoredSession(40);

  let contextLength = await resolveContextLength(activeAdapter);
  let iterations = 0;
  let hasEscalated = false;
  let overflowRetried = false;

  while (iterations < MAX_TOOL_ITERATIONS) {
    iterations++;

    if (signal?.aborted) {
      chatSession.push({ role: 'assistant', content: '[Request cancelled by user]', timestamp: timeString, responseTimeMs: Date.now() - turnStartMs });
      return;
    }

    // ── Build a request that fits the model's real context window ──
    const toolsEnabled = !toolsRejected.has(toolKey(activeAdapter));
    const recentMsgs = chatSession.slice(-6);
    const hasPendingReportContext = recentMsgs.some(m =>
      m.toolName === 'suggest_report_additions' ||
      (typeof m.content === 'string' && (m.content.includes('__reportSuggestion') || m.content.includes('suggest_report_additions')))
    ) && !recentMsgs.some(m =>
      m.toolName === 'generate_report' ||
      (typeof m.content === 'string' && m.content.includes('__generateReport'))
    );
    const tools: ToolDefinition[] = toolsEnabled ? getRelevantAiTools(userMessage, maxToolsFor(contextLength), hasPendingReportContext) : [];
    const toolTokens = tools.length ? estTokens(JSON.stringify(tools)) : 0;
    const outputReserve = Math.min(2048, Math.max(512, Math.floor(contextLength * 0.2)));
    const historyBudget = Math.floor(contextLength * 0.3);
    const history = trimHistoryToBudget(chatSession.slice(1), historyBudget);
    const historyTokens = history.reduce((acc, m) => acc + estTokens(m.content || '') + estTokens(JSON.stringify(m.toolCalls || '')) + 8, 0);
    const systemTokens = Math.max(350, contextLength - outputReserve - toolTokens - historyTokens - 64);
    const systemPrompt = buildGroundedSystemPrompt({
      query: userMessage,
      maxChars: Math.floor(systemTokens * CHARS_PER_TOKEN),
      toolsEnabled: tools.length > 0,
      evidence: multiAgentEvidence
    });
    chatSession[0] = { role: 'system', content: systemPrompt };
    const requestMessages: ChatMessage[] = [chatSession[0], ...history];
    console.info(`[AiOrchestrator] ${activeAdapter.id}/${activeAdapter.model || ''}: ctx=${contextLength}, ` +
      `system≈${estTokens(systemPrompt)}t, tools=${tools.length} (≈${toolTokens}t), history=${history.length} msgs (≈${historyTokens}t)`);

    let currentTurnText = '';
    let currentTurnReasoning = '';
    let pendingToolCalls: Array<{ id: string; name: string; arguments: string }> | undefined = undefined;

    try {
      const stream = activeAdapter.sendStream(requestMessages, tools, signal);

      for await (const chunk of stream) {
        if (signal?.aborted) {
          chatSession.push({ role: 'assistant', content: (currentTurnText || currentTurnReasoning) + ' [Cancelled]', timestamp: timeString, responseTimeMs: Date.now() - turnStartMs });
          return;
        }
        if (chunk.reasoningDelta) {
          currentTurnReasoning += chunk.reasoningDelta;
          if (!currentTurnText) onDelta(`*Thinking...*\n\n${currentTurnReasoning}`);
        }
        const textChunk = chunk.delta || (chunk as any).textDelta;
        if (textChunk) {
          currentTurnText += textChunk;
          const { cleanText } = sanitizeModelResponseText(currentTurnText);
          onDelta(cleanText || currentTurnText);
        }
        if (chunk.toolCalls) pendingToolCalls = chunk.toolCalls;
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        chatSession.push({ role: 'assistant', content: (currentTurnText || currentTurnReasoning) + ' [Cancelled]', timestamp: timeString, responseTimeMs: Date.now() - turnStartMs });
        return;
      }
      const msg: string = err?.message || '';

      // Model/server cannot do tool calling → rebuild the prompt for a no-tools turn and retry
      if (msg.includes(TOOLS_UNSUPPORTED_MARKER) && toolsEnabled) {
        toolsRejected.add(toolKey(activeAdapter));
        emitAgentActivity('supervisor', 'Tool Support', 'completed',
          `${activeAdapter.label} does not support tool calling; answering from the project index instead.`);
        iterations--;
        continue;
      }

      // Prompt still larger than the loaded window → shrink once and retry
      if (msg.includes('[CONTEXT_OVERFLOW]') && !overflowRetried) {
        overflowRetried = true;
        contextLength = Math.max(2048, Math.floor(contextLength * 0.6));
        iterations--;
        continue;
      }

      // OOM auto-recovery: retry with the smallest available model on CPU
      const isOomError = msg && (
        msg.includes('[OOM]') ||
        msg.toLowerCase().includes('out-of-memory') ||
        msg.toLowerCase().includes('alloc_buffer') ||
        msg.toLowerCase().includes('ggml_backend') ||
        msg.toLowerCase().includes('cuda_host') ||
        msg.toLowerCase().includes('failed to allocate')
      );
      if (isOomError && !hasEscalated && options?.adapterFactory && (options?.availableModels?.length || 0) > 0) {
        hasEscalated = true;
        const smallestModel = options.availableModels!.find(m => {
          const l = m.toLowerCase();
          return l.includes('1b') || l.includes('1.5b') || l.includes('2b') || l.includes('3b') || l.includes('mini') || l.includes('phi');
        }) || options.availableModels![0];
        emitAgentActivity('supervisor', 'OOM Recovery', 'running',
          `GPU memory exhausted. Auto-switching to lightweight model "${smallestModel}" in CPU mode...`);
        onDelta(`**GPU Memory Error** — The selected model is too large for your GPU.\nAuto-switching to a smaller model (${smallestModel}) in CPU-only mode...\n\n`);
        activeAdapter = options.adapterFactory(smallestModel, { temperature: 0.1, contextLength: 4096 });
        contextLength = await resolveContextLength(activeAdapter);
        continue;
      }

      throw err;
    }

    // Tool calls → execute them and loop
    if (pendingToolCalls && pendingToolCalls.length > 0) {
      chatSession.push({ role: 'assistant', content: currentTurnText || '', toolCalls: pendingToolCalls });
      for (const call of pendingToolCalls) {
        onToolActivity(call.name);
        let parsedArgs: Record<string, unknown> = {};
        try { parsedArgs = call.arguments ? JSON.parse(call.arguments) : {}; } catch { parsedArgs = {}; }
        const toolResult = await executeAiTool(call.name, parsedArgs, userMessage);
        turnToolOutputs.push(toolResult);
        chatSession.push({ role: 'tool', toolName: call.name, toolCallId: call.id, content: toolResult });
      }
      onToolActivity(null);
      continue;
    }

    // Final text answer
    let rawFinalText = currentTurnText.trim();
    let reasoningOnly: string | undefined;
    if (!rawFinalText) {
      // Never show private reasoning as the answer (thinking models such as Qwen 3.5 can spend the
      // whole token budget thinking and return empty content). Prefer the tools' own results.
      reasoningOnly = currentTurnReasoning.trim() || undefined;
      rawFinalText = summarizeToolOutputs(turnToolOutputs)
        || (reasoningOnly
          ? 'The model used its whole response budget on reasoning and returned no answer. Please ask again, or raise "Max Response Length" in AI Settings.'
          : 'No text response received from model. Please verify model status in Settings.');
    }

    const { cleanText, thoughtProcess } = sanitizeModelResponseText(rawFinalText);
    const relevancy = verifyResponseRelevancy(userMessage, cleanText);

    if (relevancy.shouldEscalate && !hasEscalated && isAutoMode && options?.adapterFactory && (options?.availableModels?.length || 0) > 1) {
      hasEscalated = true;
      emitAgentActivity('supervisor', 'Relevancy Guard', 'running',
        `Response flagged (${relevancy.reason}). Auto-escalating to high-precision reasoning model...`);
      const heavyModel = options!.availableModels!.find(m => m.includes('12b') || m.includes('14b') || m.includes('32b') || m.includes('mistral') || m.includes('gpt-4o') || m.includes('flash')) || options!.availableModels![0];
      activeAdapter = options!.adapterFactory(heavyModel, { temperature: 0.2, contextLength: 8192 });
      contextLength = await resolveContextLength(activeAdapter);
      continue;
    }

    // Fallback text is assembled from tool results (already factual); only check what the model wrote
    const answerText = relevancy.cleanedText || cleanText || rawFinalText;
    const finalText = reasoningOnly !== undefined || !currentTurnText.trim()
      ? answerText
      : applyGroundingCheck(userMessage, answerText, turnToolOutputs.join('\n'));
    chatSession.push({ role: 'assistant', content: finalText, thoughtProcess: thoughtProcess || reasoningOnly, timestamp: timeString, responseTimeMs: Date.now() - turnStartMs });
    break;
  }

  // Guard: loop ended without a non-empty assistant answer
  const lastMsg = chatSession[chatSession.length - 1];
  if (!lastMsg || lastMsg.role !== 'assistant' || !lastMsg.content?.trim()) {
    const lastToolMsg = [...chatSession].reverse().find(m => m.role === 'tool');
    chatSession.push({
      role: 'assistant',
      content: lastToolMsg?.content ? String(lastToolMsg.content) : 'Completed with no text response from model.',
      timestamp: timeString,
      responseTimeMs: Date.now() - turnStartMs
    });
  }
}
