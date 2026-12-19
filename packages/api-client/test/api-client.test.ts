import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ApiError, createApiClient } from '../src/index.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(ROOT, '..', 'contracts', 'fixtures', name), 'utf8'));

test('generateRecipe: шлёт X-Client, JSON и валидирует ответ', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(fixture('recipe-catalog.json')), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const client = createApiClient({
    baseUrl: 'http://localhost:8080/api/v1/',
    client: 'web',
    fetch: fakeFetch,
  });
  const recipe = await client.generateRecipe({
    ingredients: ['яйца', 'помидоры'],
    timeMinutes: 30,
    servings: 2,
  });

  assert.equal(recipe.source, 'catalog');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'http://localhost:8080/api/v1/recipes');
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers['x-client'], 'web');
  assert.equal(headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    ingredients: ['яйца', 'помидоры'],
    timeMinutes: 30,
    servings: 2,
  });
});

test('generateRecipeByQuery: шлёт фразу на /recipes/query и возвращает recipe + parsed', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(fixture('recipe-query.json')), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const client = createApiClient({
    baseUrl: 'https://fridge.example.com/api/v1',
    client: 'android',
    fetch: fakeFetch,
  });
  const response = await client.generateRecipeByQuery({
    query: 'Хочу суп, у меня есть курица, картофель и лук',
  });
  assert.equal(response.parsed.timeMinutes, 30);
  assert.deepEqual(response.parsed.ingredients, ['курица', 'картофель', 'лук']);
  assert.equal(response.recipe.catalog?.id, 'wb-2001');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'https://fridge.example.com/api/v1/recipes/query');
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers['x-client'], 'android');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    query: 'Хочу суп, у меня есть курица, картофель и лук',
  });
});

test('ошибка API превращается в ApiError с кодом и requestId', async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify(fixture('error.json')), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  const client = createApiClient({ baseUrl: 'http://x/api/v1', fetch: fakeFetch });
  await assert.rejects(
    () => client.generateRecipe({ ingredients: ['яйца'], timeMinutes: 30, servings: 2 }),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.equal(error.requestId, 'req_fixture_error');
      return true;
    },
  );
});

test('битый ответ даёт INVALID_RESPONSE', async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ unexpected: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  const client = createApiClient({ baseUrl: 'http://x/api/v1', fetch: fakeFetch });
  await assert.rejects(
    () => client.health(),
    (error: unknown) => error instanceof ApiError && error.code === 'INVALID_RESPONSE',
  );
});

test('chatWithAssistant и confirmAssistantAction: шлют X-Client и разбирают ответ помощника', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(fixture('assistant-chat.json')), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const client = createApiClient({
    baseUrl: 'https://fridge.example.com/api/v1',
    client: 'android',
    fetch: fakeFetch,
  });

  const chat = await client.chatWithAssistant({ message: 'Найди сырники и сохрани в избранное' });
  assert.equal(chat.status, 'awaiting_confirmation');
  assert.equal(chat.pendingConfirmation?.tool, 'save_favorite');
  assert.equal(chat.toolCalls.length, 2);
  assert.equal(calls[0]!.url, 'https://fridge.example.com/api/v1/assistant/chat');
  assert.equal((calls[0]!.init.headers as Record<string, string>)['x-client'], 'android');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    message: 'Найди сырники и сохрани в избранное',
  });

  const confirmed = await client.confirmAssistantAction({ confirmationId: 'conf_fixture_1', approve: true });
  assert.equal(confirmed.conversationId, 'conv_fixture_agent');
  assert.equal(calls[1]!.url, 'https://fridge.example.com/api/v1/assistant/confirm');
  assert.deepEqual(JSON.parse(String(calls[1]!.init.body)), {
    confirmationId: 'conf_fixture_1',
    approve: true,
  });
});

test('аккаунт и меню: Bearer-токен, cookie-режим и новые эндпоинты', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const responses: unknown[] = [
    fixture('auth-me.json'),
    fixture('menu.json'),
    fixture('menu.json'),
  ];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(responses.shift()), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const client = createApiClient({
    baseUrl: 'https://fridge.example.com/api/v1',
    client: 'android',
    fetch: fakeFetch,
    authToken: 'tok_123',
    credentials: 'include',
  });

  const me = await client.me();
  assert.equal(me.user?.name, 'Алиса');
  assert.equal(calls[0]!.url, 'https://fridge.example.com/api/v1/auth/me');
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.authorization, 'Bearer tok_123');
  assert.equal(calls[0]!.init.credentials, 'include');

  const menu = await client.generateMenu({ ingredients: ['яйца', 'помидоры'], days: 3, note: 'без духовки' });
  assert.equal(menu.id, 'menu_fixture_week');
  assert.equal(calls[1]!.url, 'https://fridge.example.com/api/v1/menus');
  assert.equal((calls[1]!.init.headers as Record<string, string>).authorization, 'Bearer tok_123');
  assert.deepEqual(JSON.parse(String(calls[1]!.init.body)), {
    ingredients: ['яйца', 'помидоры'],
    days: 3,
    note: 'без духовки',
  });

  const another = await client.generateMenu({ days: 2 });
  assert.equal(another.days.length, 2);
  assert.equal(calls.length, 3);
});


test('избранное и список покупок: удаление, очистка и отметка «куплено»', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const emptyFavorites = { items: [], total: 0 };
  const shopping = {
    items: [
      {
        id: 'shop_1',
        name: 'Молоко',
        amount: '1 л',
        done: true,
        sourceRecipeId: null,
        sourceTitle: null,
        createdAt: '2026-12-19T10:00:00.000Z',
        updatedAt: '2026-12-19T10:05:00.000Z',
      },
    ],
    total: 1,
    openCount: 0,
  };
  const responses: unknown[] = [emptyFavorites, emptyFavorites, shopping, shopping, { items: [], total: 0, openCount: 0 }];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(responses.shift()), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const client = createApiClient({
    baseUrl: 'https://fridge.example.com/api/v1',
    client: 'web',
    fetch: fakeFetch,
    credentials: 'include',
  });

  await client.removeFavorite('wb-omelet');
  assert.equal(calls[0]!.url, 'https://fridge.example.com/api/v1/favorites/wb-omelet');
  assert.equal(calls[0]!.init.method, 'DELETE');

  await client.clearFavorites();
  assert.equal(calls[1]!.url, 'https://fridge.example.com/api/v1/favorites');
  assert.equal(calls[1]!.init.method, 'DELETE');

  const done = await client.setShoppingItemDone('shop_1', { done: true });
  assert.equal(done.openCount, 0);
  assert.equal(calls[2]!.url, 'https://fridge.example.com/api/v1/shopping-list/shop_1/done');
  assert.equal(calls[2]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[2]!.init.body)), { done: true });

  await client.removeShoppingItem('shop_1');
  assert.equal(calls[3]!.url, 'https://fridge.example.com/api/v1/shopping-list/shop_1');
  assert.equal(calls[3]!.init.method, 'DELETE');

  const cleared = await client.clearShoppingList();
  assert.equal(cleared.total, 0);
  assert.equal(calls[4]!.url, 'https://fridge.example.com/api/v1/shopping-list');
  assert.equal(calls[4]!.init.method, 'DELETE');
});
