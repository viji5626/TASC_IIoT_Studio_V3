export interface ImageAttachment {
  dataUrl: string; // e.g. "data:image/png;base64,..."
  mimeType: string; // e.g. "image/png"
  name?: string;
}

export interface JevProbItem {
  name: string;
  prob: number;
}

export interface JevDiagnosticPayload {
  diagnosticType: 'RCA' | 'TRIAGE' | 'SENSOR' | 'ENERGY' | 'UTILITY' | 'MAINTENANCE' | 'PREDICTIVE';
  targetAsset: string;
  initiatingEvent: string;
  primaryResult: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'NORMAL';
  confidence?: number;   // undefined = backend returned no calibrated confidence
  jevConfidence?: number;
  entropyConfidence?: number;
  overallRoute?: 'auto' | 'review';
  routes?: Record<string, 'auto' | 'review'>;
  routeReasons?: Record<string, string>;
  predictionSets?: Record<string, string[]>;
  allJevConfidences?: Record<string, number>;
  latencyMs?: number;    // undefined = not measured
  backend: string;
  secondaryRisk?: string;
  immediateAction?: string;
  targetTag?: string;
  actionCommand?: number | boolean;
  probabilities: JevProbItem[];
  allFieldProbabilities?: Record<string, JevProbItem[]>;
  allAnswers?: Record<string, string>;
  allConfidences?: Record<string, number>;
  timestamp: string; // ISO string
  telemetrySnapshot?: Record<string, any>;
  interlockExecuted?: {
    operator: string;
    executedAt: string;
    tagWritten: string;
  };
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  thoughtProcess?: string; // Optional internal Chain-of-Thought / reasoning
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  images?: ImageAttachment[];
  responseTimeMs?: number;
  timestamp?: string;
  // Industrial SCADA diagnostic extensions
  jevDiagnostic?: JevDiagnosticPayload;
  statusType?: 'NOMINAL' | 'FAULT_DETECTED' | 'UNBOUND' | 'AMBIGUOUS';
  candidateAssets?: Array<{ id: string; name: string; panelId?: string }>;
}

export interface ChatChunk {
  delta?: string;
  textDelta?: string;      // Alias for delta — used by some local model adapters (LM Studio, Ollama)
  reasoningDelta?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  done: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

/**
 * Thrown by an adapter when the server rejects tool/function calling for this model.
 * The orchestrator then rebuilds the prompt for a no-tools turn (instead of silently
 * dropping tools while the prompt still tells the model to call them).
 */
export const TOOLS_UNSUPPORTED_MARKER = '[TOOLS_UNSUPPORTED]';

export interface AiProviderAdapter {
  id: string;
  label: string;
  model?: string;
  /** Context window in tokens, if known up front. */
  contextLength?: number;
  /** Asks the runtime for the context window actually loaded (LM Studio, local GGUF). */
  getContextLength?(): Promise<number | undefined>;
  sendStream(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    signal?: AbortSignal
  ): AsyncGenerator<ChatChunk, void, unknown>;
  listModels?(): Promise<string[]>;
  testConnection?(): Promise<{ ok: boolean; error?: string }>;
}

/**
 * Provider type identifier used throughout the application.
 */
export type AiProviderType =
  | 'google_gemini'
  | 'openai'
  | 'groq'
  | 'ollama'
  | 'lmstudio'
  | 'embedded_gguf'
  | 'nvidia_nim'
  | 'custom';
