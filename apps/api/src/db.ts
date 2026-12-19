import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  FavoriteSchema,
  PendingActionSchema,
  RecipeSchema,
  ShoppingItemSchema,
  type Favorite,
  type PendingAction,
  type Recipe,
  type ShoppingItem,
} from '@fridge-chef/contracts';

interface RecipeRow {
  payload_json: string;
}

interface CountRow {
  total: number;
}

interface CallsRow {
  calls: number;
}

interface FavoriteRow {
  recipe_id: string;
  kind: string;
  title: string;
  time_minutes: number;
  category: string | null;
  saved_at: string;
}

interface ShoppingRow {
  id: string;
  name: string;
  amount: string;
  done: number;
  source_recipe_id: string | null;
  source_title: string | null;
  created_at: string;
  updated_at: string;
}

interface PendingRow {
  id: string;
  conversation_id: string;
  tool: string;
  args_json: string;
  title: string;
  summary: string;
  details_json: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

interface ConversationRow {
  id: string;
  created_at: string;
  updated_at: string;
  client: string;
  payload_json: string;
}

export interface ConversationRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  client: string;
  payloadJson: string;
}

export interface LlmRequestRecord {
  createdAt: string;
  requestId: string;
  operation: string;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  durationMs: number;
  status: 'success' | 'error';
  errorType: string | null;
  attempt: number;
  client: string | null;
}

export interface LlmRequestRow extends LlmRequestRecord {
  id: number;
}

interface LlmRequestDbRow {
  id: number;
  created_at: string;
  request_id: string;
  operation: string;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  duration_ms: number;
  status: string;
  error_type: string | null;
  attempt: number;
  client: string | null;
}

export interface ToolCallRecord {
  createdAt: string;
  requestId: string;
  tool: string;
  status: string;
}

interface ToolCallDbRow {
  created_at: string;
  request_id: string;
  tool: string;
  status: string;
}

export interface ApiErrorRecord {
  createdAt: string;
  requestId: string;
  method: string;
  route: string;
  status: number;
  code: string;
  message: string;
}

interface ApiErrorDbRow {
  created_at: string;
  request_id: string;
  method: string;
  route: string;
  status: number;
  code: string;
  message: string;
}

export interface ListLlmRequestsOptions {
  fromIso?: string;
  toIso?: string;
  limit?: number;
  sort?: 'recent' | 'cost' | 'duration';
  status?: string;
  operation?: string;
}

export interface NewShoppingItem {
  id: string;
  name: string;
  amount: string;
  sourceRecipeId: string | null;
  sourceTitle: string | null;
  client: string;
  createdAt: string;
}

export class RecipeStore {
  private readonly db: DatabaseSync;

  constructor(dataDir: string, filename = 'fridge-chef.sqlite') {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(resolve(dataDir, filename));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS recipes (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        source TEXT NOT NULL,
        catalog_id TEXT,
        client TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        request_id TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_recipes_catalog_id ON recipes (catalog_id);
      CREATE TABLE IF NOT EXISTS ai_usage (
        day TEXT PRIMARY KEY,
        calls INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS favorites (
        recipe_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        time_minutes INTEGER NOT NULL,
        category TEXT,
        saved_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shopping_items (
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
      CREATE TABLE IF NOT EXISTS pending_actions (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        args_json TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        result_json TEXT,
        client TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_pending_actions_conversation ON pending_actions (conversation_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS assistant_conversations (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        client TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS llm_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        request_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        model TEXT,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        error_type TEXT,
        attempt INTEGER NOT NULL DEFAULT 1,
        client TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_llm_requests_created_at ON llm_requests (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_llm_requests_request_id ON llm_requests (request_id);
      CREATE TABLE IF NOT EXISTS assistant_tool_calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        request_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        status TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assistant_tool_calls_created_at ON assistant_tool_calls (created_at DESC);
      CREATE TABLE IF NOT EXISTS api_errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        request_id TEXT NOT NULL,
        method TEXT NOT NULL,
        route TEXT NOT NULL,
        status INTEGER NOT NULL,
        code TEXT NOT NULL,
        message TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_api_errors_created_at ON api_errors (created_at DESC);
      CREATE TABLE IF NOT EXISTS response_cache (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS cache_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        result TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cache_events_created_at ON cache_events (created_at DESC);
    `);
  }

  /* --------------------------- Кэш ответов --------------------------- */

  getCacheEntry(key: string, nowIso: string): string | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM response_cache WHERE key = ? AND expires_at > ?`)
      .get(key, nowIso) as unknown as { payload_json: string } | undefined;
    if (!row) return null;
    this.db.prepare(`UPDATE response_cache SET hits = hits + 1 WHERE key = ?`).run(key);
    return row.payload_json;
  }

  setCacheEntry(input: {
    key: string;
    kind: string;
    payloadJson: string;
    createdAt: string;
    expiresAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO response_cache (key, kind, payload_json, created_at, expires_at, hits)
         VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT(key) DO UPDATE SET
           kind = excluded.kind,
           payload_json = excluded.payload_json,
           created_at = excluded.created_at,
           expires_at = excluded.expires_at,
           hits = 0`,
      )
      .run(input.key, input.kind, input.payloadJson, input.createdAt, input.expiresAt);
  }

  saveCacheEvent(createdAt: string, kind: string, result: string): void {
    this.db
      .prepare(`INSERT INTO cache_events (created_at, kind, result) VALUES (?, ?, ?)`)
      .run(createdAt, kind, result);
  }

  listCacheEventsInRange(
    fromIso: string,
    toIso: string,
  ): Array<{ createdAt: string; kind: string; result: string }> {
    const rows = this.db
      .prepare(
        `SELECT created_at, kind, result FROM cache_events
         WHERE created_at >= ? AND created_at <= ? ORDER BY created_at ASC, id ASC`,
      )
      .all(fromIso, toIso) as unknown as Array<{ created_at: string; kind: string; result: string }>;
    return rows.map((row) => ({ createdAt: row.created_at, kind: row.kind, result: row.result }));
  }

  /** Суммарный расход на LLM за период (по строкам llm_requests). */
  getLlmCostInRange(fromIso: string, toIso: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd), 0) AS total FROM llm_requests
         WHERE created_at >= ? AND created_at <= ?`,
      )
      .get(fromIso, toIso) as unknown as { total: number } | undefined;
    return Number(row?.total ?? 0);
  }

  /** Сколько обращений к LLM было за конкретный день UTC (для дневного бюджета). */
  getDailyAiCalls(day: string): number {
    const row = this.db
      .prepare(`SELECT calls FROM ai_usage WHERE day = ?`)
      .get(day) as unknown as CallsRow | undefined;
    return row?.calls ?? 0;
  }

  incrementDailyAiCalls(day: string, nowIso: string): number {
    const row = this.db
      .prepare(
        `INSERT INTO ai_usage (day, calls, updated_at) VALUES (?, 1, ?)
         ON CONFLICT(day) DO UPDATE SET calls = ai_usage.calls + 1, updated_at = excluded.updated_at
         RETURNING calls`,
      )
      .get(day, nowIso) as unknown as CallsRow;
    return row.calls;
  }

  save(recipe: Recipe): void {
    const statement = this.db.prepare(`
      INSERT INTO recipes (id, created_at, source, catalog_id, client, input_hash, request_id, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    statement.run(
      recipe.id,
      recipe.meta.createdAt,
      recipe.source,
      recipe.catalog?.id ?? null,
      recipe.meta.client,
      recipe.meta.inputHash,
      recipe.meta.requestId,
      JSON.stringify(recipe),
    );
  }

  list(limit: number): Recipe[] {
    const rows = this.db
      .prepare(`SELECT payload_json FROM recipes ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(limit) as unknown as RecipeRow[];
    return rows.map((row) => RecipeSchema.parse(JSON.parse(row.payload_json)));
  }

  get(id: string): Recipe | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM recipes WHERE id = ?`)
      .get(id) as unknown as RecipeRow | undefined;
    return row ? RecipeSchema.parse(JSON.parse(row.payload_json)) : null;
  }

  count(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS total FROM recipes`).get() as unknown as CountRow;
    return row.total;
  }

  /* ---------------------------- Избранное ---------------------------- */

  private static parseFavorite(row: FavoriteRow): Favorite {
    return FavoriteSchema.parse({
      recipeId: row.recipe_id,
      kind: row.kind,
      title: row.title,
      timeMinutes: row.time_minutes,
      category: row.category,
      savedAt: row.saved_at,
    });
  }

  listFavorites(limit = 50): Favorite[] {
    const rows = this.db
      .prepare(
        `SELECT recipe_id, kind, title, time_minutes, category, saved_at
         FROM favorites ORDER BY saved_at DESC, rowid DESC LIMIT ?`,
      )
      .all(limit) as unknown as FavoriteRow[];
    return rows.map((row) => RecipeStore.parseFavorite(row));
  }

  countFavorites(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS total FROM favorites`).get() as unknown as CountRow;
    return row.total;
  }

  getFavorite(recipeId: string): Favorite | null {
    const row = this.db
      .prepare(
        `SELECT recipe_id, kind, title, time_minutes, category, saved_at FROM favorites WHERE recipe_id = ?`,
      )
      .get(recipeId) as unknown as FavoriteRow | undefined;
    return row ? RecipeStore.parseFavorite(row) : null;
  }

  /** Возвращает created=false, если рецепт уже был в избранном (идемпотентно). */
  addFavorite(favorite: Favorite): { favorite: Favorite; created: boolean } {
    const parsed = FavoriteSchema.parse(favorite);
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO favorites (recipe_id, kind, title, time_minutes, category, saved_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.recipeId,
        parsed.kind,
        parsed.title,
        parsed.timeMinutes,
        parsed.category,
        parsed.savedAt,
      );
    return {
      favorite: this.getFavorite(parsed.recipeId) ?? parsed,
      created: Number(result.changes) > 0,
    };
  }

  /* --------------------------- Список покупок ------------------------- */

  private static parseShoppingItem(row: ShoppingRow): ShoppingItem {
    return ShoppingItemSchema.parse({
      id: row.id,
      name: row.name,
      amount: row.amount,
      done: row.done === 1,
      sourceRecipeId: row.source_recipe_id,
      sourceTitle: row.source_title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  listShoppingItems(includeDone = true): ShoppingItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, amount, done, source_recipe_id, source_title, created_at, updated_at
         FROM shopping_items
         ${includeDone ? '' : 'WHERE done = 0'}
         ORDER BY done ASC, created_at ASC, rowid ASC`,
      )
      .all() as unknown as ShoppingRow[];
    return rows.map((row) => RecipeStore.parseShoppingItem(row));
  }

  getShoppingItem(id: string): ShoppingItem | null {
    const row = this.db
      .prepare(
        `SELECT id, name, amount, done, source_recipe_id, source_title, created_at, updated_at
         FROM shopping_items WHERE id = ?`,
      )
      .get(id) as unknown as ShoppingRow | undefined;
    return row ? RecipeStore.parseShoppingItem(row) : null;
  }

  addShoppingItem(item: NewShoppingItem): ShoppingItem {
    this.db
      .prepare(
        `INSERT INTO shopping_items
           (id, name, amount, done, source_recipe_id, source_title, client, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.name,
        item.amount,
        item.sourceRecipeId,
        item.sourceTitle,
        item.client,
        item.createdAt,
        item.createdAt,
      );
    const saved = this.getShoppingItem(item.id);
    if (!saved) throw new Error('Не удалось сохранить пункт списка покупок');
    return saved;
  }

  updateShoppingItem(
    id: string,
    patch: { name?: string; amount?: string; done?: boolean },
    updatedAt: string,
  ): ShoppingItem | null {
    const current = this.getShoppingItem(id);
    if (!current) return null;
    const next = {
      name: patch.name ?? current.name,
      amount: patch.amount ?? current.amount,
      done: patch.done ?? current.done,
    };
    this.db
      .prepare(
        `UPDATE shopping_items SET name = ?, amount = ?, done = ?, updated_at = ? WHERE id = ?`,
      )
      .run(next.name, next.amount, next.done ? 1 : 0, updatedAt, id);
    return this.getShoppingItem(id);
  }

  /* ---------------------- Подтверждения действий ---------------------- */

  private static parsePending(row: PendingRow): PendingAction {
    return PendingActionSchema.parse({
      id: row.id,
      conversationId: row.conversation_id,
      tool: row.tool,
      args: JSON.parse(row.args_json),
      title: row.title,
      summary: row.summary,
      details: JSON.parse(row.details_json),
      status: row.status,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    });
  }

  createPendingAction(action: PendingAction, client: string): void {
    const parsed = PendingActionSchema.parse(action);
    this.db
      .prepare(
        `INSERT INTO pending_actions
           (id, conversation_id, tool, args_json, title, summary, details_json, status, client, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        parsed.id,
        parsed.conversationId,
        parsed.tool,
        JSON.stringify(parsed.args),
        parsed.title,
        parsed.summary,
        JSON.stringify(parsed.details),
        parsed.status,
        client,
        parsed.createdAt,
        parsed.resolvedAt,
      );
  }

  getPendingAction(id: string): PendingAction | null {
    const row = this.db
      .prepare(
        `SELECT id, conversation_id, tool, args_json, title, summary, details_json, status, created_at, resolved_at
         FROM pending_actions WHERE id = ?`,
      )
      .get(id) as unknown as PendingRow | undefined;
    return row ? RecipeStore.parsePending(row) : null;
  }

  getLatestPendingAction(conversationId: string): PendingAction | null {
    const row = this.db
      .prepare(
        `SELECT id, conversation_id, tool, args_json, title, summary, details_json, status, created_at, resolved_at
         FROM pending_actions WHERE conversation_id = ? AND status = 'pending'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(conversationId) as unknown as PendingRow | undefined;
    return row ? RecipeStore.parsePending(row) : null;
  }

  resolvePendingAction(
    id: string,
    status: 'confirmed' | 'cancelled' | 'failed',
    result: unknown,
    resolvedAt: string,
  ): boolean {
    const outcome = this.db
      .prepare(
        `UPDATE pending_actions SET status = ?, result_json = ?, resolved_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, result === undefined ? null : JSON.stringify(result), resolvedAt, id);
    return Number(outcome.changes) > 0;
  }

  /* --------------------------- Диалоги агента ------------------------- */

  getConversation(id: string): ConversationRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, created_at, updated_at, client, payload_json FROM assistant_conversations WHERE id = ?`,
      )
      .get(id) as unknown as ConversationRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      client: row.client,
      payloadJson: row.payload_json,
    };
  }

  saveConversation(record: ConversationRecord): void {
    this.db
      .prepare(
        `INSERT INTO assistant_conversations (id, created_at, updated_at, client, payload_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           updated_at = excluded.updated_at,
           client = excluded.client,
           payload_json = excluded.payload_json`,
      )
      .run(record.id, record.createdAt, record.updatedAt, record.client, record.payloadJson);
  }

  /* ------------------------ Мониторинг LLM/инструментов ------------------------ */

  private static parseLlmRequest(row: LlmRequestDbRow): LlmRequestRow {
    return {
      id: row.id,
      createdAt: row.created_at,
      requestId: row.request_id,
      operation: row.operation,
      model: row.model,
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      costUsd: row.cost_usd,
      durationMs: row.duration_ms,
      status: row.status === 'error' ? 'error' : 'success',
      errorType: row.error_type,
      attempt: row.attempt,
      client: row.client,
    };
  }

  saveLlmRequest(record: LlmRequestRecord): void {
    this.db
      .prepare(
        `INSERT INTO llm_requests
           (created_at, request_id, operation, model, prompt_tokens, completion_tokens, cost_usd, duration_ms, status, error_type, attempt, client)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.createdAt,
        record.requestId,
        record.operation,
        record.model,
        Math.round(record.promptTokens),
        Math.round(record.completionTokens),
        record.costUsd,
        Math.round(record.durationMs),
        record.status,
        record.errorType,
        record.attempt,
        record.client,
      );
  }

  listLlmRequests(options: ListLlmRequestsOptions = {}): LlmRequestRow[] {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (options.fromIso) {
      where.push('created_at >= ?');
      params.push(options.fromIso);
    }
    if (options.toIso) {
      where.push('created_at <= ?');
      params.push(options.toIso);
    }
    if (options.status) {
      where.push('status = ?');
      params.push(options.status);
    }
    if (options.operation) {
      where.push('operation = ?');
      params.push(options.operation);
    }
    const orderBy =
      options.sort === 'cost'
        ? 'cost_usd DESC, duration_ms DESC, id DESC'
        : options.sort === 'duration'
          ? 'duration_ms DESC, cost_usd DESC, id DESC'
          : 'created_at DESC, id DESC';
    const rawLimit = options.limit ?? 20;
    const limit = Math.min(500, Math.max(1, Number.isInteger(rawLimit) ? rawLimit : 20));
    const sql = `SELECT id, created_at, request_id, operation, model, prompt_tokens, completion_tokens, cost_usd,
                        duration_ms, status, error_type, attempt, client
                 FROM llm_requests
                 ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY ${orderBy}
                 LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params, limit) as unknown as LlmRequestDbRow[];
    return rows.map((row) => RecipeStore.parseLlmRequest(row));
  }

  listLlmRequestsInRange(fromIso: string, toIso: string): LlmRequestRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, created_at, request_id, operation, model, prompt_tokens, completion_tokens, cost_usd,
                duration_ms, status, error_type, attempt, client
         FROM llm_requests
         WHERE created_at >= ? AND created_at <= ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(fromIso, toIso) as unknown as LlmRequestDbRow[];
    return rows.map((row) => RecipeStore.parseLlmRequest(row));
  }

  saveToolCall(record: ToolCallRecord): void {
    this.db
      .prepare(
        `INSERT INTO assistant_tool_calls (created_at, request_id, tool, status) VALUES (?, ?, ?, ?)`,
      )
      .run(record.createdAt, record.requestId, record.tool, record.status);
  }

  listToolCallsInRange(fromIso: string, toIso: string): ToolCallRecord[] {
    const rows = this.db
      .prepare(
        `SELECT created_at, request_id, tool, status
         FROM assistant_tool_calls
         WHERE created_at >= ? AND created_at <= ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(fromIso, toIso) as unknown as ToolCallDbRow[];
    return rows.map((row) => ({
      createdAt: row.created_at,
      requestId: row.request_id,
      tool: row.tool,
      status: row.status,
    }));
  }

  saveApiError(record: ApiErrorRecord): void {
    this.db
      .prepare(
        `INSERT INTO api_errors (created_at, request_id, method, route, status, code, message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.createdAt,
        record.requestId,
        record.method,
        record.route,
        record.status,
        record.code,
        record.message.slice(0, 500),
      );
  }

  listApiErrorsInRange(fromIso: string, toIso: string): ApiErrorRecord[] {
    const rows = this.db
      .prepare(
        `SELECT created_at, request_id, method, route, status, code, message
         FROM api_errors
         WHERE created_at >= ? AND created_at <= ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(fromIso, toIso) as unknown as ApiErrorDbRow[];
    return rows.map((row) => ({
      createdAt: row.created_at,
      requestId: row.request_id,
      method: row.method,
      route: row.route,
      status: row.status,
      code: row.code,
      message: row.message,
    }));
  }

  close(): void {
    this.db.close();
  }
}
