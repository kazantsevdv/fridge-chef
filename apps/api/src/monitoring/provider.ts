import {
  LlmInvalidOutputError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from '../ai/provider.js';
import type { RecipeStore } from '../db.js';
import type { MonitoringConfig } from '../config.js';
import type { MetricsRegistry } from './metrics.js';

function classifyLlmError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'LlmBudgetExceededError') return 'budget_exceeded';
  if (name === 'LlmInvalidOutputError') return 'invalid_output';
  if (name === 'LlmUnavailableError') {
    if (/HTTP \d+/i.test(message)) return 'provider_http';
    if (/вовремя|timeout/i.test(message)) return 'timeout';
    if (/связаться|network|fetch/i.test(message)) return 'network';
    return 'unavailable';
  }
  return 'internal';
}

function elapsedMs(startNs: bigint): number {
  return Number(process.hrtime.bigint() - startNs) / 1_000_000;
}

/**
 * Обёртка над LlmProvider: для каждого обращения к модели пишет метрики Prometheus
 * и строку в SQLite (стоимость, токены, время, ошибка, номер попытки).
 */
export class InstrumentedProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly inner: LlmProvider,
    private readonly metrics: MetricsRegistry,
    private readonly store: RecipeStore,
    private readonly pricing: Pick<
      MonitoringConfig,
      'inputPricePerMillionUsd' | 'outputPricePerMillionUsd'
    >,
  ) {
    this.name = inner.name;
  }

  private price(promptTokens: number, completionTokens: number): number {
    return (
      (promptTokens / 1_000_000) * this.pricing.inputPricePerMillionUsd +
      (completionTokens / 1_000_000) * this.pricing.outputPricePerMillionUsd
    );
  }

  private async observe<T extends { model?: string; usage?: { promptTokens: number; completionTokens: number } | null }>(
    operation: string,
    options: LlmCallOptions | undefined,
    call: () => Promise<T>,
    validate?: (data: unknown) => string | null,
  ): Promise<T> {
    const meta = options?.meta ?? {};
    const op = meta.operation ?? operation;
    const attempt = meta.attempt ?? 1;
    if (attempt > 1) {
      this.metrics.observeRetry(op, 'repair');
    }
    const startNs = process.hrtime.bigint();
    const startedAt = new Date().toISOString();

    let response: T;
    try {
      response = await call();
    } catch (error) {
      const durationMs = elapsedMs(startNs);
      const errorType = classifyLlmError(error);
      this.metrics.observeLlmRequest({
        operation: op,
        model: 'unknown',
        status: 'error',
        errorType,
        durationSeconds: durationMs / 1000,
      });
      try {
        this.store.saveLlmRequest({
          createdAt: startedAt,
          requestId: meta.requestId ?? 'unknown',
          operation: op,
          model: null,
          promptTokens: 0,
          completionTokens: 0,
          costUsd: 0,
          durationMs,
          status: 'error',
          errorType,
          attempt,
          client: meta.client ?? null,
        });
      } catch {
        // Метрики не должны ломать основной запрос.
      }
      throw error;
    }

    const durationMs = elapsedMs(startNs);
    const model = response.model?.trim() || 'unknown';
    const promptTokens = Math.max(0, Math.round(response.usage?.promptTokens ?? 0));
    const completionTokens = Math.max(0, Math.round(response.usage?.completionTokens ?? 0));
    const costUsd = this.price(promptTokens, completionTokens);

    const validationError = validate ? validate((response as { data?: unknown }).data) : null;
    if (validationError) {
      // Модель ответила, токены и стоимость потрачены, но ответ не прошёл валидацию.
      this.metrics.observeLlmRequest({
        operation: op,
        model,
        status: 'error',
        errorType: 'invalid_output',
        durationSeconds: durationMs / 1000,
      });
      this.metrics.observeLlmUsage({ operation: op, model, promptTokens, completionTokens, costUsd });
      try {
        this.store.saveLlmRequest({
          createdAt: startedAt,
          requestId: meta.requestId ?? 'unknown',
          operation: op,
          model,
          promptTokens,
          completionTokens,
          costUsd,
          durationMs,
          status: 'error',
          errorType: 'invalid_output',
          attempt,
          client: meta.client ?? null,
        });
      } catch {
        // ignore
      }
      throw new LlmInvalidOutputError(validationError);
    }

    this.metrics.observeLlmRequest({
      operation: op,
      model,
      status: 'success',
      durationSeconds: durationMs / 1000,
    });
    this.metrics.observeLlmUsage({ operation: op, model, promptTokens, completionTokens, costUsd });
    try {
      this.store.saveLlmRequest({
        createdAt: startedAt,
        requestId: meta.requestId ?? 'unknown',
        operation: op,
        model,
        promptTokens,
        completionTokens,
        costUsd,
        durationMs,
        status: 'success',
        errorType: null,
        attempt,
        client: meta.client ?? null,
      });
    } catch {
      // ignore
    }
    return response;
  }

  async completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    return this.observe('json', options, () => this.inner.completeJson(request, options), options?.validate);
  }

  async completeChat(request: LlmChatRequest, options?: LlmCallOptions): Promise<LlmChatResponse> {
    return this.observe('chat', options, () => this.inner.completeChat(request, options));
  }
}
