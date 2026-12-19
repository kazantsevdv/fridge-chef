import {
  LlmUnavailableError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from './provider.js';

export class LlmBudgetExceededError extends LlmUnavailableError {
  constructor(message = 'Дневной лимит обращений к AI исчерпан') {
    super(message);
    this.name = 'LlmBudgetExceededError';
  }
}

export interface AiUsageStore {
  getDailyAiCalls(day: string): number;
  incrementDailyAiCalls(day: string, nowIso: string): number;
}

export interface DailyCostStore extends AiUsageStore {
  getLlmCostInRange(fromIso: string, toIso: string): number;
}

/**
 * Жёсткий дневной бюджет расходов на модель (USD): если фактический расход за сегодня UTC
 * достиг лимита, новые вызовы LLM не делаются — сервис деградирует в каталог или отвечает 429.
 */
export class DailyCostBudgetProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly inner: LlmProvider,
    private readonly store: DailyCostStore,
    private readonly dailyBudgetUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.name = inner.name;
  }

  private checkBudget(): void {
    if (!(this.dailyBudgetUsd > 0)) return;
    const current = this.now();
    const day = current.toISOString().slice(0, 10);
    const spent = this.store.getLlmCostInRange(`${day}T00:00:00.000Z`, current.toISOString());
    if (spent >= this.dailyBudgetUsd) {
      throw new LlmBudgetExceededError(
        `Дневной бюджет на AI исчерпан: израсходовано $${spent.toFixed(4)} из $${this.dailyBudgetUsd.toFixed(2)}`,
      );
    }
  }

  async completeJson(
    request: LlmJsonRequest,
    options?: LlmCallOptions,
  ): Promise<LlmJsonResponse> {
    this.checkBudget();
    return this.inner.completeJson(request, options);
  }

  async completeChat(
    request: LlmChatRequest,
    options?: LlmCallOptions,
  ): Promise<LlmChatResponse> {
    this.checkBudget();
    return this.inner.completeChat(request, options);
  }
}

/**
 * Обёртка над LLM-провайдером: не даёт ботам с множества IP выжечь ключ модели.
 * Считает каждый фактический вызов LLM (включая ремонтные ретраи) и хранит счётчик в SQLite по дню UTC.
 */
export class BudgetedProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly inner: LlmProvider,
    private readonly store: AiUsageStore,
    private readonly dailyLimit: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.name = inner.name;
  }

  private consumeBudget(): void {
    if (this.dailyLimit > 0) {
      const current = this.now();
      const day = current.toISOString().slice(0, 10);
      if (this.store.getDailyAiCalls(day) >= this.dailyLimit) {
        throw new LlmBudgetExceededError();
      }
      this.store.incrementDailyAiCalls(day, current.toISOString());
    }
  }

  async completeJson(
    request: LlmJsonRequest,
    options?: LlmCallOptions,
  ): Promise<LlmJsonResponse> {
    this.consumeBudget();
    return this.inner.completeJson(request, options);
  }

  /** Каждый шаг агента (вызов LLM с инструментами) учитывается в дневном бюджете. */
  async completeChat(
    request: LlmChatRequest,
    options?: LlmCallOptions,
  ): Promise<LlmChatResponse> {
    this.consumeBudget();
    return this.inner.completeChat(request, options);
  }
}
