import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AssistantChatRequestSchema,
  AssistantChatResponseSchema,
  AssistantConfirmRequestSchema,
  AssistantConversationResponseSchema,
  CatalogFileSchema,
  ErrorResponseSchema,
  FavoritesResponseSchema,
  GenerateRecipeByQueryRequestSchema,
  GenerateRecipeRequestSchema,
  HealthResponseSchema,
  IngredientDictionarySchema,
  MetaResponseSchema,
  ParsedQuerySchema,
  RecipeListResponseSchema,
  RecipeQueryResponseSchema,
  RecipeSchema,
  ShoppingListResponseSchema,
  ForgotPasswordRequestSchema,
  ForgotPasswordResponseSchema,
  GenerateMenuRequestSchema,
  LoginRequestSchema,
  MeResponseSchema,
  MenuListResponseSchema,
  MenuSchema,
  MenuToShoppingListResponseSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
} from '../src/index.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(ROOT, 'fixtures', name), 'utf8'));

test('fixtures соответствуют контрактам', () => {
  RecipeSchema.parse(fixture('recipe-catalog.json'));
  RecipeSchema.parse(fixture('recipe-generated.json'));
  RecipeListResponseSchema.parse(fixture('recipe-list.json'));
  RecipeQueryResponseSchema.parse(fixture('recipe-query.json'));
  ErrorResponseSchema.parse(fixture('error.json'));
  HealthResponseSchema.parse(fixture('health.json'));
  MetaResponseSchema.parse(fixture('meta.json'));
  AssistantChatResponseSchema.parse(fixture('assistant-chat.json'));
});

test('помощник: запросы, подтверждения и общие списки соответствуют контрактам', () => {
  const chat = AssistantChatResponseSchema.parse(fixture('assistant-chat.json'));
  assert.equal(chat.status, 'awaiting_confirmation');
  assert.equal(chat.toolCalls.length, 2);
  assert.equal(chat.toolCalls[1]?.status, 'awaiting_confirmation');
  assert.equal(chat.pendingConfirmation?.tool, 'save_favorite');
  assert.equal(chat.pendingConfirmation?.status, 'pending');

  assert.equal(AssistantChatRequestSchema.safeParse({ message: 'x' }).success, false);
  const request = AssistantChatRequestSchema.parse({ message: '  Найди суп  ', conversationId: 'conv_abc123' });
  assert.equal(request.message, 'Найди суп');
  assert.equal(request.conversationId, 'conv_abc123');
  assert.equal(AssistantChatRequestSchema.safeParse({ message: 'Найди суп', conversationId: 'bad id' }).success, false);

  const confirm = AssistantConfirmRequestSchema.parse({ confirmationId: 'conf_1', approve: true });
  assert.equal(confirm.approve, true);
  assert.equal(AssistantConfirmRequestSchema.safeParse({ confirmationId: 'conf_1', approve: 'yes' }).success, false);

  FavoritesResponseSchema.parse({
    items: [
      {
        recipeId: 'wb-omelet',
        kind: 'catalog',
        title: 'Омлет',
        timeMinutes: 15,
        category: 'Завтраки',
        savedAt: '2026-12-16T12:00:00.000Z',
      },
    ],
    total: 1,
  });
  ShoppingListResponseSchema.parse({
    items: [
      {
        id: 'shop_1',
        name: 'Молоко',
        amount: '1 л',
        done: false,
        sourceRecipeId: null,
        sourceTitle: null,
        createdAt: '2026-12-16T12:00:00.000Z',
        updatedAt: '2026-12-16T12:00:00.000Z',
      },
    ],
    total: 1,
    openCount: 1,
  });
  AssistantConversationResponseSchema.parse({
    conversationId: 'conv_abc123',
    messages: [
      {
        id: 'msg_1',
        role: 'assistant',
        content: chat.reply,
        createdAt: '2026-12-16T12:00:00.000Z',
        client: 'web',
        toolCalls: chat.toolCalls,
        confirmation: chat.pendingConfirmation,
      },
    ],
    pendingConfirmation: chat.pendingConfirmation,
  });
});

test('запрос: нормализация note/exclude и ограничения', () => {
  const parsed = GenerateRecipeRequestSchema.parse({
    ingredients: [' яйца ', 'помидоры'],
    timeMinutes: 30,
    servings: 2,
  });
  assert.deepEqual(parsed.ingredients, ['яйца', 'помидоры']);
  assert.equal(parsed.note, '');
  assert.deepEqual(parsed.excludeCatalogIds, []);

  assert.equal(
    GenerateRecipeRequestSchema.safeParse({ ingredients: [], timeMinutes: 30, servings: 2 }).success,
    false,
  );
  assert.equal(
    GenerateRecipeRequestSchema.safeParse({
      ingredients: ['яйца'],
      timeMinutes: 5,
      servings: 2,
    }).success,
    false,
  );
  assert.equal(
    GenerateRecipeRequestSchema.safeParse({
      ingredients: Array.from({ length: 16 }, (_, i) => `продукт ${i}`),
      timeMinutes: 30,
      servings: 2,
    }).success,
    false,
  );
  assert.equal(
    GenerateRecipeRequestSchema.safeParse({ ingredients: ['яйца'], timeMinutes: 30, servings: 9 })
      .success,
    false,
  );
});

test('запрос одной фразой: границы длины и разобранные параметры', () => {
  const parsed = GenerateRecipeByQueryRequestSchema.parse({
    query: '  Хочу суп, у меня есть курица, картофель и лук  ',
  });
  assert.equal(parsed.query, 'Хочу суп, у меня есть курица, картофель и лук');
  assert.deepEqual(parsed.excludeCatalogIds, []);
  assert.equal(GenerateRecipeByQueryRequestSchema.safeParse({ query: 'ок' }).success, false);
  assert.equal(
    GenerateRecipeByQueryRequestSchema.safeParse({ query: 'а'.repeat(501) }).success,
    false,
  );

  const queryFixture = RecipeQueryResponseSchema.parse(fixture('recipe-query.json'));
  assert.equal(queryFixture.parsed.timeMinutes, 30);
  assert.ok(queryFixture.parsed.ingredients.includes('курица'));
  assert.equal(
    ParsedQuerySchema.safeParse({
      ingredients: [],
      timeMinutes: 30,
      servings: 2,
      note: '',
    }).success,
    false,
  );
});

test('рецепт: catalog-ссылка обязательна для source=catalog и запрещена для generated', () => {
  const catalogRecipe = RecipeSchema.parse(fixture('recipe-catalog.json'));
  const generatedRecipe = RecipeSchema.parse(fixture('recipe-generated.json'));
  assert.equal(catalogRecipe.source, 'catalog');
  assert.ok(catalogRecipe.catalog);
  assert.equal(generatedRecipe.source, 'generated');
  assert.equal(generatedRecipe.catalog, null);
});

test('каталог и словарь ингредиентов: базовые примеры валидны', () => {
  CatalogFileSchema.parse({
    version: 'test',
    generatedAt: '2026-12-14T00:00:00.000Z',
    license: 'CC BY-SA 4.0',
    sourceNote: 'Викиучебник',
    recipes: [
      {
        id: 'wb-1',
        title: 'Тестовый суп',
        description: null,
        category: 'Супы',
        cuisines: ['русская'],
        timeMinutes: 40,
        servings: 4,
        ingredients: [
          {
            id: 'potato',
            name: 'Картофель',
            amount: 3,
            unit: 'шт.',
            note: null,
            amountText: '3 шт.',
            pantry: false,
          },
          {
            id: 'salt',
            name: 'Соль',
            amount: null,
            unit: null,
            note: 'по вкусу',
            amountText: 'по вкусу',
            pantry: true,
          },
        ],
        steps: ['Сварите картофель.', 'Посолите по вкусу.'],
        kbjuPerServing: null,
        tip: null,
        tags: [],
        source: {
          name: 'Викиучебник',
          url: 'https://ru.wikibooks.org/wiki/Рецепт:Тест',
          revision: 1,
          license: 'CC BY-SA 4.0',
        },
      },
    ],
  });
  IngredientDictionarySchema.parse({
    version: 'test',
    generatedAt: '2026-12-14T00:00:00.000Z',
    ingredients: [
      { id: 'potato', name: 'Картофель', aliases: ['картошка', 'картофелина'], pantry: false, category: 'Овощи' },
    ],
  });
});

test('аккаунты: нормализация email, пароль и профиль', () => {
  const register = RegisterRequestSchema.parse({
    email: '  Alice@Example.COM ',
    password: 'password123',
  });
  assert.equal(register.email, 'alice@example.com');
  assert.equal(register.name, '');

  const withName = RegisterRequestSchema.parse({
    email: 'bob@example.com',
    password: 'password123',
    name: '  Боб  ',
  });
  assert.equal(withName.name, 'Боб');

  assert.equal(RegisterRequestSchema.safeParse({ email: 'not-an-email', password: 'password123' }).success, false);
  assert.equal(RegisterRequestSchema.safeParse({ email: 'a@b.co', password: 'short' }).success, false);
  assert.equal(
    RegisterRequestSchema.safeParse({ email: 'a@b.co', password: 'x'.repeat(101) }).success,
    false,
  );
  assert.equal(RegisterRequestSchema.safeParse({ email: 'a@b.co', password: 'password123', name: 'x'.repeat(61) }).success, false);

  const login = LoginRequestSchema.parse({ email: ' ALICE@example.com ', password: 'password123' });
  assert.equal(login.email, 'alice@example.com');
  assert.equal(LoginRequestSchema.safeParse({ email: 'alice@example.com', password: '' }).success, false);

  const me = MeResponseSchema.parse(fixture('auth-me.json'));
  assert.equal(me.user?.email, 'alice@example.com');
  assert.equal(MeResponseSchema.parse({ user: null }).user, null);
});

test('меню на неделю: значения по умолчанию, границы и фикстура', () => {
  const defaults = GenerateMenuRequestSchema.parse({});
  assert.deepEqual(defaults.ingredients, []);
  assert.equal(defaults.days, 5);
  assert.equal(defaults.timeMinutes, 45);
  assert.equal(defaults.servings, 2);
  assert.equal(defaults.note, '');
  assert.deepEqual(defaults.excludeCatalogIds, []);

  assert.equal(GenerateMenuRequestSchema.safeParse({ days: 0 }).success, false);
  assert.equal(GenerateMenuRequestSchema.safeParse({ days: 8 }).success, false);
  assert.equal(GenerateMenuRequestSchema.safeParse({ timeMinutes: 5 }).success, false);
  assert.equal(GenerateMenuRequestSchema.safeParse({ servings: 0 }).success, false);
  assert.equal(
    GenerateMenuRequestSchema.safeParse({ ingredients: Array.from({ length: 16 }, (_, i) => `продукт ${i}`) }).success,
    false,
  );
  assert.equal(
    GenerateMenuRequestSchema.safeParse({ excludeCatalogIds: Array.from({ length: 31 }, (_, i) => `wb-${i}`) }).success,
    false,
  );

  const menu = MenuSchema.parse(fixture('menu.json'));
  assert.equal(menu.days.length, 2);
  assert.equal(menu.meta.aiUsed, false);
  assert.equal(menu.basket[0]?.amountText, '80 г');
  assert.deepEqual(menu.basket[1]?.days, [2]);
  MenuListResponseSchema.parse({ items: [menu], total: 1, catalogSize: 1000 });

  const invalid = structuredClone(menu) as Record<string, unknown>;
  (invalid.meta as Record<string, unknown>).aiUsed = true;
  assert.equal(MenuSchema.safeParse(invalid).success, false);

  const emptyDays = structuredClone(menu) as Record<string, unknown>;
  emptyDays.days = [];
  assert.equal(MenuSchema.safeParse(emptyDays).success, false);

  MenuToShoppingListResponseSchema.parse({
    menuId: menu.id,
    added: [{ id: 'shop_1', name: 'Сыр', amount: '80 г' }],
    skipped: ['Лук'],
    shoppingList: {
      items: [
        {
          id: 'shop_1',
          name: 'Сыр',
          amount: '80 г',
          done: false,
          sourceRecipeId: menu.id,
          sourceTitle: 'Меню на 2 дн.',
          createdAt: '2026-12-19T10:01:00.000Z',
          updatedAt: '2026-12-19T10:01:00.000Z',
        },
      ],
      total: 1,
      openCount: 1,
    },
  });
});

test('восстановление пароля: запрос кода и сброс по коду', () => {
  const forgot = ForgotPasswordRequestSchema.parse({ email: ' Alice@Example.com ' });
  assert.equal(forgot.email, 'alice@example.com');
  assert.equal(ForgotPasswordRequestSchema.safeParse({ email: 'nope' }).success, false);

  ForgotPasswordResponseSchema.parse({ ok: true, delivery: 'demo', demoCode: '123456' });
  ForgotPasswordResponseSchema.parse({ ok: true, delivery: 'email' });
  ForgotPasswordResponseSchema.parse({ ok: true, delivery: 'log' });
  assert.equal(ForgotPasswordResponseSchema.safeParse({ ok: true, delivery: 'email', demoCode: '123456' }).success, true);
  assert.equal(ForgotPasswordResponseSchema.safeParse({ ok: true, delivery: 'demo', demoCode: '12ab' }).success, false);
  assert.equal(ForgotPasswordResponseSchema.safeParse({ ok: true, delivery: 'sms' }).success, false);

  const reset = ResetPasswordRequestSchema.parse({
    email: ' ALICE@example.com ',
    code: ' 012345 ',
    password: 'new-password-1',
  });
  assert.equal(reset.email, 'alice@example.com');
  assert.equal(reset.code, '012345');
  assert.equal(ResetPasswordRequestSchema.safeParse({ email: 'a@b.co', code: '12345', password: 'password123' }).success, false);
  assert.equal(ResetPasswordRequestSchema.safeParse({ email: 'a@b.co', code: '123456', password: 'short' }).success, false);
});
