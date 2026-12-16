import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  AssistantChatResponseSchema,
  AssistantConversationResponseSchema,
  CatalogFileSchema,
  ErrorResponseSchema,
  FavoritesResponseSchema,
  IngredientDictionarySchema,
  ShoppingListResponseSchema,
  type AssistantChatResponse,
  type CatalogFile,
  type ClientKind,
  type IngredientDictionary,
} from '@fridge-chef/contracts';
import { buildApp } from '../src/app.js';
import { Catalog } from '../src/catalog.js';
import type { AppConfig } from '../src/config.js';
import { RecipeStore } from '../src/db.js';
import { RateLimiter } from '../src/rate-limit.js';
import { BudgetedProvider } from '../src/ai/budget.js';
import type {
  LlmChatRequest,
  LlmChatResponse,
  LlmJsonResponse,
  LlmProvider,
  LlmToolCall,
} from '../src/ai/provider.js';

const GENERATED_AT = '2026-12-14T00:00:00.000Z';

function sampleCatalog(): Catalog {
  const file: CatalogFile = CatalogFileSchema.parse({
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
  const dictionary: IngredientDictionary = IngredientDictionarySchema.parse({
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
  return new Catalog(file, dictionary);
}

type ChatResult = { content?: string | null; toolCalls?: LlmToolCall[]; error?: Error };
type ChatStep = ChatResult | ((request: LlmChatRequest) => ChatResult);

class ScriptedChatProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly calls: LlmChatRequest[] = [];

  constructor(private readonly script: ChatStep[]) {}

  async completeJson(): Promise<LlmJsonResponse> {
    throw new Error('completeJson не ожидается в тестах помощника');
  }

  async completeChat(request: LlmChatRequest): Promise<LlmChatResponse> {
    this.calls.push(request);
    const step = this.script.shift();
    if (!step) throw new Error('chat script exhausted');
    const result = typeof step === 'function' ? step(request) : step;
    if (result.error) throw result.error;
    return {
      content: result.content ?? null,
      toolCalls: result.toolCalls ?? [],
      model: 'fake-model',
      usage: null,
    };
  }
}

let callCounter = 0;
function call(name: string, args: unknown, id?: string): LlmToolCall {
  callCounter += 1;
  return { id: id ?? `call_${callCounter}`, name, arguments: JSON.stringify(args) };
}

interface ToolPayload {
  ok: boolean;
  tool: string;
  status?: string;
  result?: Record<string, unknown>;
  error?: { code: string; message: string };
  confirmationId?: string;
  summary?: string;
  details?: string[];
}

function lastToolPayload(request: LlmChatRequest): ToolPayload {
  const last = request.messages[request.messages.length - 1];
  if (!last || last.role !== 'tool') throw new Error('ожидалось tool-сообщение последним');
  return JSON.parse(last.content) as ToolPayload;
}

function systemPrompt(request: LlmChatRequest): string {
  const first = request.messages[0];
  return first && first.role === 'system' ? first.content : '';
}

interface TestContext {
  app: ReturnType<typeof buildApp>;
  store: RecipeStore;
  provider: ScriptedChatProvider;
  close(): Promise<void>;
}

function setup(
  provider: ScriptedChatProvider,
  options: {
    rateLimiter?: RateLimiter;
    wrapProvider?: (inner: LlmProvider, store: RecipeStore) => LlmProvider;
  } = {},
): TestContext {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-assistant-'));
  const catalog = sampleCatalog();
  const store = new RecipeStore(dir);
  const effectiveProvider = options.wrapProvider ? options.wrapProvider(provider, store) : provider;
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
  });
  return {
    app,
    store,
    provider,
    close: async () => {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function chat(
  ctx: TestContext,
  message: string,
  options: { client?: ClientKind; conversationId?: string } = {},
) {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/assistant/chat',
    headers: { 'x-client': options.client ?? 'web' },
    payload: {
      message,
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    },
  });
  return response;
}

async function confirm(
  ctx: TestContext,
  confirmationId: string,
  approve: boolean,
  client: ClientKind = 'web',
) {
  return ctx.app.inject({
    method: 'POST',
    url: '/api/v1/assistant/confirm',
    headers: { 'x-client': client },
    payload: { confirmationId, approve },
  });
}

test('помощник: RAG-контекст и инструменты передаются модели, диалог сохраняется', async () => {
  const provider = new ScriptedChatProvider([
    { content: 'В каталоге есть «Картофельный суп с курицей» (wb-soup).' },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Расскажи про суп с курицей и картофелем');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'completed');
    assert.equal(body.client, 'web');
    assert.equal(body.promptVersion, 'assistant.tools.v1');
    assert.equal(body.toolCalls.length, 0);
    assert.equal(body.pendingConfirmation, null);
    assert.equal(body.requestId, response.headers['x-request-id']);
    assert.equal(body.reply, 'В каталоге есть «Картофельный суп с курицей» (wb-soup).');

    assert.equal(provider.calls.length, 1);
    const request = provider.calls[0]!;
    const system = systemPrompt(request);
    assert.match(system, /ДАННЫЕ КАТАЛОГА \(RAG\)/);
    assert.match(system, /wb-soup/);
    assert.match(system, /Картофельный суп с курицей/);
    assert.match(system, /ask_clarification/);
    assert.match(system, /подтвержд/i);

    const names = request.tools.map((tool) => tool.name);
    for (const expected of [
      'search_recipes',
      'filter_recipes',
      'count_recipes',
      'get_recipe',
      'list_favorites',
      'get_shopping_list',
      'save_favorite',
      'add_to_shopping_list',
      'update_shopping_item',
      'ask_clarification',
    ]) {
      assert.ok(names.includes(expected), `нет инструмента ${expected}`);
    }
    assert.match(request.tools.find((tool) => tool.name === 'save_favorite')!.description, /подтвержд/i);
    assert.ok(request.messages.some((message) => message.role === 'user' && message.content.includes('суп с курицей')));

    const conversation = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/assistant/conversations/${body.conversationId}`,
    });
    assert.equal(conversation.statusCode, 200);
    const conversationBody = AssistantConversationResponseSchema.parse(conversation.json());
    assert.equal(conversationBody.messages.length, 2);
    assert.equal(conversationBody.messages[0]!.role, 'user');
    assert.equal(conversationBody.messages[0]!.client, 'web');
    assert.equal(conversationBody.messages[1]!.role, 'assistant');
    assert.equal(conversationBody.messages[1]!.content, body.reply);
    assert.equal(conversationBody.pendingConfirmation, null);
  } finally {
    await ctx.close();
  }
});

test('сценарий 1: два инструмента подряд (поиск → сохранение) и подтверждение изменения', async () => {
  const provider = new ScriptedChatProvider([
    () => ({ toolCalls: [call('search_recipes', { ingredients: ['курица', 'картофель'], maxTimeMinutes: 45 })] }),
    (request) => {
      const payload = lastToolPayload(request);
      if (!payload.ok || !payload.result) throw new Error('search_recipes должен вернуть ok');
      const items = payload.result.items as Array<{ id: string }>;
      if (items[0]?.id !== 'wb-soup') throw new Error(`ожидался wb-soup, получено ${items[0]?.id}`);
      return { toolCalls: [call('save_favorite', { recipeId: 'wb-soup' })] };
    },
    (request) => {
      const payload = lastToolPayload(request);
      if (payload.status !== 'pending_confirmation') throw new Error('ожидалось подтверждение');
      return {
        content: 'Нашёл «Картофельный суп с курицей» (wb-soup). Подтвердите добавление в избранное в карточке.',
      };
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Найди рецепт из курицы и картофеля до 45 минут и сохрани его в избранное');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'awaiting_confirmation');
    assert.equal(body.toolCalls.length, 2);
    assert.equal(body.toolCalls[0]!.name, 'search_recipes');
    assert.equal(body.toolCalls[0]!.status, 'ok');
    assert.match(body.toolCalls[0]!.summary, /wb-soup/);
    assert.equal(body.toolCalls[1]!.name, 'save_favorite');
    assert.equal(body.toolCalls[1]!.status, 'awaiting_confirmation');
    assert.equal(body.toolCalls[1]!.summary, 'Сохранить рецепт «Картофельный суп с курицей» в избранное');
    assert.equal(body.pendingConfirmation?.tool, 'save_favorite');
    assert.deepEqual(body.pendingConfirmation?.args, { recipeId: 'wb-soup' });
    assert.equal(body.pendingConfirmation?.status, 'pending');
    assert.ok(body.pendingConfirmation?.details.some((line) => line.includes('wb-soup')));
    assert.match(body.reply, /Подтвердите/);
    assert.match(systemPrompt(provider.calls[0]!), /wb-soup/);

    // До подтверждения данные не меняются.
    const favoritesBefore = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
    const before = FavoritesResponseSchema.parse(favoritesBefore.json());
    assert.equal(before.total, 0);

    const confirmationId = body.pendingConfirmation!.id;
    const confirmed = await confirm(ctx, confirmationId, true);
    assert.equal(confirmed.statusCode, 200);
    const confirmedBody = AssistantChatResponseSchema.parse(confirmed.json());
    assert.equal(confirmedBody.status, 'completed');
    assert.equal(confirmedBody.reply, 'Готово: рецепт «Картофельный суп с курицей» добавлен в избранное.');
    assert.equal(confirmedBody.pendingConfirmation, null);
    assert.equal(confirmedBody.toolCalls[0]!.status, 'ok');
    assert.equal(confirmedBody.conversationId, body.conversationId);

    const favoritesAfter = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
    const after = FavoritesResponseSchema.parse(favoritesAfter.json());
    assert.equal(after.total, 1);
    assert.equal(after.items[0]!.recipeId, 'wb-soup');
    assert.equal(after.items[0]!.kind, 'catalog');
    assert.equal(after.items[0]!.title, 'Картофельный суп с курицей');

    // Повторное подтверждение и неизвестный id — по контракту ошибок.
    const again = await confirm(ctx, confirmationId, true);
    assert.equal(again.statusCode, 409);
    assert.equal(ErrorResponseSchema.parse(again.json()).error.code, 'CONFIRMATION_ALREADY_RESOLVED');
    const unknown = await confirm(ctx, 'conf_does_not_exist', true);
    assert.equal(unknown.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(unknown.json()).error.code, 'CONFIRMATION_NOT_FOUND');

    const conversation = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/assistant/conversations/${body.conversationId}`,
    });
    const conversationBody = AssistantConversationResponseSchema.parse(conversation.json());
    assert.equal(conversationBody.messages.length, 3);
    assert.equal(conversationBody.messages[1]!.confirmation?.status, 'confirmed');
    assert.equal(conversationBody.messages[2]!.content, confirmedBody.reply);
    assert.equal(conversationBody.pendingConfirmation, null);
  } finally {
    await ctx.close();
  }
});

test('сценарий 1b: отмена подтверждения ничего не меняет', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('save_favorite', { recipeId: 'wb-omelet' })] },
    { content: 'Подтвердите добавление омлета в избранное.' },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Сохрани омлет в избранное');
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'awaiting_confirmation');
    const cancelled = await confirm(ctx, body.pendingConfirmation!.id, false);
    assert.equal(cancelled.statusCode, 200);
    const cancelledBody = AssistantChatResponseSchema.parse(cancelled.json());
    assert.equal(cancelledBody.toolCalls[0]!.status, 'cancelled');
    assert.match(cancelledBody.reply, /отменено/);
    assert.equal(cancelledBody.pendingConfirmation, null);

    const favorites = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
    assert.equal(FavoritesResponseSchema.parse(favorites.json()).total, 0);
    const conversation = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/assistant/conversations/${body.conversationId}`,
    });
    const conversationBody = AssistantConversationResponseSchema.parse(conversation.json());
    assert.equal(conversationBody.messages[1]!.confirmation?.status, 'cancelled');
  } finally {
    await ctx.close();
  }
});

test('сценарий 2: данных не хватает — помощник обязан уточнить и не выдумывает', async () => {
  const question = 'Что именно добавить в список покупок: название рецепта или продукты?';
  const provider = new ScriptedChatProvider([{ toolCalls: [call('ask_clarification', { question })] }]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Добавь продукты в список покупок');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'needs_clarification');
    assert.equal(body.reply, question);
    assert.equal(body.toolCalls.length, 1);
    assert.equal(body.toolCalls[0]!.name, 'ask_clarification');
    assert.equal(body.toolCalls[0]!.status, 'ok');
    assert.equal(body.pendingConfirmation, null);
    assert.equal(provider.calls.length, 1, 'после уточняющего вопроса не должно быть лишних вызовов модели');

    const list = await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' });
    const listBody = ShoppingListResponseSchema.parse(list.json());
    assert.equal(listBody.total, 0);
    assert.equal(listBody.openCount, 0);
  } finally {
    await ctx.close();
  }
});

test('сценарий 3: один и тот же сценарий из веба и с Android даёт одинаковый результат', async () => {
  const run = async (client: ClientKind) => {
    const provider = new ScriptedChatProvider([
      { toolCalls: [call('search_recipes', { ingredients: ['яйца', 'помидоры', 'сыр'], maxTimeMinutes: 30 })] },
      { toolCalls: [call('save_favorite', { recipeId: 'wb-omelet' })] },
      { content: 'Нашёл «Омлет с помидорами и сыром» (wb-omelet). Подтвердите добавление в избранное.' },
    ]);
    const ctx = setup(provider);
    try {
      const response = await chat(ctx, 'Найди рецепт из яиц, помидоров и сыра до 30 минут и сохрани в избранное', { client });
      assert.equal(response.statusCode, 200);
      const body = AssistantChatResponseSchema.parse(response.json());
      const confirmed = await confirm(ctx, body.pendingConfirmation!.id, true, client);
      assert.equal(confirmed.statusCode, 200);
      const confirmedBody = AssistantChatResponseSchema.parse(confirmed.json());
      const favorites = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
      return {
        body,
        confirmedBody,
        favorites: FavoritesResponseSchema.parse(favorites.json()),
        calls: provider.calls,
      };
    } finally {
      await ctx.close();
    }
  };

  const web = await run('web');
  const android = await run('android');

  assert.equal(web.body.status, android.body.status);
  assert.equal(web.body.reply, android.body.reply);
  assert.deepEqual(
    web.body.toolCalls.map(({ name, args, status, summary }) => ({ name, args, status, summary })),
    android.body.toolCalls.map(({ name, args, status, summary }) => ({ name, args, status, summary })),
  );
  assert.equal(web.body.pendingConfirmation?.tool, android.body.pendingConfirmation?.tool);
  assert.equal(web.body.pendingConfirmation?.summary, android.body.pendingConfirmation?.summary);
  assert.deepEqual(web.body.pendingConfirmation?.details, android.body.pendingConfirmation?.details);
  assert.equal(web.body.pendingConfirmation?.args.recipeId, android.body.pendingConfirmation?.args.recipeId);
  assert.equal(web.body.client, 'web');
  assert.equal(android.body.client, 'android');
  assert.notEqual(web.body.conversationId, android.body.conversationId);
  assert.notEqual(web.body.requestId, android.body.requestId);
  assert.equal(web.confirmedBody.reply, android.confirmedBody.reply);
  assert.equal(web.favorites.total, 1);
  assert.equal(android.favorites.total, 1);
  assert.equal(web.favorites.items[0]!.recipeId, android.favorites.items[0]!.recipeId);
  // Модель получает одинаковый RAG-контекст независимо от клиента.
  assert.match(systemPrompt(web.calls[0]!), /wb-omelet/);
  assert.match(systemPrompt(android.calls[0]!), /wb-omelet/);
});

test('общее состояние между вебом и Android: изменения из веба видны телефону', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('add_to_shopping_list', { items: [{ name: 'Молоко', amount: '1 л' }, { name: 'Яйца', amount: '10 шт.' }] })] },
    { content: 'Подтвердите добавление молока и яиц в список покупок.' },
    { toolCalls: [call('get_shopping_list', {})] },
    (request) => {
      const payload = lastToolPayload(request);
      if (!payload.ok || !payload.result) throw new Error('get_shopping_list должен вернуть ok');
      const items = payload.result.items as Array<{ id: string; name: string; amount: string }>;
      const milk = items.find((item) => item.name === 'Молоко');
      const eggs = items.find((item) => item.name === 'Яйца');
      if (!milk || !eggs) throw new Error('Android должен видеть продукты, добавленные из веба');
      return { toolCalls: [call('update_shopping_item', { itemId: eggs.id, done: true })] };
    },
    { content: 'Вижу список с веба. Подтвердите, что яйца уже куплены.' },
  ]);
  const ctx = setup(provider);
  try {
    // Веб добавляет продукты в список покупок.
    const webChat = await chat(ctx, 'Добавь в список покупок молоко 1 л и яйца 10 шт.', { client: 'web' });
    const webBody = AssistantChatResponseSchema.parse(webChat.json());
    assert.equal(webBody.status, 'awaiting_confirmation');
    assert.equal(webBody.toolCalls[0]!.name, 'add_to_shopping_list');
    assert.match(webBody.pendingConfirmation!.summary, /молоко/i);
    const webConfirmed = await confirm(ctx, webBody.pendingConfirmation!.id, true, 'web');
    const webConfirmedBody = AssistantChatResponseSchema.parse(webConfirmed.json());
    assert.match(webConfirmedBody.reply, /добавил в список покупок 2 продукта/);

    // Android видит тот же список, находит id яиц и просит отметить их купленными.
    const androidChat = await chat(ctx, 'Что в списке покупок? Отметь яйца купленными.', { client: 'android' });
    assert.equal(androidChat.statusCode, 200);
    const androidBody = AssistantChatResponseSchema.parse(androidChat.json());
    assert.equal(androidBody.client, 'android');
    assert.equal(androidBody.status, 'awaiting_confirmation');
    assert.equal(androidBody.toolCalls[0]!.name, 'get_shopping_list');
    assert.equal(androidBody.toolCalls[0]!.status, 'ok');
    assert.equal(androidBody.toolCalls[1]!.name, 'update_shopping_item');
    assert.equal(androidBody.toolCalls[1]!.status, 'awaiting_confirmation');
    assert.match(androidBody.pendingConfirmation!.summary, /Отметить «Яйца» как купленный/);

    const androidConfirmed = await confirm(ctx, androidBody.pendingConfirmation!.id, true, 'android');
    const androidConfirmedBody = AssistantChatResponseSchema.parse(androidConfirmed.json());
    assert.equal(androidConfirmedBody.reply, 'Готово: «Яйца» отмечен как купленный.');
    assert.equal(androidConfirmedBody.toolCalls[0]!.status, 'ok');

    const list = await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' });
    const listBody = ShoppingListResponseSchema.parse(list.json());
    assert.equal(listBody.total, 2);
    assert.equal(listBody.openCount, 1);
    const eggs = listBody.items.find((item) => item.name === 'Яйца');
    const milk = listBody.items.find((item) => item.name === 'Молоко');
    assert.equal(eggs?.done, true);
    assert.equal(milk?.done, false);
    assert.equal(milk?.amount, '1 л');
  } finally {
    await ctx.close();
  }
});

test('несколько читающих инструментов подряд: count → filter → get_recipe', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('count_recipes', { ingredient: 'помидоры', excludeIngredient: 'огурцы' })] },
    (request) => {
      const payload = lastToolPayload(request);
      if (!payload.ok || payload.result?.count !== 1) throw new Error('count_recipes должен вернуть 1');
      return { toolCalls: [call('filter_recipes', { category: 'Завтраки', maxTimeMinutes: 20 })] };
    },
    (request) => {
      const payload = lastToolPayload(request);
      const items = payload.result?.items as Array<{ id: string }> | undefined;
      if (items?.[0]?.id !== 'wb-omelet') throw new Error('filter_recipes должен вернуть wb-omelet');
      return { toolCalls: [call('get_recipe', { recipeId: 'wb-omelet' })] };
    },
    (request) => {
      const payload = lastToolPayload(request);
      const result = payload.result as { steps?: string[]; ingredients?: unknown[] } | undefined;
      if (!payload.ok || result?.steps?.length !== 2 || result.ingredients?.length !== 4) {
        throw new Error('get_recipe должен вернуть полный рецепт');
      }
      return { content: 'Подходящий завтрак — «Омлет с помидорами и сыром» (wb-omelet), 15 минут.' };
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Сколько рецептов с помидорами без огурцов? Что из этого можно приготовить на завтрак до 20 минут?');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'completed');
    assert.equal(body.toolCalls.length, 3);
    assert.deepEqual(
      body.toolCalls.map((item) => [item.name, item.status]),
      [
        ['count_recipes', 'ok'],
        ['filter_recipes', 'ok'],
        ['get_recipe', 'ok'],
      ],
    );
    assert.match(body.toolCalls[0]!.summary, /1 из 3/);
    assert.match(body.reply, /wb-omelet/);
    assert.equal(body.pendingConfirmation, null);
  } finally {
    await ctx.close();
  }
});

test('get_shopping_list → update_shopping_item: изменение по itemId требует подтверждения', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('add_to_shopping_list', { items: [{ name: 'Молоко', amount: '1 л' }, { name: 'Яйца', amount: '10 шт.' }] })] },
    { content: 'Подтвердите добавление в список покупок.' },
    { toolCalls: [call('get_shopping_list', {})] },
    (request) => {
      const payload = lastToolPayload(request);
      if (!payload.ok || !payload.result) throw new Error('get_shopping_list должен вернуть ok');
      const items = payload.result.items as Array<{ id: string; name: string }>;
      const milk = items.find((item) => item.name === 'Молоко');
      if (!milk) throw new Error('в списке нет молока');
      return { toolCalls: [call('update_shopping_item', { itemId: milk.id, done: true })] };
    },
    { content: 'Подтвердите: отметить «Молоко» купленным.' },
  ]);
  const ctx = setup(provider);
  try {
    const first = await chat(ctx, 'Добавь в список покупок молоко 1 л и яйца 10 шт.');
    const firstBody = AssistantChatResponseSchema.parse(first.json());
    assert.equal(firstBody.status, 'awaiting_confirmation');
    assert.equal(firstBody.pendingConfirmation?.tool, 'add_to_shopping_list');
    const firstConfirm = await confirm(ctx, firstBody.pendingConfirmation!.id, true);
    assert.equal(firstConfirm.statusCode, 200);
    const firstConfirmBody = AssistantChatResponseSchema.parse(firstConfirm.json());
    assert.match(firstConfirmBody.reply, /добавил в список покупок 2 продукта/);

    const second = await chat(ctx, 'Отметь молоко купленным', {
      conversationId: firstBody.conversationId,
    });
    const secondBody = AssistantChatResponseSchema.parse(second.json());
    assert.equal(secondBody.conversationId, firstBody.conversationId);
    assert.equal(secondBody.status, 'awaiting_confirmation');
    assert.deepEqual(
      secondBody.toolCalls.map((item) => [item.name, item.status]),
      [
        ['get_shopping_list', 'ok'],
        ['update_shopping_item', 'awaiting_confirmation'],
      ],
    );
    assert.equal(secondBody.pendingConfirmation?.tool, 'update_shopping_item');
    assert.equal(secondBody.pendingConfirmation?.args.done, true);
    assert.match(secondBody.pendingConfirmation!.summary, /Отметить «Молоко» как купленный/);
    assert.ok(secondBody.pendingConfirmation!.details.some((line) => line.includes('не куплено → куплено')));

    // До подтверждения статус не изменился.
    const before = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' })).json(),
    );
    assert.equal(before.openCount, 2);

    const secondConfirm = await confirm(ctx, secondBody.pendingConfirmation!.id, true);
    const secondConfirmBody = AssistantChatResponseSchema.parse(secondConfirm.json());
    assert.equal(secondConfirmBody.reply, 'Готово: «Молоко» отмечен как купленный.');

    const after = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' })).json(),
    );
    assert.equal(after.total, 2);
    assert.equal(after.openCount, 1);
    assert.equal(after.items.find((item) => item.name === 'Молоко')?.done, true);
    assert.equal(after.items.find((item) => item.name === 'Яйца')?.done, false);

    // История диалога содержит оба хода и результаты подтверждений.
    const conversation = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/assistant/conversations/${firstBody.conversationId}`,
    });
    const conversationBody = AssistantConversationResponseSchema.parse(conversation.json());
    assert.equal(conversationBody.messages.length, 6);
    assert.equal(conversationBody.messages[1]!.confirmation?.status, 'confirmed');
    assert.equal(conversationBody.pendingConfirmation, null);
  } finally {
    await ctx.close();
  }
});

test('сценарий 4: отказ инструмента — помощник сообщает о проблеме, не выдумывает результат', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('get_recipe', { recipeId: 'wb-missing-404' })] },
    (request) => {
      const payload = lastToolPayload(request);
      if (payload.ok !== false || payload.error?.code !== 'RECIPE_NOT_FOUND') {
        throw new Error('модель должна получить ошибку RECIPE_NOT_FOUND');
      }
      return {
        content:
          'Не получилось открыть рецепт wb-missing-404: его нет ни в каталоге, ни в истории. Поэтому не могу назвать калории — проверьте название или id рецепта.',
      };
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Открой рецепт wb-missing-404 и скажи, сколько там калорий');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'completed');
    assert.equal(body.toolCalls.length, 1);
    assert.equal(body.toolCalls[0]!.name, 'get_recipe');
    assert.equal(body.toolCalls[0]!.status, 'error');
    assert.match(body.toolCalls[0]!.summary, /не найден/);
    assert.match(body.reply, /Не получилось/);
    assert.equal(body.pendingConfirmation, null);
    assert.equal(ctx.store.countFavorites(), 0);
  } finally {
    await ctx.close();
  }
});

test('отказ инструмента: внутренняя ошибка не раскрывается и не превращается в выдумку', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [call('list_favorites', {})] },
    (request) => {
      const payload = lastToolPayload(request);
      if (payload.ok !== false || payload.error?.code !== 'TOOL_FAILED') {
        throw new Error('ожидалась ошибка TOOL_FAILED');
      }
      if (payload.error.message.includes('SQLITE_BUSY')) {
        throw new Error('внутренние детали ошибки не должны попадать в модель и пользователю');
      }
      return { content: 'Не смог получить избранное: инструмент вернул внутреннюю ошибку. Попробуйте ещё раз позже.' };
    },
  ]);
  const ctx = setup(provider);
  try {
    const original = ctx.store.listFavorites.bind(ctx.store);
    ctx.store.listFavorites = () => {
      throw new Error('SQLITE_BUSY: database is locked');
    };
    try {
      const response = await chat(ctx, 'Что у меня в избранном?');
      assert.equal(response.statusCode, 200);
      const body = AssistantChatResponseSchema.parse(response.json());
      assert.equal(body.toolCalls[0]!.status, 'error');
      assert.doesNotMatch(body.toolCalls[0]!.summary, /SQLITE_BUSY/);
      assert.match(body.reply, /Не смог/);
    } finally {
      ctx.store.listFavorites = original;
    }
  } finally {
    await ctx.close();
  }
});

test('некорректные аргументы инструмента возвращаются модели как ошибка', async () => {
  const provider = new ScriptedChatProvider([
    { toolCalls: [{ id: 'bad_json', name: 'get_recipe', arguments: '{not-json' }] },
    { toolCalls: [call('get_recipe', {})] },
    (request) => {
      const payload = lastToolPayload(request);
      if (payload.ok !== false || payload.error?.code !== 'INVALID_ARGUMENTS') {
        throw new Error('ожидалась ошибка INVALID_ARGUMENTS');
      }
      return { content: 'Уточните, пожалуйста, какой именно рецепт открыть: не хватает id.' };
    },
  ]);
  const ctx = setup(provider);
  try {
    const response = await chat(ctx, 'Открой рецепт');
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(response.statusCode, 200);
    assert.equal(body.toolCalls.length, 2);
    assert.equal(body.toolCalls[0]!.status, 'error');
    assert.equal(body.toolCalls[1]!.status, 'error');
    assert.match(body.reply, /Уточните/);
  } finally {
    await ctx.close();
  }
});

test('валидация, лимит AI на IP, диалог не найден и дневной бюджет', async () => {
  const provider = new ScriptedChatProvider([{ content: 'Привет! Чем помочь?' }]);
  const limited = setup(provider, { rateLimiter: new RateLimiter(3, 60_000) });
  try {
    // Невалидное сообщение списывает вес запроса (3), но не вызывает модель.
    const bad = await chat(limited, 'x');
    assert.equal(bad.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(bad.json()).error.code, 'VALIDATION_ERROR');
    assert.equal(provider.calls.length, 0);
    const throttled = await chat(limited, 'Привет, помоги с рецептом');
    assert.equal(throttled.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(throttled.json()).error.code, 'RATE_LIMITED');
    assert.ok(Number(throttled.headers['retry-after']) >= 1);

    const unknownConversation = await chat(limited, 'Привет', { conversationId: 'conv_missing1' });
    assert.equal(unknownConversation.statusCode, 429); // лимитер срабатывает раньше обработчика
  } finally {
    await limited.close();
  }

  const normal = setup(new ScriptedChatProvider([{ content: 'Привет! Чем помочь?' }]));
  try {
    const missing = await chat(normal, 'Привет, помоги', { conversationId: 'conv_missing1' });
    assert.equal(missing.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(missing.json()).error.code, 'CONVERSATION_NOT_FOUND');
    const tooLong = await chat(normal, 'а'.repeat(1001));
    assert.equal(tooLong.statusCode, 400);
    const badConfirm = await normal.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/confirm',
      payload: { confirmationId: 'conf_1', approve: 'да' },
    });
    assert.equal(badConfirm.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(badConfirm.json()).error.code, 'VALIDATION_ERROR');
  } finally {
    await normal.close();
  }

  // Дневной бюджет: первый шаг агента прошёл, второй упёрся в лимит → 429 без выдуманного ответа.
  const budgeted = setup(new ScriptedChatProvider([{ toolCalls: [call('search_recipes', { query: 'суп' })] }]), {
    wrapProvider: (inner, store) => new BudgetedProvider(inner, store, 1),
  });
  try {
    const response = await chat(budgeted, 'Найди суп');
    assert.equal(response.statusCode, 429);
    assert.equal(ErrorResponseSchema.parse(response.json()).error.code, 'AI_BUDGET_EXCEEDED');
    assert.equal(budgeted.store.getDailyAiCalls(new Date().toISOString().slice(0, 10)), 1);
  } finally {
    await budgeted.close();
  }

  // Если подтверждение уже создано, сбой финальной реплики из-за бюджета не теряет карточку.
  const pendingBudget = setup(new ScriptedChatProvider([{ toolCalls: [call('save_favorite', { recipeId: 'wb-omelet' })] }]), {
    wrapProvider: (inner, store) => new BudgetedProvider(inner, store, 1),
  });
  try {
    const response = await chat(pendingBudget, 'Сохрани омлет в избранное');
    assert.equal(response.statusCode, 200);
    const body = AssistantChatResponseSchema.parse(response.json());
    assert.equal(body.status, 'awaiting_confirmation');
    assert.ok(body.pendingConfirmation);
    assert.match(body.reply, /Подтвердите/);
    const confirmed = await confirm(pendingBudget, body.pendingConfirmation!.id, true);
    assert.equal(confirmed.statusCode, 200);
    assert.equal(pendingBudget.store.countFavorites(), 1);
  } finally {
    await pendingBudget.close();
  }
});
