import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CatalogFileSchema,
  ErrorResponseSchema,
  IngredientDictionarySchema,
  RecipeQueryResponseSchema,
  RecipeSchema,
  type CatalogFile,
  type IngredientDictionary,
} from '@fridge-chef/contracts';
import { buildApp } from '../src/app.js';
import { Catalog } from '../src/catalog.js';
import type { AppConfig } from '../src/config.js';
import { RecipeStore } from '../src/db.js';
import { LlmBudgetExceededError } from '../src/ai/budget.js';
import {
  LlmUnavailableError,
  type LlmCallOptions,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from '../src/ai/provider.js';
import { LlmOverloadedError, QueuedProvider, ResilientProvider } from '../src/ai/resilience.js';
import { ModelRoutingProvider } from '../src/ai/routing.js';

const GENERATED_AT = '2026-12-14T00:00:00.000Z';

function makeCatalog(): Catalog {
  const file: CatalogFile = CatalogFileSchema.parse({
    version: 'test-reliability',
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
      {
        id: 'wb-soup',
        title: 'Картофельный суп с курицей',
        description: 'Сытный суп.',
        category: 'Супы',
        cuisines: ['русская'],
        timeMinutes: 45,
        servings: 4,
        ingredients: [
          { id: 'potato', name: 'Картофель', amount: 4, unit: 'шт.', note: null, amountText: '4 шт.', pantry: false },
          { id: 'chicken', name: 'Курица', amount: 400, unit: 'г', note: null, amountText: '400 г', pantry: false },
        ],
        steps: ['Сварите курицу.', 'Добавьте картофель.'],
        kbjuPerServing: null,
        tip: null,
        tags: ['суп'],
        source: {
          name: 'Викиучебник',
          url: 'https://ru.wikibooks.org/wiki/Рецепт:Суп',
          revision: 102,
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
      { id: 'tomato', name: 'Помидор', aliases: ['помидоры', 'томат'], pantry: false, category: 'Овощи' },
      { id: 'cheese', name: 'Сыр', aliases: [], pantry: false, category: 'Молочные' },
      { id: 'potato', name: 'Картофель', aliases: ['картошка'], pantry: false, category: 'Овощи' },
      { id: 'chicken', name: 'Курица', aliases: ['курицу', 'куриная грудка'], pantry: false, category: 'Мясо' },
    ],
  });
  return new Catalog(file, dictionary);
}

type Handler = (request: LlmJsonRequest, options?: LlmCallOptions) => Promise<LlmJsonResponse> | LlmJsonResponse;

class HandlerProvider implements LlmProvider {
  readonly name = 'handler';
  calls: Array<{ request: LlmJsonRequest; meta?: LlmCallOptions['meta'] }> = [];

  constructor(private readonly handler: Handler) {}

  async completeJson(request: LlmJsonRequest, options?: LlmCallOptions): Promise<LlmJsonResponse> {
    this.calls.push({ request, meta: options?.meta });
    return this.handler(request, options);
  }

  async completeChat(_request: LlmChatRequest): Promise<LlmChatResponse> {
    throw new Error('completeChat не ожидается');
  }
}

const selectOmelet = (): LlmJsonResponse => ({
  data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все продукты есть.' },
  model: 'deepseek-flash',
  usage: { promptTokens: 100, completionTokens: 20 },
});

function setup(
  provider: LlmProvider,
  options: {
    cache?: AppConfig['cache'];
    deepseek?: Partial<AppConfig['deepseek']>;
    queue?: AppConfig['queue'];
    monitoring?: Partial<NonNullable<AppConfig['monitoring']>>;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-reliability-'));
  const store = new RecipeStore(dir);
  const config: AppConfig = {
    host: '127.0.0.1',
    port: 0,
    dataDir: dir,
    catalogDir: dir,
    appVersion: 'test-rel',
    logLevel: 'silent',
    deepseek: {
      apiKey: '',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      timeoutMs: 500,
      ...options.deepseek,
    },
    aiRateLimit: { max: 1000, windowMs: 60_000 },
    apiRateLimit: { max: 1000, windowMs: 60_000 },
    aiDailyLimit: 300,
    cache: options.cache,
    queue: options.queue,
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
      faultInjectionToken: 'rel-fault',
      ...options.monitoring,
    },
  };
  const app = buildApp({ config, catalog: makeCatalog(), store, provider });
  return {
    app,
    store,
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

test('кэш ответов: повторный запрос не вызывает модель и отдаёт свежие id/requestId/client', async () => {
  const provider = new HandlerProvider(selectOmelet);
  const ctx = setup(provider);
  try {
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'web' },
      payload: validRequest,
    });
    assert.equal(first.statusCode, 201);
    const firstRecipe = RecipeSchema.parse(first.json());
    assert.equal(provider.calls.length, 1);

    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'android' },
      payload: { ...validRequest, ingredients: ['Яйца ', 'помидоры', 'сыр'] },
    });
    assert.equal(second.statusCode, 201);
    const secondRecipe = RecipeSchema.parse(second.json());
    assert.equal(provider.calls.length, 1, 'повторный запрос должен обслуживаться кэшем');
    assert.notEqual(secondRecipe.id, firstRecipe.id);
    assert.equal(secondRecipe.meta.client, 'android');
    assert.equal(secondRecipe.meta.requestId, second.headers['x-request-id']);
    assert.equal(secondRecipe.meta.aiUsed, true);
    assert.equal(secondRecipe.catalog?.id, 'wb-omelet');

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.cache.hits, 1);
    assert.equal(summary.cache.misses, 1);
    assert.equal(summary.cache.hitRate, 0.5);
    assert.equal(summary.requests.total, 1);

    const metrics = (await ctx.app.inject({ method: 'GET', url: '/metrics' })).body;
    assert.match(metrics, /fridge_cache_events_total\{[^}]*kind="generate"[^}]*result="hit"[^}]*\} 1/);
    assert.match(metrics, /fridge_cache_events_total\{[^}]*kind="generate"[^}]*result="miss"[^}]*\} 1/);
  } finally {
    await ctx.close();
  }
});

test('кэш: одновременные одинаковые запросы склеиваются в один вызов модели', async () => {
  const provider = new HandlerProvider(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return selectOmelet();
  });
  const ctx = setup(provider);
  try {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest }),
      ),
    );
    assert.equal(responses.every((response) => response.statusCode === 201), true);
    assert.equal(provider.calls.length, 1);
    const ids = new Set(responses.map((response) => RecipeSchema.parse(response.json()).id));
    assert.equal(ids.size, 5);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.cache.misses, 1);
    assert.equal(summary.cache.coalesced, 4);
    assert.equal(summary.cache.hits, 0);
  } finally {
    await ctx.close();
  }
});

test('кэш фразы: повторный POST /recipes/query не вызывает LLM ни на разбор, ни на подбор', async () => {
  const provider = new HandlerProvider((request) => {
    if (request.system.includes('разборщик')) {
      return {
        data: { ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30, servings: 2, note: '' },
        model: 'deepseek-flash',
        usage: { promptTokens: 80, completionTokens: 15 },
      };
    }
    return selectOmelet();
  });
  const ctx = setup(provider);
  try {
    const payload = { query: 'Есть яйца, помидоры и сыр — приготовь завтрак' };
    const first = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes/query', payload });
    assert.equal(first.statusCode, 201);
    assert.equal(provider.calls.length, 2);
    const firstBody = RecipeQueryResponseSchema.parse(first.json());

    const second = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes/query', payload });
    assert.equal(second.statusCode, 201);
    assert.equal(provider.calls.length, 2);
    const secondBody = RecipeQueryResponseSchema.parse(second.json());
    assert.deepEqual(secondBody.parsed, firstBody.parsed);
    assert.notEqual(secondBody.recipe.id, firstBody.recipe.id);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.cache.hits, 2);
    assert.equal(summary.cache.byKind.find((item: { kind: string }) => item.kind === 'parse_query').hits, 1);
    assert.equal(summary.cache.byKind.find((item: { kind: string }) => item.kind === 'generate').hits, 1);
  } finally {
    await ctx.close();
  }
});

test('кэш можно выключить: тогда каждый запрос идёт в модель', async () => {
  const provider = new HandlerProvider(selectOmelet);
  const ctx = setup(provider, { cache: { enabled: false, ttlMs: 60_000 } });
  try {
    for (let i = 0; i < 2; i += 1) {
      const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
      assert.equal(response.statusCode, 201);
    }
    assert.equal(provider.calls.length, 2);
  } finally {
    await ctx.close();
  }
});

test('простая операция уходит на дешёвую модель, генерация и помощник — на основную', async () => {
  const seen: Array<string | undefined> = [];
  const inner: LlmProvider = {
    name: 'fake',
    async completeJson(request) {
      seen.push(request.model);
      return selectOmelet();
    },
    async completeChat(request) {
      seen.push(request.model);
      return { content: 'ok', toolCalls: [], model: 'main', usage: null };
    },
  };
  const routed = new ModelRoutingProvider(inner, 'cheap-model', ['select', 'parse_query']);
  await routed.completeJson(
    { system: 's', user: 'u', temperature: 0, maxTokens: 10 },
    { meta: { operation: 'select' } },
  );
  await routed.completeJson(
    { system: 's', user: 'u', temperature: 0, maxTokens: 10 },
    { meta: { operation: 'generate' } },
  );
  await routed.completeChat(
    { messages: [], tools: [], temperature: 0, maxTokens: 10 },
    { meta: { operation: 'assistant_step' } },
  );
  assert.deepEqual(seen, ['cheap-model', undefined, undefined]);
});

test('таймаут и повтор: зависшая попытка прерывается, следующая успешна', async () => {
  let calls = 0;
  const retries: Array<[string, string]> = [];
  const inner: LlmProvider = {
    name: 'hang-once',
    completeJson() {
      calls += 1;
      if (calls === 1) {
        return new Promise<LlmJsonResponse>((resolve) =>
          setTimeout(() => resolve(selectOmelet()), 80),
        );
      }
      return Promise.resolve(selectOmelet());
    },
    async completeChat() {
      throw new Error('нет');
    },
  };
  const provider = new ResilientProvider(inner, {
    timeoutMs: 20,
    maxRetries: 1,
    retryBackoffMs: 0,
    onRetry: (operation, reason) => retries.push([operation, reason]),
  });
  const response = await provider.completeJson(
    { system: 's', user: 'u', temperature: 0, maxTokens: 10 },
    { meta: { operation: 'select' } },
  );
  assert.equal((response.data as { decision: string }).decision, 'catalog');
  assert.equal(calls, 2);
  assert.deepEqual(retries, [['select', 'timeout']]);
});

test('таймаут: бюджетная ошибка не повторяется', async () => {
  let calls = 0;
  const inner: LlmProvider = {
    name: 'budget',
    completeJson() {
      calls += 1;
      throw new LlmBudgetExceededError();
    },
    async completeChat() {
      throw new Error('нет');
    },
  };
  const provider = new ResilientProvider(inner, {
    timeoutMs: 50,
    maxRetries: 3,
    retryBackoffMs: 0,
  });
  await assert.rejects(
    () => provider.completeJson({ system: 's', user: 'u', temperature: 0, maxTokens: 10 }),
    (error: unknown) => error instanceof LlmBudgetExceededError,
  );
  assert.equal(calls, 1);
});

test('очередь: лишний одновременный запрос сразу получает понятную ошибку перегрузки', async () => {
  const inner: LlmProvider = {
    name: 'slow',
    completeJson() {
      return new Promise<LlmJsonResponse>((resolve) =>
        setTimeout(() => resolve(selectOmelet()), 40),
      );
    },
    async completeChat() {
      throw new Error('нет');
    },
  };
  const rejected: string[] = [];
  const queued = new QueuedProvider(inner, {
    maxConcurrent: 1,
    maxQueue: 1,
    waitTimeoutMs: 500,
    onRejected: (reason) => rejected.push(reason),
  });
  const request: LlmJsonRequest = { system: 's', user: 'u', temperature: 0, maxTokens: 10 };
  const first = queued.completeJson(request);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = queued.completeJson(request);
  await assert.rejects(() => queued.completeJson(request), (error: unknown) => error instanceof LlmOverloadedError);
  const results = await Promise.all([first, second]);
  assert.equal(results.length, 2);
  assert.deepEqual(rejected, ['queue_full']);
  assert.deepEqual(queued.state, { active: 0, waiting: 0 });
});

test('очередь: ожидание дольше таймаута завершается ошибкой timeout', async () => {
  const inner: LlmProvider = {
    name: 'slow',
    completeJson() {
      return new Promise<LlmJsonResponse>((resolve) =>
        setTimeout(() => resolve(selectOmelet()), 80),
      );
    },
    async completeChat() {
      throw new Error('нет');
    },
  };
  const queued = new QueuedProvider(inner, {
    maxConcurrent: 1,
    maxQueue: 5,
    waitTimeoutMs: 15,
  });
  const request: LlmJsonRequest = { system: 's', user: 'u', temperature: 0, maxTokens: 10 };
  const first = queued.completeJson(request);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await assert.rejects(
    () => queued.completeJson(request),
    (error: unknown) => error instanceof LlmUnavailableError && /вовремя/.test(error.message),
  );
  await first;
});

test('дневной бюджет по стоимости: после превышения — деградация в каталог, без кандидатов 429', async () => {
  const provider = new HandlerProvider(() => ({
    data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' },
    model: 'deepseek-flash',
    usage: { promptTokens: 100_000, completionTokens: 10_000 },
  }));
  const ctx = setup(provider, { monitoring: { dailyBudgetUsd: 0.001 } });
  try {
    const first = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
    assert.equal(first.statusCode, 201);
    assert.equal(RecipeSchema.parse(first.json()).meta.aiUsed, true);
    assert.equal(provider.calls.length, 1);

    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ...validRequest, servings: 4 },
    });
    assert.equal(second.statusCode, 201);
    const secondRecipe = RecipeSchema.parse(second.json());
    assert.equal(secondRecipe.meta.aiUsed, false);
    assert.equal(provider.calls.length, 1);

    const third = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: ['арбуз', 'горчица'], timeMinutes: 15, servings: 2 },
    });
    assert.equal(third.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(third.json()).error.code, 'AI_BUDGET_EXCEEDED');
    assert.equal(provider.calls.length, 1);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.budget.costExceeded, true);
    assert.equal(summary.errorsByType.budget_exceeded, 2);
  } finally {
    await ctx.close();
  }
});

test('зависшая модель через fault slow_llm: таймаут, повтор и рецепт из каталога', async () => {
  const provider = new HandlerProvider(selectOmelet);
  const ctx = setup(provider, {
    deepseek: { timeoutMs: 30, maxRetries: 1, retryBackoffMs: 0 },
  });
  try {
    const fault = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/monitoring/fault',
      headers: { 'x-fault-token': 'rel-fault' },
      payload: { mode: 'slow_llm', delayMs: 300, durationSeconds: 10 },
    });
    assert.equal(fault.statusCode, 200);

    const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.source, 'catalog');
    assert.equal(recipe.meta.aiUsed, false);
    assert.equal(provider.calls.length, 0);

    const summary = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/monitoring/summary?minutes=60' })
    ).json();
    assert.equal(summary.requests.errors, 1);
    assert.equal(summary.errorsByType.timeout, 1);

    const metrics = (await ctx.app.inject({ method: 'GET', url: '/metrics' })).body;
    assert.match(metrics, /fridge_llm_retries_total\{[^}]*operation="select"[^}]*reason="timeout"[^}]*\} 1/);
  } finally {
    await ctx.close();
  }
});
