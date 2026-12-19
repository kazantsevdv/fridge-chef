export interface LlmJsonRequest {
  system: string;
  user: string;
  temperature: number;
  maxTokens: number;
  /** Переопределение модели для конкретного вызова (маршрутизация на дешёвую модель). */
  model?: string;
  /** Отключение «размышлений» модели для простых операций (быстрее и дешевле). */
  thinking?: 'disabled' | 'enabled';
}

export interface LlmJsonResponse {
  data: unknown;
  model: string;
  usage: { promptTokens: number; completionTokens: number } | null;
}

export interface LlmToolSpec {
  name: string;
  description: string;
  /** JSON Schema аргументов инструмента. */
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  /** Аргументы в виде JSON-строки — так их возвращает модель. */
  arguments: string;
}

export type LlmChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface LlmChatRequest {
  messages: LlmChatMessage[];
  tools: LlmToolSpec[];
  toolChoice?: 'auto' | 'none';
  temperature: number;
  maxTokens: number;
  model?: string;
  thinking?: 'disabled' | 'enabled';
}

export interface LlmChatResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
  model: string;
  usage: { promptTokens: number; completionTokens: number } | null;
}

/** Контекст вызова LLM для метрик мониторинга (не уходит в API модели). */
export interface LlmCallMeta {
  /** select | generate | parse_query | assistant_step */
  operation?: string;
  requestId?: string;
  client?: string;
  /** Номер попытки: > 1 означает ремонтный повтор запроса. */
  attempt?: number;
}

export interface LlmCallOptions {
  signal?: AbortSignal;
  meta?: LlmCallMeta;
  /** Проверка структурированного ответа модели (выполняется до учёта успеха в метриках). */
  validate?: (data: unknown) => string | null;
}

export interface LlmProvider {
  readonly name: string;
  completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse>;
  /** Диалог с поддержкой function calling: модель сама выбирает инструменты и аргументы. */
  completeChat(request: LlmChatRequest, options?: LlmCallOptions): Promise<LlmChatResponse>;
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

interface ChatToolCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: unknown };
      }>;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function toApiMessages(messages: LlmChatRequest['messages']): Array<Record<string, unknown>> {
  return messages.map((message) => {
    if (message.role === 'assistant') {
      return {
        role: 'assistant',
        content: message.content ?? '',
        ...(message.toolCalls && message.toolCalls.length > 0
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      };
    }
    if (message.role === 'tool') {
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    }
    return { role: message.role, content: message.content };
  });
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
    options?: LlmCallOptions,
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
          model: request.model?.trim() || this.options.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          temperature: request.temperature,
          max_tokens: request.maxTokens,
          ...(request.thinking ? { thinking: { type: request.thinking } } : {}),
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

  async completeChat(
    request: LlmChatRequest,
    options?: LlmCallOptions,
  ): Promise<LlmChatResponse> {
    if (!this.options.apiKey) {
      throw new LlmUnavailableError('DEEPSEEK_API_KEY не задан');
    }

    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    const useTools = request.tools.length > 0 && request.toolChoice !== 'none';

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
          model: request.model?.trim() || this.options.model,
          messages: toApiMessages(request.messages),
          ...(useTools
            ? {
                tools: request.tools.map((tool) => ({
                  type: 'function',
                  function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                  },
                })),
                tool_choice: 'auto',
              }
            : {}),
          temperature: request.temperature,
          max_tokens: request.maxTokens,
          ...(request.thinking ? { thinking: { type: request.thinking } } : {}),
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

    let payload: ChatToolCompletionResponse;
    try {
      payload = (await response.json()) as ChatToolCompletionResponse;
    } catch {
      throw new LlmInvalidOutputError('Ответ API модели не является JSON');
    }

    const message = payload.choices?.[0]?.message;
    const content = typeof message?.content === 'string' && message.content.trim() ? message.content.trim() : null;
    const toolCalls: LlmToolCall[] = [];
    if (Array.isArray(message?.tool_calls)) {
      for (const [index, raw] of message.tool_calls.entries()) {
        const name = typeof raw.function?.name === 'string' ? raw.function.name.trim() : '';
        if (!name) continue;
        const rawArguments = raw.function?.arguments;
        const args =
          typeof rawArguments === 'string'
            ? rawArguments
            : rawArguments === undefined || rawArguments === null
              ? '{}'
              : JSON.stringify(rawArguments);
        toolCalls.push({
          id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `call_${index + 1}`,
          name,
          arguments: args,
        });
      }
    }

    if (!content && toolCalls.length === 0) {
      throw new LlmInvalidOutputError('Модель вернула пустой ответ');
    }

    const usage = payload.usage
      ? {
          promptTokens: Number(payload.usage.prompt_tokens ?? 0),
          completionTokens: Number(payload.usage.completion_tokens ?? 0),
        }
      : null;

    return { content, toolCalls, model: payload.model?.trim() || this.options.model, usage };
  }
}
