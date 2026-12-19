import { Counter, Gauge, Histogram, Registry } from 'prom-client';

export interface LlmRequestMetricLabels {
  operation: string;
  model: string;
  status: 'success' | 'error';
  errorType: string;
}

export interface ApiRequestMetricLabels {
  method: string;
  route: string;
  status: string;
}

/**
 * Реестр Prometheus-метрик сервиса. Отдаётся по GET /metrics внутри Docker-сети,
 * Prometheus скрапит его каждые 10 секунд.
 */
export class MetricsRegistry {
  readonly registry = new Registry();

  readonly llmRequestsTotal: Counter<'operation' | 'model' | 'status' | 'error_type'>;
  readonly llmRequestDurationSeconds: Histogram<'operation' | 'model' | 'status'>;
  readonly llmTokensTotal: Counter<'operation' | 'model' | 'type'>;
  readonly llmCostUsdTotal: Counter<'operation' | 'model'>;
  readonly llmRetriesTotal: Counter<'operation' | 'reason'>;
  readonly assistantToolCallsTotal: Counter<'tool' | 'status'>;
  readonly apiRequestsTotal: Counter<'method' | 'route' | 'status'>;
  readonly apiRequestDurationSeconds: Histogram<'method' | 'route' | 'status'>;
  readonly apiErrorsTotal: Counter<'code' | 'status'>;
  readonly cacheEventsTotal: Counter<'kind' | 'result'>;
  readonly llmQueueRejectedTotal: Counter<'reason'>;
  readonly llmInflight: Gauge;
  readonly llmQueueWaiting: Gauge;
  readonly dailyCalls: Gauge<'limit'>;
  readonly dailyCostUsd: Gauge;
  readonly serviceInfo: Gauge<'version'>;

  constructor() {
    this.registry.setDefaultLabels({ service: 'fridge-chef' });

    this.llmRequestsTotal = new Counter({
      name: 'fridge_llm_requests_total',
      help: 'Количество обращений к LLM по операции, модели и статусу',
      labelNames: ['operation', 'model', 'status', 'error_type'],
      registers: [this.registry],
    });
    this.llmRequestDurationSeconds = new Histogram({
      name: 'fridge_llm_request_duration_seconds',
      help: 'Длительность обращения к LLM в секундах',
      labelNames: ['operation', 'model', 'status'],
      buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120],
      registers: [this.registry],
    });
    this.llmTokensTotal = new Counter({
      name: 'fridge_llm_tokens_total',
      help: 'Израсходовано токенов модели (prompt/completion)',
      labelNames: ['operation', 'model', 'type'],
      registers: [this.registry],
    });
    this.llmCostUsdTotal = new Counter({
      name: 'fridge_llm_cost_usd_total',
      help: 'Расчётная стоимость обращений к LLM в USD',
      labelNames: ['operation', 'model'],
      registers: [this.registry],
    });
    this.llmRetriesTotal = new Counter({
      name: 'fridge_llm_retries_total',
      help: 'Повторные обращения к LLM (ремонтные ретраи)',
      labelNames: ['operation', 'reason'],
      registers: [this.registry],
    });
    this.assistantToolCallsTotal = new Counter({
      name: 'fridge_assistant_tool_calls_total',
      help: 'Вызовы инструментов AI-помощника по имени и статусу',
      labelNames: ['tool', 'status'],
      registers: [this.registry],
    });
    this.apiRequestsTotal = new Counter({
      name: 'fridge_api_requests_total',
      help: 'HTTP-запросы к /api/v1/* по маршруту и статусу',
      labelNames: ['method', 'route', 'status'],
      registers: [this.registry],
    });
    this.apiRequestDurationSeconds = new Histogram({
      name: 'fridge_api_request_duration_seconds',
      help: 'Длительность HTTP-запросов к API в секундах',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120],
      registers: [this.registry],
    });
    this.apiErrorsTotal = new Counter({
      name: 'fridge_api_errors_total',
      help: 'Ошибочные ответы API по коду ошибки и HTTP-статусу',
      labelNames: ['code', 'status'],
      registers: [this.registry],
    });
    this.cacheEventsTotal = new Counter({
      name: 'fridge_cache_events_total',
      help: 'События кэша ответов: попадания, промахи и склейка одновременных запросов',
      labelNames: ['kind', 'result'],
      registers: [this.registry],
    });
    this.llmQueueRejectedTotal = new Counter({
      name: 'fridge_llm_queue_rejected_total',
      help: 'Запросы к модели, отклонённые очередью (переполнение или таймаут ожидания)',
      labelNames: ['reason'],
      registers: [this.registry],
    });
    this.llmInflight = new Gauge({
      name: 'fridge_llm_inflight',
      help: 'Текущее число обращений к модели в работе',
      registers: [this.registry],
    });
    this.llmQueueWaiting = new Gauge({
      name: 'fridge_llm_queue_waiting',
      help: 'Текущее число запросов, ожидающих очередь к модели',
      registers: [this.registry],
    });
    this.dailyCalls = new Gauge({
      name: 'fridge_ai_daily_calls',
      help: 'Фактических обращений к LLM за сегодня (UTC)',
      labelNames: ['limit'],
      registers: [this.registry],
    });
    this.dailyCostUsd = new Gauge({
      name: 'fridge_ai_daily_cost_usd',
      help: 'Расчётный расход на LLM за сегодня (UTC), USD',
      registers: [this.registry],
    });
    this.serviceInfo = new Gauge({
      name: 'fridge_service_info',
      help: 'Информация о сервисе (версия)',
      labelNames: ['version'],
      registers: [this.registry],
    });
  }

  observeLlmRequest(input: {
    operation: string;
    model: string;
    status: 'success' | 'error';
    errorType?: string;
    durationSeconds: number;
  }): void {
    const model = input.model || 'unknown';
    const errorType = input.errorType ?? 'none';
    this.llmRequestsTotal.inc({
      operation: input.operation,
      model,
      status: input.status,
      error_type: errorType,
    });
    this.llmRequestDurationSeconds.observe(
      { operation: input.operation, model, status: input.status },
      input.durationSeconds,
    );
  }

  observeLlmUsage(input: {
    operation: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
  }): void {
    const model = input.model || 'unknown';
    if (input.promptTokens > 0) {
      this.llmTokensTotal.inc({ operation: input.operation, model, type: 'prompt' }, input.promptTokens);
    }
    if (input.completionTokens > 0) {
      this.llmTokensTotal.inc(
        { operation: input.operation, model, type: 'completion' },
        input.completionTokens,
      );
    }
    if (input.costUsd > 0) {
      this.llmCostUsdTotal.inc({ operation: input.operation, model }, input.costUsd);
    }
  }

  observeRetry(operation: string, reason = 'repair'): void {
    this.llmRetriesTotal.inc({ operation, reason });
  }

  observeToolCall(tool: string, status: string): void {
    this.assistantToolCallsTotal.inc({ tool, status });
  }

  observeCacheEvent(kind: string, result: 'hit' | 'miss' | 'coalesced'): void {
    this.cacheEventsTotal.inc({ kind, result });
  }

  setQueueState(active: number, waiting: number): void {
    this.llmInflight.set(active);
    this.llmQueueWaiting.set(waiting);
  }

  observeQueueRejected(reason: 'queue_full' | 'queue_timeout'): void {
    this.llmQueueRejectedTotal.inc({ reason });
  }

  observeApiRequest(input: ApiRequestMetricLabels & { durationSeconds: number }): void {
    this.apiRequestsTotal.inc({ method: input.method, route: input.route, status: input.status });
    this.apiRequestDurationSeconds.observe(
      { method: input.method, route: input.route, status: input.status },
      input.durationSeconds,
    );
  }

  observeApiError(code: string, status: number): void {
    this.apiErrorsTotal.inc({ code, status: String(status) });
  }

  setDailyBudget(calls: number, limit: number, costUsd: number): void {
    this.dailyCalls.set({ limit: String(limit) }, calls);
    this.dailyCostUsd.set(costUsd);
  }

  setServiceInfo(version: string): void {
    this.serviceInfo.set({ version }, 1);
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }
}
