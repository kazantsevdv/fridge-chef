import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RecipeSchema, type Recipe } from '@fridge-chef/contracts';

interface RecipeRow {
  payload_json: string;
}

interface CountRow {
  total: number;
}

interface CallsRow {
  calls: number;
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
    `);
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

  close(): void {
    this.db.close();
  }
}
