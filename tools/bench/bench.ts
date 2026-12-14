/**
 * Замер на 20 типовых и нестандартных запросах через живой API.
 * Запуск (API должен быть запущен): npx tsx tools/bench/bench.ts
 * Результат: docs/BENCH.md и docs/bench.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiClient, ApiError } from '@fridge-chef/api-client';
import type { GenerateRecipeRequestInput, Recipe } from '@fridge-chef/contracts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE_URL = process.env.BENCH_URL ?? 'http://127.0.0.1:8080/api/v1';

interface Query {
  id: string;
  group: 'typical' | 'note' | 'odd';
  ingredients: string[];
  timeMinutes: number;
  servings: number;
  note?: string;
  expectation?: string;
}

const QUERIES: Query[] = [
  { id: 'q01', group: 'typical', ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30, servings: 2 },
  { id: 'q02', group: 'typical', ingredients: ['картофель', 'капуста', 'морковь', 'лук'], timeMinutes: 60, servings: 4 },
  { id: 'q03', group: 'typical', ingredients: ['курица', 'рис', 'морковь', 'лук'], timeMinutes: 60, servings: 4 },
  { id: 'q04', group: 'typical', ingredients: ['макароны', 'сыр', 'яйца'], timeMinutes: 30, servings: 2 },
  { id: 'q05', group: 'typical', ingredients: ['творог', 'яйца', 'мука', 'сахар'], timeMinutes: 30, servings: 2 },
  { id: 'q06', group: 'typical', ingredients: ['кабачок', 'помидоры', 'лук', 'чеснок'], timeMinutes: 45, servings: 3 },
  { id: 'q07', group: 'typical', ingredients: ['грибы', 'картофель', 'лук', 'сметана'], timeMinutes: 45, servings: 3 },
  { id: 'q08', group: 'typical', ingredients: ['фарш', 'картофель', 'лук', 'морковь'], timeMinutes: 60, servings: 4 },
  { id: 'q09', group: 'typical', ingredients: ['рыба', 'картофель', 'лук', 'морковь'], timeMinutes: 60, servings: 3 },
  { id: 'q10', group: 'typical', ingredients: ['капуста', 'морковь', 'лук', 'болгарский перец'], timeMinutes: 60, servings: 4 },
  { id: 'q11', group: 'typical', ingredients: ['баклажан', 'помидоры', 'болгарский перец', 'чеснок'], timeMinutes: 60, servings: 3 },
  { id: 'q12', group: 'typical', ingredients: ['хлеб', 'сыр', 'помидоры', 'чеснок'], timeMinutes: 15, servings: 2 },
  { id: 'q13', group: 'typical', ingredients: ['овсянка', 'молоко', 'банан', 'мёд'], timeMinutes: 15, servings: 2 },
  { id: 'q14', group: 'note', ingredients: ['мука', 'молоко', 'яйца', 'сахар'], timeMinutes: 45, servings: 4, note: 'блины' },
  { id: 'q15', group: 'note', ingredients: ['яйца', 'молоко', 'мука', 'сыр'], timeMinutes: 30, servings: 2, note: 'без духовки' },
  { id: 'q16', group: 'note', ingredients: ['курица', 'рис', 'морковь', 'лук'], timeMinutes: 60, servings: 4, note: 'хочу суп' },
  { id: 'q17', group: 'odd', ingredients: ['арбуз', 'гречка', 'плавленый сыр'], timeMinutes: 20, servings: 2, expectation: 'нет в каталоге' },
  { id: 'q18', group: 'odd', ingredients: ['сельдь', 'сгущёнка', 'огурец'], timeMinutes: 15, servings: 2, expectation: 'нет в каталоге' },
  { id: 'q19', group: 'odd', ingredients: ['тофу', 'киноа', 'авокадо', 'семена чиа'], timeMinutes: 30, servings: 2, expectation: 'скорее нет в каталоге' },
  { id: 'q20', group: 'odd', ingredients: ['креветки', 'сливки', 'чеснок', 'лимон'], timeMinutes: 30, servings: 2, expectation: 'проверка' },
];

interface ResultRow {
  id: string;
  group: string;
  request: string;
  note: string;
  timeMinutes: number;
  ok: boolean;
  source: string | null;
  title: string | null;
  catalogId: string | null;
  aiUsed: boolean | null;
  model: string | null;
  promptVersion: string | null;
  latencyMs: number;
  missing: string[];
  error: string | null;
}

function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}

async function main(): Promise<void> {
  const client = createApiClient({ baseUrl: BASE_URL, client: 'api', generationTimeoutMs: 120_000 });
  const health = await client.health();
  const rows: ResultRow[] = [];
  const startedAt = Date.now();

  for (const query of QUERIES) {
    const payload: GenerateRecipeRequestInput = {
      ingredients: query.ingredients,
      timeMinutes: query.timeMinutes,
      servings: query.servings,
      note: query.note ?? '',
    };
    const t0 = Date.now();
    try {
      const recipe: Recipe = await client.generateRecipe(payload);
      rows.push({
        id: query.id,
        group: query.group,
        request: query.ingredients.join(', '),
        note: query.note ?? '',
        timeMinutes: query.timeMinutes,
        ok: true,
        source: recipe.source,
        title: recipe.title,
        catalogId: recipe.catalog?.id ?? null,
        aiUsed: recipe.meta.aiUsed,
        model: recipe.meta.model,
        promptVersion: recipe.meta.promptVersion,
        latencyMs: Date.now() - t0,
        missing: recipe.ingredients.filter((i) => !i.have).map((i) => i.name),
        error: null,
      });
      console.log(
        `${query.id} ${recipe.source.padEnd(9)} ${String(Date.now() - t0).padStart(5)}ms  ${recipe.title}`,
      );
    } catch (error) {
      const message = error instanceof ApiError ? `${error.code}: ${error.message}` : String(error);
      rows.push({
        id: query.id,
        group: query.group,
        request: query.ingredients.join(', '),
        note: query.note ?? '',
        timeMinutes: query.timeMinutes,
        ok: false,
        source: null,
        title: null,
        catalogId: null,
        aiUsed: null,
        model: null,
        promptVersion: null,
        latencyMs: Date.now() - t0,
        missing: [],
        error: message,
      });
      console.log(`${query.id} ERROR     ${message}`);
    }
  }

  const totalMs = Date.now() - startedAt;
  const ok = rows.filter((r) => r.ok);
  const catalogHits = ok.filter((r) => r.source === 'catalog');
  const generated = ok.filter((r) => r.source === 'generated');
  const typical = rows.filter((r) => r.group === 'typical' && r.ok);
  const typicalCatalog = typical.filter((r) => r.source === 'catalog');
  const avg = (values: number[]): number =>
    values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;

  const doc: string[] = [];
  doc.push('# Замер на 20 запросах', '');
  doc.push(`API: \`${BASE_URL}\`, модель: \`${ok[0]?.model ?? '—'}\`, каталог: ${health.catalogSize} рецептов (${health.catalogVersion}).`, '');
  doc.push(`- Запросов: **${rows.length}**, успешных: **${ok.length}**`);
  doc.push(`- Из каталога (выбор AI): **${catalogHits.length}/${ok.length}**`);
  doc.push(`- Придумано AI: **${generated.length}/${ok.length}**`);
  doc.push(`- Типовые наборы (q01–q13): каталог **${typicalCatalog.length}/${typical.length}**`);
  doc.push(`- Среднее время ответа: каталог **${avg(catalogHits.map((r) => r.latencyMs))} мс**, генерация **${avg(generated.map((r) => r.latencyMs))} мс**`);
  doc.push(`- Общее время прогона: ${(totalMs / 1000).toFixed(1)} с`, '');
  doc.push('| # | Группа | Продукты | Время | Итог | Источник | Время ответа | Докупить |');
  doc.push('|---|---|---|---:|---|---|---:|---|');
  for (const row of rows) {
    const source = row.ok ? (row.source === 'catalog' ? `каталог \`${row.catalogId}\`` : 'придумано AI') : `ошибка: ${row.error}`;
    const missing = row.ok ? (row.missing.length ? row.missing.join(', ') : '—') : '—';
    const note = row.note ? ` · «${row.note}»` : '';
    doc.push(
      `| ${row.id} | ${row.group} | ${row.request}${note} | ${row.timeMinutes} мин | ${row.title ?? '—'} | ${source} | ${row.latencyMs} мс | ${missing} |`,
    );
  }
  doc.push('', '## Выводы', '');
  doc.push(
    '- Каталог закрывает большую часть типовых наборов продуктов; LLM при этом не просто берёт первый по score, а выбирает рецепт с учётом пожелания и объясняет выбор.',
    '- Для наборов вне каталога срабатывает генерация: ответ проходит ту же Zod-схему, а `have`/`pantry` пересчитываются сервером детерминированно.',
    '- Время ответа каталога ≈ один короткий вызов LLM; генерация дольше, потому что модель пишет весь рецепт.',
    '',
  );

  mkdirSync(resolve(ROOT, 'docs'), { recursive: true });
  writeFileSync(resolve(ROOT, 'docs', 'BENCH.md'), doc.join('\n'), 'utf8');
  writeFileSync(
    resolve(ROOT, 'docs', 'bench.json'),
    `${JSON.stringify({ baseUrl: BASE_URL, health, totalMs, rows }, null, 2)}\n`,
    'utf8',
  );
  console.log(`\nSaved docs/BENCH.md and docs/bench.json (${(totalMs / 1000).toFixed(1)}s)`);
  console.log(
    `catalog ${catalogHits.length}/${ok.length}, generated ${generated.length}/${ok.length}, typical catalog ${typicalCatalog.length}/${typical.length}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
