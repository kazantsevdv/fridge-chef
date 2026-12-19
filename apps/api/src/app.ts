import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  API_PREFIX,
  APP_NAME,
  ASSISTANT_LIMITS,
  AUTH_LIMITS,
  AssistantChatRequestSchema,
  AssistantConfirmRequestSchema,
  AuthResponseSchema,
  CLIENT_HEADER,
  COOKIE_CONSENT_HEADER,
  ClientKindSchema,
  GUEST_TOKEN_HEADER,
  GenerateMenuRequestSchema,
  GenerateRecipeByQueryRequestSchema,
  GenerateRecipeRequestSchema,
  LIMITS,
  LoginRequestSchema,
  MENU_LIMITS,
  MeResponseSchema,
  PANTRY_ASSUMPTION_TEXT,
  REQUEST_ID_HEADER,
  RegisterRequestSchema,
  SUGGESTED_INGREDIENTS,
  ShoppingItemDoneRequestSchema,
  TIME_OPTIONS,
  normalizeIngredientText,
  type AuthResponse,
  type AssistantConversationResponse,
  type ClientKind,
  type ErrorResponse,
  type FavoritesResponse,
  type HealthResponse,
  type LogoutResponse,
  type MeResponse,
  type MenuListResponse,
  type MenuToShoppingListResponse,
  type MetaResponse,
  type ShoppingListResponse,
  type User,
} from '@fridge-chef/contracts';
import { DailyCostBudgetProvider } from './ai/budget.js';
import { RecipeService } from './ai/recipe-service.js';
import type { LlmProvider } from './ai/provider.js';
import { QueuedProvider, ResilientProvider } from './ai/resilience.js';
import { ModelRoutingProvider } from './ai/routing.js';
import { AssistantService } from './assistant/service.js';
import {
  DUMMY_PASSWORD_HASH,
  GUEST_COOKIE,
  GUEST_TTL_SECONDS,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  bearerToken,
  clearGuestCookie,
  clearSessionCookie,
  guestCookie,
  guestOwnerId,
  hashPassword,
  hashSessionToken,
  isValidGuestToken,
  newGuestToken,
  newSessionToken,
  parseCookies,
  sessionCookie,
  verifyPassword,
} from './auth.js';
import type { Catalog } from './catalog.js';
import { resolveMonitoringConfig, type AppConfig } from './config.js';
import { GUEST_OWNER_ID, type RecipeStore } from './db.js';
import { ApiError, humanizeValidation } from './errors.js';
import { FaultController, FaultInjectingProvider } from './monitoring/fault.js';
import { MetricsRegistry } from './monitoring/metrics.js';
import { InstrumentedProvider } from './monitoring/provider.js';
import { MonitoringService } from './monitoring/service.js';
import { MenuEmptyError, MenuService, addMenuBasketToShoppingList } from './menu.js';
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

interface RequestAuth {
  ownerId: string;
  user: User | null;
  tokenHash: string | null;
  /** Токен гостевого профиля (cookie fc_guest или заголовок X-Guest-Token), если запрос анонимный. */
  guestToken: string | null;
  guestFromCookie: boolean;
}

function headerString(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' ? raw : undefined;
}

function isSecureRequest(request: FastifyRequest): boolean {
  if (request.protocol === 'https') return true;
  const forwarded = headerString(request.headers['x-forwarded-proto']);
  return forwarded?.split(',')[0]?.trim().toLowerCase() === 'https';
}


function errorBody(code: string, message: string, requestId: string): ErrorResponse {
  return { error: { code, message, requestId } };
}

function parseMinutes(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 1 || value > 10_080) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'minutes должен быть целым числом от 1 до 10080');
  }
  return value;
}

function parsePositiveLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ApiError(400, 'VALIDATION_ERROR', `limit должен быть целым числом от 1 до ${max}`);
  }
  return value;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, catalog, store, provider } = deps;
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    genReqId: () => `req_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
    bodyLimit: 64 * 1024,
    trustProxy: true,
  });

  const monitoringConfig = resolveMonitoringConfig(config);
  const metrics = new MetricsRegistry();
  const faults = new FaultController(monitoringConfig.faultInjectionToken);
  const monitoring = new MonitoringService({
    config: monitoringConfig,
    store,
    metrics,
    appVersion: config.appVersion,
    aiDailyLimit: config.aiDailyLimit,
  });
  const cacheConfig = {
    enabled: config.cache?.enabled ?? true,
    ttlMs: config.cache?.ttlMs ?? 24 * 60 * 60_000,
  };
  const queueConfig = {
    maxConcurrent: config.queue?.maxConcurrent ?? 4,
    maxQueue: config.queue?.maxQueue ?? 100,
    waitTimeoutMs: config.queue?.waitTimeoutMs ?? 15_000,
  };
  const routedProvider = config.deepseek.cheapModel
    ? new ModelRoutingProvider(
        provider,
        config.deepseek.cheapModel,
        config.deepseek.cheapOperations ?? monitoringConfig.cheapOperations,
      )
    : provider;
  const faultedProvider = new FaultInjectingProvider(routedProvider, faults);
  const costGuardedProvider = new DailyCostBudgetProvider(
    faultedProvider,
    store,
    monitoringConfig.dailyBudgetUsd,
  );
  const resilientProvider = new ResilientProvider(costGuardedProvider, {
    timeoutMs: config.deepseek.timeoutMs,
    maxRetries: config.deepseek.maxRetries ?? 0,
    retryBackoffMs: config.deepseek.retryBackoffMs ?? 200,
    onRetry: (operation, reason) => metrics.observeRetry(operation, reason),
  });
  const queuedProvider = new QueuedProvider(resilientProvider, {
    ...queueConfig,
    onState: (active, waiting) => metrics.setQueueState(active, waiting),
    onRejected: (reason) => metrics.observeQueueRejected(reason),
  });
  const observedProvider = new InstrumentedProvider(queuedProvider, metrics, store, monitoringConfig);

  const rateLimiter = deps.rateLimiter ?? new RateLimiter(config.aiRateLimit.max, config.aiRateLimit.windowMs);
  const apiRateLimiter =
    deps.apiRateLimiter ?? new RateLimiter(config.apiRateLimit.max, config.apiRateLimit.windowMs);
  const authRateLimiter = new RateLimiter(
    config.authRateLimit?.max ?? AUTH_LIMITS.rateLimitMax,
    config.authRateLimit?.windowMs ?? AUTH_LIMITS.rateLimitWindowMs,
  );
  const menuService = new MenuService({ catalog });
  const requestAuth = new WeakMap<object, RequestAuth>();
  const authOf = (request: FastifyRequest): RequestAuth =>
    requestAuth.get(request) ?? {
      ownerId: GUEST_OWNER_ID,
      user: null,
      tokenHash: null,
      guestToken: null,
      guestFromCookie: false,
    };
  const issueSession = (
    request: FastifyRequest,
    reply: FastifyReply,
    user: User,
    options: { clearGuest?: boolean } = {},
  ): AuthResponse => {
    const token = newSessionToken();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + SESSION_TTL_SECONDS * 1000);
    store.createSession({
      tokenHash: hashSessionToken(token),
      userId: user.id,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      client: parseClientHeader(request.headers[CLIENT_HEADER]),
    });
    const secure = isSecureRequest(request);
    const cookies = [sessionCookie(token, SESSION_TTL_SECONDS, secure)];
    if (options.clearGuest) cookies.push(clearGuestCookie(secure));
    reply.header('set-cookie', cookies.length === 1 ? cookies[0]! : cookies);
    return AuthResponseSchema.parse({ user, token, expiresAt: expiresAt.toISOString() });
  };
  const service = new RecipeService({
    catalog,
    store,
    provider: observedProvider,
    cache: cacheConfig,
    onCacheEvent: (kind, result) => {
      metrics.observeCacheEvent(kind, result);
      try {
        store.saveCacheEvent(new Date().toISOString(), kind, result);
      } catch {
        // Метрики кэша не должны ломать основной запрос.
      }
    },
  });
  const rag = new KnowledgeBase(catalog);
  const assistant = new AssistantService({ catalog, store, rag, provider: observedProvider });
  const startedAt = new Date().toISOString();
  const requestStart = new WeakMap<object, bigint>();

  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    requestStart.set(request, process.hrtime.bigint());
    const path = request.url.split('?')[0];
    if (path?.startsWith('/api/')) {
      // В ответах API есть личные данные и токены — запрещаем кэширование браузером и прокси.
      reply.header('cache-control', 'no-store');
    }
    if (path?.startsWith('/api/') && path !== `${API_PREFIX}/health`) {
      apiRateLimiter.check(request.ip);
    }

    // Определяем владельца данных: Bearer-токен (API/Android) или HttpOnly-cookie (веб).
    let auth: RequestAuth = {
      ownerId: GUEST_OWNER_ID,
      user: null,
      tokenHash: null,
      guestToken: null,
      guestFromCookie: false,
    };
    const cookies = parseCookies(headerString(request.headers.cookie));
    const token = bearerToken(request.headers.authorization) ?? cookies[SESSION_COOKIE] ?? null;
    if (token) {
      const tokenHash = hashSessionToken(token);
      const session = store.getSessionUser(tokenHash, new Date().toISOString());
      if (session) {
        auth = { ownerId: session.user.id, user: session.user, tokenHash, guestToken: null, guestFromCookie: false };
      }
    }
    if (!auth.user) {
      // Анонимный запрос: у каждого браузера (fc_guest) и устройства (X-Guest-Token) свой гостевой профиль.
      const headerGuest = headerString(request.headers[GUEST_TOKEN_HEADER]);
      const cookieGuest = cookies[GUEST_COOKIE];
      const consent = headerString(request.headers[COOKIE_CONSENT_HEADER])?.trim().toLowerCase() === 'accepted';
      if (isValidGuestToken(headerGuest)) {
        auth = {
          ownerId: guestOwnerId(headerGuest),
          user: null,
          tokenHash: null,
          guestToken: headerGuest,
          guestFromCookie: false,
        };
      } else if (isValidGuestToken(cookieGuest)) {
        auth = {
          ownerId: guestOwnerId(cookieGuest),
          user: null,
          tokenHash: null,
          guestToken: cookieGuest,
          guestFromCookie: true,
        };
      } else if (!headerGuest && consent) {
        // Cookie согласована пользователем (баннер): выдаём гостевую cookie этому браузеру.
        const guestToken = newGuestToken();
        reply.header('set-cookie', guestCookie(guestToken, GUEST_TTL_SECONDS, isSecureRequest(request)));
        auth = {
          ownerId: guestOwnerId(guestToken),
          user: null,
          tokenHash: null,
          guestToken,
          guestFromCookie: true,
        };
      }
    }
    requestAuth.set(request, auth);
  });

  app.addHook('onResponse', async (request, reply) => {
    const path = request.url.split('?')[0] ?? request.url;
    if (!path.startsWith('/api/')) return;
    const startNs = requestStart.get(request);
    const durationSeconds =
      startNs === undefined ? 0 : Number(process.hrtime.bigint() - startNs) / 1_000_000_000;
    const route = request.routeOptions?.url || path;
    metrics.observeApiRequest({
      method: request.method,
      route,
      status: String(reply.statusCode),
      durationSeconds,
    });
  });

  app.addHook('onClose', async () => {
    store.close();
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    const route = request.routeOptions?.url || request.url.split('?')[0] || request.url;
    if (error instanceof ApiError) {
      monitoring.recordApiError({
        requestId,
        method: request.method,
        route,
        status: error.status,
        code: error.code,
        message: error.message,
      });
      if (error.headers) reply.headers(error.headers);
      reply.code(error.status).send(errorBody(error.code, error.message, requestId));
      return;
    }

    const fastifyError = error as { statusCode?: unknown };
    const statusCode = typeof fastifyError.statusCode === 'number' ? fastifyError.statusCode : 500;
    if (statusCode === 400 || statusCode === 415) {
      monitoring.recordApiError({
        requestId,
        method: request.method,
        route,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Некорректный запрос: проверьте JSON и заголовок Content-Type.',
      });
      reply.code(400).send(errorBody('VALIDATION_ERROR', 'Некорректный запрос: проверьте JSON и заголовок Content-Type.', requestId));
      return;
    }
    if (statusCode === 413) {
      monitoring.recordApiError({
        requestId,
        method: request.method,
        route,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Слишком большой запрос.',
      });
      reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', 'Слишком большой запрос.', requestId));
      return;
    }

    request.log.error({ err: error, requestId }, 'unhandled error');
    monitoring.recordApiError({
      requestId,
      method: request.method,
      route,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: error instanceof Error ? error.message : 'Внутренняя ошибка сервера.',
    });
    reply.code(500).send(errorBody('INTERNAL_ERROR', 'Внутренняя ошибка сервера.', requestId));
  });

  app.setNotFoundHandler((request, reply) => {
    monitoring.recordApiError({
      requestId: request.id,
      method: request.method,
      route: request.url.split('?')[0] ?? request.url,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Метод или путь не найдены.',
    });
    reply.code(404).send(errorBody('NOT_FOUND', 'Метод или путь не найдены.', request.id));
  });

  app.get('/metrics', async (_request, reply) => {
    monitoring.syncGauges();
    reply.header('content-type', metrics.contentType);
    return reply.send(await metrics.render());
  });

  app.get(`${API_PREFIX}/monitoring/summary`, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    return monitoring.summary(parseMinutes(query?.minutes, 60));
  });

  app.get(`${API_PREFIX}/monitoring/alerts`, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    const minutes = query?.minutes === undefined ? undefined : parseMinutes(query.minutes, 5);
    return monitoring.alerts({ minutes });
  });

  app.get(`${API_PREFIX}/monitoring/requests`, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    const rawSort = typeof query?.sort === 'string' ? query.sort : 'recent';
    if (!['recent', 'cost', 'duration'].includes(rawSort)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'sort должен быть recent, cost или duration');
    }
    const status = typeof query?.status === 'string' && query.status ? query.status : undefined;
    if (status && !['success', 'error'].includes(status)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'status должен быть success или error');
    }
    const operation = typeof query?.operation === 'string' && query.operation ? query.operation : undefined;
    return monitoring.requests({
      minutes: parseMinutes(query?.minutes, 60),
      limit: parsePositiveLimit(query?.limit, 20, 100),
      sort: rawSort as 'recent' | 'cost' | 'duration',
      status,
      operation,
    });
  });

  app.get(`${API_PREFIX}/monitoring/tools`, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    return monitoring.tools(parseMinutes(query?.minutes, 60));
  });

  app.get(`${API_PREFIX}/monitoring/reports/latest`, async () => monitoring.latestReport());

  app.post(`${API_PREFIX}/monitoring/fault`, async (request, reply) => {
    if (!faults.enabled) {
      throw new ApiError(404, 'NOT_FOUND', 'Инъекция сбоя выключена (не задан FAULT_INJECTION_TOKEN).');
    }
    const rawToken = request.headers['x-fault-token'];
    const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
    if (!faults.checkToken(token)) {
      throw new ApiError(403, 'FORBIDDEN', 'Неверный токен управления сбоем.');
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const mode = body.mode;
    if (mode !== 'off' && mode !== 'fail_llm' && mode !== 'slow_llm') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'mode должен быть off, fail_llm или slow_llm');
    }
    const delayRaw = body.delayMs;
    if (delayRaw !== undefined && (typeof delayRaw !== 'number' || !Number.isFinite(delayRaw) || delayRaw < 1 || delayRaw > 30_000)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'delayMs должен быть числом от 1 до 30000');
    }
    const durationRaw = body.durationSeconds;
    if (
      durationRaw !== undefined &&
      (typeof durationRaw !== 'number' || !Number.isFinite(durationRaw) || durationRaw < 1 || durationRaw > 3600)
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'durationSeconds должен быть числом от 1 до 3600');
    }
    const state = faults.set({
      mode,
      delayMs: delayRaw as number | undefined,
      durationSeconds: durationRaw as number | undefined,
    });
    request.log.warn({ mode: state.mode, delayMs: state.delayMs }, 'fault injection changed');
    return reply.code(200).send({
      ok: true,
      fault: {
        mode: state.mode,
        delayMs: state.delayMs,
        appliedAt: state.appliedAt,
        expiresAt: state.mode === 'off' ? null : new Date(state.expiresAt).toISOString(),
      },
    });
  });

  app.get(`${API_PREFIX}/health`, async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: config.appVersion,
    catalogSize: catalog.size,
    catalogVersion: catalog.version,
    time: new Date().toISOString(),
  }));

  app.post(`${API_PREFIX}/auth/register`, async (request, reply) => {
    authRateLimiter.check(request.ip, 1);
    const parsed = RegisterRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.join('.') ?? '';
      const message =
        path === 'email'
          ? 'Поле email: укажите корректный адрес почты (до 254 символов).'
          : path === 'password'
            ? `Поле password: пароль от ${AUTH_LIMITS.passwordMinLength} до ${AUTH_LIMITS.passwordMaxLength} символов.`
            : humanizeValidation(parsed.error);
      throw new ApiError(400, 'VALIDATION_ERROR', message);
    }
    const { email, password } = parsed.data;
    const taken = () =>
      new ApiError(
        409,
        'EMAIL_TAKEN',
        'Пользователь с таким email уже зарегистрирован. Войдите или укажите другой email.',
      );
    if (store.getUserByEmail(email)) throw taken();
    const name = parsed.data.name || email.split('@')[0]!.slice(0, AUTH_LIMITS.nameMaxLength);
    let user: User;
    try {
      user = store.createUser({
        id: `usr_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
        email,
        name,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      });
    } catch {
      throw taken();
    }
    const auth = authOf(request);
    if (auth.guestToken) {
      store.claimGuestData(guestOwnerId(auth.guestToken), user.id);
    }
    const response = issueSession(request, reply, user, { clearGuest: auth.guestFromCookie });
    request.log.info(
      { event: 'auth_register', requestId: request.id, userId: user.id, claimedGuest: Boolean(auth.guestToken) },
      'user registered',
    );
    return reply.code(201).send(response);
  });

  app.post(`${API_PREFIX}/auth/login`, async (request, reply) => {
    authRateLimiter.check(request.ip, 1);
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Укажите корректные email и пароль.');
    }
    const record = store.getUserByEmail(parsed.data.email);
    // Проверяем пароль всегда (для неизвестного email — по хешу-заглушке), чтобы не раскрывать наличие аккаунта по времени.
    const valid = verifyPassword(parsed.data.password, record?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!record || !valid) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль.');
    }
    const auth = authOf(request);
    if (auth.guestToken) {
      store.claimGuestData(guestOwnerId(auth.guestToken), record.user.id);
    }
    const response = issueSession(request, reply, record.user, { clearGuest: auth.guestFromCookie });
    request.log.info(
      { event: 'auth_login', requestId: request.id, userId: record.user.id, claimedGuest: Boolean(auth.guestToken) },
      'user logged in',
    );
    return reply.code(200).send(response);
  });

  app.post(`${API_PREFIX}/auth/logout`, async (request, reply) => {
    const auth = authOf(request);
    if (auth.tokenHash) {
      store.deleteSession(auth.tokenHash);
    } else {
      const token =
        bearerToken(request.headers.authorization) ??
        parseCookies(headerString(request.headers.cookie))[SESSION_COOKIE] ??
        null;
      if (token) store.deleteSession(hashSessionToken(token));
    }
    reply.header('set-cookie', clearSessionCookie(isSecureRequest(request)));
    const response: LogoutResponse = { ok: true };
    return response;
  });

  app.get(`${API_PREFIX}/auth/me`, async (request): Promise<MeResponse> => {
    const response: MeResponse = { user: authOf(request).user };
    return MeResponseSchema.parse(response);
  });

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
    const { ownerId } = authOf(request);
    const items = store.list(limit, ownerId);
    return { items, total: store.count(ownerId), catalogSize: catalog.size };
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
      ownerId: authOf(request).ownerId,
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
    const recipe = id ? store.get(id, authOf(request).ownerId) : null;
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
      ownerId: authOf(request).ownerId,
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
      ownerId: authOf(request).ownerId,
    });
    monitoring.recordToolCalls(
      request.id,
      response.toolCalls.map((call) => ({ name: call.name, status: call.status })),
    );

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
      ownerId: authOf(request).ownerId,
    });
    monitoring.recordToolCalls(
      request.id,
      response.toolCalls.map((call) => ({ name: call.name, status: call.status })),
    );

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
    return assistant.getConversation(id, authOf(request).ownerId);
  });

  const favoritesResponse = (ownerId: string): FavoritesResponse => ({
    items: store.listFavorites(LIMITS.historyLimitMax, ownerId),
    total: store.countFavorites(ownerId),
  });
  const shoppingResponse = (ownerId: string): ShoppingListResponse => {
    const items = store.listShoppingItems(true, ownerId);
    return {
      items,
      total: items.length,
      openCount: items.filter((item) => !item.done).length,
    };
  };

  app.get(`${API_PREFIX}/favorites`, async (request): Promise<FavoritesResponse> =>
    favoritesResponse(authOf(request).ownerId),
  );

  app.delete(`${API_PREFIX}/favorites`, async (request): Promise<FavoritesResponse> => {
    const { ownerId } = authOf(request);
    store.clearFavorites(ownerId);
    return favoritesResponse(ownerId);
  });

  app.delete(`${API_PREFIX}/favorites/:recipeId`, async (request): Promise<FavoritesResponse> => {
    const params = request.params as { recipeId?: string };
    const recipeId = typeof params.recipeId === 'string' ? params.recipeId : '';
    const { ownerId } = authOf(request);
    if (!recipeId || !store.removeFavorite(recipeId, ownerId)) {
      throw new ApiError(404, 'FAVORITE_NOT_FOUND', 'Рецепт не найден в избранном.');
    }
    return favoritesResponse(ownerId);
  });

  app.get(`${API_PREFIX}/shopping-list`, async (request): Promise<ShoppingListResponse> =>
    shoppingResponse(authOf(request).ownerId),
  );

  app.delete(`${API_PREFIX}/shopping-list`, async (request): Promise<ShoppingListResponse> => {
    const { ownerId } = authOf(request);
    store.clearShoppingItems(ownerId);
    return shoppingResponse(ownerId);
  });

  app.post(`${API_PREFIX}/shopping-list/:id/done`, async (request): Promise<ShoppingListResponse> => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    const parsed = ShoppingItemDoneRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Поле done должно быть true или false.');
    }
    const { ownerId } = authOf(request);
    const updated = id
      ? store.updateShoppingItem(id, { done: parsed.data.done }, new Date().toISOString(), ownerId)
      : null;
    if (!updated) {
      throw new ApiError(404, 'SHOPPING_ITEM_NOT_FOUND', 'Пункт списка покупок не найден.');
    }
    return shoppingResponse(ownerId);
  });

  app.delete(`${API_PREFIX}/shopping-list/:id`, async (request): Promise<ShoppingListResponse> => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    const { ownerId } = authOf(request);
    if (!id || !store.removeShoppingItem(id, ownerId)) {
      throw new ApiError(404, 'SHOPPING_ITEM_NOT_FOUND', 'Пункт списка покупок не найден.');
    }
    return shoppingResponse(ownerId);
  });

  /* --------------------------- Меню на неделю --------------------------- */

  app.post(`${API_PREFIX}/menus`, async (request, reply) => {
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const parsed = GenerateMenuRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', humanizeValidation(parsed.error));
    }
    const { ownerId } = authOf(request);
    let menu;
    try {
      menu = menuService.generate({ request: parsed.data, client, requestId: request.id });
    } catch (error) {
      if (error instanceof MenuEmptyError) {
        throw new ApiError(422, 'MENU_NOT_POSSIBLE', error.message);
      }
      throw error;
    }
    store.saveMenu(menu, ownerId);
    request.log.info(
      {
        event: 'menu_ready',
        requestId: request.id,
        client,
        ownerId: ownerId === GUEST_OWNER_ID ? 'guest' : 'user',
        days: menu.stats.days,
        basketCount: menu.stats.basketCount,
        repeatedProducts: menu.stats.repeatedProducts,
        latencyMs: menu.meta.latencyMs,
      },
      'weekly menu ready',
    );
    return reply.code(201).send(menu);
  });

  app.get(`${API_PREFIX}/menus`, async (request): Promise<MenuListResponse> => {
    const query = request.query as Record<string, unknown> | undefined;
    const limit = parsePositiveLimit(query?.limit, MENU_LIMITS.historyLimitDefault, MENU_LIMITS.historyLimitMax);
    const { ownerId } = authOf(request);
    return {
      items: store.listMenus(limit, ownerId),
      total: store.countMenus(ownerId),
      catalogSize: catalog.size,
    };
  });

  app.get(`${API_PREFIX}/menus/:id`, async (request) => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    const menu = id ? store.getMenu(id, authOf(request).ownerId) : null;
    if (!menu) throw new ApiError(404, 'MENU_NOT_FOUND', 'Меню не найдено.');
    return menu;
  });

  app.post(`${API_PREFIX}/menus/:id/shopping-list`, async (request): Promise<MenuToShoppingListResponse> => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    const { ownerId } = authOf(request);
    const menu = id ? store.getMenu(id, ownerId) : null;
    if (!menu) throw new ApiError(404, 'MENU_NOT_FOUND', 'Меню не найдено.');
    const client = parseClientHeader(request.headers[CLIENT_HEADER]);
    const { added, skipped } = addMenuBasketToShoppingList(store, menu, ownerId, client, new Date().toISOString());
    const items = store.listShoppingItems(true, ownerId);
    return {
      menuId: menu.id,
      added,
      skipped,
      shoppingList: {
        items,
        total: items.length,
        openCount: items.filter((item) => !item.done).length,
      },
    };
  });

  // Не используется, но полезно для health-проверок в тестах.
  void startedAt;

  return app;
}
