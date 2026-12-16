import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  APP_NAME,
  APP_TITLE,
  AssistantChatRequestSchema,
  AssistantChatResponseSchema,
  AssistantConfirmRequestSchema,
  AssistantConversationResponseSchema,
  ErrorResponseSchema,
  FavoritesResponseSchema,
  GenerateRecipeByQueryRequestSchema,
  GenerateRecipeRequestSchema,
  HealthResponseSchema,
  LIMITS,
  MetaResponseSchema,
  PANTRY_ASSUMPTION_TEXT,
  ParsedQuerySchema,
  PendingActionSchema,
  RecipeListResponseSchema,
  RecipeQueryResponseSchema,
  RecipeSchema,
  ShoppingListResponseSchema,
  SUGGESTED_INGREDIENTS,
  TIME_OPTIONS,
  type AssistantChatResponse,
  type ErrorResponse,
  type HealthResponse,
  type MetaResponse,
  type Recipe,
  type RecipeListResponse,
  type RecipeQueryResponse,
} from '../src/index.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES_DIR = resolve(ROOT, 'fixtures');

const INPUT_HASH = '3f6c2a0f5b1d4e7a9c8b0d2e4f6a8c0b1d3e5f7a9b1c3d5e7f9a1b3c5d7e9f01';

const catalogRecipe: Recipe = {
  id: 'rcp_fixture_catalog',
  source: 'catalog',
  title: 'Омлет с помидорами и сыром',
  description: 'Быстрый завтрак из яиц, помидоров и сыра.',
  timeMinutes: 20,
  servings: 2,
  ingredients: [
    { name: 'Яйцо', amount: '4 шт.', have: true, pantry: false },
    { name: 'Помидоры', amount: '2 шт.', have: true, pantry: false },
    { name: 'Сыр', amount: '80 г', have: true, pantry: false },
    { name: 'Соль', amount: 'по вкусу', have: true, pantry: true },
    { name: 'Зелень', amount: 'по желанию', have: false, pantry: false },
  ],
  steps: [
    'Взбейте яйца с солью до однородности.',
    'Нарежьте помидоры дольками и обжарьте 2–3 минуты на разогретой сковороде.',
    'Залейте помидоры яйцами, посыпьте тёртым сыром и готовьте под крышкой 5–7 минут.',
  ],
  kbjuPerServing: { kcal: 320, protein: 21, fat: 23, carbs: 6 },
  tip: 'Не пережаривайте омлет: он должен остаться мягким внутри.',
  reason: 'Взял из каталога: все основные продукты уже есть, а на готовку уйдёт меньше 30 минут.',
  catalog: {
    id: 'wb-1234',
    title: 'Омлет с помидорами и сыром',
    sourceName: 'Викиучебник',
    sourceUrl: 'https://ru.wikibooks.org/wiki/Рецепт:Омлет_с_помидорами_и_сыром',
    license: 'CC BY-SA 4.0',
    revision: 267890,
  },
  meta: {
    requestId: 'req_fixture_catalog',
    client: 'web',
    aiUsed: true,
    model: 'deepseek-chat',
    promptVersion: 'recipes.select.v1',
    inputHash: INPUT_HASH,
    createdAt: '2026-12-14T12:00:00.000Z',
    latencyMs: 1820,
  },
};

const generatedRecipe: Recipe = {
  id: 'rcp_fixture_generated',
  source: 'generated',
  title: 'Гречневые оладьи с бананом',
  description: 'Неожиданное, но рабочее сочетание гречки и банана — сладкие оладьи к чаю.',
  timeMinutes: 25,
  servings: 2,
  ingredients: [
    { name: 'Гречка (варёная)', amount: '200 г', have: true, pantry: false },
    { name: 'Банан', amount: '1 шт.', have: true, pantry: false },
    { name: 'Яйцо', amount: '1 шт.', have: false, pantry: false },
    { name: 'Мука', amount: '2 ст. л.', have: false, pantry: false },
    { name: 'Сахар', amount: '1 ч. л.', have: false, pantry: false },
    { name: 'Растительное масло', amount: 'для жарки', have: true, pantry: true },
    { name: 'Соль', amount: 'щепотка', have: true, pantry: true },
  ],
  steps: [
    'Разомните банан вилкой в пюре и смешайте с варёной гречкой.',
    'Добавьте яйцо, муку, сахар и щепотку соли, перемешайте до однородной массы.',
    'Выкладывайте ложкой на разогретую сковороду с маслом и обжаривайте по 2–3 минуты с каждой стороны.',
  ],
  kbjuPerServing: { kcal: 290, protein: 9, fat: 9, carbs: 44 },
  tip: 'Если масса получилась жидкой, добавьте ещё ложку муки.',
  reason: 'В каталоге не нашлось подходящего рецепта под этот набор продуктов, поэтому приготовил вариант с нуля.',
  catalog: null,
  meta: {
    requestId: 'req_fixture_generated',
    client: 'android',
    aiUsed: true,
    model: 'deepseek-chat',
    promptVersion: 'recipes.generate.v1',
    inputHash: INPUT_HASH,
    createdAt: '2026-12-14T12:01:00.000Z',
    latencyMs: 3410,
  },
};

const recipeList: RecipeListResponse = {
  items: [generatedRecipe, catalogRecipe],
  total: 2,
  catalogSize: 1000,
};

const queryRecipe: RecipeQueryResponse = {
  recipe: {
    id: 'rcp_fixture_query',
    source: 'catalog',
    title: 'Картофельный суп с курицей',
    description: 'Сытный домашний суп из курицы, картофеля и лука.',
    timeMinutes: 30,
    servings: 2,
    ingredients: [
      { name: 'Курица', amount: '200 г', have: true, pantry: false },
      { name: 'Картофель', amount: '2 шт.', have: true, pantry: false },
      { name: 'Лук', amount: '1 шт.', have: true, pantry: false },
      { name: 'Вода', amount: '1,5 л', have: true, pantry: true },
      { name: 'Соль', amount: 'по вкусу', have: true, pantry: true },
    ],
    steps: ['Сварите курицу.', 'Добавьте картофель и лук, варите 20 минут.'],
    kbjuPerServing: { kcal: 240, protein: 22, fat: 10, carbs: 16 },
    tip: 'Подавайте с зеленью.',
    reason: 'В каталоге нашёлся суп под ваш запрос: курица, картофель и лук уже есть.',
    catalog: {
      id: 'wb-2001',
      title: 'Картофельный суп с курицей',
      sourceName: 'Викиучебник',
      sourceUrl: 'https://ru.wikibooks.org/wiki/Рецепт:Картофельный_суп_с_курицей',
      license: 'CC BY-SA 4.0',
      revision: 270001,
    },
    meta: {
      requestId: 'req_fixture_query',
      client: 'web',
      aiUsed: true,
      model: 'deepseek-chat',
      promptVersion: 'recipes.select.v1',
      inputHash: INPUT_HASH,
      createdAt: '2026-12-14T12:02:00.000Z',
      latencyMs: 1540,
    },
  },
  parsed: {
    ingredients: ['курица', 'картофель', 'лук'],
    timeMinutes: 30,
    servings: 2,
    note: 'суп, без духовки',
  },
};

const errorResponse: ErrorResponse = {
  error: {
    code: 'VALIDATION_ERROR',
    message: 'Поле ingredients должно содержать хотя бы один продукт.',
    requestId: 'req_fixture_error',
  },
};

const healthResponse: HealthResponse = {
  status: 'ok',
  version: 'dev',
  catalogSize: 1000,
  catalogVersion: '2026.12.14',
  time: '2026-12-14T12:00:00.000Z',
};

const metaResponse: MetaResponse = {
  appName: APP_NAME,
  version: 'dev',
  catalogSize: 1000,
  catalogVersion: '2026.12.14',
  limits: {
    ingredientsMin: LIMITS.ingredientsMin,
    ingredientsMax: LIMITS.ingredientsMax,
    ingredientMaxLength: LIMITS.ingredientMaxLength,
    noteMaxLength: LIMITS.noteMaxLength,
    queryMinLength: LIMITS.queryMinLength,
    queryMaxLength: LIMITS.queryMaxLength,
    servingsMin: LIMITS.servingsMin,
    servingsMax: LIMITS.servingsMax,
    timeMinMinutes: LIMITS.timeMinMinutes,
    timeMaxMinutes: LIMITS.timeMaxMinutes,
  },
  timeOptions: [...TIME_OPTIONS],
  suggestedIngredients: [...SUGGESTED_INGREDIENTS],
  pantryAssumption: PANTRY_ASSUMPTION_TEXT,
};

const assistantChat: AssistantChatResponse = {
  conversationId: 'conv_fixture_agent',
  reply:
    'Нашёл подходящий рецепт — «Омлет с помидорами и сыром». Подтвердите добавление в избранное: без вашего согласия я ничего не сохраняю.',
  status: 'awaiting_confirmation',
  toolCalls: [
    {
      id: 'call_search_1',
      name: 'search_recipes',
      args: { ingredients: ['яйца', 'помидоры', 'сыр'], maxTimeMinutes: 30 },
      status: 'ok',
      summary: 'Найдено 3 рецепта, лучший — wb-omelet «Омлет с помидорами и сыром»',
    },
    {
      id: 'call_save_1',
      name: 'save_favorite',
      args: { recipeId: 'wb-omelet' },
      status: 'awaiting_confirmation',
      summary: 'Добавить в избранное «Омлет с помидорами и сыром»',
    },
  ],
  pendingConfirmation: {
    id: 'conf_fixture_1',
    conversationId: 'conv_fixture_agent',
    tool: 'save_favorite',
    args: { recipeId: 'wb-omelet' },
    title: 'Добавить в избранное',
    summary: 'Сохранить рецепт «Омлет с помидорами и сыром» в избранное',
    details: ['Рецепт: Омлет с помидорами и сыром (wb-omelet)', 'Время: 15 мин', 'Категория: Завтраки'],
    status: 'pending',
    createdAt: '2026-12-16T12:00:00.000Z',
    resolvedAt: null,
  },
  model: 'deepseek-chat',
  promptVersion: 'assistant.tools.v1',
  requestId: 'req_fixture_assistant',
  client: 'web',
  latencyMs: 2140,
};

function writeJson(name: string, value: unknown): void {
  writeFileSync(resolve(FIXTURES_DIR, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function buildFixtures(): void {
  // Валидируем примеры теми же схемами, что и рантайм.
  RecipeSchema.parse(catalogRecipe);
  RecipeSchema.parse(generatedRecipe);
  RecipeListResponseSchema.parse(recipeList);
  RecipeQueryResponseSchema.parse(queryRecipe);
  ErrorResponseSchema.parse(errorResponse);
  HealthResponseSchema.parse(healthResponse);
  MetaResponseSchema.parse(metaResponse);
  AssistantChatResponseSchema.parse(assistantChat);

  mkdirSync(FIXTURES_DIR, { recursive: true });
  writeJson('recipe-catalog.json', catalogRecipe);
  writeJson('recipe-generated.json', generatedRecipe);
  writeJson('recipe-list.json', recipeList);
  writeJson('recipe-query.json', queryRecipe);
  writeJson('error.json', errorResponse);
  writeJson('health.json', healthResponse);
  writeJson('meta.json', metaResponse);
  writeJson('assistant-chat.json', assistantChat);
}

type JsonSchema = Record<string, unknown>;

function component(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    unrepresentable: 'any',
  }) as JsonSchema;
  delete json.$schema;
  return json;
}

export function buildOpenApi(): Record<string, unknown> {
  const errorResponseRef = { $ref: '#/components/schemas/ErrorResponse' };
  const errorContent = {
    'application/json': { schema: errorResponseRef },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: `${APP_NAME} API`,
      version: '0.1.0',
      description: `${APP_TITLE}: подбор рецепта из открытого каталога или генерация нового.`,
    },
    servers: [{ url: '/api/v1' }],
    paths: {
      '/health': {
        get: {
          operationId: 'getHealth',
          summary: 'Проверка живости и версии сервиса',
          responses: {
            '200': {
              description: 'Сервис работает',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthResponse' } } },
            },
          },
        },
      },
      '/meta': {
        get: {
          operationId: 'getMeta',
          summary: 'Параметры интерфейса: лимиты, подсказки, размер каталога',
          responses: {
            '200': {
              description: 'Метаданные',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/MetaResponse' } } },
            },
          },
        },
      },
      '/recipes': {
        get: {
          operationId: 'listRecipes',
          summary: 'История подобранных и сгенерированных рецептов (общая для всех устройств)',
          parameters: [
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: LIMITS.historyLimitMax, default: LIMITS.historyLimitDefault },
            },
          ],
          responses: {
            '200': {
              description: 'История',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/RecipeListResponse' } } },
            },
            '400': { description: 'Неверный запрос', content: errorContent },
          },
        },
        post: {
          operationId: 'generateRecipe',
          summary: 'Подобрать рецепт из каталога или сгенерировать новый',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/GenerateRecipeRequest' } },
            },
          },
          responses: {
            '201': {
              description: 'Рецепт сохранён в историю',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Recipe' } } },
            },
            '400': { description: 'Ошибка валидации', content: errorContent },
            '429': { description: 'Слишком много запросов', content: errorContent },
            '502': { description: 'AI-провайдер недоступен или вернул некорректный ответ', content: errorContent },
          },
        },
      },
      '/recipes/query': {
        post: {
          operationId: 'generateRecipeByQuery',
          summary: 'Подобрать рецепт по фразе вида «хочу то-то, у меня есть то-то»',
          description:
            'Сервер разбирает фразу в продукты, время, порции и пожелание, затем запускает обычный гибридный подбор (каталог + AI).',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/GenerateRecipeByQueryRequest' } },
            },
          },
          responses: {
            '201': {
              description: 'Рецепт и разобранные параметры запроса',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/RecipeQueryResponse' } } },
            },
            '400': { description: 'Ошибка валидации или в запросе не найдены продукты', content: errorContent },
            '429': { description: 'Слишком много запросов', content: errorContent },
            '502': { description: 'AI-провайдер недоступен или вернул некорректный ответ', content: errorContent },
          },
        },
      },
      '/recipes/{id}': {
        get: {
          operationId: 'getRecipe',
          summary: 'Рецепт из истории по id',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'Рецепт',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Recipe' } } },
            },
            '404': { description: 'Не найдено', content: errorContent },
          },
        },
      },
      '/assistant/chat': {
        post: {
          operationId: 'chatWithAssistant',
          summary: 'Сообщение AI-помощнику: модель сама выбирает инструменты сервиса и аргументы',
          description:
            'Агентный цикл: RAG по каталогу → вызов инструментов (поиск, фильтр, подсчёт, чтение, изменение) → ответ. Изменяющие инструменты не выполняются сразу: сервер возвращает карточку подтверждения.',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AssistantChatRequest' } },
            },
          },
          responses: {
            '200': {
              description: 'Ответ помощника, трасса вызовов инструментов и (если нужно) подтверждение',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/AssistantChatResponse' } } },
            },
            '400': { description: 'Ошибка валидации', content: errorContent },
            '404': { description: 'Диалог не найден', content: errorContent },
            '429': { description: 'Слишком много запросов или исчерпан дневной бюджет AI', content: errorContent },
            '502': { description: 'AI-провайдер недоступен или вернул некорректный ответ', content: errorContent },
          },
        },
      },
      '/assistant/confirm': {
        post: {
          operationId: 'confirmAssistantAction',
          summary: 'Подтвердить или отменить действие помощника, меняющее данные',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AssistantConfirmRequest' } },
            },
          },
          responses: {
            '200': {
              description: 'Действие выполнено или отменено, помощник сообщает результат',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/AssistantChatResponse' } } },
            },
            '400': { description: 'Ошибка валидации', content: errorContent },
            '404': { description: 'Подтверждение не найдено', content: errorContent },
            '409': { description: 'Подтверждение уже обработано или истекло', content: errorContent },
          },
        },
      },
      '/assistant/conversations/{id}': {
        get: {
          operationId: 'getAssistantConversation',
          summary: 'История сообщений диалога с помощником',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'Диалог',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/AssistantConversationResponse' } },
              },
            },
            '404': { description: 'Диалог не найден', content: errorContent },
          },
        },
      },
      '/favorites': {
        get: {
          operationId: 'listFavorites',
          summary: 'Избранные рецепты (общие для веба и Android)',
          responses: {
            '200': {
              description: 'Избранное',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/FavoritesResponse' } } },
            },
          },
        },
      },
      '/shopping-list': {
        get: {
          operationId: 'getShoppingList',
          summary: 'Список покупок (общий для веба и Android)',
          responses: {
            '200': {
              description: 'Список покупок',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ShoppingListResponse' } } },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        GenerateRecipeRequest: component(GenerateRecipeRequestSchema, 'input'),
        GenerateRecipeByQueryRequest: component(GenerateRecipeByQueryRequestSchema, 'input'),
        ParsedQuery: component(ParsedQuerySchema, 'output'),
        Recipe: component(RecipeSchema, 'output'),
        RecipeQueryResponse: component(RecipeQueryResponseSchema, 'output'),
        RecipeListResponse: component(RecipeListResponseSchema, 'output'),
        HealthResponse: component(HealthResponseSchema, 'output'),
        MetaResponse: component(MetaResponseSchema, 'output'),
        ErrorResponse: component(ErrorResponseSchema, 'output'),
        AssistantChatRequest: component(AssistantChatRequestSchema, 'input'),
        AssistantConfirmRequest: component(AssistantConfirmRequestSchema, 'input'),
        AssistantChatResponse: component(AssistantChatResponseSchema, 'output'),
        AssistantConversationResponse: component(AssistantConversationResponseSchema, 'output'),
        PendingAction: component(PendingActionSchema, 'output'),
        FavoritesResponse: component(FavoritesResponseSchema, 'output'),
        ShoppingListResponse: component(ShoppingListResponseSchema, 'output'),
      },
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildFixtures();
  writeFileSync(resolve(ROOT, 'openapi.json'), `${JSON.stringify(buildOpenApi(), null, 2)}\n`, 'utf8');
  console.log('contracts: fixtures and openapi.json written');
}
