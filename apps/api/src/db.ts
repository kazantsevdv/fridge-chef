import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  FavoriteSchema,
  MenuSchema,
  PendingActionSchema,
  RecipeSchema,
  ShoppingItemSchema,
  UserSchema,
  type Favorite,
  type Menu,
  type PendingAction,
  type Recipe,
  type ShoppingItem,
  type User,
} from '@fridge-chef/contracts';

/** Владелец данных: id пользователя или общий гостевой режим для запросов без входа. */
export const GUEST_OWNER_ID = 'guest';

interface RecipeRow {
  payload_json: string;
}

interface MenuRow {
  payload_json: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string;
}

export interface UserWithSecret {
  user: User;
  passwordHash: string;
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

interface PendingOwnerRow {
  user_id: string;
}

interface PasswordResetRow {
  id: string;
  user_id: string;
  code_hash: string;
  created_at: string;
  expires_at: string;
  attempts: number;
  used_at: string | null;
}

export interface PasswordResetRecord {
  id: string;
  userId: string;
  codeHash: string;
  createdAt: string;
  expiresAt: string;
  attempts: number;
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
  user_id: string;
  payload_json: string;
}

export interface ConversationRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  client: string;
  userId: string;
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
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        client TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
      CREATE TABLE IF NOT EXISTS recipes (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        source TEXT NOT NULL,
        catalog_id TEXT,
        client TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        request_id TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT 'guest',
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ai_usage (
        day TEXT PRIMARY KEY,
        calls INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS favorites (
        user_id TEXT NOT NULL DEFAULT 'guest',
        recipe_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        time_minutes INTEGER NOT NULL,
        category TEXT,
        saved_at TEXT NOT NULL,
        PRIMARY KEY (user_id, recipe_id)
      );
      CREATE TABLE IF NOT EXISTS shopping_items (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        amount TEXT NOT NULL DEFAULT '',
        done INTEGER NOT NULL DEFAULT 0,
        source_recipe_id TEXT,
        source_title TEXT,
        client TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT 'guest',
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
        user_id TEXT NOT NULL DEFAULT 'guest',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_pending_actions_conversation ON pending_actions (conversation_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS assistant_conversations (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        client TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT 'guest',
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS password_resets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        used_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets (user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS menus (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'guest',
        created_at TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_menus_user_created ON menus (user_id, created_at DESC);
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
    this.migrate();
  }

  /** Миграции старой схемы (день 34 и раньше): колонка user_id и составной ключ избранного. */
  private migrate(): void {
    const columns = (table: string): string[] =>
      (this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>).map(
        (column) => column.name,
      );

    if (!columns('favorites').includes('user_id')) {
      this.db.exec(`
        ALTER TABLE favorites RENAME TO favorites_legacy;
        CREATE TABLE favorites (
          user_id TEXT NOT NULL DEFAULT 'guest',
          recipe_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          time_minutes INTEGER NOT NULL,
          category TEXT,
          saved_at TEXT NOT NULL,
          PRIMARY KEY (user_id, recipe_id)
        );
        INSERT INTO favorites (user_id, recipe_id, kind, title, time_minutes, category, saved_at)
          SELECT 'guest', recipe_id, kind, title, time_minutes, category, saved_at FROM favorites_legacy;
        DROP TABLE favorites_legacy;
      `);
    }

    const addOwnerColumn = (table: string): void => {
      if (!columns(table).includes('user_id')) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT NOT NULL DEFAULT 'guest'`);
      }
    };
    addOwnerColumn('recipes');
    addOwnerColumn('shopping_items');
    addOwnerColumn('pending_actions');
    addOwnerColumn('assistant_conversations');

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_recipes_catalog_id ON recipes (catalog_id);
      CREATE INDEX IF NOT EXISTS idx_recipes_user_created ON recipes (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_shopping_user_created ON shopping_items (user_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON assistant_conversations (user_id, updated_at DESC);
    `);
  }

  /* ------------------------ Аккаунты и сессии ------------------------ */

  private static parseUser(row: UserRow): User {
    return UserSchema.parse({
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at,
    });
  }

  createUser(input: { id: string; email: string; name: string; passwordHash: string; createdAt: string }): User {
    this.db
      .prepare(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(input.id, input.email, input.name, input.passwordHash, input.createdAt);
    return UserSchema.parse({
      id: input.id,
      email: input.email,
      name: input.name,
      createdAt: input.createdAt,
    });
  }

  getUserByEmail(email: string): UserWithSecret | null {
    const row = this.db
      .prepare(`SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?`)
      .get(email.toLowerCase()) as unknown as UserRow | undefined;
    return row ? { user: RecipeStore.parseUser(row), passwordHash: row.password_hash } : null;
  }

  getUserById(id: string): User | null {
    const row = this.db
      .prepare(`SELECT id, email, name, password_hash, created_at FROM users WHERE id = ?`)
      .get(id) as unknown as UserRow | undefined;
    return row ? RecipeStore.parseUser(row) : null;
  }

  createSession(input: { tokenHash: string; userId: string; createdAt: string; expiresAt: string; client: string | null }): void {
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, client) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(input.tokenHash, input.userId, input.createdAt, input.expiresAt, input.client);
  }

  /** Пользователь по хешу токена сессии; просроченные сессии не возвращаются. */
  getSessionUser(tokenHash: string, nowIso: string): { user: User; expiresAt: string } | null {
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.name, u.password_hash, u.created_at, s.expires_at AS session_expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, nowIso) as unknown as (UserRow & { session_expires_at: string }) | undefined;
    if (!row) return null;
    return { user: RecipeStore.parseUser(row), expiresAt: row.session_expires_at };
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
  }

  deleteSessionsForUser(userId: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }

  /* --------------------- Восстановление пароля --------------------- */

  createPasswordReset(input: { id: string; userId: string; codeHash: string; createdAt: string; expiresAt: string }): void {
    // Новый код отменяет все прежние активные коды пользователя.
    this.db
      .prepare(`UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL`)
      .run(input.createdAt, input.userId);
    this.db
      .prepare(
        `INSERT INTO password_resets (id, user_id, code_hash, created_at, expires_at, attempts, used_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL)`,
      )
      .run(input.id, input.userId, input.codeHash, input.createdAt, input.expiresAt);
  }

  getActivePasswordReset(userId: string, nowIso: string): PasswordResetRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, user_id, code_hash, created_at, expires_at, attempts, used_at
         FROM password_resets
         WHERE user_id = ? AND used_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(userId, nowIso) as unknown as PasswordResetRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      codeHash: row.code_hash,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      attempts: row.attempts,
    };
  }

  incrementPasswordResetAttempts(id: string): number {
    const row = this.db
      .prepare(`UPDATE password_resets SET attempts = attempts + 1 WHERE id = ? RETURNING attempts`)
      .get(id) as unknown as { attempts: number } | undefined;
    return row?.attempts ?? 0;
  }

  consumePasswordReset(id: string, nowIso: string): boolean {
    const result = this.db
      .prepare(`UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL`)
      .run(nowIso, id);
    return Number(result.changes) > 0;
  }

  updateUserPassword(userId: string, passwordHash: string): void {
    this.db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, userId);
  }

  /* --------------------------- Меню на неделю --------------------------- */

  saveMenu(menu: Menu, ownerId = GUEST_OWNER_ID): void {
    const parsed = MenuSchema.parse(menu);
    this.db
      .prepare(
        `INSERT INTO menus (id, user_id, created_at, input_hash, payload_json) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`,
      )
      .run(parsed.id, ownerId, parsed.meta.createdAt, parsed.meta.inputHash, JSON.stringify(parsed));
  }

  listMenus(limit: number, ownerId = GUEST_OWNER_ID): Menu[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM menus WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(ownerId, limit) as unknown as MenuRow[];
    return rows.map((row) => MenuSchema.parse(JSON.parse(row.payload_json)));
  }

  getMenu(id: string, ownerId = GUEST_OWNER_ID): Menu | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM menus WHERE id = ? AND user_id = ?`)
      .get(id, ownerId) as unknown as MenuRow | undefined;
    return row ? MenuSchema.parse(JSON.parse(row.payload_json)) : null;
  }

  countMenus(ownerId = GUEST_OWNER_ID): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS total FROM menus WHERE user_id = ?`)
      .get(ownerId) as unknown as CountRow;
    return row.total;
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

  save(recipe: Recipe, ownerId = GUEST_OWNER_ID): void {
    const statement = this.db.prepare(`
      INSERT INTO recipes (id, created_at, source, catalog_id, client, input_hash, request_id, user_id, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    statement.run(
      recipe.id,
      recipe.meta.createdAt,
      recipe.source,
      recipe.catalog?.id ?? null,
      recipe.meta.client,
      recipe.meta.inputHash,
      recipe.meta.requestId,
      ownerId,
      JSON.stringify(recipe),
    );
  }

  list(limit: number, ownerId = GUEST_OWNER_ID): Recipe[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM recipes WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(ownerId, limit) as unknown as RecipeRow[];
    return rows.map((row) => RecipeSchema.parse(JSON.parse(row.payload_json)));
  }

  get(id: string, ownerId = GUEST_OWNER_ID): Recipe | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM recipes WHERE id = ? AND user_id = ?`)
      .get(id, ownerId) as unknown as RecipeRow | undefined;
    return row ? RecipeSchema.parse(JSON.parse(row.payload_json)) : null;
  }

  count(ownerId = GUEST_OWNER_ID): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS total FROM recipes WHERE user_id = ?`)
      .get(ownerId) as unknown as CountRow;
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

  listFavorites(limit = 50, ownerId = GUEST_OWNER_ID): Favorite[] {
    const rows = this.db
      .prepare(
        `SELECT recipe_id, kind, title, time_minutes, category, saved_at
         FROM favorites WHERE user_id = ? ORDER BY saved_at DESC, rowid DESC LIMIT ?`,
      )
      .all(ownerId, limit) as unknown as FavoriteRow[];
    return rows.map((row) => RecipeStore.parseFavorite(row));
  }

  countFavorites(ownerId = GUEST_OWNER_ID): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS total FROM favorites WHERE user_id = ?`)
      .get(ownerId) as unknown as CountRow;
    return row.total;
  }

  getFavorite(recipeId: string, ownerId = GUEST_OWNER_ID): Favorite | null {
    const row = this.db
      .prepare(
        `SELECT recipe_id, kind, title, time_minutes, category, saved_at
         FROM favorites WHERE user_id = ? AND recipe_id = ?`,
      )
      .get(ownerId, recipeId) as unknown as FavoriteRow | undefined;
    return row ? RecipeStore.parseFavorite(row) : null;
  }

  /** Возвращает created=false, если рецепт уже был в избранном (идемпотентно). */
  addFavorite(favorite: Favorite, ownerId = GUEST_OWNER_ID): { favorite: Favorite; created: boolean } {
    const parsed = FavoriteSchema.parse(favorite);
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO favorites (user_id, recipe_id, kind, title, time_minutes, category, saved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ownerId,
        parsed.recipeId,
        parsed.kind,
        parsed.title,
        parsed.timeMinutes,
        parsed.category,
        parsed.savedAt,
      );
    return {
      favorite: this.getFavorite(parsed.recipeId, ownerId) ?? parsed,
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

  listShoppingItems(includeDone = true, ownerId = GUEST_OWNER_ID): ShoppingItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, amount, done, source_recipe_id, source_title, created_at, updated_at
         FROM shopping_items
         WHERE user_id = ? ${includeDone ? '' : 'AND done = 0'}
         ORDER BY done ASC, created_at ASC, rowid ASC`,
      )
      .all(ownerId) as unknown as ShoppingRow[];
    return rows.map((row) => RecipeStore.parseShoppingItem(row));
  }

  getShoppingItem(id: string, ownerId = GUEST_OWNER_ID): ShoppingItem | null {
    const row = this.db
      .prepare(
        `SELECT id, name, amount, done, source_recipe_id, source_title, created_at, updated_at
         FROM shopping_items WHERE id = ? AND user_id = ?`,
      )
      .get(id, ownerId) as unknown as ShoppingRow | undefined;
    return row ? RecipeStore.parseShoppingItem(row) : null;
  }

  addShoppingItem(item: NewShoppingItem, ownerId = GUEST_OWNER_ID): ShoppingItem {
    this.db
      .prepare(
        `INSERT INTO shopping_items
           (id, name, amount, done, source_recipe_id, source_title, client, user_id, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.name,
        item.amount,
        item.sourceRecipeId,
        item.sourceTitle,
        item.client,
        ownerId,
        item.createdAt,
        item.createdAt,
      );
    const saved = this.getShoppingItem(item.id, ownerId);
    if (!saved) throw new Error('Не удалось сохранить пункт списка покупок');
    return saved;
  }

  updateShoppingItem(
    id: string,
    patch: { name?: string; amount?: string; done?: boolean },
    updatedAt: string,
    ownerId = GUEST_OWNER_ID,
  ): ShoppingItem | null {
    const current = this.getShoppingItem(id, ownerId);
    if (!current) return null;
    const next = {
      name: patch.name ?? current.name,
      amount: patch.amount ?? current.amount,
      done: patch.done ?? current.done,
    };
    this.db
      .prepare(
        `UPDATE shopping_items SET name = ?, amount = ?, done = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
      )
      .run(next.name, next.amount, next.done ? 1 : 0, updatedAt, id, ownerId);
    return this.getShoppingItem(id, ownerId);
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

  createPendingAction(action: PendingAction, client: string, ownerId = GUEST_OWNER_ID): void {
    const parsed = PendingActionSchema.parse(action);
    this.db
      .prepare(
        `INSERT INTO pending_actions
           (id, conversation_id, tool, args_json, title, summary, details_json, status, client, user_id, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ownerId,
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

  getPendingActionOwner(id: string): string | null {
    const row = this.db
      .prepare(`SELECT user_id FROM pending_actions WHERE id = ?`)
      .get(id) as unknown as PendingOwnerRow | undefined;
    return row?.user_id ?? null;
  }

  getLatestPendingAction(conversationId: string, ownerId = GUEST_OWNER_ID): PendingAction | null {
    const row = this.db
      .prepare(
        `SELECT id, conversation_id, tool, args_json, title, summary, details_json, status, created_at, resolved_at
         FROM pending_actions WHERE conversation_id = ? AND user_id = ? AND status = 'pending'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(conversationId, ownerId) as unknown as PendingRow | undefined;
    return row ? RecipeStore.parsePending(row) : null;
  }

  resolvePendingAction(
    id: string,
    status: 'confirmed' | 'cancelled' | 'failed',
    result: unknown,
    resolvedAt: string,
    ownerId = GUEST_OWNER_ID,
  ): boolean {
    const outcome = this.db
      .prepare(
        `UPDATE pending_actions SET status = ?, result_json = ?, resolved_at = ?
         WHERE id = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(status, result === undefined ? null : JSON.stringify(result), resolvedAt, id, ownerId);
    return Number(outcome.changes) > 0;
  }

  /* --------------------------- Диалоги агента ------------------------- */

  getConversation(id: string): ConversationRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, created_at, updated_at, client, user_id, payload_json FROM assistant_conversations WHERE id = ?`,
      )
      .get(id) as unknown as ConversationRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      client: row.client,
      userId: row.user_id,
      payloadJson: row.payload_json,
    };
  }

  saveConversation(record: ConversationRecord): void {
    this.db
      .prepare(
        `INSERT INTO assistant_conversations (id, created_at, updated_at, client, user_id, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           updated_at = excluded.updated_at,
           client = excluded.client,
           payload_json = excluded.payload_json`,
      )
      .run(record.id, record.createdAt, record.updatedAt, record.client, record.userId, record.payloadJson);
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
