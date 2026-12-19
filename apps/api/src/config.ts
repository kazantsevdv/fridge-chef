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
  /** Дешёвая модель для простых операций и её тариф (USD за 1M токенов). */
  cheapModel: string;
  cheapOperations: string[];
  cheapInputPricePerMillionUsd: number;
  cheapOutputPricePerMillionUsd: number;
  /** Дневной бюджет расходов на модель, USD (0 — не ограничивать). */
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
    /** Более дешёвая модель для простых операций (пусто — не переключать). */
    cheapModel?: string;
    /** Операции, которые идут на дешёвую модель (по умолчанию select, parse_query). */
    cheapOperations?: string[];
    timeoutMs: number;
    /** Количество повторных попыток при таймауте/сетевой ошибке/5xx (0 — без повторов). */
    maxRetries?: number;
    retryBackoffMs?: number;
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
  /** Лимит попыток регистрации/входа на IP (по умолчанию AUTH_LIMITS). */
  authRateLimit?: {
    max: number;
    windowMs: number;
  };
  /** SMTP для писем восстановления пароля (если host пуст — почта не настроена). */
  smtp?: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  };
  /** Восстановление пароля: демо-режим без SMTP, срок жизни кода и число попыток. */
  authReset?: {
    demoMode: boolean;
    ttlMinutes: number;
    maxAttempts: number;
  };
  /** Глобальный дневной лимит обращений к LLM (0 — без лимита). */
  aiDailyLimit: number;
  /** Кэш повторяющихся ответов (по умолчанию включён). */
  cache?: {
    enabled: boolean;
    ttlMs: number;
  };
  /** Очередь обращений к модели при одновременных запросах. */
  queue?: {
    maxConcurrent: number;
    maxQueue: number;
    waitTimeoutMs: number;
  };
  /** Настройки мониторинга; в тестах можно не задавать — подставятся значения по умолчанию. */
  monitoring?: Partial<MonitoringConfig>;
}

export const DEFAULT_MONITORING_CONFIG: Omit<MonitoringConfig, 'reportsDir'> = {
  prometheusUrl: '',
  prometheusTimeoutMs: 3000,
  inputPricePerMillionUsd: 0.27,
  outputPricePerMillionUsd: 1.1,
  cheapModel: 'deepseek-flash',
  cheapOperations: ['select', 'parse_query'],
  cheapInputPricePerMillionUsd: 0.27,
  cheapOutputPricePerMillionUsd: 1.1,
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
  const cheapPriceInput = parseNonNegativeNumber(env.LLM_CHEAP_PRICE_INPUT_PER_1M_USD, undefined);
  const cheapPriceOutput = parseNonNegativeNumber(env.LLM_CHEAP_PRICE_OUTPUT_PER_1M_USD, undefined);
  const envCheapOperations = env.DEEPSEEK_CHEAP_OPERATIONS?.trim();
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
    cheapModel:
      partial.cheapModel ??
      env.DEEPSEEK_CHEAP_MODEL?.trim() ??
      DEFAULT_MONITORING_CONFIG.cheapModel,
    cheapOperations: partial.cheapOperations ??
      (envCheapOperations
        ? envCheapOperations.split(',').map((item) => item.trim()).filter(Boolean)
        : DEFAULT_MONITORING_CONFIG.cheapOperations),
    cheapInputPricePerMillionUsd:
      partial.cheapInputPricePerMillionUsd ??
      cheapPriceInput ??
      DEFAULT_MONITORING_CONFIG.cheapInputPricePerMillionUsd,
    cheapOutputPricePerMillionUsd:
      partial.cheapOutputPricePerMillionUsd ??
      cheapPriceOutput ??
      DEFAULT_MONITORING_CONFIG.cheapOutputPricePerMillionUsd,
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

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseList(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const items = value.split(',').map((item) => item.trim()).filter(Boolean);
  return items.length > 0 ? items : undefined;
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
      cheapModel: env.DEEPSEEK_CHEAP_MODEL?.trim() || 'deepseek-flash',
      cheapOperations: parseList(env.DEEPSEEK_CHEAP_OPERATIONS) ?? ['select', 'parse_query'],
      timeoutMs: parsePositiveInt(env.AI_TIMEOUT_MS, 20_000),
      maxRetries: parseNonNegativeInt(env.AI_MAX_RETRIES, 2),
      retryBackoffMs: parseNonNegativeInt(env.AI_RETRY_BACKOFF_MS, 300),
    },
    aiRateLimit: {
      max: parsePositiveInt(env.AI_RATE_LIMIT_MAX ?? env.RATE_LIMIT_MAX, 12),
      windowMs: parsePositiveInt(env.AI_RATE_LIMIT_WINDOW_MS ?? env.RATE_LIMIT_WINDOW_MS, 10 * 60_000),
    },
    apiRateLimit: {
      max: parsePositiveInt(env.API_RATE_LIMIT_MAX, 300),
      windowMs: parsePositiveInt(env.API_RATE_LIMIT_WINDOW_MS, 60_000),
    },
    authRateLimit: {
      max: parsePositiveInt(env.AUTH_RATE_LIMIT_MAX, 30),
      windowMs: parsePositiveInt(env.AUTH_RATE_LIMIT_WINDOW_MS, 10 * 60_000),
    },
    smtp: (() => {
      const host = env.SMTP_HOST?.trim() ?? '';
      if (!host) return undefined;
      const port = parsePositiveInt(env.SMTP_PORT, 587);
      return {
        host,
        port,
        secure: parseBool(env.SMTP_SECURE, port === 465),
        user: env.SMTP_USER?.trim() ?? '',
        pass: env.SMTP_PASS ?? '',
        from: env.SMTP_FROM?.trim() || env.SMTP_USER?.trim() || 'no-reply@fridge-chef.local',
      };
    })(),
    authReset: {
      demoMode: parseBool(env.AUTH_RESET_DEMO_MODE, true),
      ttlMinutes: parsePositiveInt(env.AUTH_RESET_TTL_MINUTES, 15),
      maxAttempts: parsePositiveInt(env.AUTH_RESET_MAX_ATTEMPTS, 5),
    },
    aiDailyLimit: parseNonNegativeInt(env.AI_DAILY_LIMIT, 300),
    cache: {
      enabled: parseBool(env.AI_CACHE_ENABLED, true),
      ttlMs: parsePositiveInt(env.AI_CACHE_TTL_MS, 24 * 60 * 60_000),
    },
    queue: {
      maxConcurrent: parsePositiveInt(env.AI_MAX_CONCURRENCY, 4),
      maxQueue: parseNonNegativeInt(env.AI_QUEUE_MAX, 100),
      waitTimeoutMs: parsePositiveInt(env.AI_QUEUE_TIMEOUT_MS, 15_000),
    },
    monitoring: {
      cheapModel: env.DEEPSEEK_CHEAP_MODEL?.trim() || DEFAULT_MONITORING_CONFIG.cheapModel,
      cheapOperations: parseList(env.DEEPSEEK_CHEAP_OPERATIONS) ?? [...DEFAULT_MONITORING_CONFIG.cheapOperations],
      cheapInputPricePerMillionUsd:
        parseNonNegativeNumber(env.LLM_CHEAP_PRICE_INPUT_PER_1M_USD, undefined) ??
        DEFAULT_MONITORING_CONFIG.cheapInputPricePerMillionUsd,
      cheapOutputPricePerMillionUsd:
        parseNonNegativeNumber(env.LLM_CHEAP_PRICE_OUTPUT_PER_1M_USD, undefined) ??
        DEFAULT_MONITORING_CONFIG.cheapOutputPricePerMillionUsd,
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
