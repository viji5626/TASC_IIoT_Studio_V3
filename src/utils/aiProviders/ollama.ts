import { AiProviderAdapter, ChatChunk, ChatMessage, ToolDefinition, TOOLS_UNSUPPORTED_MARKER } from './types';
import { fetchWithProxyFallback } from './openai';

export interface OllamaConfig {
  host?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  contextLength?: number;
  cpuThreads?: number;
  gpuOffload?: string | number;
  extraBody?: Record<string, unknown>;
}

/** Context window used when none is configured. Ollama's own default (2k–4k) is too small for project context. */
export const OLLAMA_DEFAULT_CONTEXT = 8192;

/** Converts internal chat messages to Ollama's native /api/chat format. */
function toOllamaMessages(messages: ChatMessage[]): any[] {
  return messages.map(msg => {
    if (msg.role === 'tool') {
      return { role: 'tool', content: msg.content, tool_name: msg.toolName };
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.toolCalls.map(tc => {
          let args: unknown = {};
          try { args = tc.arguments ? JSON.parse(tc.arguments) : {}; } catch { args = {}; }
          return { function: { name: tc.name, arguments: args } };
        })
      };
    }
    if (msg.role === 'user' && msg.images && msg.images.length > 0) {
      return {
        role: 'user',
        content: msg.content || '',
        images: msg.images.map(img => img.dataUrl.replace(/^data:[^;]+;base64,/, ''))
      };
    }
    return { role: msg.role, content: msg.content };
  });
}

/**
 * Ollama adapter using the NATIVE /api/chat endpoint.
 *
 * Why not /v1/chat/completions: Ollama's OpenAI-compatible endpoint ignores `options.num_ctx`,
 * so every request ran at Ollama's small default window and the start of the prompt
 * (the system prompt with the project context) was silently dropped.
 */
export function createOllamaAdapter(
  configOrHost: string | OllamaConfig = 'http://localhost:11434',
  model = 'llama3.2'
): AiProviderAdapter {
  const isObject = typeof configOrHost === 'object' && configOrHost !== null;
  const cfg: OllamaConfig = isObject ? (configOrHost as OllamaConfig) : {};
  const rawHost: string = isObject
    ? (cfg.baseUrl || cfg.host || 'http://localhost:11434')
    : (typeof configOrHost === 'string' ? configOrHost : 'http://localhost:11434');
  const selectedModel = (isObject ? cfg.model : undefined) || model || 'llama3.2';

  // Root URL without a trailing /v1 (the native API lives at /api/*)
  const rootUrl = (rawHost || 'http://localhost:11434').replace(/\/+$/, '').replace(/\/v1$/, '');
  const contextLength = cfg.contextLength && cfg.contextLength > 0 ? cfg.contextLength : OLLAMA_DEFAULT_CONTEXT;

  async function listModelNames(): Promise<string[]> {
    try {
      const res = await fetchWithProxyFallback(`${rootUrl}/api/tags`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.models) ? data.models.map((m: any) => m.name).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  return {
    id: 'ollama',
    label: 'Ollama (Local)',
    model: selectedModel,
    contextLength,

    async getContextLength() {
      return contextLength;
    },

    async *sendStream(
      messages: ChatMessage[],
      tools: ToolDefinition[],
      signal?: AbortSignal
    ): AsyncGenerator<ChatChunk, void, unknown> {
      let resolvedModel = selectedModel;
      if (!resolvedModel || resolvedModel === 'auto' || resolvedModel === 'auto-adaptive') {
        const names = (await listModelNames()).filter(n => !n.toLowerCase().includes('embed'));
        if (names.length > 0) resolvedModel = names[0];
      }

      const options: Record<string, any> = { num_ctx: contextLength };
      if (cfg.temperature !== undefined) options.temperature = cfg.temperature;
      if (cfg.maxTokens !== undefined) options.num_predict = cfg.maxTokens;
      if (cfg.topP !== undefined) options.top_p = cfg.topP;
      if (cfg.cpuThreads !== undefined) options.num_thread = cfg.cpuThreads;
      if (cfg.gpuOffload !== undefined) {
        if (cfg.gpuOffload === 'max') options.num_gpu = 99;
        else if (cfg.gpuOffload === 'off') options.num_gpu = 0;
        else if (typeof cfg.gpuOffload === 'number') options.num_gpu = cfg.gpuOffload;
        else if (typeof cfg.gpuOffload === 'string' && !isNaN(Number(cfg.gpuOffload))) {
          const num = Number(cfg.gpuOffload);
          options.num_gpu = num <= 1.0 && num > 0 ? Math.round(num * 33) : Math.round(num);
        }
      }

      const body: Record<string, any> = {
        model: resolvedModel,
        messages: toOllamaMessages(messages),
        stream: true,
        options,
        ...(tools && tools.length > 0
          ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }
          : {}),
        ...(cfg.extraBody || {})
      };

      let response: Response;
      try {
        response = await fetchWithProxyFallback(`${rootUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal
        });
      } catch (err: any) {
        if (err.name === 'AbortError') {
          yield { done: true };
          return;
        }
        throw new Error(`[Ollama (Local)] Network error: ${err.message}. Is Ollama running? (ollama serve)`);
      }

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const lower = errBody.toLowerCase();
        if (lower.includes('out of memory') || lower.includes('out-of-memory') || lower.includes('cuda') || lower.includes('failed to allocate')) {
          throw new Error(`[OOM] Ollama ran out of GPU/CPU memory. Try a smaller model or a smaller context length. Original: ${errBody.slice(0, 200)}`);
        }
        if (body.tools && lower.includes('tool')) {
          throw new Error(`${TOOLS_UNSUPPORTED_MARKER} [Ollama] Model "${resolvedModel}" does not support tool calling: ${errBody.slice(0, 200)}`);
        }
        if (response.status === 404) {
          throw new Error(`[Ollama (Local)] Model "${resolvedModel}" not found. Pull it first: ollama pull ${resolvedModel}`);
        }
        throw new Error(`[Ollama (Local)] Server error (${response.status}): ${errBody.slice(0, 300)}`);
      }

      if (!response.body) throw new Error('[Ollama (Local)] Response body is null');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];

      // Ollama streams one JSON object per line (NDJSON)
      const handleLine = function* (line: string): Generator<ChatChunk> {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: any;
        try { parsed = JSON.parse(trimmed); } catch { return; }
        if (parsed.error) throw new Error(`[Ollama (Local)] ${parsed.error}`);
        const msg = parsed.message;
        if (!msg) return;
        if (msg.thinking) yield { reasoningDelta: msg.thinking, done: false };
        if (msg.content) yield { delta: msg.content, textDelta: msg.content, done: false };
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            const fn = tc.function || {};
            toolCalls.push({
              id: tc.id || `call_${toolCalls.length}_${Date.now()}`,
              name: fn.name,
              arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {})
            });
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) yield* handleLine(line);
        }
        if (buffer) yield* handleLine(buffer);
      } catch (err: any) {
        if (err.name === 'AbortError') {
          yield { done: true };
          return;
        }
        throw err;
      } finally {
        reader.releaseLock();
      }

      yield toolCalls.length > 0 ? { toolCalls, done: true } : { done: true };
    },

    async testConnection(): Promise<{ ok: boolean; error?: string }> {
      try {
        const res = await fetchWithProxyFallback(`${rootUrl}/api/tags`);
        if (res.ok) return { ok: true };
        return { ok: false, error: `Ollama returned status ${res.status}` };
      } catch (err: any) {
        if (err.name === 'TypeError' && err.message?.includes('Failed to fetch')) {
          return {
            ok: false,
            error: `CORS Blocked or Ollama Not Running. If running, start with: OLLAMA_ORIGINS="*" ollama serve`
          };
        }
        return { ok: false, error: err.message || 'Connection failed to Ollama' };
      }
    },

    async listModels(): Promise<string[]> {
      const names = await listModelNames();
      return names.length > 0 ? names : [selectedModel];
    }
  };
}
