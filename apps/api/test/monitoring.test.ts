import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CatalogFileSchema,
  IngredientDictionarySchema,
  type CatalogFile,
  type IngredientDictionary,
} from '@fridge-chef/contracts';
import { buildApp } from '../src/app.js';
import { Catalog } from '../src/catalog.js';
import type { AppConfig } from '../src/config.js';
import { RecipeStore } from '../src/db.js';
import {
  LlmUnavailableError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
  type LlmToolCall,
} from '../src/ai/provider.js';

const GENERATED_AT = '2026-12-14T00:00:00.000Z';

function makeCatalog(): Catalog {
  const file: CatalogFile = CatalogFileSchema.parse({
    version: 'test-monitoring',
    generatedAt: GENERATED_AT,
    license: 'CC BY-SA 4.0',
    sourceNote: 'тест',
    recipes: [
      {
        id: 'wb-omelet',
        title: 'Омлет с помидорами и сыром',
        description: 'Быстрый завтрак.',
        category: 'Завтраки',
        cuisines: ['русская'],
        timeMinutes: 15,
        servings: 2,
        ingredients: [
          { id: 'egg', name: 'Яйцо', amount: 4, unit: 'шт.', note: null, amountText: '4 шт.', pantry: false },
          { id: 'tomato', name: 'Помидоры', amount: 2, unit: 'шт.', note: null, amountText: '2 шт.', pantry: false },
          { id: 'cheese', name: 'Сыр', amount: 80, unit: 'г', note: null, amountText: '80 г', pantry: false },
          { id: 'salt', name: 'Соль', amount: null, unit: null, note: 'по вкусу', amountText: 'по вкусу', pantry: true },
        ],
        steps: ['Взбейте яйца.', 'Обжарьте.'],
        kbjuPerServing: null,
        tip: null,
        tags: ['завтрак'],
        source: {
          name: 'Викиучебник',
          url: 'https://ru.wikibooks.org/wiki/Рецепт:Омлет',
          revision: 101,
          license: 'CC BY-SA 4.0',
        },
      },
    ],
  });
  const dictionary: IngredientDictionary = IngredientDictionarySchema.parse({
    version: 'test',
    generatedAt: GENERATED_AT,
    ingredients: [
      { id: 'egg', name: 'Яйцо', aliases: ['яйца'], pantry: false, category: 'Яйца' },
      { id: 'tomato', name: 'Помидоры', aliases: ['помидор'], pantry: false, category: 'Овощи' },
      { id: 'cheese', name: 'Сыр', aliases: [], pantry: false, category: 'Молочные продукты' },
      { id: 'salt', name: 'Соль', aliases: [], pantry: true, category: 'Базовые продукты' },
    ],
  });
  return new Catalog(file, dictionary);
}

type JsonStep = { data?: unknown; error?: Error; usage?: { promptTokens: number; completionTokens: number } | null };

class ScriptedJsonProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly calls: Array<{ meta?: LlmCallOptions['meta'] }> = [];

  constructor(private readonly script: JsonStep[] = []) {}

  async completeJson(_request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    this.calls.push({ meta: options?.meta });
    const step = this.script.shift() ?? { error: new Error('script exhausted') };
    if (step.error) throw step.error;
    return {
      data: step.data,
      model: 'deepseek-chat',
      usage: step.usage ?? null,
    };
  }

  async completeChat(): Promise<LlmChatResponse> {
    throw new Error('completeChat не ожидается');
  }
}

class ScriptedChatProvider implements LlmProvider {
  readonly name = 'scripted';
  constructor(private readonly script: Array<{ content?: string; toolCalls?: LlmToolCall[]; usage?: { promptTokens: number; completionTokens: number } }>) {}

  async completeJson(): Promise<LlmJsonResponse> {
    throw new Error('completeJson не ожидается');
  }

  async completeChat(_request: LlmChatRequest): Promise<LlmChatResponse> {
    const step = this.script.shift();
    if (!step) throw new Error('chat script exhausted');
    return {
      content: step.content ?? null,
      toolCalls: step.toolCalls ?? [],
      model: 'deepseek-chat',
      usage: step.usage ?? { promptTokens: 200, completionTokens: 50 },
    };
  }
}

function setup(provider: LlmProvider, overrides: Partial<NonNullable<AppConfig['monitoring']>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-monitoring-test-'));
  const store = new RecipeStore(dir);
  const config: AppConfig = {
    host: '127.0.0.1',
    port: 0,
    dataDir: dir,
    catalogDir: dir,
    appVersion: 'test-mon',
    logLevel: 'silent',
    deepseek: { apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', timeoutMs: 1000 },
    aiRateLimit: { max: 1000, windowMs: 60_000 },
    apiRateLimit: { max: 1000, windowMs: 60_000 },
    aiDailyLimit: 300,
    monitoring: {
      prometheusUrl: '',
      reportsDir: join(dir, 'reports'),
      inputPricePerMillionUsd: 0.27,
      outputPricePerMillionUsd: 1.1,
      dailyBudgetUsd: 5,
      errorRateThreshold: 0.2,
      minRequestsForErrorAlert: 1,
      p95LatencyThresholdMs: 10_000,
      alertWindowMinutes: 5,
      faultInjectionToken: 'test-fault-token',
      ...overrides,
    },
  };
  const app = buildApp({ config, catalog: makeCatalog(), store, provider });
  return {
    app,
    dir,
    close: async () => {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const validRequest = {
  ingredients: ['яйца', 'помидоры', 'сыр'],
  timeMinutes: 30,
  servings: 2,
};

test('метрики и сводка по успешному запросу: токены, стоимость, время, /metrics', async () => {
  const provider = new ScriptedJsonProvider([
    {
      data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' },
      usage: { promptTokens: 1000, completionTokens: 500 },
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'web' },
      payload: validRequest,
    });
    assert.equal(response.statusCode, 201);
    assert.deepEqual(provider.calls[0]!.meta, {
      operation: 'select',
      requestId: response.headers['x-request-id'],
      client: 'web',
      attempt: 1,
    });

    const metrics = await ctx.app.inject({ method: 'GET', url: '/metrics' });
    assert.equal(metrics.statusCode, 200);
    assert.match(String(metrics.headers['content-type']), /text\/plain/);
    assert.match(metrics.body, /fridge_llm_requests_total\{[^}]*operation="select"[^}]*status="success"/);
    assert.match(metrics.body, /fridge_llm_tokens_total\{[^}]*type="prompt"[^}]*\} 1000/);
    assert.match(metrics.body, /fridge_llm_cost_usd_total\{[^}]*operation="select"[^}]*\} 0\.00082/);
    assert.match(metrics.body, /fridge_llm_request_duration_seconds_bucket/);
    assert.match(metrics.body, /fridge_api_requests_total\{[^}]*route="\/api\/v1\/recipes"[^}]*status="201"/);

    const summaryRes = await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' });
    assert.equal(summaryRes.statusCode, 200);
    const summary = summaryRes.json();
    assert.equal(summary.requests.total, 1);
    assert.equal(summary.requests.success, 1);
    assert.equal(summary.requests.errors, 0);
    assert.equal(summary.requests.errorRate, 0);
    assert.equal(summary.requests.retries, 0);
    assert.deepEqual(summary.tokens, { prompt: 1000, completion: 500, total: 1500 });
    assert.equal(summary.cost.totalUsd, 0.00082);
    assert.equal(summary.byOperation[0].operation, 'select');
    assert.equal(summary.byOperation[0].tokens, 1500);
    assert.equal(summary.topExpensive[0].operation, 'select');
    assert.equal(summary.topExpensive[0].costUsd, 0.00082);
    assert.equal(summary.topSlowest[0].requestId, response.headers['x-request-id']);
    assert.equal(summary.topSlowest[0].client, 'web');
    assert.equal(summary.budget.calls, 0);
    assert.equal(summary.budget.costUsd, 0.00082);
    assert.equal(summary.prometheus.configured, false);
    assert.equal(summary.source, 'sqlite');

    const requests = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/monitoring/requests?sort=cost&limit=1&operation=select',
    });
    assert.equal(requests.statusCode, 200);
    assert.equal(requests.json().items.length, 1);
    assert.equal(requests.json().items[0].operation, 'select');

    const bad = await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=0' });
    assert.equal(bad.statusCode, 400);
  } finally {
    await ctx.close();
  }
});

test('ремонтный ретрай: повторный запрос, ошибка invalid_output и алерт доли ошибок', async () => {
  const provider = new ScriptedJsonProvider([
    {
      data: { decision: 'catalog', catalogId: 'wb-missing', reason: 'Нет такого.' },
      usage: { promptTokens: 400, completionTokens: 100 },
    },
    {
      data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' },
      usage: { promptTokens: 450, completionTokens: 90 },
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: validRequest,
    });
    assert.equal(response.statusCode, 201);
    assert.equal(provider.calls.length, 2);
    assert.equal(provider.calls[0]!.meta?.attempt, 1);
    assert.equal(provider.calls[1]!.meta?.attempt, 2);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.requests.total, 2);
    assert.equal(summary.requests.success, 1);
    assert.equal(summary.requests.errors, 1);
    assert.equal(summary.requests.retries, 1);
    assert.equal(summary.requests.errorRate, 0.5);
    assert.equal(summary.errorsByType.invalid_output, 1);
    assert.equal(summary.tokens.total, 1040);
    assert.equal(summary.recentErrors[0].errorType, 'invalid_output');
    assert.equal(summary.recentErrors[0].attempt, 1);
    assert.equal(summary.byOperation[0].retries, 1);

    const metrics = (await ctx.app.inject({ method: 'GET', url: '/metrics' })).body;
    assert.match(metrics, /fridge_llm_retries_total\{[^}]*operation="select"[^}]*reason="repair"[^}]*\} 1/);

    const alerts = (await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/alerts' })).json();
    const errorAlert = alerts.alerts.find((item: { name: string }) => item.name === 'llm_error_rate');
    assert.equal(errorAlert.firing, true);
    assert.ok(alerts.firing.some((item: { name: string }) => item.name === 'llm_error_rate'));
  } finally {
    await ctx.close();
  }
});

test('ошибка LLM и HTTP 502: доля ошибок, тип unavailable, API-ошибка и алерт', async () => {
  const provider = new ScriptedJsonProvider([{ error: new LlmUnavailableError('Модель вернула HTTP 503') }]);
  const ctx = setup(provider);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп, есть курица и картофель' },
    });
    assert.equal(response.statusCode, 502);
    assert.equal(response.json().error.code, 'AI_UNAVAILABLE');

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.requests.total, 1);
    assert.equal(summary.requests.errors, 1);
    assert.equal(summary.requests.errorRate, 1);
    assert.equal(summary.errorsByType.provider_http, 1);
    assert.equal(summary.apiErrors.total, 1);
    assert.equal(summary.apiErrors.serverErrors, 1);
    assert.equal(summary.apiErrors.byCode.AI_UNAVAILABLE, 1);
    assert.equal(summary.recentErrors[0].operation, 'parse_query');
    assert.equal(summary.recentErrors[0].errorType, 'provider_http');
    assert.equal(summary.topSlowest[0].status, 'error');

    const alerts = (await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/alerts' })).json();
    const firingNames = alerts.firing.map((alert: { name: string }) => alert.name);
    assert.ok(firingNames.includes('llm_error_rate'));
    assert.ok(firingNames.includes('api_5xx_errors'));
  } finally {
    await ctx.close();
  }
});

test('превышение дневного бюджета поднимает алерт daily_cost_budget', async () => {
  const provider = new ScriptedJsonProvider([
    {
      data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' },
      usage: { promptTokens: 1_000_000, completionTokens: 0 },
    },
  ]);
  const ctx = setup(provider, { dailyBudgetUsd: 0.1 });
  try {
    const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
    assert.equal(response.statusCode, 201);
    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.cost.totalUsd, 0.27);
    assert.equal(summary.budget.costExceeded, true);
    const alerts = (await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/alerts' })).json();
    const budgetAlert = alerts.alerts.find((item: { name: string }) => item.name === 'daily_cost_budget');
    assert.equal(budgetAlert.firing, true);
    assert.ok(alerts.firing.some((item: { name: string }) => item.name === 'daily_cost_budget'));
  } finally {
    await ctx.close();
  }
});

test('инструменты помощника учитываются в метриках и сводке', async () => {
  const provider = new ScriptedChatProvider([
    {
      toolCalls: [{ id: 'call_1', name: 'search_recipes', arguments: JSON.stringify({ query: 'омлет' }) }],
      usage: { promptTokens: 300, completionTokens: 40 },
    },
    { content: 'Нашёл омлет.', usage: { promptTokens: 350, completionTokens: 30 } },
  ]);
  const ctx = setup(provider);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { 'x-client': 'web' },
      payload: { message: 'Найди рецепт омлета' },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().toolCalls[0].name, 'search_recipes');

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.requests.total, 2);
    assert.equal(summary.tools.totalCalls, 1);
    assert.equal(summary.tools.items[0].tool, 'search_recipes');
    assert.equal(summary.tools.items[0].calls, 1);
    assert.equal(summary.byOperation.some((op: { operation: string }) => op.operation === 'assistant_step'), true);
    assert.equal(summary.topExpensive.length, 2);

    const toolsRes = await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/tools?minutes=60' });
    assert.equal(toolsRes.json().items[0].tool, 'search_recipes');

    const metrics = (await ctx.app.inject({ method: 'GET', url: '/metrics' })).body;
    assert.match(metrics, /fridge_assistant_tool_calls_total\{[^}]*tool="search_recipes"[^}]*status="ok"[^}]*\} 1/);
  } finally {
    await ctx.close();
  }
});

test('управляемая инъекция сбоя: защищена токеном, ошибка попадает в метрики и сводку', async () => {
  const provider = new ScriptedJsonProvider([]);
  const ctx = setup(provider);
  try {
    const denied = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/monitoring/fault',
      payload: { mode: 'fail_llm', durationSeconds: 60 },
    });
    assert.equal(denied.statusCode, 403);

    const enabled = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/monitoring/fault',
      headers: { 'x-fault-token': 'test-fault-token' },
      payload: { mode: 'fail_llm', durationSeconds: 60 },
    });
    assert.equal(enabled.statusCode, 200);
    assert.equal(enabled.json().fault.mode, 'fail_llm');

    const failed = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп, есть курица и картофель' },
    });
    assert.equal(failed.statusCode, 502);
    assert.equal(provider.calls.length, 0);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.requests.errors, 1);
    assert.equal(summary.errorsByType.unavailable, 1);

    const off = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/monitoring/fault',
      headers: { 'x-fault-token': 'test-fault-token' },
      payload: { mode: 'off' },
    });
    assert.equal(off.statusCode, 200);
    assert.equal(off.json().fault.mode, 'off');
  } finally {
    await ctx.close();
  }
});

test('GET /monitoring/reports/latest читает отчёт агента из каталога', async () => {
  const ctx = setup(new ScriptedJsonProvider([]));
  try {
    const empty = await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/reports/latest' });
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.json().available, false);

    const reportsDir = join(ctx.dir, 'reports');
    mkdirSync(reportsDir, { recursive: true });
    writeFileSync(
      join(reportsDir, 'latest-summary.json'),
      JSON.stringify({ kind: 'summary', generatedAt: '2026-12-16T00:00:00.000Z', text: 'test report' }),
    );
    const latest = await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/reports/latest' });
    assert.equal(latest.json().available, true);
    assert.equal(latest.json().summary.kind, 'summary');
  } finally {
    await ctx.close();
  }
});
