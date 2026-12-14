export interface LlmJsonRequest {
  system: string;
  user: string;
  temperature: number;
  maxTokens: number;
}

export interface LlmJsonResponse {
  data: unknown;
  model: string;
  usage: { promptTokens: number; completionTokens: number } | null;
}

export interface LlmProvider {
  readonly name: string;
  completeJson(request: LlmJsonRequest, options?: { signal?: AbortSignal }): Promise<LlmJsonResponse>;
}

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}

export class LlmInvalidOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmInvalidOutputError';
  }
}

export interface DeepSeekProviderOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

/** OpenAI-совместимый провайдер DeepSeek. Ключ читается только из окружения сервера. */
export class DeepSeekProvider implements LlmProvider {
  readonly name = 'deepseek';

  constructor(private readonly options: DeepSeekProviderOptions) {}

  async completeJson(
    request: LlmJsonRequest,
    options?: { signal?: AbortSignal },
  ): Promise<LlmJsonResponse> {
    if (!this.options.apiKey) {
      throw new LlmUnavailableError('DEEPSEEK_API_KEY не задан');
    }

    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;

    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          model: this.options.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          temperature: request.temperature,
          max_tokens: request.maxTokens,
          response_format: { type: 'json_object' },
          stream: false,
        }),
        signal,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new LlmUnavailableError('Модель не ответила вовремя');
      }
      throw new LlmUnavailableError('Не удалось связаться с моделью');
    }

    if (!response.ok) {
      throw new LlmUnavailableError(`Модель вернула HTTP ${response.status}`);
    }

    let payload: ChatCompletionResponse;
    try {
      payload = (await response.json()) as ChatCompletionResponse;
    } catch {
      throw new LlmInvalidOutputError('Ответ API модели не является JSON');
    }

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new LlmInvalidOutputError('Модель вернула пустой ответ');
    }

    let data: unknown;
    try {
      data = JSON.parse(stripCodeFence(content));
    } catch {
      throw new LlmInvalidOutputError('Модель вернула не-JSON');
    }

    const usage = payload.usage
      ? {
          promptTokens: Number(payload.usage.prompt_tokens ?? 0),
          completionTokens: Number(payload.usage.completion_tokens ?? 0),
        }
      : null;

    return { data, model: payload.model?.trim() || this.options.model, usage };
  }
}
