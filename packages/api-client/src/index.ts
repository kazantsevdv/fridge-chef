import {
  AssistantChatResponseSchema,
  AssistantConversationResponseSchema,
  AuthResponseSchema,
  CLIENT_HEADER,
  ErrorResponseSchema,
  FavoritesResponseSchema,
  HealthResponseSchema,
  LogoutResponseSchema,
  MeResponseSchema,
  MenuListResponseSchema,
  MenuSchema,
  MenuToShoppingListResponseSchema,
  MetaResponseSchema,
  RecipeListResponseSchema,
  RecipeQueryResponseSchema,
  RecipeSchema,
  ShoppingItemDoneRequestSchema,
  ShoppingListResponseSchema,
  type AssistantChatRequestInput,
  type AssistantChatResponse,
  type AssistantConfirmRequest,
  type AssistantConversationResponse,
  type AuthResponse,
  type ClientKind,
  type FavoritesResponse,
  type GenerateMenuRequestInput,
  type GenerateRecipeByQueryRequestInput,
  type GenerateRecipeRequestInput,
  type HealthResponse,
  type LoginRequestInput,
  type LogoutResponse,
  type MeResponse,
  type Menu,
  type MenuListResponse,
  type MenuToShoppingListResponse,
  type MetaResponse,
  type Recipe,
  type RecipeListResponse,
  type RecipeQueryResponse,
  type RegisterRequestInput,
  type ShoppingItemDoneRequestInput,
  type ShoppingListResponse,
} from '@fridge-chef/contracts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;

  constructor(message: string, options: { status: number; code: string; requestId?: string | null }) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId ?? null;
  }
}

export interface ApiClientOptions {
  /** Например "/api/v1" для веба или "https://host/api/v1" для Android/smoke-тестов. */
  baseUrl: string;
  /** Передаётся в заголовке X-Client и попадает в метаданные рецепта. */
  client?: ClientKind;
  fetch?: typeof globalThis.fetch;
  /** Таймаут обычных запросов, мс. */
  timeoutMs?: number;
  /** Таймаут генерации (там работает LLM), мс. */
  generationTimeoutMs?: number;
  /** Токен сессии для заголовка Authorization: Bearer (API/Android/тесты). Веб использует cookie. */
  authToken?: string;
  /** Режим передачи cookie: вебу для CORS-домена нужен 'include'. */
  credentials?: 'omit' | 'same-origin' | 'include';
  /** Дополнительные заголовки на каждый запрос (например, согласие на cookie). */
  getHeaders?: () => Record<string, string>;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ApiClient {
  health(options?: RequestOptions): Promise<HealthResponse>;
  meta(options?: RequestOptions): Promise<MetaResponse>;
  register(input: RegisterRequestInput, options?: RequestOptions): Promise<AuthResponse>;
  login(input: LoginRequestInput, options?: RequestOptions): Promise<AuthResponse>;
  logout(options?: RequestOptions): Promise<LogoutResponse>;
  /** Текущий пользователь (user=null — гостевой режим). */
  me(options?: RequestOptions): Promise<MeResponse>;
  /** Меню на несколько дней: детерминированный подбор без LLM. */
  generateMenu(input: GenerateMenuRequestInput, options?: RequestOptions): Promise<Menu>;
  listMenus(limit?: number, options?: RequestOptions): Promise<MenuListResponse>;
  getMenu(id: string, options?: RequestOptions): Promise<Menu>;
  addMenuToShoppingList(menuId: string, options?: RequestOptions): Promise<MenuToShoppingListResponse>;
  generateRecipe(input: GenerateRecipeRequestInput, options?: RequestOptions): Promise<Recipe>;
  /** Фраза «хочу то-то, у меня есть то-то»: сервер сам разберёт её и подберёт рецепт. */
  generateRecipeByQuery(
    input: GenerateRecipeByQueryRequestInput,
    options?: RequestOptions,
  ): Promise<RecipeQueryResponse>;
  listRecipes(limit?: number, options?: RequestOptions): Promise<RecipeListResponse>;
  getRecipe(id: string, options?: RequestOptions): Promise<Recipe>;
  /** Сообщение встроенному AI-помощнику (агент с инструментами и RAG). */
  chatWithAssistant(input: AssistantChatRequestInput, options?: RequestOptions): Promise<AssistantChatResponse>;
  /** Подтвердить или отменить действие помощника, меняющее данные (избранное, список покупок). */
  confirmAssistantAction(input: AssistantConfirmRequest, options?: RequestOptions): Promise<AssistantChatResponse>;
  getAssistantConversation(id: string, options?: RequestOptions): Promise<AssistantConversationResponse>;
  listFavorites(options?: RequestOptions): Promise<FavoritesResponse>;
  /** Удалить один рецепт из избранного. */
  removeFavorite(recipeId: string, options?: RequestOptions): Promise<FavoritesResponse>;
  /** Очистить всё избранное. */
  clearFavorites(options?: RequestOptions): Promise<FavoritesResponse>;
  getShoppingList(options?: RequestOptions): Promise<ShoppingListResponse>;
  /** Отметить пункт списка покупок купленным или вернуть в список. */
  setShoppingItemDone(
    itemId: string,
    input: ShoppingItemDoneRequestInput,
    options?: RequestOptions,
  ): Promise<ShoppingListResponse>;
  /** Удалить один пункт списка покупок. */
  removeShoppingItem(itemId: string, options?: RequestOptions): Promise<ShoppingListResponse>;
  /** Очистить список покупок целиком. */
  clearShoppingList(options?: RequestOptions): Promise<ShoppingListResponse>;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

interface SchemaLike<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const client = options.client ?? 'api';
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const generationTimeoutMs = options.generationTimeoutMs ?? 90_000;

  async function request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    schema: SchemaLike<T>,
    init: { body?: unknown; timeoutMs: number; signal?: AbortSignal },
  ): Promise<T> {
    const signals: AbortSignal[] = [AbortSignal.timeout(init.timeoutMs)];
    if (init.signal) signals.push(init.signal);
    const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(options.getHeaders?.() ?? {}),
          [CLIENT_HEADER]: client,
          ...(options.authToken ? { authorization: `Bearer ${options.authToken}` } : {}),
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(options.credentials ? { credentials: options.credentials } : {}),
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal,
      });
    } catch (error) {
      const message =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Сервер не ответил вовремя'
          : error instanceof Error
            ? error.message
            : 'Сетевая ошибка';
      throw new ApiError(message, { status: 0, code: 'NETWORK_ERROR' });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError('Сервер вернул не JSON', {
        status: response.status,
        code: 'INVALID_RESPONSE',
        requestId: response.headers.get('x-request-id'),
      });
    }

    if (!response.ok) {
      const parsedError = ErrorResponseSchema.safeParse(payload);
      if (parsedError.success) {
        throw new ApiError(parsedError.data.error.message, {
          status: response.status,
          code: parsedError.data.error.code,
          requestId: parsedError.data.error.requestId,
        });
      }
      throw new ApiError(`HTTP ${response.status}`, {
        status: response.status,
        code: 'HTTP_ERROR',
        requestId: response.headers.get('x-request-id'),
      });
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError('Ответ сервера не соответствует контракту', {
        status: response.status,
        code: 'INVALID_RESPONSE',
        requestId: response.headers.get('x-request-id'),
      });
    }
    return parsed.data;
  }

  return {
    health: (opts) => request('GET', '/health', HealthResponseSchema, { timeoutMs, signal: opts?.signal }),
    meta: (opts) => request('GET', '/meta', MetaResponseSchema, { timeoutMs, signal: opts?.signal }),
    register: (input, opts) =>
      request('POST', '/auth/register', AuthResponseSchema, {
        body: input,
        timeoutMs,
        signal: opts?.signal,
      }),
    login: (input, opts) =>
      request('POST', '/auth/login', AuthResponseSchema, {
        body: input,
        timeoutMs,
        signal: opts?.signal,
      }),
    logout: (opts) =>
      request('POST', '/auth/logout', LogoutResponseSchema, { timeoutMs, signal: opts?.signal }),
    me: (opts) => request('GET', '/auth/me', MeResponseSchema, { timeoutMs, signal: opts?.signal }),
    generateMenu: (input, opts) =>
      request('POST', '/menus', MenuSchema, { body: input, timeoutMs, signal: opts?.signal }),
    listMenus: (limit, opts) => {
      const query = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : '';
      return request('GET', `/menus${query}`, MenuListResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      });
    },
    getMenu: (id, opts) =>
      request('GET', `/menus/${encodeURIComponent(id)}`, MenuSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    addMenuToShoppingList: (menuId, opts) =>
      request('POST', `/menus/${encodeURIComponent(menuId)}/shopping-list`, MenuToShoppingListResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    generateRecipe: (input, opts) =>
      request('POST', '/recipes', RecipeSchema, {
        body: input,
        timeoutMs: generationTimeoutMs,
        signal: opts?.signal,
      }),
    generateRecipeByQuery: (input, opts) =>
      request('POST', '/recipes/query', RecipeQueryResponseSchema, {
        body: input,
        timeoutMs: generationTimeoutMs,
        signal: opts?.signal,
      }),
    listRecipes: (limit, opts) => {
      const query = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : '';
      return request('GET', `/recipes${query}`, RecipeListResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      });
    },
    getRecipe: (id, opts) =>
      request('GET', `/recipes/${encodeURIComponent(id)}`, RecipeSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    chatWithAssistant: (input, opts) =>
      request('POST', '/assistant/chat', AssistantChatResponseSchema, {
        body: input,
        timeoutMs: generationTimeoutMs,
        signal: opts?.signal,
      }),
    confirmAssistantAction: (input, opts) =>
      request('POST', '/assistant/confirm', AssistantChatResponseSchema, {
        body: input,
        timeoutMs: generationTimeoutMs,
        signal: opts?.signal,
      }),
    getAssistantConversation: (id, opts) =>
      request('GET', `/assistant/conversations/${encodeURIComponent(id)}`, AssistantConversationResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    listFavorites: (opts) =>
      request('GET', '/favorites', FavoritesResponseSchema, { timeoutMs, signal: opts?.signal }),
    removeFavorite: (recipeId, opts) =>
      request('DELETE', `/favorites/${encodeURIComponent(recipeId)}`, FavoritesResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    clearFavorites: (opts) =>
      request('DELETE', '/favorites', FavoritesResponseSchema, { timeoutMs, signal: opts?.signal }),
    getShoppingList: (opts) =>
      request('GET', '/shopping-list', ShoppingListResponseSchema, { timeoutMs, signal: opts?.signal }),
    setShoppingItemDone: (itemId, input, opts) =>
      request('POST', `/shopping-list/${encodeURIComponent(itemId)}/done`, ShoppingListResponseSchema, {
        body: input,
        timeoutMs,
        signal: opts?.signal,
      }),
    removeShoppingItem: (itemId, opts) =>
      request('DELETE', `/shopping-list/${encodeURIComponent(itemId)}`, ShoppingListResponseSchema, {
        timeoutMs,
        signal: opts?.signal,
      }),
    clearShoppingList: (opts) =>
      request('DELETE', '/shopping-list', ShoppingListResponseSchema, { timeoutMs, signal: opts?.signal }),
  };
}
