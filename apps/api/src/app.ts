import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  APP_NAME,
  ASSISTANT_LIMITS,
  AssistantChatRequestSchema,
  AssistantConfirmRequestSchema,
  CLIENT_HEADER,
  ClientKindSchema,
  GenerateRecipeByQueryRequestSchema,
  GenerateRecipeRequestSchema,
  LIMITS,
  PANTRY_ASSUMPTION_TEXT,
  REQUEST_ID_HEADER,
  SUGGESTED_INGREDIENTS,
  TIME_OPTIONS,
  type AssistantConversationResponse,
  type ClientKind,
  type ErrorResponse,
  type FavoritesResponse,
  type HealthResponse,
  type MetaResponse,
  type ShoppingListResponse,
} from '@fridge-chef/contracts';
import { RecipeService } from './ai/recipe-service.js';
import type { LlmProvider } from './ai/provider.js';
import { AssistantService } from './assistant/service.js';
import type { Catalog } from './catalog.js';
import type { AppConfig } from './config.js';
import type { RecipeStore } from './db.js';
import { ApiError, humanizeValidation } from './errors.js';
import { KnowledgeBase } from './rag.js';
import { RateLimiter } from './rate-limit.js';

export interface AppDeps {
  config: AppConfig;
  catalog: Catalog;
  store: RecipeStore;
  provider: LlmProvider;
  /** Лимитер AI-эндпоинтов (по умолчанию из config.aiRateLimit). */
  rateLimiter?: RateLimiter;
  /** Общий лимитер API-запросов на IP (по умолчанию из config.apiRateLimit). */
  apiRateLimiter?: RateLimiter;
}

function parseClientHeader(value: string | string[] | undefined): ClientKind {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = ClientKindSchema.safeParse(raw?.trim().toLowerCase());
  return parsed.success ? parsed.data : 'api';
}

function errorBody(code: string, message: string, requestId: string): ErrorResponse {
  return { error: { code, message, requestId } };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, catalog, store, provider } = deps;
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    genReqId: () => `req_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
    bodyLimit: 64 * 1024,
    trustProxy: true,
  });

  const rateLimiter = deps.rateLimiter ?? new RateLimiter(config.aiRateLimit.max, config.aiRateLimit.windowMs);
  const apiRateLimiter =
    deps.apiRateLimiter ?? new RateLimiter(config.apiRateLimit.max, config.apiRateLimit.windowMs);
  const service = new RecipeService({ catalog, store, provider });
  const rag = new KnowledgeBase(catalog);
  const assistant = new AssistantService({ catalog, store, rag, provider });
  const startedAt = new Date().toISOString();

  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    const path = request.url.split('?')[0];
    if (path?.startsWith('/api/') && path !== `${API_PREFIX}/health`) {
      apiRateLimiter.check(request.ip);
    }
  });

  app.addHook('onClose', async () => {
    store.close();
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    if (error instanceof ApiError) {
      if (error.headers) reply.headers(error.headers);
      reply.code(error.status).send(errorBody(error.code, error.message, requestId));
      return;
    }

    const fastifyError = error as { statusCode?: unknown };
    const statusCode = typeof fastifyError.statusCode === 'number' ? fastifyError.statusCode : 500;
    if (statusCode === 400 || statusCode === 415) {
      reply.code(400).send(errorBody('VALIDATION_ERROR', 'Некорректный запрос: проверьте JSON и заголовок Content-Type.', requestId));
      return;
    }
    if (statusCode === 413) {
      reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', 'Слишком большой запрос.', requestId));
      return;
    }

    request.log.error({ err: error, requestId }, 'unhandled error');
    reply.code(500).send(errorBody('INTERNAL_ERROR', 'Внутренняя ошибка сервера.', requestId));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorBody('NOT_FOUND', 'Метод или путь не найдены.', request.id));
  });

  app.get(`${API_PREFIX}/health`, async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: config.appVersion,
    catalogSize: catalog.size,
    catalogVersion: catalog.version,
    time: new Date().toISOString(),
  }));

  app.get(`${API_PREFIX}/meta`, async (): Promise<MetaResponse> => ({
    appName: APP_NAME,
    version: config.appVersion,
    catalogSize: catalog.size,
    catalogVersion: catalog.version,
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
  }));

  app.get(`${API_PREFIX}/recipes`, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    const rawLimit = query?.limit;
    let limit: number = LIMITS.historyLimitDefault;
    if (rawLimit !== undefined) {
      const parsed = typeof rawLimit === 'string' && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > LIMITS.historyLimitMax) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `limit должен быть целым числом от 1 до ${LIMITS.historyLimitMax}`,
        );
      }
      limit = parsed;
    }
    const items = store.list(limit);
    return { items, total: store.count(), catalogSize: catalog.size };
  });

  app.post(`${API_PREFIX}/recipes/query`, async (request, reply) => {
    // Разбор фразы + выбор/генерация — два обращения к LLM, поэтому списываем 2 единицы лимита.
    rateLimiter.check(request.ip, 2);
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const parsed = GenerateRecipeByQueryRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.join('.') ?? '';
      const message =
        path === 'query'
          ? `Поле query: опишите запрос текстом от ${LIMITS.queryMinLength} до ${LIMITS.queryMaxLength} символов`
          : humanizeValidation(parsed.error);
      throw new ApiError(400, 'VALIDATION_ERROR', message);
    }

    const response = await service.generateByQuery({
      query: parsed.data.query,
      excludeCatalogIds: parsed.data.excludeCatalogIds,
      client,
      requestId: request.id,
    });

    request.log.info(
      {
        event: 'recipe_ready',
        mode: 'query',
        requestId: request.id,
        client,
        source: response.recipe.source,
        catalogId: response.recipe.catalog?.id ?? null,
        aiUsed: response.recipe.meta.aiUsed,
        model: response.recipe.meta.model,
        promptVersion: response.recipe.meta.promptVersion,
        inputHash: response.recipe.meta.inputHash,
        latencyMs: response.recipe.meta.latencyMs,
        parsedIngredients: response.parsed.ingredients.length,
        parsedTimeMinutes: response.parsed.timeMinutes,
        parsedServings: response.parsed.servings,
        note: response.parsed.note,
      },
      'recipe ready by query',
    );

    return reply.code(201).send(response);
  });

  app.get(`${API_PREFIX}/recipes/:id`, async (request) => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    const recipe = id ? store.get(id) : null;
    if (!recipe) throw new ApiError(404, 'RECIPE_NOT_FOUND', 'Рецепт не найден.');
    return recipe;
  });

  app.post(`${API_PREFIX}/recipes`, async (request, reply) => {
    rateLimiter.check(request.ip, 1);
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const parsed = GenerateRecipeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', humanizeValidation(parsed.error));
    }

    const recipe = await service.generate({
      request: parsed.data,
      client,
      requestId: request.id,
    });

    request.log.info(
      {
        event: 'recipe_ready',
        requestId: request.id,
        client,
        source: recipe.source,
        catalogId: recipe.catalog?.id ?? null,
        aiUsed: recipe.meta.aiUsed,
        model: recipe.meta.model,
        promptVersion: recipe.meta.promptVersion,
        inputHash: recipe.meta.inputHash,
        latencyMs: recipe.meta.latencyMs,
        ingredients: parsed.data.ingredients.length,
      },
      'recipe ready',
    );

    return reply.code(201).send(recipe);
  });

  app.post(`${API_PREFIX}/assistant/chat`, async (request, reply) => {
    // Агентный ответ — до 6 обращений к LLM; списываем фиксированные 3 единицы AI-лимита.
    rateLimiter.check(request.ip, ASSISTANT_LIMITS.rateWeight);
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const parsed = AssistantChatRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.join('.') ?? '';
      const message =
        path === 'message'
          ? `Поле message: напишите сообщение от ${ASSISTANT_LIMITS.messageMinLength} до ${ASSISTANT_LIMITS.messageMaxLength} символов`
          : humanizeValidation(parsed.error);
      throw new ApiError(400, 'VALIDATION_ERROR', message);
    }

    const response = await assistant.chat({
      message: parsed.data.message,
      conversationId: parsed.data.conversationId,
      client,
      requestId: request.id,
    });

    request.log.info(
      {
        event: 'assistant_reply',
        requestId: request.id,
        client,
        conversationId: response.conversationId,
        status: response.status,
        tools: response.toolCalls.map((call) => `${call.name}:${call.status}`),
        pendingConfirmationId: response.pendingConfirmation?.id ?? null,
        model: response.model,
        promptVersion: response.promptVersion,
        latencyMs: response.latencyMs,
      },
      'assistant reply',
    );

    return reply.code(200).send(response);
  });

  app.post(`${API_PREFIX}/assistant/confirm`, async (request, reply) => {
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const parsed = AssistantConfirmRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', humanizeValidation(parsed.error));
    }

    const response = await assistant.confirm({
      confirmationId: parsed.data.confirmationId,
      approve: parsed.data.approve,
      client,
      requestId: request.id,
    });

    request.log.info(
      {
        event: 'assistant_confirmation',
        requestId: request.id,
        client,
        conversationId: response.conversationId,
        approve: parsed.data.approve,
        tool: response.toolCalls[0]?.name ?? null,
        toolStatus: response.toolCalls[0]?.status ?? null,
        latencyMs: response.latencyMs,
      },
      'assistant confirmation resolved',
    );

    return reply.code(200).send(response);
  });

  app.get(`${API_PREFIX}/assistant/conversations/:id`, async (request): Promise<AssistantConversationResponse> => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    if (!id) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Диалог не найден.');
    return assistant.getConversation(id);
  });

  app.get(`${API_PREFIX}/favorites`, async (): Promise<FavoritesResponse> => ({
    items: store.listFavorites(LIMITS.historyLimitMax),
    total: store.countFavorites(),
  }));

  app.get(`${API_PREFIX}/shopping-list`, async (): Promise<ShoppingListResponse> => {
    const items = store.listShoppingItems(true);
    return {
      items,
      total: items.length,
      openCount: items.filter((item) => !item.done).length,
    };
  });

  // Не используется, но полезно для health-проверок в тестах.
  void startedAt;

  return app;
}
