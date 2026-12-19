import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MonitoringConfig } from '../config.js';
import type { ApiErrorRecord, LlmRequestRow, RecipeStore } from '../db.js';
import type { MetricsRegistry } from './metrics.js';

export interface MonitoringServiceDeps {
  config: MonitoringConfig;
  store: RecipeStore;
  metrics: MetricsRegistry;
  appVersion: string;
  aiDailyLimit: number;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

export interface PeriodInfo {
  from: string;
  to: string;
  minutes: number;
}

export interface AlertItem {
  name: string;
  severity: 'warning' | 'critical';
  firing: boolean;
  value: number;
  threshold: number;
  message: string;
}

export interface PrometheusStatus {
  configured: boolean;
  reachable: boolean;
  apiTargetUp: boolean | null;
  error: string | null;
}

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const index = (sortedAsc.length - 1) * p;
  const low = Math.floor(index);
  const high = Math.ceil(index);
  if (low === high) return sortedAsc[low]!;
  return sortedAsc[low]! + (sortedAsc[high]! - sortedAsc[low]!) * (index - low);
}

function summarizeLatency(durations: number[]): {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
} {
  if (durations.length === 0) return { avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((sum, value) => sum + value, 0) / durations.length;
  return {
    avgMs: round(avg, 1),
    p50Ms: round(percentile(sorted, 0.5), 1),
    p95Ms: round(percentile(sorted, 0.95), 1),
    p99Ms: round(percentile(sorted, 0.99), 1),
    maxMs: round(sorted[sorted.length - 1]!, 1),
  };
}

function serializeRequest(row: LlmRequestRow) {
  return {
    id: row.id,
    createdAt: row.createdAt,
    requestId: row.requestId,
    operation: row.operation,
    model: row.model,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    totalTokens: row.promptTokens + row.completionTokens,
    costUsd: round(row.costUsd, 8),
    durationMs: round(row.durationMs, 1),
    status: row.status,
    errorType: row.errorType,
    attempt: row.attempt,
    client: row.client,
  };
}

export class MonitoringService {
  private readonly now: () => Date;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: MonitoringServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private period(minutes: number): PeriodInfo {
    const to = this.now();
    const from = new Date(to.getTime() - minutes * 60_000);
    return { from: from.toISOString(), to: to.toISOString(), minutes };
  }

  async prometheusStatus(): Promise<PrometheusStatus> {
    const url = this.deps.config.prometheusUrl;
    if (!url) return { configured: false, reachable: false, apiTargetUp: null, error: null };
    try {
      const query = encodeURIComponent('up{job="fridge-chef-api"}');
      const response = await this.fetchImpl(`${url}/api/v1/query?query=${query}`, {
        signal: AbortSignal.timeout(this.deps.config.prometheusTimeoutMs),
      });
      if (!response.ok) {
        return {
          configured: true,
          reachable: false,
          apiTargetUp: null,
          error: `Prometheus HTTP ${response.status}`,
        };
      }
      const payload = (await response.json()) as {
        status?: string;
        data?: { result?: Array<{ value?: [number, string] }> };
      };
      const value = payload.data?.result?.[0]?.value?.[1];
      return {
        configured: true,
        reachable: payload.status === 'success',
        apiTargetUp: value === undefined ? null : value === '1',
        error: payload.status === 'success' ? null : 'Prometheus query failed',
      };
    } catch (error) {
      return {
        configured: true,
        reachable: false,
        apiTargetUp: null,
        error: error instanceof Error ? error.message : 'Prometheus unreachable',
      };
    }
  }

  private aggregateRows(rows: LlmRequestRow[]) {
    const total = rows.length;
    const success = rows.filter((row) => row.status === 'success').length;
    const errors = total - success;
    const errorRate = total > 0 ? errors / total : 0;
    const retries = rows.filter((row) => row.attempt > 1).length;
    let promptTokens = 0;
    let completionTokens = 0;
    let costUsd = 0;
    for (const row of rows) {
      promptTokens += row.promptTokens;
      completionTokens += row.completionTokens;
      costUsd += row.costUsd;
    }
    const latency = summarizeLatency(rows.map((row) => row.durationMs));
    const errorsByType = new Map<string, number>();
    for (const row of rows) {
      if (row.status !== 'error') continue;
      const key = row.errorType ?? 'unknown';
      errorsByType.set(key, (errorsByType.get(key) ?? 0) + 1);
    }
    const ops = new Map<
      string,
      { operation: string; requests: number; errors: number; retries: number; costUsd: number; tokens: number; durations: number[] }
    >();
    const models = new Map<string, { model: string; requests: number; errors: number; costUsd: number; tokens: number }>();
    for (const row of rows) {
      const op = ops.get(row.operation) ?? {
        operation: row.operation,
        requests: 0,
        errors: 0,
        retries: 0,
        costUsd: 0,
        tokens: 0,
        durations: [],
      };
      op.requests += 1;
      if (row.status === 'error') op.errors += 1;
      if (row.attempt > 1) op.retries += 1;
      op.costUsd += row.costUsd;
      op.tokens += row.promptTokens + row.completionTokens;
      op.durations.push(row.durationMs);
      ops.set(row.operation, op);

      const modelKey = row.model ?? 'unknown';
      const model = models.get(modelKey) ?? { model: modelKey, requests: 0, errors: 0, costUsd: 0, tokens: 0 };
      model.requests += 1;
      if (row.status === 'error') model.errors += 1;
      model.costUsd += row.costUsd;
      model.tokens += row.promptTokens + row.completionTokens;
      models.set(modelKey, model);
    }
    return {
      requests: { total, success, errors, errorRate: round(errorRate, 4), retries },
      tokens: {
        prompt: promptTokens,
        completion: completionTokens,
        total: promptTokens + completionTokens,
      },
      cost: { totalUsd: round(costUsd, 8), avgPerRequestUsd: total > 0 ? round(costUsd / total, 8) : 0 },
      latency,
      errorsByType: Object.fromEntries([...errorsByType.entries()].sort((a, b) => b[1] - a[1])),
      byOperation: [...ops.values()]
        .map((op) => ({
          operation: op.operation,
          requests: op.requests,
          errors: op.errors,
          retries: op.retries,
          tokens: op.tokens,
          costUsd: round(op.costUsd, 8),
          avgLatencyMs: summarizeLatency(op.durations).avgMs,
          p95LatencyMs: summarizeLatency(op.durations).p95Ms,
        }))
        .sort((a, b) => b.requests - a.requests),
      byModel: [...models.values()]
        .map((model) => ({ ...model, costUsd: round(model.costUsd, 8) }))
        .sort((a, b) => b.requests - a.requests),
      recentErrors: rows
        .filter((row) => row.status === 'error')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 5)
        .map(serializeRequest),
    };
  }

  async summary(minutes: number) {
    const period = this.period(minutes);
    const rows = this.deps.store.listLlmRequestsInRange(period.from, period.to);
    const aggregated = this.aggregateRows(rows);

    const topExpensive = [...rows]
      .sort((a, b) => b.costUsd - a.costUsd || b.durationMs - a.durationMs)
      .slice(0, 5)
      .map(serializeRequest);
    const topSlowest = [...rows]
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 5)
      .map(serializeRequest);

    const toolCalls = this.deps.store.listToolCallsInRange(period.from, period.to);
    const toolMap = new Map<string, { tool: string; calls: number; errors: number }>();
    for (const call of toolCalls) {
      const entry = toolMap.get(call.tool) ?? { tool: call.tool, calls: 0, errors: 0 };
      entry.calls += 1;
      if (call.status === 'error') entry.errors += 1;
      toolMap.set(call.tool, entry);
    }
    const tools = [...toolMap.values()].sort((a, b) => b.calls - a.calls);

    const apiErrors = this.deps.store.listApiErrorsInRange(period.from, period.to);
    const apiErrorsByCode = new Map<string, number>();
    for (const error of apiErrors) {
      apiErrorsByCode.set(error.code, (apiErrorsByCode.get(error.code) ?? 0) + 1);
    }

    const day = period.to.slice(0, 10);
    const dayStart = `${day}T00:00:00.000Z`;
    const todayRows = this.deps.store.listLlmRequestsInRange(dayStart, period.to);
    const dailyCostUsd = todayRows.reduce((sum, row) => sum + row.costUsd, 0);
    const dailyCalls = this.deps.store.getDailyAiCalls(day);
    const callLimit = this.deps.aiDailyLimit;
    const costBudget = this.deps.config.dailyBudgetUsd;
    const budget = {
      day,
      calls: dailyCalls,
      callLimit,
      callsUtilization: callLimit > 0 ? round(dailyCalls / callLimit, 4) : 0,
      callsExceeded: callLimit > 0 && dailyCalls >= callLimit,
      costUsd: round(dailyCostUsd, 8),
      dailyBudgetUsd: costBudget,
      costUtilization: costBudget > 0 ? round(dailyCostUsd / costBudget, 4) : 0,
      costExceeded: costBudget > 0 && dailyCostUsd >= costBudget,
    };

    const cacheEvents = this.deps.store.listCacheEventsInRange(period.from, period.to);
    const cacheByKind = new Map<string, { kind: string; hits: number; misses: number; coalesced: number }>();
    let cacheHits = 0;
    let cacheMisses = 0;
    let cacheCoalesced = 0;
    for (const event of cacheEvents) {
      const entry = cacheByKind.get(event.kind) ?? { kind: event.kind, hits: 0, misses: 0, coalesced: 0 };
      if (event.result === 'hit') {
        entry.hits += 1;
        cacheHits += 1;
      } else if (event.result === 'miss') {
        entry.misses += 1;
        cacheMisses += 1;
      } else if (event.result === 'coalesced') {
        entry.coalesced += 1;
        cacheCoalesced += 1;
      }
      cacheByKind.set(event.kind, entry);
    }
    const cacheServed = cacheHits + cacheCoalesced;
    const cacheTotal = cacheServed + cacheMisses;
    const cache = {
      hits: cacheHits,
      misses: cacheMisses,
      coalesced: cacheCoalesced,
      servedWithoutLlm: cacheServed,
      hitRate: cacheTotal > 0 ? round(cacheServed / cacheTotal, 4) : 0,
      byKind: [...cacheByKind.values()].sort((a, b) => a.kind.localeCompare(b.kind)),
    };

    const prometheus = await this.prometheusStatus();

    return {
      period,
      service: {
        status: 'ok',
        version: this.deps.appVersion,
        generatedAt: period.to,
      },
      ...aggregated,
      topExpensive,
      topSlowest,
      tools: {
        totalCalls: toolCalls.length,
        items: tools,
      },
      apiErrors: {
        total: apiErrors.length,
        serverErrors: apiErrors.filter((error) => error.status >= 500).length,
        byCode: Object.fromEntries([...apiErrorsByCode.entries()].sort((a, b) => b[1] - a[1])),
        recent: apiErrors
          .slice(-5)
          .reverse()
          .map((error) => ({
            createdAt: error.createdAt,
            requestId: error.requestId,
            method: error.method,
            route: error.route,
            status: error.status,
            code: error.code,
            message: error.message,
          })),
      },
      budget,
      cache,
      pricing: {
        currency: 'USD',
        inputPricePerMillionUsd: this.deps.config.inputPricePerMillionUsd,
        outputPricePerMillionUsd: this.deps.config.outputPricePerMillionUsd,
        cheapModel: this.deps.config.cheapModel,
        cheapOperations: this.deps.config.cheapOperations,
        cheapInputPricePerMillionUsd: this.deps.config.cheapInputPricePerMillionUsd,
        cheapOutputPricePerMillionUsd: this.deps.config.cheapOutputPricePerMillionUsd,
      },
      prometheus,
      source: prometheus.reachable ? 'sqlite+prometheus' : 'sqlite',
    };
  }

  async alerts(options: { minutes?: number } = {}) {
    const windowMinutes = options.minutes ?? this.deps.config.alertWindowMinutes;
    const summary = await this.summary(windowMinutes);
    const config = this.deps.config;
    const alerts: AlertItem[] = [];

    const errorTop = Object.entries(summary.errorsByType)
      .slice(0, 3)
      .map(([type, count]) => `${type}: ${count}`)
      .join(', ');
    const errorFiring =
      summary.requests.total > 0 &&
      summary.requests.total >= config.minRequestsForErrorAlert &&
      summary.requests.errorRate >= config.errorRateThreshold;
    alerts.push({
      name: 'llm_error_rate',
      severity: 'critical',
      firing: errorFiring,
      value: summary.requests.errorRate,
      threshold: config.errorRateThreshold,
      message: errorFiring
        ? `Доля ошибок LLM ${(summary.requests.errorRate * 100).toFixed(1)}% (${summary.requests.errors}/${summary.requests.total}) за ${windowMinutes} мин при пороге ${(config.errorRateThreshold * 100).toFixed(0)}%${errorTop ? `; типы ошибок: ${errorTop}` : ''}`
        : `Доля ошибок LLM ${(summary.requests.errorRate * 100).toFixed(1)}% (${summary.requests.errors}/${summary.requests.total}) в пределах порога`,
    });

    const latencyFiring =
      summary.requests.total >= config.minRequestsForErrorAlert &&
      summary.latency.p95Ms >= config.p95LatencyThresholdMs;
    alerts.push({
      name: 'llm_latency_p95',
      severity: 'warning',
      firing: latencyFiring,
      value: summary.latency.p95Ms,
      threshold: config.p95LatencyThresholdMs,
      message: latencyFiring
        ? `p95 задержки LLM ${summary.latency.p95Ms} мс за ${windowMinutes} мин при пороге ${config.p95LatencyThresholdMs} мс (max ${summary.latency.maxMs} мс)`
        : `p95 задержки LLM ${summary.latency.p95Ms} мс в пределах порога`,
    });

    const costFiring = config.dailyBudgetUsd > 0 && summary.budget.costUsd >= config.dailyBudgetUsd;
    alerts.push({
      name: 'daily_cost_budget',
      severity: 'critical',
      firing: costFiring,
      value: summary.budget.costUsd,
      threshold: config.dailyBudgetUsd,
      message: costFiring
        ? `Дневной расход на LLM $${summary.budget.costUsd.toFixed(4)} достиг/превысил бюджет $${config.dailyBudgetUsd.toFixed(2)} (${summary.budget.day})`
        : `Дневной расход на LLM $${summary.budget.costUsd.toFixed(4)} из бюджета $${config.dailyBudgetUsd.toFixed(2)}`,
    });

    const callsFiring =
      summary.budget.callLimit > 0 && summary.budget.calls >= summary.budget.callLimit;
    alerts.push({
      name: 'daily_call_limit',
      severity: 'critical',
      firing: callsFiring,
      value: summary.budget.calls,
      threshold: summary.budget.callLimit,
      message: callsFiring
        ? `Дневной лимит обращений к LLM исчерпан: ${summary.budget.calls}/${summary.budget.callLimit} (${summary.budget.day})`
        : `Обращений к LLM за день: ${summary.budget.calls}/${summary.budget.callLimit || 'без лимита'}`,
    });

    const serverErrorsFiring = summary.apiErrors.serverErrors > 0;
    alerts.push({
      name: 'api_5xx_errors',
      severity: 'critical',
      firing: serverErrorsFiring,
      value: summary.apiErrors.serverErrors,
      threshold: 1,
      message: serverErrorsFiring
        ? `HTTP 5xx за ${windowMinutes} мин: ${summary.apiErrors.serverErrors} (${Object.entries(summary.apiErrors.byCode)
            .map(([code, count]) => `${code}:${count}`)
            .join(', ')})`
        : `HTTP 5xx за ${windowMinutes} мин нет`,
    });

    return {
      evaluatedAt: summary.period.to,
      windowMinutes,
      firing: alerts.filter((alert) => alert.firing),
      alerts,
      summary: {
        requests: summary.requests,
        costUsd: summary.cost.totalUsd,
        p95Ms: summary.latency.p95Ms,
        errorsByType: summary.errorsByType,
        budget: summary.budget,
      },
    };
  }

  requests(options: {
    minutes: number;
    limit?: number;
    sort?: 'recent' | 'cost' | 'duration';
    status?: string;
    operation?: string;
  }) {
    const period = this.period(options.minutes);
    const rows = this.deps.store.listLlmRequests({
      fromIso: period.from,
      toIso: period.to,
      limit: options.limit ?? 20,
      sort: options.sort ?? 'recent',
      status: options.status,
      operation: options.operation,
    });
    return {
      period,
      count: rows.length,
      items: rows.map(serializeRequest),
    };
  }

  tools(minutes: number) {
    const period = this.period(minutes);
    const calls = this.deps.store.listToolCallsInRange(period.from, period.to);
    const map = new Map<string, { tool: string; calls: number; errors: number }>();
    for (const call of calls) {
      const entry = map.get(call.tool) ?? { tool: call.tool, calls: 0, errors: 0 };
      entry.calls += 1;
      if (call.status === 'error') entry.errors += 1;
      map.set(call.tool, entry);
    }
    return {
      period,
      totalCalls: calls.length,
      items: [...map.values()].sort((a, b) => b.calls - a.calls),
    };
  }

  latestReport() {
    const dir = this.deps.config.reportsDir;
    const readJson = (name: string): unknown | null => {
      const path = join(dir, name);
      if (!existsSync(path)) return null;
      try {
        return JSON.parse(readFileSync(path, 'utf8')) as unknown;
      } catch {
        return null;
      }
    };
    const summary = readJson('latest-summary.json');
    const alert = readJson('latest-alert.json');
    return {
      reportsDirConfigured: Boolean(dir),
      available: Boolean(summary || alert),
      summary,
      alert,
    };
  }

  recordToolCalls(
    requestId: string,
    calls: Array<{ name: string; status: string }>,
    createdAt: string = this.now().toISOString(),
  ): void {
    for (const call of calls) {
      this.deps.metrics.observeToolCall(call.name, call.status);
      try {
        this.deps.store.saveToolCall({
          createdAt,
          requestId,
          tool: call.name,
          status: call.status,
        });
      } catch {
        // ignore
      }
    }
  }

  recordApiError(input: Omit<ApiErrorRecord, 'createdAt'> & { createdAt?: string }): void {
    const createdAt = input.createdAt ?? this.now().toISOString();
    this.deps.metrics.observeApiError(input.code, input.status);
    try {
      this.deps.store.saveApiError({
        createdAt,
        requestId: input.requestId,
        method: input.method,
        route: input.route,
        status: input.status,
        code: input.code,
        message: input.message,
      });
    } catch {
      // ignore
    }
  }

  syncGauges(): void {
    const now = this.now();
    const day = now.toISOString().slice(0, 10);
    const dayStart = `${day}T00:00:00.000Z`;
    const rows = this.deps.store.listLlmRequestsInRange(dayStart, now.toISOString());
    const cost = rows.reduce((sum, row) => sum + row.costUsd, 0);
    this.deps.metrics.setDailyBudget(
      this.deps.store.getDailyAiCalls(day),
      this.deps.aiDailyLimit,
      round(cost, 8),
    );
    this.deps.metrics.setServiceInfo(this.deps.appVersion);
  }
}
