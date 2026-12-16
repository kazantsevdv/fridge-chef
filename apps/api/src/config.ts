import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
  };
}
