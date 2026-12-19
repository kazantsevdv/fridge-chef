import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  AuthResponseSchema,
  CatalogFileSchema,
  ErrorResponseSchema,
  FavoritesResponseSchema,
  IngredientDictionarySchema,
  MeResponseSchema,
  MenuListResponseSchema,
  MenuSchema,
  MenuToShoppingListResponseSchema,
  RecipeListResponseSchema,
  RecipeSchema,
  ShoppingListResponseSchema,
  type CatalogFile,
  type IngredientDictionary,
} from '@fridge-chef/contracts';
import { buildApp } from '../src/app.js';
import { Catalog } from '../src/catalog.js';
import type { AppConfig } from '../src/config.js';
import { RecipeStore } from '../src/db.js';
import type {
  LlmChatRequest,
  LlmChatResponse,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmProvider,
  LlmToolCall,
} from '../src/ai/provider.js';

const GENERATED_AT = '2026-12-19T00:00:00.000Z';

function sampleCatalogFile(): CatalogFile {
  const recipe = (
    id: string,
    title: string,
    category: string,
    timeMinutes: number,
    servings: number,
    ingredients: Array<{ id: string; name: string; amount: number | null; unit: string | null; pantry?: boolean; note?: string; amountText: string }>,
    steps: string[],
    tags: string[],
  ) => ({
    id,
    title,
    description: `Описание: ${title}.`,
    category,
    cuisines: ['русская'],
    timeMinutes,
    servings,
    ingredients: ingredients.map((item) => ({
      id: item.id,
      name: item.name,
      amount: item.amount,
      unit: item.unit,
      note: item.note ?? null,
      amountText: item.amountText,
      pantry: item.pantry ?? false,
    })),
    steps,
    kbjuPerServing: null,
    tip: null,
    tags,
    source: {
      name: 'Викиучебник',
      url: `https://ru.wikibooks.org/wiki/Рецепт:${encodeURIComponent(title)}`,
      revision: 1,
      license: 'CC BY-SA 4.0',
    },
  });

  return CatalogFileSchema.parse({
    version: 'test-2026.12.19',
    generatedAt: GENERATED_AT,
    license: 'CC BY-SA 4.0',
    sourceNote: 'Викиучебник, тестовые данные',
    recipes: [
      recipe(
        'wb-omelet',
        'Омлет с помидорами и сыром',
        'Завтраки',
        15,
        2,
        [
          { id: 'egg', name: 'Яйцо', amount: 4, unit: 'шт.', amountText: '4 шт.' },
          { id: 'tomato', name: 'Помидоры', amount: 2, unit: 'шт.', amountText: '2 шт.' },
          { id: 'cheese', name: 'Сыр', amount: 80, unit: 'г', amountText: '80 г' },
          { id: 'salt', name: 'Соль', amount: null, unit: null, pantry: true, note: 'по вкусу', amountText: 'по вкусу' },
        ],
        ['Взбейте яйца с солью.', 'Обжарьте помидоры на сковороде и залейте яйцами.'],
        ['завтрак'],
      ),
      recipe(
        'wb-soup',
        'Картофельный суп с курицей',
        'Супы',
        45,
        4,
        [
          { id: 'potato', name: 'Картофель', amount: 4, unit: 'шт.', amountText: '4 шт.' },
          { id: 'chicken', name: 'Курица', amount: 400, unit: 'г', amountText: '400 г' },
          { id: 'water', name: 'Вода', amount: 2, unit: 'л', pantry: true, amountText: '2 л' },
          { id: 'salt', name: 'Соль', amount: null, unit: null, pantry: true, note: 'по вкусу', amountText: 'по вкусу' },
        ],
        ['Сварите курицу.', 'Добавьте картофель и варите до готовности.'],
        ['суп'],
      ),
      recipe(
        'wb-salad',
        'Салат из огурцов и помидоров',
        'Салаты',
        10,
        2,
        [
          { id: 'cucumber', name: 'Огурцы', amount: 2, unit: 'шт.', amountText: '2 шт.' },
          { id: 'tomato', name: 'Помидоры', amount: 2, unit: 'шт.', amountText: '2 шт.' },
          { id: 'salt', name: 'Соль', amount: null, unit: null, pantry: true, note: 'по вкусу', amountText: 'по вкусу' },
          { id: 'oil', name: 'Растительное масло', amount: 2, unit: 'ст. л.', pantry: true, amountText: '2 ст. л.' },
        ],
        ['Нарежьте овощи.', 'Посолите и заправьте маслом.'],
        ['салат'],
      ),
      recipe(
        'wb-bake',
        'Запечённая курица с картофелем',
        'Основные блюда',
        60,
        4,
        [
          { id: 'chicken', name: 'Курица', amount: 600, unit: 'г', amountText: '600 г' },
          { id: 'potato', name: 'Картофель', amount: 6, unit: 'шт.', amountText: '6 шт.' },
          { id: 'cheese', name: 'Сыр', amount: 100, unit: 'г', amountText: '100 г' },
          { id: 'salt', name: 'Соль', amount: null, unit: null, pantry: true, note: 'по вкусу', amountText: 'по вкусу' },
        ],
        ['Выложите курицу с картофелем в форму.', 'Запекайте в духовке 50 минут.'],
        ['ужин'],
      ),
      recipe(
        'wb-pasta',
        'Макароны с сыром',
        'Основные блюда',
        20,
        2,
        [
          { id: 'pasta', name: 'Макароны', amount: 200, unit: 'г', amountText: '200 г' },
          { id: 'cheese', name: 'Сыр', amount: 100, unit: 'г', amountText: '100 г' },
          { id: 'butter', name: 'Сливочное масло', amount: 20, unit: 'г', amountText: '20 г' },
          { id: 'salt', name: 'Соль', amount: null, unit: null, pantry: true, note: 'по вкусу', amountText: 'по вкусу' },
        ],
        ['Отварите макароны.', 'Смешайте с сыром и маслом.'],
        ['ужин'],
      ),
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
      { id: 'chicken', name: 'Курица', aliases: ['куриная грудка', 'куриное филе'], pantry: false, category: 'Мясо и птица' },
      { id: 'cucumber', name: 'Огурцы', aliases: ['огурец'], pantry: false, category: 'Овощи' },
      { id: 'pasta', name: 'Макароны', aliases: ['макаронные изделия'], pantry: false, category: 'Крупы и макароны' },
      { id: 'butter', name: 'Сливочное масло', aliases: ['масло сливочное'], pantry: false, category: 'Молочные продукты' },
      { id: 'salt', name: 'Соль', aliases: [], pantry: true, category: 'Базовые продукты' },
      { id: 'water', name: 'Вода', aliases: [], pantry: true, category: 'Базовые продукты' },
      { id: 'oil', name: 'Растительное масло', aliases: ['масло растительное'], pantry: true, category: 'Базовые продукты' },
    ],
  });
}

type JsonStep = { data: unknown };
type ChatStep = { content?: string | null; toolCalls?: LlmToolCall[] };

class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  private readonly jsonSteps: JsonStep[];
  private readonly chatSteps: ChatStep[];

  constructor(steps: { json?: JsonStep[]; chat?: ChatStep[] } = {}) {
    this.jsonSteps = steps.json ?? [];
    this.chatSteps = steps.chat ?? [];
  }

  async completeJson(_request: LlmJsonRequest): Promise<LlmJsonResponse> {
    const step = this.jsonSteps.shift();
    if (!step) throw new Error('json script exhausted');
    return { data: step.data, model: 'fake-model', usage: null };
  }

  async completeChat(_request: LlmChatRequest): Promise<LlmChatResponse> {
    const step = this.chatSteps.shift();
    if (!step) throw new Error('chat script exhausted');
    return {
      content: step.content ?? null,
      toolCalls: step.toolCalls ?? [],
      model: 'fake-model',
      usage: null,
    };
  }
}

let callCounter = 0;
function call(name: string, args: unknown): LlmToolCall {
  callCounter += 1;
  return { id: `call_${callCounter}`, name, arguments: JSON.stringify(args) };
}

interface TestContext {
  app: ReturnType<typeof buildApp>;
  store: RecipeStore;
  dir: string;
  close(): Promise<void>;
}

function setup(provider = new ScriptedProvider(), existingDir?: string): TestContext {
  const dir = existingDir ?? mkdtempSync(join(tmpdir(), 'fridge-chef-auth-menu-'));
  const catalog = new Catalog(sampleCatalogFile(), sampleDictionary());
  const store = new RecipeStore(dir);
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
  const app = buildApp({ config, catalog, store, provider });
  return {
    app,
    store,
    dir,
    close: async () => {
      await app.close();
      if (!existingDir) rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function register(ctx: TestContext, email: string, password = 'password123', name?: string) {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password, ...(name ? { name } : {}) },
  });
  return { response, body: response.statusCode === 201 ? AuthResponseSchema.parse(response.json()) : null };
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

function setCookies(response: { headers: Record<string, unknown> }): string[] {
  const raw = response.headers['set-cookie'];
  if (!raw) return [];
  return Array.isArray(raw) ? raw.map(String) : [String(raw)];
}

async function createMenu(
  ctx: TestContext,
  payload: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return ctx.app.inject({ method: 'POST', url: '/api/v1/menus', headers, payload });
}

/* ------------------------------------------------------------------ */
/* Аккаунты и сессии                                                   */
/* ------------------------------------------------------------------ */

test('регистрация, вход, профиль, выход: cookie и Bearer, нормализация email', async () => {
  const ctx = setup();
  try {
    const { response, body } = await register(ctx, '  Alice@Example.COM ', 'password123', 'Алиса');
    assert.equal(response.statusCode, 201);
    assert.ok(body);
    assert.equal(body.user.email, 'alice@example.com');
    assert.equal(body.user.name, 'Алиса');
    assert.match(body.user.id, /^usr_[a-z0-9]{16}$/);
    assert.ok(body.token.length >= 32);
    const setCookie = String(response.headers['set-cookie']);
    assert.match(setCookie, /fc_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);

    const meAnonymous = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    assert.equal(meAnonymous.statusCode, 200);
    assert.equal(MeResponseSchema.parse(meAnonymous.json()).user, null);

    const cookieHeader = setCookie.split(';')[0]!;
    const meCookie = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: cookieHeader } });
    assert.equal(MeResponseSchema.parse(meCookie.json()).user?.email, 'alice@example.com');

    const meBearer = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(body.token) });
    assert.equal(MeResponseSchema.parse(meBearer.json()).user?.id, body.user.id);

    const duplicate = await register(ctx, 'alice@example.com');
    assert.equal(duplicate.response.statusCode, 409);
    assert.equal(ErrorResponseSchema.parse(duplicate.response.json()).error.code, 'EMAIL_TAKEN');

    const badEmail = await register(ctx, 'not-an-email');
    assert.equal(badEmail.response.statusCode, 400);
    const shortPassword = await register(ctx, 'bob@example.com', 'short');
    assert.equal(shortPassword.response.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(shortPassword.response.json()).error.code, 'VALIDATION_ERROR');

    const wrongLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'alice@example.com', password: 'wrong-password' },
    });
    assert.equal(wrongLogin.statusCode, 401);
    assert.equal(ErrorResponseSchema.parse(wrongLogin.json()).error.code, 'INVALID_CREDENTIALS');

    // Несуществующий email отвечает той же ошибкой (и тоже прогоняет scrypt по хешу-заглушке).
    const unknownLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nobody@example.com', password: 'wrong-password' },
    });
    assert.equal(unknownLogin.statusCode, 401);
    assert.equal(ErrorResponseSchema.parse(unknownLogin.json()).error.code, 'INVALID_CREDENTIALS');

    // Cookie за HTTPS-прокси получает флаг Secure, а ответы API — Cache-Control: no-store.
    const secureLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-forwarded-proto': 'https' },
      payload: { email: 'alice@example.com', password: 'password123' },
    });
    assert.equal(secureLogin.statusCode, 200);
    assert.match(String(secureLogin.headers['set-cookie']), /; Secure/);
    assert.equal(secureLogin.headers['cache-control'], 'no-store');

    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ALICE@example.com', password: 'password123' },
    });
    assert.equal(login.statusCode, 200);
    const loginBody = AuthResponseSchema.parse(login.json());
    assert.equal(loginBody.user.id, body.user.id);
    assert.notEqual(loginBody.token, body.token);

    const logout = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: bearer(loginBody.token),
    });
    assert.equal(logout.statusCode, 200);
    assert.deepEqual(logout.json(), { ok: true });
    assert.match(String(logout.headers['set-cookie']), /Max-Age=0/);

    const meAfterLogout = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: bearer(loginBody.token),
    });
    assert.equal(MeResponseSchema.parse(meAfterLogout.json()).user, null);

    // Первая сессия (cookie) осталась активной после выхода из второй.
    const meStill = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: cookieHeader } });
    assert.equal(MeResponseSchema.parse(meStill.json()).user?.id, body.user.id);
  } finally {
    await ctx.close();
  }
});

test('персонализация: история, избранное, покупки, диалоги и меню изолированы по пользователям', async () => {
  const provider = new ScriptedProvider({
    json: [
      { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все продукты есть.' } },
      { data: { decision: 'catalog', catalogId: 'wb-omelet', reason: 'Все продукты есть.' } },
      { data: { decision: 'catalog', catalogId: 'wb-salad', reason: 'Лёгкий салат.' } },
    ],
    chat: [
      { toolCalls: [call('search_recipes', { ingredients: ['яйца', 'помидоры'] })] },
      { toolCalls: [call('save_favorite', { recipeId: 'wb-omelet' })] },
      { content: 'Подтвердите добавление в избранное.' },
      { toolCalls: [call('save_favorite', { recipeId: 'wb-omelet' })] },
      { content: 'Подтвердите добавление в избранное.' },
      { toolCalls: [call('add_to_shopping_list', { items: [{ name: 'Молоко', amount: '1 л' }] })] },
      { content: 'Подтвердите добавление молока.' },
    ],
  });
  const ctx = setup(provider);
  try {
    const alice = (await register(ctx, 'alice@example.com', 'password123', 'Алиса')).body!;
    const bob = (await register(ctx, 'bob@example.com', 'password123', 'Боб')).body!;

    // История рецептов: рецепт Алисы не виден Бобу и гостю, и открыть его по id нельзя.
    const recipeResponse = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/recipes',
      headers: { ...bearer(alice.token), 'x-client': 'web' },
      payload: { ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30, servings: 2 },
    });
    assert.equal(recipeResponse.statusCode, 201);
    const recipe = RecipeSchema.parse(recipeResponse.json());

    const aliceHistory = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes', headers: bearer(alice.token) });
    assert.equal(RecipeListResponseSchema.parse(aliceHistory.json()).total, 1);
    const bobHistory = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes', headers: bearer(bob.token) });
    assert.equal(RecipeListResponseSchema.parse(bobHistory.json()).total, 0);
    const guestHistory = await ctx.app.inject({ method: 'GET', url: '/api/v1/recipes' });
    assert.equal(RecipeListResponseSchema.parse(guestHistory.json()).total, 0);

    const bobGetRecipe = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipe.id}`,
      headers: bearer(bob.token),
    });
    assert.equal(bobGetRecipe.statusCode, 404);
    const aliceGetRecipe = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/recipes/${recipe.id}`,
      headers: bearer(alice.token),
    });
    assert.equal(aliceGetRecipe.statusCode, 200);

    // Помощник: диалог и подтверждение Алисы недоступны Бобу.
    const aliceChat = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { ...bearer(alice.token), 'x-client': 'web' },
      payload: { message: 'Найди рецепт сырников и сохрани первый в избранное' },
    });
    assert.equal(aliceChat.statusCode, 200);
    const aliceChatBody = aliceChat.json() as {
      conversationId: string;
      pendingConfirmation: { id: string } | null;
      status: string;
    };
    assert.equal(aliceChatBody.status, 'awaiting_confirmation');
    assert.ok(aliceChatBody.pendingConfirmation);

    const bobConfirm = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/confirm',
      headers: { ...bearer(bob.token), 'x-client': 'web' },
      payload: { confirmationId: aliceChatBody.pendingConfirmation!.id, approve: true },
    });
    assert.equal(bobConfirm.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(bobConfirm.json()).error.code, 'CONFIRMATION_NOT_FOUND');

    const bobConversation = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/assistant/conversations/${aliceChatBody.conversationId}`,
      headers: bearer(bob.token),
    });
    assert.equal(bobConversation.statusCode, 404);
    const bobContinue = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { ...bearer(bob.token), 'x-client': 'web' },
      payload: { message: 'Продолжим диалог', conversationId: aliceChatBody.conversationId },
    });
    assert.equal(bobContinue.statusCode, 404);

    const aliceConfirm = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/confirm',
      headers: { ...bearer(alice.token), 'x-client': 'web' },
      payload: { confirmationId: aliceChatBody.pendingConfirmation!.id, approve: true },
    });
    assert.equal(aliceConfirm.statusCode, 200);

    const aliceFavorites = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: bearer(alice.token) });
    assert.equal(FavoritesResponseSchema.parse(aliceFavorites.json()).total, 1);
    const bobFavorites = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: bearer(bob.token) });
    assert.equal(FavoritesResponseSchema.parse(bobFavorites.json()).total, 0);
    const guestFavorites = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
    assert.equal(FavoritesResponseSchema.parse(guestFavorites.json()).total, 0);

    // Боб тоже может сохранить тот же рецепт в своё избранное (составной ключ user_id + recipe_id).
    const bobChat = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { ...bearer(bob.token), 'x-client': 'android' },
      payload: { message: 'Сохрани омлет в избранное' },
    });
    const bobChatBody = bobChat.json() as { pendingConfirmation: { id: string } | null };
    const bobConfirmOwn = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/confirm',
      headers: { ...bearer(bob.token), 'x-client': 'android' },
      payload: { confirmationId: bobChatBody.pendingConfirmation!.id, approve: true },
    });
    assert.equal(bobConfirmOwn.statusCode, 200);
    const bothFavorites = await Promise.all([
      ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: bearer(alice.token) }),
      ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: bearer(bob.token) }),
    ]);
    assert.equal(FavoritesResponseSchema.parse(bothFavorites[0].json()).total, 1);
    assert.equal(FavoritesResponseSchema.parse(bothFavorites[1].json()).total, 1);

    // Список покупок Алисы не виден Бобу и гостю.
    const aliceShopChat = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: { ...bearer(alice.token), 'x-client': 'web' },
      payload: { message: 'Добавь в список покупок молоко 1 л' },
    });
    const aliceShopConfirm = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/confirm',
      headers: { ...bearer(alice.token), 'x-client': 'web' },
      payload: {
        confirmationId: (aliceShopChat.json() as { pendingConfirmation: { id: string } }).pendingConfirmation.id,
        approve: true,
      },
    });
    assert.equal(aliceShopConfirm.statusCode, 200);

    const aliceList = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bearer(alice.token) })).json(),
    );
    assert.equal(aliceList.total, 1);
    assert.equal(aliceList.items[0]?.name, 'Молоко');
    const bobList = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bearer(bob.token) })).json(),
    );
    assert.equal(bobList.total, 0);
    const guestList = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' })).json(),
    );
    assert.equal(guestList.total, 0);

    // Меню Алисы не видно Бобу и гостю.
    const aliceMenuResponse = await createMenu(
      ctx,
      { ingredients: ['яйца', 'помидоры', 'сыр'], days: 2, timeMinutes: 45, servings: 2 },
      bearer(alice.token),
    );
    assert.equal(aliceMenuResponse.statusCode, 201);
    const aliceMenu = MenuSchema.parse(aliceMenuResponse.json());

    const aliceMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bearer(alice.token) })).json(),
    );
    assert.equal(aliceMenus.total, 1);
    const bobMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bearer(bob.token) })).json(),
    );
    assert.equal(bobMenus.total, 0);
    const guestMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus' })).json(),
    );
    assert.equal(guestMenus.total, 0);

    const bobGetMenu = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/menus/${aliceMenu.id}`,
      headers: bearer(bob.token),
    });
    assert.equal(bobGetMenu.statusCode, 404);
    const bobMenuShopping = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/menus/${aliceMenu.id}/shopping-list`,
      headers: bearer(bob.token),
    });
    assert.equal(bobMenuShopping.statusCode, 404);
  } finally {
    await ctx.close();
  }
});

test('миграция старой базы: данные дня 34 остаются в гостевом режиме и не видны пользователю', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fridge-chef-migrate-'));
  const legacy = new DatabaseSync(join(dir, 'fridge-chef.sqlite'));
  legacy.exec(`
    CREATE TABLE favorites (
      recipe_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      time_minutes INTEGER NOT NULL,
      category TEXT,
      saved_at TEXT NOT NULL
    );
    CREATE TABLE shopping_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      amount TEXT NOT NULL DEFAULT '',
      done INTEGER NOT NULL DEFAULT 0,
      source_recipe_id TEXT,
      source_title TEXT,
      client TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO favorites (recipe_id, kind, title, time_minutes, category, saved_at)
      VALUES ('wb-old', 'catalog', 'Старый рецепт', 20, 'Супы', '2026-12-18T10:00:00.000Z');
    INSERT INTO shopping_items (id, name, amount, done, client, created_at, updated_at)
      VALUES ('shop_old', 'Хлеб', '1 шт.', 0, 'web', '2026-12-18T10:00:00.000Z', '2026-12-18T10:00:00.000Z');
  `);
  legacy.close();

  const ctx = setup(new ScriptedProvider(), dir);
  try {
    assert.equal(ctx.store.countFavorites('guest'), 1);
    assert.equal(ctx.store.getFavorite('wb-old', 'guest')?.title, 'Старый рецепт');
    assert.equal(ctx.store.listShoppingItems(true, 'guest')[0]?.name, 'Хлеб');
    assert.equal(ctx.store.countFavorites('usr_someone'), 0);

    // Составной ключ: тот же рецепт можно сохранить в избранное пользователя.
    const added = ctx.store.addFavorite(
      {
        recipeId: 'wb-old',
        kind: 'catalog',
        title: 'Старый рецепт',
        timeMinutes: 20,
        category: 'Супы',
        savedAt: '2026-12-19T10:00:00.000Z',
      },
      'usr_someone',
    );
    assert.equal(added.created, true);
    assert.equal(ctx.store.countFavorites('guest'), 1);
    assert.equal(ctx.store.countFavorites('usr_someone'), 1);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* Меню на неделю                                                      */
/* ------------------------------------------------------------------ */

test('меню: детерминированный подбор, масштабирование порций и агрегация корзины', async () => {
  const ctx = setup();
  try {
    // Пул из двух рецептов до 15 минут: омлет и салат, у обоих есть помидоры.
    const response = await createMenu(
      ctx,
      { ingredients: [], days: 2, timeMinutes: 15, servings: 2, note: '' },
      { 'x-client': 'web' },
    );
    assert.equal(response.statusCode, 201);
    const menu = MenuSchema.parse(response.json());
    assert.equal(menu.days.length, 2);
    assert.deepEqual(menu.days.map((day) => day.day), [1, 2]);
    assert.deepEqual(
      new Set(menu.days.map((day) => day.catalogId)),
      new Set(['wb-omelet', 'wb-salad']),
    );
    assert.equal(menu.meta.aiUsed, false);
    assert.equal(menu.meta.client, 'web');
    assert.match(menu.meta.inputHash, /^[a-f0-9]{64}$/);
    assert.equal(menu.stats.days, 2);
    assert.equal(menu.stats.haveUsed, 0);
    assert.equal(menu.stats.haveTotal, 0);
    assert.equal(menu.stats.totalMinutes, 25);

    // Помидоры 2 шт. (омлет) + 2 шт. (салат) = 4 шт. в одной строке корзины на оба дня.
    const tomato = menu.basket.find((item) => item.ingredientId === 'tomato');
    assert.ok(tomato);
    assert.equal(tomato.name, 'Помидоры');
    assert.equal(tomato.amountText, '4 шт.');
    assert.deepEqual(tomato.days, [1, 2]);
    const basketIds = menu.basket.map((item) => item.ingredientId);
    assert.equal(new Set(basketIds).size, basketIds.length);
    assert.ok(!basketIds.includes('salt'), 'базовые продукты не попадают в корзину');
    assert.ok(basketIds.includes('egg'));
    assert.ok(basketIds.includes('cheese'));
    assert.ok(basketIds.includes('cucumber'));
    assert.equal(menu.stats.basketCount, menu.basket.length);
    assert.ok(menu.stats.repeatedProducts >= 1);

    // Помидоры есть дома: в корзину не попадают, haveUsed растёт.
    const withTomato = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: ['помидоры'], days: 2, timeMinutes: 15, servings: 2 })).json(),
    );
    assert.ok(!withTomato.basket.some((item) => item.ingredientId === 'tomato'));
    assert.equal(withTomato.stats.haveUsed, 1);
    assert.equal(withTomato.stats.haveTotal, 1);
    assert.ok(withTomato.days.every((day) => day.ingredients.find((item) => item.id === 'tomato')?.have));

    // Масштабирование порций: омлет на 4 порции — яйца 8 шт., сыр 160 г.
    const scaled = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: [], days: 1, timeMinutes: 15, servings: 4, excludeCatalogIds: ['wb-salad'] })).json(),
    );
    assert.equal(scaled.days.length, 1);
    assert.equal(scaled.days[0]?.catalogId, 'wb-omelet');
    assert.equal(scaled.days[0]?.servings, 4);
    const egg = scaled.days[0]?.ingredients.find((item) => item.id === 'egg');
    assert.equal(egg?.amountText, '8 шт.');
    const cheese = scaled.days[0]?.ingredients.find((item) => item.id === 'cheese');
    assert.equal(cheese?.amountText, '160 г');
    assert.equal(scaled.days[0]?.kbjuPerServing, null);
    assert.match(scaled.days[0]?.sourceUrl ?? '', /^https:\/\/ru\.wikibooks\.org\//);
  } finally {
    await ctx.close();
  }
});

test('меню: ограничения из пожелания, исключения, нехватка блюд и валидация', async () => {
  const ctx = setup();
  try {
    // «без духовки» исключает запечённую курицу (она есть в пуле до 60 минут).
    const noOven = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: [], days: 4, timeMinutes: 60, note: 'ужин, без духовки' })).json(),
    );
    // «ужин» убирает завтраки, «без духовки» — запечённую курицу; остаются суп, салат и макароны.
    assert.ok(noOven.days.every((day) => day.catalogId !== 'wb-bake' && day.catalogId !== 'wb-omelet'));
    assert.equal(noOven.days.length, 3);
    assert.deepEqual(
      new Set(noOven.days.map((day) => day.catalogId)),
      new Set(['wb-soup', 'wb-salad', 'wb-pasta']),
    );

    // Вегетарианское меню: без мяса и рыбы.
    const vegetarian = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: [], days: 4, timeMinutes: 60, note: 'вегетарианское' })).json(),
    );
    assert.ok(vegetarian.days.every((day) => day.catalogId !== 'wb-soup' && day.catalogId !== 'wb-bake'));
    assert.deepEqual(
      new Set(vegetarian.days.map((day) => day.catalogId)),
      new Set(['wb-omelet', 'wb-salad', 'wb-pasta']),
    );

    // excludeCatalogIds убирает выбранный рецепт.
    const excluded = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: [], days: 2, timeMinutes: 15, excludeCatalogIds: ['wb-omelet'] })).json(),
    );
    assert.deepEqual(excluded.days.map((day) => day.catalogId), ['wb-salad']);

    // Блюд меньше, чем дней: возвращаем сколько есть, честно отражая в stats.
    const fewer = MenuSchema.parse(
      (await createMenu(ctx, { ingredients: [], days: 7, timeMinutes: 20 })).json(),
    );
    assert.equal(fewer.days.length, 3);
    assert.equal(fewer.stats.days, 3);

    // Нет ни одного блюда под условия — понятная ошибка.
    const empty = await createMenu(ctx, {
      ingredients: [],
      days: 1,
      timeMinutes: 10,
      excludeCatalogIds: ['wb-salad'],
    });
    assert.equal(empty.statusCode, 422);
    assert.equal(ErrorResponseSchema.parse(empty.json()).error.code, 'MENU_NOT_POSSIBLE');

    // Валидация.
    const badDays = await createMenu(ctx, { days: 8 });
    assert.equal(badDays.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(badDays.json()).error.code, 'VALIDATION_ERROR');
    const badTime = await createMenu(ctx, { timeMinutes: 5 });
    assert.equal(badTime.statusCode, 400);
    const badServings = await createMenu(ctx, { servings: 20 });
    assert.equal(badServings.statusCode, 400);
  } finally {
    await ctx.close();
  }
});

test('меню → список покупок: агрегированные позиции, без дублей, с сохранением и открытием по id', async () => {
  const ctx = setup();
  try {
    const response = await createMenu(ctx, { ingredients: [], days: 2, timeMinutes: 15, servings: 2 });
    assert.equal(response.statusCode, 201);
    const menu = MenuSchema.parse(response.json());

    const added = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/menus/${menu.id}/shopping-list`,
      headers: { 'x-client': 'web' },
    });
    assert.equal(added.statusCode, 200);
    const addedBody = MenuToShoppingListResponseSchema.parse(added.json());
    assert.equal(addedBody.menuId, menu.id);
    assert.equal(addedBody.added.length, menu.basket.length);
    assert.equal(addedBody.skipped.length, 0);
    const tomato = addedBody.added.find((item) => item.name === 'Помидоры');
    assert.equal(tomato?.amount, '4 шт.');
    assert.equal(addedBody.shoppingList.openCount, menu.basket.length);

    // Повторное добавление не плодит дубли.
    const again = MenuToShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'POST', url: `/api/v1/menus/${menu.id}/shopping-list` })).json(),
    );
    assert.equal(again.added.length, 0);
    assert.equal(again.skipped.length, menu.basket.length);
    assert.equal(again.shoppingList.total, menu.basket.length);

    // Меню сохранилось и открывается по id из истории.
    const list = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus?limit=5' })).json(),
    );
    assert.equal(list.total, 1);
    assert.equal(list.catalogSize, 5);
    assert.equal(list.items[0]?.id, menu.id);

    const saved = await ctx.app.inject({ method: 'GET', url: `/api/v1/menus/${menu.id}` });
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(MenuSchema.parse(saved.json()), menu);

    const missing = await ctx.app.inject({ method: 'GET', url: '/api/v1/menus/menu_nope' });
    assert.equal(missing.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(missing.json()).error.code, 'MENU_NOT_FOUND');
  } finally {
    await ctx.close();
  }
});


test('гостевые профили: cookie fc_guest на браузер, X-Guest-Token на устройство, перенос данных при входе', async () => {
  const ctx = setup();
  try {
    // Браузер A: после согласия на cookie сервер выдаёт отдельную гостевую cookie.
    const aMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-cookie-consent': 'accepted' },
    });
    assert.equal(aMe.statusCode, 200);
    const aCookie = setCookies(aMe).find((cookie) => cookie.startsWith('fc_guest='));
    assert.ok(aCookie, 'ожидалась fc_guest');
    assert.match(aCookie, /HttpOnly/);
    assert.match(aCookie, /SameSite=Lax/);
    assert.match(aCookie, /Max-Age=15552000/);
    const aToken = aCookie.split(';')[0]!.slice('fc_guest='.length);
    assert.match(aToken, /^[A-Za-z0-9_-]{24,}$/);
    const aHeaders = { cookie: `fc_guest=${aToken}` };

    // Без согласия на cookie гостевая cookie не выдаётся — остаётся общий legacy-гость.
    const noConsent = await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites' });
    assert.equal(setCookies(noConsent).some((cookie) => cookie.startsWith('fc_guest=')), false);

    // Браузер B получает другой профиль.
    const bMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-cookie-consent': 'accepted' },
    });
    const bToken = setCookies(bMe)
      .find((cookie) => cookie.startsWith('fc_guest='))!
      .split(';')[0]!
      .slice('fc_guest='.length);
    assert.notEqual(aToken, bToken);
    const bHeaders = { cookie: `fc_guest=${bToken}` };

    // A собирает меню и добавляет корзину в список покупок.
    const aMenuResponse = await createMenu(ctx, { ingredients: [], days: 2, timeMinutes: 15, servings: 2 }, aHeaders);
    assert.equal(aMenuResponse.statusCode, 201);
    const aMenu = MenuSchema.parse(aMenuResponse.json());
    assert.ok(aMenu.basket.length > 0);
    const aAdded = MenuToShoppingListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/v1/menus/${aMenu.id}/shopping-list`,
          headers: aHeaders,
        })
      ).json(),
    );
    assert.equal(aAdded.added.length, aMenu.basket.length);

    // B и legacy-гость не видят данные A.
    const bShop = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bHeaders })).json(),
    );
    assert.equal(bShop.total, 0);
    const bMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bHeaders })).json(),
    );
    assert.equal(bMenus.total, 0);
    const legacyShop = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list' })).json(),
    );
    assert.equal(legacyShop.total, 0);

    // Регистрация из браузера A: данные переносятся в аккаунт, гостевая cookie очищается.
    const reg = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { ...aHeaders, 'x-cookie-consent': 'accepted' },
      payload: { email: 'guest-a@example.com', password: 'password123', name: 'Гость A' },
    });
    assert.equal(reg.statusCode, 201);
    const regBody = AuthResponseSchema.parse(reg.json());
    const regCookies = setCookies(reg);
    assert.ok(regCookies.some((cookie) => cookie.startsWith('fc_session=')));
    const cleared = regCookies.find((cookie) => cookie.startsWith('fc_guest='));
    assert.ok(cleared);
    assert.match(cleared, /Max-Age=0/);

    const userShop = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bearer(regBody.token) })).json(),
    );
    assert.equal(userShop.total, aMenu.basket.length);
    const userMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bearer(regBody.token) })).json(),
    );
    assert.equal(userMenus.total, 1);
    // Старая гостевая cookie A опустела, B не затронут.
    const aShopAfter = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: aHeaders })).json(),
    );
    assert.equal(aShopAfter.total, 0);
    const bShopAfter = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bHeaders })).json(),
    );
    assert.equal(bShopAfter.total, 0);

    // Устройство (Android/API) с X-Guest-Token: свой профиль без cookie.
    const deviceHeaders = { 'x-guest-token': 'device-guest-token-0123456789abcdef' };
    const dMe = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: deviceHeaders });
    assert.equal(setCookies(dMe).filter((cookie) => cookie.startsWith('fc_guest=')).length, 0);
    const dMenuResponse = await createMenu(ctx, { ingredients: [], days: 1, timeMinutes: 15 }, deviceHeaders);
    assert.equal(dMenuResponse.statusCode, 201);
    const dMenu = MenuSchema.parse(dMenuResponse.json());

    const otherDevice = MenuListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: '/api/v1/menus',
          headers: { 'x-guest-token': 'other-device-guest-token-0123456789abcdef' },
        })
      ).json(),
    );
    assert.equal(otherDevice.total, 0);
    const bMenusAfterDevice = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bHeaders })).json(),
    );
    assert.equal(bMenusAfterDevice.total, 0);

    // Вход в существующий аккаунт с устройства переносит гостевые данные в аккаунт.
    const bob = (await register(ctx, 'bob2@example.com', 'password123')).body!;
    const loginWithDevice = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: deviceHeaders,
      payload: { email: 'bob2@example.com', password: 'password123' },
    });
    assert.equal(loginWithDevice.statusCode, 200);
    const bobMenus = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: bearer(bob.token) })).json(),
    );
    assert.ok(bobMenus.items.some((menu) => menu.id === dMenu.id));
    const deviceMenusAfter = MenuListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/menus', headers: deviceHeaders })).json(),
    );
    assert.equal(deviceMenusAfter.total, 0);

    // Некорректный гостевой токен игнорируется — запрос уходит в legacy-guests.
    const badToken = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/favorites',
      headers: { 'x-guest-token': 'x' },
    });
    assert.equal(badToken.statusCode, 200);
    assert.equal(setCookies(badToken).length, 0);
  } finally {
    await ctx.close();
  }
});

test('избранное и список покупок: удаление по одному, очистка, отметка «куплено», изоляция владельцев', async () => {
  const ctx = setup();
  try {
    const alice = (await register(ctx, 'alice-fav@example.com', 'password123')).body!;
    const bob = (await register(ctx, 'bob-fav@example.com', 'password123')).body!;
    const favorite = (recipeId: string, title: string) => ({
      recipeId,
      kind: 'catalog' as const,
      title,
      timeMinutes: 20,
      category: 'Супы',
      savedAt: '2026-12-19T10:00:00.000Z',
    });
    ctx.store.addFavorite(favorite('wb-omelet', 'Омлет'), alice.user.id);
    ctx.store.addFavorite(favorite('wb-salad', 'Салат'), alice.user.id);
    ctx.store.addFavorite(favorite('wb-omelet', 'Омлет'), bob.user.id);

    // Алиса удаляет один рецепт; у Боба тот же рецепт остаётся.
    const delOne = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/favorites/wb-omelet',
      headers: bearer(alice.token),
    });
    assert.equal(delOne.statusCode, 200);
    const afterOne = FavoritesResponseSchema.parse(delOne.json());
    assert.deepEqual(afterOne.items.map((item) => item.recipeId), ['wb-salad']);
    assert.equal(afterOne.total, 1);

    // Чужое избранное не удаляется (404), повторное удаление — тоже 404.
    const bobDelAlien = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/favorites/wb-salad',
      headers: bearer(bob.token),
    });
    assert.equal(bobDelAlien.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(bobDelAlien.json()).error.code, 'FAVORITE_NOT_FOUND');
    const again = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/favorites/wb-omelet',
      headers: bearer(alice.token),
    });
    assert.equal(again.statusCode, 404);

    // Очистка всего избранного у Алисы не трогает Боба.
    const cleared = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/favorites',
      headers: bearer(alice.token),
    });
    assert.equal(cleared.statusCode, 200);
    assert.equal(FavoritesResponseSchema.parse(cleared.json()).total, 0);
    const bobFav = FavoritesResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: bearer(bob.token) })).json(),
    );
    assert.equal(bobFav.total, 1);

    // Гость со своей cookie не видит чужое избранное.
    const guestMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-cookie-consent': 'accepted' },
    });
    const guestCookie = setCookies(guestMe)
      .find((cookie) => cookie.startsWith('fc_guest='))!
      .split(';')[0]!;
    const guestFav = FavoritesResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/favorites', headers: { cookie: guestCookie } })).json(),
    );
    assert.equal(guestFav.total, 0);

    // Список покупок.
    const addItem = (id: string, name: string, amount: string, owner: string) =>
      ctx.store.addShoppingItem(
        {
          id,
          name,
          amount,
          sourceRecipeId: null,
          sourceTitle: null,
          client: 'web',
          createdAt: '2026-12-19T10:00:00.000Z',
        },
        owner,
      );
    addItem('shop_a1', 'Молоко', '1 л', alice.user.id);
    addItem('shop_a2', 'Хлеб', '1 шт.', alice.user.id);
    addItem('shop_b1', 'Сыр', '200 г', bob.user.id);

    const done = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/shopping-list/shop_a1/done',
      headers: bearer(alice.token),
      payload: { done: true },
    });
    assert.equal(done.statusCode, 200);
    const shopDone = ShoppingListResponseSchema.parse(done.json());
    assert.equal(shopDone.total, 2);
    assert.equal(shopDone.openCount, 1);
    assert.equal(shopDone.items.find((item) => item.id === 'shop_a1')?.done, true);

    const undone = ShoppingListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'POST',
          url: '/api/v1/shopping-list/shop_a1/done',
          headers: bearer(alice.token),
          payload: { done: false },
        })
      ).json(),
    );
    assert.equal(undone.openCount, 2);

    // Боб не может отметить или удалить чужой пункт.
    const bobDone = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/shopping-list/shop_a1/done',
      headers: bearer(bob.token),
      payload: { done: true },
    });
    assert.equal(bobDone.statusCode, 404);
    assert.equal(ErrorResponseSchema.parse(bobDone.json()).error.code, 'SHOPPING_ITEM_NOT_FOUND');
    const bobDelete = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/shopping-list/shop_a1',
      headers: bearer(bob.token),
    });
    assert.equal(bobDelete.statusCode, 404);

    const invalid = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/shopping-list/shop_a1/done',
      headers: bearer(alice.token),
      payload: { done: 'yes' },
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(ErrorResponseSchema.parse(invalid.json()).error.code, 'VALIDATION_ERROR');

    // Удаление одного пункта и очистка всего списка.
    const removed = ShoppingListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'DELETE',
          url: '/api/v1/shopping-list/shop_a2',
          headers: bearer(alice.token),
        })
      ).json(),
    );
    assert.deepEqual(removed.items.map((item) => item.id), ['shop_a1']);
    const removeMissing = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/shopping-list/shop_a2',
      headers: bearer(alice.token),
    });
    assert.equal(removeMissing.statusCode, 404);

    const clearedShop = ShoppingListResponseSchema.parse(
      (
        await ctx.app.inject({
          method: 'DELETE',
          url: '/api/v1/shopping-list',
          headers: bearer(alice.token),
        })
      ).json(),
    );
    assert.equal(clearedShop.total, 0);
    assert.equal(clearedShop.openCount, 0);

    const bobShop = ShoppingListResponseSchema.parse(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/shopping-list', headers: bearer(bob.token) })).json(),
    );
    assert.deepEqual(bobShop.items.map((item) => item.id), ['shop_b1']);
  } finally {
    await ctx.close();
  }
});
