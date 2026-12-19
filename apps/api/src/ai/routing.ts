import type {
  LlmCallOptions,
  LlmChatRequest,
  LlmChatResponse,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmProvider,
} from './provider.js';

/**
 * Переводит простые операции (по умолчанию выбор из каталога и разбор фразы)
 * на более дешёвую модель. Генерация рецепта и шаги помощника остаются на основной.
 */
export class ModelRoutingProvider implements LlmProvider {
  readonly name: string;
  private readonly cheapOperations: Set<string>;

  constructor(
    private readonly inner: LlmProvider,
    private readonly cheapModel: string,
    cheapOperations: string[],
  ) {
    this.name = inner.name;
    this.cheapOperations = new Set(cheapOperations);
  }

  private modelFor(options: LlmCallOptions | undefined): string | undefined {
    const cheap = this.cheapModel.trim();
    if (!cheap) return undefined;
    const operation = options?.meta?.operation;
    return operation && this.cheapOperations.has(operation) ? cheap : undefined;
  }

  async completeJson(
    request: LlmJsonRequest,
    options?: LlmCallOptions,
  ): Promise<LlmJsonResponse> {
    const model = this.modelFor(options);
    return this.inner.completeJson(
      model ? { ...request, model, thinking: request.thinking ?? 'disabled' } : request,
      options,
    );
  }

  async completeChat(
    request: LlmChatRequest,
    options?: LlmCallOptions,
  ): Promise<LlmChatResponse> {
    const model = this.modelFor(options);
    return this.inner.completeChat(
      model ? { ...request, model, thinking: request.thinking ?? 'disabled' } : request,
      options,
    );
  }
}
