import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface MonitoringConfig {
  /** Внутренний URL Prometheus HTTP API (пусто — мониторинг работает только по данным SQLite). */
  prometheusUrl: string;
  prometheusTimeoutMs: number;
  /** Каталог, куда агент-наблюдатель складывает готовые отчёты (читается API). */
  reportsDir: string;
  /** Цена за 1M входных/выходных токенов модели, USD (настраивается под тариф). */
  inputPricePerMillionUsd: number;
  outputPricePerMillionUsd: number;
  /** Дневной бюджет расходов на модель, USD. */
  dailyBudgetUsd: number;
  /** Порог доли ошибок LLM за окно алерта (0..1). */
  errorRateThreshold: number;
  /** Минимум запросов в окне, чтобы не шуметь на единичной ошибке. */
  minRequestsForErrorAlert: number;
  /** Порог p95 задержки LLM за окно, мс. */
  p95LatencyThresholdMs: number;
  /** Окно оценки алертов, минут. */
  alertWindowMinutes: number;
  /** Токен для управляемой инъекции сбоя (пусто — эндпоинт выключен). */
  faultInjectionToken: string;
}

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  catalogDir: string;
  appVersion: string;
  logLevel: string;
  deepseek: {
    apiKey: string;
    baseUrl: string;
    model: string;
    timeoutMs: number;
  };
  /** Лимит AI-эндпоинтов на IP (POST /recipes = 1, POST /recipes/query = 2 единицы). */
  aiRateLimit: {
    max: number;
    windowMs: number;
  };
  /** Общий лимит запросов к API на IP (кроме /health) — защита от простого перебора. */
  apiRateLimit: {
    max: number;
    windowMs: number;
  };
  /** Глобальный дневной лимит обращений к LLM (0 — без лимита). */
  aiDailyLimit: number;
  /** Настройки мониторинга; в тестах можно не задавать — подставятся значения по умолчанию. */
  monitoring?: Partial<MonitoringConfig>;
}

export const DEFAULT_MONITORING_CONFIG: Omit<MonitoringConfig, 'reportsDir'> = {
  prometheusUrl: '',
  prometheusTimeoutMs: 3000,
  inputPricePerMillionUsd: 0.27,
  outputPricePerMillionUsd: 1.1,
  dailyBudgetUsd: 5,
  errorRateThreshold: 0.2,
  minRequestsForErrorAlert: 3,
  p95LatencyThresholdMs: 10_000,
  alertWindowMinutes: 5,
  faultInjectionToken: '',
};

export function resolveMonitoringConfig(
  config: AppConfig,
  env: NodeJS.ProcessEnv = process.env,
): MonitoringConfig {
  const partial = config.monitoring ?? {};
  const priceInput = parseNonNegativeNumber(env.LLM_PRICE_INPUT_PER_1M_USD, undefined);
  const priceOutput = parseNonNegativeNumber(env.LLM_PRICE_OUTPUT_PER_1M_USD, undefined);
  return {
    prometheusUrl: (partial.prometheusUrl ?? env.PROMETHEUS_URL ?? DEFAULT_MONITORING_CONFIG.prometheusUrl)
      .trim()
      .replace(/\/+$/, ''),
    prometheusTimeoutMs: partial.prometheusTimeoutMs ?? DEFAULT_MONITORING_CONFIG.prometheusTimeoutMs,
    reportsDir: partial.reportsDir ?? env.MONITORING_REPORTS_DIR ?? resolve(config.dataDir, 'reports'),
    inputPricePerMillionUsd:
      partial.inputPricePerMillionUsd ?? priceInput ?? DEFAULT_MONITORING_CONFIG.inputPricePerMillionUsd,
    outputPricePerMillionUsd:
      partial.outputPricePerMillionUsd ?? priceOutput ?? DEFAULT_MONITORING_CONFIG.outputPricePerMillionUsd,
    dailyBudgetUsd: partial.dailyBudgetUsd ?? DEFAULT_MONITORING_CONFIG.dailyBudgetUsd,
    errorRateThreshold: partial.errorRateThreshold ?? DEFAULT_MONITORING_CONFIG.errorRateThreshold,
    minRequestsForErrorAlert:
      partial.minRequestsForErrorAlert ?? DEFAULT_MONITORING_CONFIG.minRequestsForErrorAlert,
    p95LatencyThresholdMs:
      partial.p95LatencyThresholdMs ?? DEFAULT_MONITORING_CONFIG.p95LatencyThresholdMs,
    alertWindowMinutes: partial.alertWindowMinutes ?? DEFAULT_MONITORING_CONFIG.alertWindowMinutes,
    faultInjectionToken: partial.faultInjectionToken ?? env.FAULT_INJECTION_TOKEN?.trim() ?? '',
  };
}

/** Простой загрузчик .env: существующие переменные окружения не перетирает. */
export function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    let trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('export ')) trimmed = trimmed.slice(7).trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseNonNegativeNumber(value: string | undefined, fallback: number | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function pickExistingDir(explicit: string | undefined, candidates: string[], fallback: string): string {
  if (explicit) return resolve(explicit);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return resolve(candidate);
  }
  return resolve(fallback);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): AppConfig {
  const inApiWorkspace = /[\\/]apps[\\/]api$/.test(cwd);
  const catalogDir = pickExistingDir(
    env.CATALOG_DIR,
    [resolve(cwd, 'catalog'), resolve(cwd, '../../catalog'), resolve(cwd, '../catalog')],
    inApiWorkspace ? resolve(cwd, '../../catalog') : resolve(cwd, 'catalog'),
  );
  const dataDir = env.DATA_DIR
    ? resolve(cwd, env.DATA_DIR)
    : inApiWorkspace
      ? resolve(cwd, '../../data')
      : resolve(cwd, 'data');

  return {
    host: env.HOST?.trim() || '0.0.0.0',
    port: parsePositiveInt(env.PORT, 8080),
    dataDir,
    catalogDir,
    appVersion: env.APP_VERSION?.trim() || 'dev',
    logLevel: env.LOG_LEVEL?.trim() || 'info',
    deepseek: {
      apiKey: (env.DEEPSEEK_API_KEY ?? '').trim(),
      baseUrl: (env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(/\/+$/, ''),
      model: env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat',
      timeoutMs: parsePositiveInt(env.AI_TIMEOUT_MS, 60_000),
    },
    aiRateLimit: {
      max: parsePositiveInt(env.AI_RATE_LIMIT_MAX ?? env.RATE_LIMIT_MAX, 12),
      windowMs: parsePositiveInt(env.AI_RATE_LIMIT_WINDOW_MS ?? env.RATE_LIMIT_WINDOW_MS, 10 * 60_000),
    },
    apiRateLimit: {
      max: parsePositiveInt(env.API_RATE_LIMIT_MAX, 300),
      windowMs: parsePositiveInt(env.API_RATE_LIMIT_WINDOW_MS, 60_000),
    },
    aiDailyLimit: parseNonNegativeInt(env.AI_DAILY_LIMIT, 300),
    monitoring: {
      prometheusUrl: env.PROMETHEUS_URL?.trim() || DEFAULT_MONITORING_CONFIG.prometheusUrl,
      prometheusTimeoutMs: parsePositiveInt(env.PROMETHEUS_TIMEOUT_MS, DEFAULT_MONITORING_CONFIG.prometheusTimeoutMs),
      reportsDir: env.MONITORING_REPORTS_DIR?.trim() || resolve(dataDir, 'reports'),
      inputPricePerMillionUsd:
        parseNonNegativeNumber(env.LLM_PRICE_INPUT_PER_1M_USD, undefined) ??
        DEFAULT_MONITORING_CONFIG.inputPricePerMillionUsd,
      outputPricePerMillionUsd:
        parseNonNegativeNumber(env.LLM_PRICE_OUTPUT_PER_1M_USD, undefined) ??
        DEFAULT_MONITORING_CONFIG.outputPricePerMillionUsd,
      dailyBudgetUsd:
        parseNonNegativeNumber(env.DAILY_BUDGET_USD, undefined) ??
        DEFAULT_MONITORING_CONFIG.dailyBudgetUsd,
      errorRateThreshold:
        parseNonNegativeNumber(env.ALERT_ERROR_RATE_THRESHOLD, undefined) ??
        DEFAULT_MONITORING_CONFIG.errorRateThreshold,
      minRequestsForErrorAlert:
        parseNonNegativeNumber(env.ALERT_MIN_REQUESTS, undefined) ??
        DEFAULT_MONITORING_CONFIG.minRequestsForErrorAlert,
      p95LatencyThresholdMs:
        parseNonNegativeNumber(env.ALERT_P95_LATENCY_MS, undefined) ??
        DEFAULT_MONITORING_CONFIG.p95LatencyThresholdMs,
      alertWindowMinutes:
        parsePositiveInt(env.ALERT_WINDOW_MINUTES, DEFAULT_MONITORING_CONFIG.alertWindowMinutes),
      faultInjectionToken: env.FAULT_INJECTION_TOKEN?.trim() ?? '',
    },
  };
}
