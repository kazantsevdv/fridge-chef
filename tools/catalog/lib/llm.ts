export interface LlmCallResult {
  data: unknown;
  model: string;
  usage: { promptTokens: number; completionTokens: number; cachedTokens: number };
}

export class LlmCallError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'LlmCallError';
  }
}

interface ChatResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_cache_hit_tokens?: number;
  };
}

function stripFences(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

/** Вызов DeepSeek в JSON-режиме с сетевыми ретраями. Ключ берётся из окружения. */
export async function callLlmJson(options: {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<LlmCallResult> {
  const apiKey = (process.env.DEEPSEEK_API_KEY ?? '').trim();
  if (!apiKey) throw new LlmCallError('DEEPSEEK_API_KEY не задан (нужен .env в корне репозитория)', false);
  const baseUrl = (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '');
  const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat';
  const timeoutMs = options.timeoutMs ?? 90_000;

  let lastError: LlmCallError | null = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: options.system },
            { role: 'user', content: options.user },
          ],
          temperature: options.temperature ?? 0.1,
          max_tokens: options.maxTokens ?? 1600,
          response_format: { type: 'json_object' },
          stream: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      lastError = new LlmCallError(
        `network: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      lastError = new LlmCallError(`HTTP ${response.status}`, true);
      const retryAfter = Number(response.headers.get('retry-after') ?? 0);
      await new Promise((r) => setTimeout(r, Math.max(retryAfter * 1000, 1500 * attempt)));
      continue;
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new LlmCallError(`HTTP ${response.status}: ${body.slice(0, 200)}`, false);
    }

    let payload: ChatResponse;
    try {
      payload = (await response.json()) as ChatResponse;
    } catch {
      throw new LlmCallError('API вернул не-JSON', false);
    }
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      lastError = new LlmCallError('пустой ответ модели', true);
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }
    let data: unknown;
    try {
      data = JSON.parse(stripFences(content));
    } catch {
      lastError = new LlmCallError('модель вернула не-JSON (возможно, ответ обрезан)', true);
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }
    return {
      data,
      model: payload.model?.trim() || model,
      usage: {
        promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
        completionTokens: Number(payload.usage?.completion_tokens ?? 0),
        cachedTokens: Number(payload.usage?.prompt_cache_hit_tokens ?? 0),
      },
    };
  }
  throw lastError ?? new LlmCallError('не удалось вызвать модель', true);
}
