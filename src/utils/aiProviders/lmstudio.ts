import { AiProviderAdapter } from './types';
import { createOpenAiAdapter, fetchWithProxyFallback } from './openai';

/** LM Studio's default load context. Used only when the REST API cannot tell us the real value. */
export const LMSTUDIO_ASSUMED_CONTEXT = 4096;

export interface LmStudioConfig {
  host?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  contextLength?: number;
  gpuOffload?: string | number;
  cpuThreads?: number;
  extraBody?: Record<string, unknown>;
}

export function createLmStudioAdapter(
  configOrHost: string | LmStudioConfig = 'http://localhost:1234',
  model = 'local-model'
): AiProviderAdapter {
  const isObject = typeof configOrHost === 'object' && configOrHost !== null;
  const rawHost: string = isObject 
    ? (configOrHost.baseUrl || configOrHost.host || 'http://localhost:1234') 
    : (typeof configOrHost === 'string' ? configOrHost : 'http://localhost:1234');
  const selectedModel = isObject ? (configOrHost.model || model || 'local-model') : (model || 'local-model');

  const cleanHost = (rawHost || 'http://localhost:1234').replace(/\/+$/, '');
  const baseUrl = cleanHost.endsWith('/v1') ? cleanHost : `${cleanHost}/v1`;

  const temperature = isObject ? configOrHost.temperature : undefined;
  const maxTokens = isObject ? configOrHost.maxTokens : undefined;
  const topP = isObject ? configOrHost.topP : undefined;
  const contextLength = isObject ? configOrHost.contextLength : undefined;
  const gpuOffload = isObject ? configOrHost.gpuOffload : undefined;
  const cpuThreads = isObject ? configOrHost.cpuThreads : undefined;
  const extraBody = isObject ? configOrHost.extraBody : undefined;

  const baseAdapter = createOpenAiAdapter({
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    baseUrl,
    model: selectedModel,
    temperature,
    maxTokens,
    topP,
    contextLength,
    gpuOffload,
    cpuThreads,
    extraBody
  });

  const rootUrl = baseUrl.replace(/\/v1$/, '');
  let cachedCtx: number | undefined;

  return {
    ...baseAdapter,

    /**
     * LM Studio fixes the context length when the model is LOADED (UI or `lms load --context-length`),
     * and ignores any context size sent per request. Read the real value so the prompt is sized to fit.
     */
    async getContextLength(): Promise<number | undefined> {
      if (cachedCtx) return cachedCtx;
      try {
        const res = await fetchWithProxyFallback(`${rootUrl}/api/v0/models`);
        if (res.ok) {
          const data = await res.json();
          const models: any[] = Array.isArray(data?.data) ? data.data : [];
          const loaded = models.filter(m => m.state === 'loaded' && m.type !== 'embeddings');
          const match = loaded.find(m => m.id === selectedModel) || loaded[0];
          const ctx = Number(match?.loaded_context_length || 0);
          if (ctx > 0) {
            cachedCtx = ctx;
            return ctx;
          }
        }
      } catch { /* older LM Studio without /api/v0 */ }
      cachedCtx = contextLength && contextLength > 0 ? contextLength : LMSTUDIO_ASSUMED_CONTEXT;
      return cachedCtx;
    },

    async testConnection(): Promise<{ ok: boolean; error?: string }> {
      try {
        const res = await fetch(`${baseUrl}/models`);
        if (res.ok) return { ok: true };
        return { ok: false, error: `LM Studio returned status ${res.status}` };
      } catch (err: any) {
        if (err.name === 'TypeError' && err.message?.includes('Failed to fetch')) {
          return {
            ok: false,
            error: `Cannot connect to LM Studio. Make sure Local Server is started and "Enable CORS" is checked in LM Studio settings.`
          };
        }
        return { ok: false, error: err.message || 'Connection failed to LM Studio' };
      }
    }
  };
}
