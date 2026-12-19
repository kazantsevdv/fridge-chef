import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CatalogFileSchema,
  ErrorResponseSchema,
  HealthResponseSchema,
  IngredientDictionarySchema,
  MetaResponseSchema,
  RecipeListResponseSchema,
  RecipeQueryResponseSchema,
  RecipeSchema,
  type CatalogFile,
  type IngredientDictionary,
} from '@fridge-chef/contracts';
import { buildApp } from '../src/app.js';
import { Catalog } from '../src/catalog.js';
import type { AppConfig } from '../src/config.js';
import { RecipeStore } from '../src/db.js';
import { ApiError } from '../src/errors.js';
import { RateLimiter } from '../src/rate-limit.js';
import { BudgetedProvider, LlmBudgetExceededError } from '../src/ai/budget.js';
import {
  LlmUnavailableError,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmProvider,
} from '../src/ai/provider.js';

const GENERATED_AT = '2026-12-14T00:00:00.000Z';

function sampleCatalogFile(): CatalogFile {
  return CatalogFileSchema.parse({
    version: 'test-2026.12.14',
    generatedAt: GENERATED_AT,
    license: 'CC BY-SA 4.0',
    sourceNote: 'Викиучебник, тестовые данные',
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
        steps: ['Взбейте яйца с солью.', 'Обжарьте помидоры и залейте яйцами, посыпьте сыром.'],
        kbjuPerServing: { kcal: 300, protein: 20, fat: 22, carbs: 5 },
        tip: 'Готовьте на среднем огне.',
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
          { id: 'water', name: 'Вода', amount: 2, unit: 'л', note: null, amountText: '2 л', pantry: true },
        ],
        steps: ['Сварите курицу.', 'Добавьте картофель и варите до готовности.'],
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
      {
        id: 'wb-salad',
        title: 'Салат из огурцов и помидоров',
        description: null,
        category: 'Салаты',
        cuisines: ['русская'],
        timeMinutes: 10,
        servings: 2,
        ingredients: [
          { id: 'cucumber', name: 'Огурцы', amount: 2, unit: 'шт.', note: null, amountText: '2 шт.', pantry: false },
          { id: 'tomato', name: 'Помидоры', amount: 2, unit: 'шт.', note: null, amountText: '2 шт.', pantry: false },
          { id: 'salt', name: 'Соль', amount: null, unit: null, note: 'по вкусу', amountText: 'по вкусу', pantry: true },
          { id: 'oil', name: 'Растительное масло', amount: 2, unit: 'ст. л.', note: null, amountText: '2 ст. л.', pantry: true },
        ],
        steps: ['Нарежьте овощи.', 'Посолите и заправьте маслом.'],
        kbjuPerServing: null,
        tip: null,
        tags: ['салат'],
        source: {
          name: 'Викиучебник',
          url: 'https://ru.wikibooks.org/wiki/Рецепт:Салат',
          revision: 103,
          license: 'CC BY-SA 4.0',
        },
      },
    ],
  });
}

function sampleDictionary(): IngredientDictionary {
  return IngredientDictionarySchema.parse({
    version: 'test',
    generatedAt: GENERATED_AT,
    ingredients: [
      { id: 'egg', name: 'Яйцо', aliases: ['яйца', 'яйцо куриное'], pantry: false, category: 'Яйца' },
      { id: 'tomato', name: 'Помидоры', aliases: ['помидор', 'томат', 'томаты'], pantry: false, category: 'Овощи' },
      { id: 'cheese', name: 'Сыр', aliases: ['сыр твёрдый', 'сыр твердый'], pantry: false, category: 'Молочные продукты' },
      { id: 'potato', name: 'Картофель', aliases: ['картошка', 'картофелина'], pantry: false, category: 'Овощи' },
      { id: 'chicken', name: 'Курица', aliases: ['куриная грудка', 'куриное филе', 'куриное мясо'], pantry: false, category: 'Мясо' },
      { id: 'cucumber', name: 'Огурцы', aliases: ['огурец'], pantry: false, category: 'Овощи' },
      { id: 'salt', name: 'Соль', aliases: [], pantry: true, category: 'Базовые продукты' },
      { id: 'pepper', name: 'Перец', aliases: ['перец чёрный', 'перец черный молотый'], pantry: true, category: 'Базовые продукты' },
      { id: 'water', name: 'Вода', aliases: [], pantry: true, category: 'Базовые продукты' },
      { id: 'oil', name: 'Растительное масло', aliases: ['масло растительное', 'подсолнечное масло'], pantry: true, category: 'Базовые продукты' },
    ],
  });
}

function makeCatalog(): Catalog {
  return new Catalog(sampleCatalogFile(), sampleDictionary());
}

type ScriptStep =
  | { data?: unknown; error?: Error }
  | ((request: LlmJsonRequest) => { data?: unknown; error?: Error });

class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly calls: LlmJsonRequest[] = [];

  constructor(private readonly script: ScriptStep[]) {}

  async completeJson(request: LlmJsonRequest): Promise<LlmJsonResponse> {
    this.calls.push(request);
    const step = this.script.shift();
    if (!step) throw new Error('script exhausted');
    const result = typeof step === 'function' ? step(request) : step;
    if (result.error) throw result.error;
    return { data: result.data, model: 'fake-model', usage: null };
  }

  async completeChat(_request: LlmChatRequest): Promise<LlmChatResponse> {
    throw new Error('completeChat не ожидается в тестах рецептов');
  }
}

function validDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Гречневые оладьи с бананом',
    description: 'Сладкие оладьи из варёной гречки и банана.',
    timeMinutes: 20,
    servings: 2,
    ingredients: [
      { name: 'Гречка', amount: '200 г', have: true },
      { name: 'Банан', amount: '1 шт.', have: true },
      { name: 'Яйцо', amount: '1 шт.', have: false },
      { name: 'Соль', amount: 'щепотка', have: true },
    ],
    steps: ['Разомните банан.', 'Смешайте с гречкой и яйцом.', 'Обжарьте оладьи по 2 минуты.'],
    kbjuPerServing: { kcal: 289.6, protein: 8.7, fat: 9.2, carbs: 44.3 },
    tip: 'Подавайте со сметаной.',
    reason: 'В каталоге нет подходящего рецепта, поэтому блюдо придумано под ваши продукты.',
    ...overrides,
  };
}

interface TestContext {
  app: ReturnType<typeof buildApp>;
  store: RecipeStore;
  catalog: Catalog;
  provider: ScriptedProvider;
  dir: string;
  close(): Promise<void>;
}

function setup(
  script: ScriptStep[] = [],
  options: {
    rateLimiter?: RateLimiter;
    apiRateLimiter?: RateLimiter;
    providerFactory?: (provider: ScriptedProvider, store: RecipeStore) => LlmProvider;
  } = {},
): TestContext {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-test-'));
  const catalog = makeCatalog();
  const store = new RecipeStore(dir);
  const provider = new ScriptedProvider(script);
  const effectiveProvider = options.providerFactory ? options.providerFactory(provider, store) : provider;
  const config: AppConfig = {
    host: '127.0.0.1',
    port: 0,
    dataDir: dir,
    catalogDir: dir,
    appVersion: 'test-sha',
    logLevel: 'silent',
    deepseek: { apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', timeoutMs: 1000 },
    aiRateLimit: { max: 1000, windowMs: 60_000 },
    apiRateLimit: { max: 1000, windowMs: 60_000 },
    aiDailyLimit: 300,
  };
  const app = buildApp({
    config,
    catalog,
    store,
    provider: effectiveProvider,
    rateLimiter: options.rateLimiter,
    apiRateLimiter: options.apiRateLimiter,
  });
  return {
    app,
    store,
    catalog,
    provider,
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

test('health и meta отвечают по контракту', async () => {
  const ctx = setup();
  try {
    const health = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(health.statusCode, 200);
    const healthBody = HealthResponseSchema.parse(health.json());
    assert.equal(healthBody.version, 'test-sha');
    assert.equal(healthBody.catalogSize, 3);
    assert.ok(health.headers['x-request-id']);

    const meta = await ctx.app.inject({ method: 'GET', url: '/api/v1/meta' });
    assert.equal(meta.statusCode, 200);
    const metaBody = MetaResponseSchema.parse(meta.json());
    assert.equal(metaBody.catalogSize, 3);
    assert.ok(metaBody.suggestedIngredients.includes('яйца'));
    assert.deepEqual(metaBody.timeOptions, [15, 30, 45, 60]);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes: выбор из каталога, X-Client, масштабирование порций, история', async () => {
  const ctx = setup([
    { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все основные продукты уже есть.' } },
    { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все основные продукты уже есть.' } },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'android' },
      payload: { ...validRequest, servings: 4 },
    });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.source, 'catalog');
    assert.equal(recipe.catalog?.id, 'wb-omelet');
    assert.equal(recipe.catalog?.license, 'CC BY-SA 4.0');
    assert.equal(recipe.meta.client, 'android');
    assert.equal(recipe.meta.aiUsed, true);
    assert.equal(recipe.meta.model, 'fake-model');
    assert.equal(recipe.meta.promptVersion, 'recipes.select.v1');
    assert.match(recipe.meta.inputHash, /^[a-f0-9]{64}$/);
    assert.equal(recipe.meta.requestId, response.headers['x-request-id']);
    assert.equal(recipe.servings, 4);

    const byName = new Map(recipe.ingredients.map((i) => [i.name, i]));
    assert.equal(byName.get('Яйцо')?.amount, '8 шт.');
    assert.equal(byName.get('Сыр')?.amount, '160 г');
    assert.equal(byName.get('Соль')?.amount, 'по вкусу');
    assert.equal(byName.get('Соль')?.have, true);
    assert.equal(byName.get('Соль')?.pantry, true);
    assert.equal(recipe.ingredients.every((i) => i.have), true);
    assert.equal(ctx.provider.calls.length, 1);
    assert.match(ctx.provider.calls[0]!.system, /catalogId/);

    // Тот же запрос с веба: inputHash совпадает, client — web.
    const webResponse = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'web' },
      payload: validRequest,
    });
    assert.equal(webResponse.statusCode, 201);
    const webRecipe = RecipeSchema.parse(webResponse.json());
    assert.equal(webRecipe.meta.client, 'web');

    const list = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes?limit=10' });
    assert.equal(list.statusCode, 200);
    const listBody = RecipeListResponseSchema.parse(list.json());
    assert.equal(listBody.total, 2);
    assert.equal(listBody.items[0]!.id, webRecipe.id);
    assert.equal(listBody.items[1]!.id, recipe.id);
    assert.equal(listBody.catalogSize, 3);

    const byId = await ctx.app.inject({ method: 'GET', url: `/api/v1/recipes/${recipe.id}` });
    assert.equal(byId.statusCode, 200);
    assert.equal(RecipeSchema.parse(byId.json()).id, recipe.id);
  } finally {
    await ctx.close();
  }
});

test('inputHash одинаков для одного и того же запроса с разных клиентов', async () => {
  const ctx = setup([
    { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' } },
    { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Подходит.' } },
  ]);
  try {
    const a = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'web' },
      payload: validRequest,
    });
    const b = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'android' },
      payload: { ...validRequest, ingredients: ['Яйца ', 'помидоры', 'сыр'] },
    });
    const recipeA = RecipeSchema.parse(a.json());
    const recipeB = RecipeSchema.parse(b.json());
    assert.equal(recipeA.meta.inputHash, recipeB.meta.inputHash);
    assert.notEqual(recipeA.meta.requestId, recipeB.meta.requestId);
  } finally {
    await ctx.close();
  }
});

test('нет кандидатов → генерация AI; have/pantry пересчитываются детерминированно', async () => {
  const ctx = setup([{ data: validDraft() }]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { 'x-client': 'web' },
      payload: { ingredients: ['гречка', 'банан'], timeMinutes: 30, servings: 2 },
    });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.source, 'generated');
    assert.equal(recipe.catalog, null);
    assert.equal(recipe.meta.aiUsed, true);
    assert.equal(recipe.meta.promptVersion, 'recipes.generate.v1');
    assert.equal(recipe.timeMinutes, 20);
    assert.equal(recipe.servings, 2);
    assert.deepEqual(recipe.kbjuPerServing, { kcal: 290, protein: 9, fat: 9, carbs: 44 });
    assert.equal(recipe.tip, 'Подавайте со сметаной.');
    const byName = new Map(recipe.ingredients.map((i) => [i.name, i]));
    // «Гречка» и «банан» не в словаре → доверяем флагу модели; «Яйцо» модель отметила false, но в словаре есть — и пользователь его не вводил.
    assert.equal(byName.get('Гречка')?.have, true);
    assert.equal(byName.get('Банан')?.have, true);
    assert.equal(byName.get('Яйцо')?.have, false);
    assert.equal(byName.get('Соль')?.have, true);
    assert.equal(byName.get('Соль')?.pantry, true);
  } finally {
    await ctx.close();
  }
});

test('ремонтный ретрай: неверный catalogId → второй вызов модели', async () => {
  const ctx = setup([
    { data: { decision: 'catalog', catalogId: 'wb-does-not-exist', reason: 'Беру этот.' } },
    { data: { decision: 'catalog', catalogId: 'wb-salad', reason: 'Подходит по продуктам.' } },
  ]);
  try {
    const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.catalog?.id, 'wb-salad');
    assert.equal(ctx.provider.calls.length, 2);
    assert.match(ctx.provider.calls[1]!.user, /не прошёл проверку/);
    const byName = new Map(recipe.ingredients.map((i) => [i.name, i]));
    assert.equal(byName.get('Огурцы')?.have, false);
    assert.equal(byName.get('Яйцо'), undefined);
  } finally {
    await ctx.close();
  }
});

test('ремонтный ретрай генерации: время больше запрошенного', async () => {
  const ctx = setup([
    { data: validDraft({ timeMinutes: 40 }) },
    { data: validDraft({ timeMinutes: 15 }) },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: ['гречка', 'банан'], timeMinutes: 15, servings: 2 },
    });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.timeMinutes, 15);
    assert.equal(ctx.provider.calls.length, 2);
    assert.match(ctx.provider.calls[1]!.user, /timeMinutes=40 больше доступного времени 15/);
  } finally {
    await ctx.close();
  }
});

test('деградация: AI недоступен, но есть кандидат → отдаём лучший из каталога без AI', async () => {
  const ctx = setup([{ error: new LlmUnavailableError('network down') }]);
  try {
    const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes', payload: validRequest });
    assert.equal(response.statusCode, 201);
    const recipe = RecipeSchema.parse(response.json());
    assert.equal(recipe.source, 'catalog');
    assert.equal(recipe.meta.aiUsed, false);
    assert.equal(recipe.meta.model, null);
    assert.match(recipe.reason, /AI/);
  } finally {
    await ctx.close();
  }
});

test('AI недоступен и кандидатов нет → 502 AI_UNAVAILABLE по контракту ошибок', async () => {
  const ctx = setup([{ error: new LlmUnavailableError('no key') }]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: ['арбуз', 'горчица'], timeMinutes: 15, servings: 2 },
    });
    assert.equal(response.statusCode, 502);
    const body = ErrorResponseSchema.parse(response.json());
    assert.equal(body.error.code, 'AI_UNAVAILABLE');
    assert.equal(body.error.requestId, response.headers['x-request-id']);
    assert.equal(ctx.store.count(), 0);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: разбор фразы и выбор из каталога за один запрос', async () => {
  const ctx = setup([
    {
      data: {
        ingredients: ['картофель', 'курица', 'лук'],
        timeMinutes: 45,
        servings: 4,
        note: 'суп, без духовки',
      },
    },
    { data: { decision: 'catalog', catalogId: 'wb-soup', reason: 'Подходит под запрос: суп с курицей и картофелем.' } },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      headers: { 'x-client': 'web' },
      payload: { query: 'Хочу суп без духовки на 4 порции, у меня есть курица, картофель и лук' },
    });
    assert.equal(response.statusCode, 201);
    const body = RecipeQueryResponseSchema.parse(response.json());
    assert.deepEqual(body.parsed, {
      ingredients: ['картофель', 'курица', 'лук'],
      timeMinutes: 45,
      servings: 4,
      note: 'суп, без духовки',
    });
    assert.equal(body.recipe.source, 'catalog');
    assert.equal(body.recipe.catalog?.id, 'wb-soup');
    assert.equal(body.recipe.servings, 4);
    assert.equal(body.recipe.meta.client, 'web');
    assert.equal(body.recipe.meta.requestId, response.headers['x-request-id']);
    assert.equal(ctx.provider.calls.length, 2);
    assert.match(ctx.provider.calls[0]!.system, /ingredients/);
    assert.match(ctx.provider.calls[0]!.user, /Хочу суп без духовки/);
    assert.match(ctx.provider.calls[1]!.user, /суп, без духовки/);
    assert.equal(ctx.store.count(), 1);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: нормализует ответ разбора (дубли, время, порции, пробелы)', async () => {
  const ctx = setup([
    {
      data: {
        ingredients: [' Картофель ', 'картофель', '', 'Курица'],
        timeMinutes: 40,
        servings: 12,
        note: '  хочу   суп  ',
      },
    },
    { data: { decision: 'catalog', catalogId: 'wb-soup', reason: 'Суп подходит.' } },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп, есть картошка и курица' },
    });
    assert.equal(response.statusCode, 201);
    const body = RecipeQueryResponseSchema.parse(response.json());
    assert.deepEqual(body.parsed, {
      ingredients: ['Картофель', 'Курица'],
      timeMinutes: 45,
      servings: 8,
      note: 'хочу суп',
    });
    assert.equal(body.recipe.servings, 8);
    const potato = body.recipe.ingredients.find((i) => i.name === 'Картофель');
    assert.equal(potato?.amount, '8 шт.');
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: нет продуктов во фразе → 400 QUERY_NOT_UNDERSTOOD без второго вызова', async () => {
  const ctx = setup([
    { data: { ingredients: ['', '   '], timeMinutes: 30, servings: 2, note: 'суп' } },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп' },
    });
    assert.equal(response.statusCode, 400);
    const body = ErrorResponseSchema.parse(response.json());
    assert.equal(body.error.code, 'QUERY_NOT_UNDERSTOOD');
    assert.match(body.error.message, /продукты/);
    assert.equal(ctx.provider.calls.length, 1);
    assert.equal(ctx.store.count(), 0);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: ремонтный ретрай разбора фразы, затем обычный подбор', async () => {
  const ctx = setup([
    { data: { ingredients: 'яйца, помидоры, сыр', timeMinutes: 30, servings: 2, note: '' } },
    { data: { ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30, servings: 2, note: '' } },
    { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все продукты есть.' } },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Есть яйца, помидоры и сыр — придумай завтрак' },
    });
    assert.equal(response.statusCode, 201);
    const body = RecipeQueryResponseSchema.parse(response.json());
    assert.equal(body.recipe.catalog?.id, 'wb-omelet');
    assert.equal(ctx.provider.calls.length, 3);
    assert.match(ctx.provider.calls[1]!.user, /не прошёл проверку/);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: AI недоступен → детерминированный разбор и рецепт из каталога', async () => {
  const ctx = setup([
    { error: new LlmUnavailableError('down') },
    { error: new LlmUnavailableError('down') },
  ]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп на час, есть курица и картофель' },
    });
    assert.equal(response.statusCode, 201);
    const body = RecipeQueryResponseSchema.parse(response.json());
    assert.deepEqual(body.parsed.ingredients, ['курица', 'картофель']);
    assert.equal(body.parsed.timeMinutes, 60);
    assert.equal(body.parsed.servings, 2);
    assert.equal(body.recipe.source, 'catalog');
    assert.equal(body.recipe.catalog?.id, 'wb-soup');
    assert.equal(body.recipe.meta.aiUsed, false);
    assert.equal(ctx.store.count(), 1);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: AI недоступен и фраза без продуктов → 502 AI_UNAVAILABLE', async () => {
  const ctx = setup([{ error: new LlmUnavailableError('down') }]);
  try {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу что-нибудь вкусное' },
    });
    assert.equal(response.statusCode, 502);
    assert.equal(ErrorResponseSchema.parse(response.json()).error.code, 'AI_UNAVAILABLE');
    assert.equal(ctx.store.count(), 0);
  } finally {
    await ctx.close();
  }
});

test('POST /recipes/query: валидация длины фразы', async () => {
  const ctx = setup();
  try {
    const short = await ctx.app.inject({ method: 'POST', url: '/api/v1/recipes/query', payload: { query: 'ок' } });
    assert.equal(short.statusCode, 400);
    const body = ErrorResponseSchema.parse(short.json());
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.match(body.error.message, /query/);
    assert.equal(ctx.provider.calls.length, 0);
  } finally {
    await ctx.close();
  }
});

test('валидация запроса, limit и 404 отдают контракт ошибок', async () => {
  const ctx = setup();
  try {
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: [], timeMinutes: 30, servings: 2 },
    });
    assert.equal(bad.statusCode, 400);
    const badBody = ErrorResponseSchema.parse(bad.json());
    assert.equal(badBody.error.code, 'VALIDATION_ERROR');
    assert.match(badBody.error.message, /ingredients/);

    const badTime = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: ['яйца'], timeMinutes: 1, servings: 2 },
    });
    assert.equal(badTime.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(badTime.json()).error.code, 'VALIDATION_ERROR');

    const badLimit = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes?limit=0' });
    assert.equal(badLimit.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(badLimit.json()).error.code, 'VALIDATION_ERROR');

    const missing = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes/nope' });
    assert.equal(missing.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(missing.json()).error.code, 'RECIPE_NOT_FOUND');

    const unknown = await ctx.app.inject({ method: 'GET', url: '/api/v1/unknown' });
    assert.equal(unknown.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(unknown.json()).error.code, 'NOT_FOUND');
  } finally {
    await ctx.close();
  }
});

test('rate limit на POST /recipes → 429 RATE_LIMITED с Retry-After', async () => {
  const ctx = setup([], { rateLimiter: new RateLimiter(1, 60_000) });
  try {
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: [], timeMinutes: 30, servings: 2 },
    });
    assert.equal(first.statusCode, 400);
    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: validRequest,
    });
    assert.equal(second.statusCode, 429);
    const body = ErrorResponseSchema.parse(second.json());
    assert.equal(body.error.code, 'RATE_LIMITED');
    assert.ok(Number(second.headers['retry-after']) >= 1);
  } finally {
    await ctx.close();
  }
});

test('ранжирование: рецепт, использующий больше продуктов пользователя, выше', async () => {
  const catalog = makeCatalog();
  const candidates = catalog.retrieve({ ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30 });
  assert.equal(candidates[0]?.recipe.id, 'wb-omelet');
  assert.equal(candidates[0]?.coverage, 1);
  assert.equal(candidates[0]?.missing.length, 0);
  const salad = candidates.find((c) => c.recipe.id === 'wb-salad');
  assert.ok(salad);
  assert.ok(candidates[0]!.score > salad.score);
});

test('фильтр по времени: рецепт дольше доступного времени не попадает в кандидаты', async () => {
  const catalog = makeCatalog();
  const candidates = catalog.retrieve({ ingredients: ['картофель', 'курица'], timeMinutes: 30 });
  assert.equal(candidates.some((c) => c.recipe.id === 'wb-soup'), false);

  const longCandidates = catalog.retrieve({ ingredients: ['картофель', 'курица'], timeMinutes: 60 });
  assert.equal(longCandidates[0]?.recipe.id, 'wb-soup');
  assert.equal(longCandidates[0]?.coverage, 1);
});

test('excludeCatalogIds исключает рецепт из кандидатов', async () => {
  const catalog = makeCatalog();
  const all = catalog.retrieve({ ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30 });
  assert.ok(all.some((c) => c.recipe.id === 'wb-omelet'));
  const excluded = catalog.retrieve({
    ingredients: ['яйца', 'помидоры', 'сыр'],
    timeMinutes: 30,
    excludeCatalogIds: ['wb-omelet'],
  });
  assert.equal(excluded.some((c) => c.recipe.id === 'wb-omelet'), false);
});

test('RateLimiter: взвешенный лимит (фраза = 2 единицы)', () => {
  const limiter = new RateLimiter(3, 60_000);
  limiter.check('1.2.3.4', 2, 1_000);
  assert.throws(
    () => limiter.check('1.2.3.4', 2, 1_001),
    (error: unknown) => error instanceof ApiError && error.code === 'RATE_LIMITED',
  );
  limiter.check('1.2.3.4', 1, 1_002);
  assert.throws(
    () => limiter.check('1.2.3.4', 1, 1_003),
    (error: unknown) => error instanceof ApiError && error.code === 'RATE_LIMITED',
  );
  // Через окно лимит сбрасывается
  limiter.check('1.2.3.4', 3, 62_000);
});

test('POST /recipes/query списывает 2 единицы AI-лимита', async () => {
  const ctx = setup([], { rateLimiter: new RateLimiter(3, 60_000) });
  try {
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'ок' },
    });
    assert.equal(first.statusCode, 400);
    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'ок' },
    });
    assert.equal(second.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(second.json()).error.code, 'RATE_LIMITED');
    assert.ok(Number(second.headers['retry-after']) >= 1);
    assert.equal(ctx.provider.calls.length, 0);
  } finally {
    await ctx.close();
  }
});

test('общий лимит API на IP: /health не считается, остальные запросы ограничены', async () => {
  const ctx = setup([], { apiRateLimiter: new RateLimiter(2, 60_000) });
  try {
    for (let i = 0; i < 3; i += 1) {
      const health = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
      assert.equal(health.statusCode, 200);
    }
    const first = await ctx.app.inject({ method: 'GET', url: '/api/v1/meta' });
    assert.equal(first.statusCode, 200);
    const second = await ctx.app.inject({ method: 'GET', url: '/api/v1/meta' });
    assert.equal(second.statusCode, 200);
    const third = await ctx.app.inject({ method: 'GET', url: '/api/v1/meta' });
    assert.equal(third.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(third.json()).error.code, 'RATE_LIMITED');
  } finally {
    await ctx.close();
  }
});

test('дневной бюджет AI: при исчерпании — деградация в каталог, без кандидатов 429 AI_BUDGET_EXCEEDED', async () => {
  const ctx = setup(
    [
      {
        data: {
          ingredients: ['картофель', 'курица', 'лук'],
          timeMinutes: 45,
          servings: 4,
          note: 'суп',
        },
      },
      { data: { decision: 'catalog', catalogId: 'wb-soup', reason: 'Подходит.' } },
    ],
    { providerFactory: (provider, store) => new BudgetedProvider(provider, store, 1) },
  );
  try {
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп на 4 порции, есть картофель, курица и лук' },
    });
    assert.equal(first.statusCode, 201);
    const body = RecipeQueryResponseSchema.parse(first.json());
    assert.equal(body.recipe.source, 'catalog');
    assert.equal(body.recipe.catalog?.id, 'wb-soup');
    assert.equal(body.recipe.meta.aiUsed, false);
    assert.equal(ctx.provider.calls.length, 1); // разбор фразы прошёл, выбор уже упёрся в бюджет
    assert.equal(
      ctx.store.getDailyAiCalls(new Date().toISOString().slice(0, 10)),
      1,
    );

    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      payload: { ingredients: ['арбуз', 'горчица'], timeMinutes: 15, servings: 2 },
    });
    assert.equal(second.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(second.json()).error.code, 'AI_BUDGET_EXCEEDED');
    assert.equal(ctx.provider.calls.length, 1);
  } finally {
    await ctx.close();
  }
});

test('дневной бюджет AI: разбор фразы при исчерпанном бюджете → 429 AI_BUDGET_EXCEEDED', async () => {
  const ctx = setup([], {
    providerFactory: (provider, store) => new BudgetedProvider(provider, store, 1),
  });
  try {
    const now = new Date();
    ctx.store.incrementDailyAiCalls(now.toISOString().slice(0, 10), now.toISOString());
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes/query',
      payload: { query: 'Хочу суп, есть курица и картофель' },
    });
    assert.equal(response.statusCode, 429);
    const body = ErrorResponseSchema.parse(response.json());
    assert.equal(body.error.code, 'AI_BUDGET_EXCEEDED');
    assert.match(body.error.message, /лимит/);
    assert.equal(ctx.provider.calls.length, 0);
    assert.equal(ctx.store.count(), 0);
  } finally {
    await ctx.close();
  }
});

test('BudgetedProvider: считает вызовы по дню UTC и сбрасывается на следующий день', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-budget-'));
  const store = new RecipeStore(dir);
  try {
    let now = new Date('2026-12-16T23:59:00.000Z');
    const inner = new ScriptedProvider([{ data: { ok: 1 } }, { data: { ok: 2 } }]);
    const provider = new BudgetedProvider(inner, store, 1, () => now);
    const request = { system: 's', user: 'u', temperature: 0, maxTokens: 10 };
    await provider.completeJson(request);
    assert.equal(store.getDailyAiCalls('2026-12-16'), 1);
    await assert.rejects(
      () => provider.completeJson(request),
      (error: unknown) => error instanceof LlmBudgetExceededError,
    );
    now = new Date('2026-12-17T00:01:00.000Z');
    await provider.completeJson(request);
    assert.equal(store.getDailyAiCalls('2026-12-17'), 1);
    assert.equal(inner.calls.length, 2);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
