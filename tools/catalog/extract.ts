/**
 * Извлекает из вики-страниц Викиучебника структурированные рецепты с помощью DeepSeek.
 * Результат по каждой странице кэшируется в .cache/catalog/extracted/<pageId>.json,
 * поэтому прогон можно прерывать и продолжать.
 *
 * Примеры:
 *   npx tsx tools/catalog/extract.ts --limit 30 --concurrency 8   # пилот
 *   npx tsx tools/catalog/extract.ts --concurrency 12             # все страницы
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CACHE_DIR, loadLocalEnv } from './lib/env.js';
import { LlmCallError, callLlmJson } from './lib/llm.js';
import {
  ExtractedPageSchema,
  type ExtractionCacheEntry,
  type ExtractedPage,
} from './lib/schemas.js';

interface RawPage {
  pageId: number;
  title: string;
  revision: number;
  url: string;
  wikitext: string;
}

const EXTRACTION_SYSTEM = `Ты — редактор открытого кулинарного каталога сервиса «Из холодильника». Тебе дают вики-текст страницы рецепта из русского Викиучебника. Извлеки ОДИН наиболее полный, понятный и самодостаточный рецепт со страницы и верни строго JSON.

Правила:
1. Если на странице несколько вариантов одного блюда — выбери самый полный и традиционный (обычно первый). Если на странице несколько разных блюд — выбери первое полноценное.
2. Если страницы недостаточно для готовки (заглушка «дописать», нет ингредиентов или нет шагов, только история/описание без рецепта, список ссылок) — верни {"useful":false,"rejectReason":"короткая причина","recipe":null}.
3. Ингредиенты: name — название в именительном падеже без количества («Картофель», «Яйцо», «Куриная грудка»); amountText — количество как в рецепте («3 шт.», «200 г», «по вкусу»); amount — число, если количество числовое (3, 200, 0.5), иначе null; unit — единица («шт.», «г», «кг», «мл», «л», «ст. л.», «ч. л.», «стакан», «зуб.», «щепотка»), иначе null; note — «по вкусу», «для жарки» или null; pantry — true только для соли, перца, воды и растительного масла, иначе false.
4. Не добавляй ингредиенты, которых нет в тексте. Если количество приблизительное или диапазон («3—4 шт.») — amount=null, а amountText как в тексте.
5. steps — последовательные шаги приготовления, каждый самодостаточный, на русском, от 2 до 15 шагов. Убирай ссылки, сноски, шаблоны и служебные пометки. Можно слегка отредактировать косноязычие, не меняя суть.
6. description — 1–2 предложения о блюде (можно взять из первого абзаца) или null.
7. category — строго одно из: "Завтраки", "Салаты", "Супы", "Основные блюда", "Выпечка", "Десерты", "Напитки", "Соусы", "Закуски".
8. cuisines — кухни (например, ["русская"]), если понятно, иначе [].
9. timeMinutes — общее время приготовления в минутах (5–240). Если не указано, реалистично оцени по шагам.
10. servings — число порций (1–12); если не указано, возьми 2.
11. kbjuPerServing — если в тексте явно есть калорийность/БЖУ на порцию, иначе null. Не выдумывай.
12. tip — полезный совет из текста или null. tags — 2–5 коротких тегов (например, «быстро», «духовка», «вегетарианское»).
13. Ответ — строго один JSON-объект без markdown и комментариев:
{"useful":true,"rejectReason":null,"recipe":{"title":"...","description":"..."|null,"category":"...","cuisines":["..."],"timeMinutes":30,"servings":2,"ingredients":[{"name":"...","amount":2,"unit":"шт.","note":null,"amountText":"2 шт.","pantry":false}],"steps":["..."],"kbjuPerServing":null,"tip":null,"tags":["..."]}}`;

interface Args {
  limit: number | null;
  offset: number;
  concurrency: number;
  force: boolean;
  maxChars: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { limit: null, offset: 0, concurrency: 8, force: false, maxChars: 14_000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    if (arg === '--limit' && next) {
      args.limit = Number(next);
      i += 1;
    } else if (arg === '--offset' && next) {
      args.offset = Number(next);
      i += 1;
    } else if (arg === '--concurrency' && next) {
      args.concurrency = Number(next);
      i += 1;
    } else if (arg === '--max-chars' && next) {
      args.maxChars = Number(next);
      i += 1;
    } else if (arg === '--force') {
      args.force = true;
    }
  }
  return args;
}

function summarizeZod(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.map(String).join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

function cachePath(pageId: number): string {
  return resolve(CACHE_DIR, 'extracted', `${pageId}.json`);
}

function readCache(pageId: number): ExtractionCacheEntry | null {
  const file = cachePath(pageId);
  if (!existsSync(file)) return null;
  try {
    const entry = JSON.parse(readFileSync(file, 'utf8')) as ExtractionCacheEntry;
    ExtractedPageSchema.parse(entry.result);
    return entry;
  } catch {
    return null;
  }
}

interface ExtractPageResult {
  entry: ExtractionCacheEntry | null;
  error: string | null;
  calls: number;
  usage: { promptTokens: number; completionTokens: number; cachedTokens: number };
}

async function extractPage(page: RawPage, maxChars: number): Promise<ExtractPageResult> {
  const wikitext =
    page.wikitext.length > maxChars
      ? `${page.wikitext.slice(0, maxChars)}\n…[текст страницы обрезан]`
      : page.wikitext;
  const baseUser = `Страница «${page.title}» (ревизия ${page.revision}):\n\n${wikitext}`;

  let lastError = '';
  let calls = 0;
  let usage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
  let model = 'deepseek-chat';

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const user =
      attempt === 1
        ? baseUser
        : `${baseUser}\n\nПредыдущий ответ не прошёл проверку: ${lastError}. Верни заново только корректный JSON по схеме.`;
    let result;
    try {
      calls += 1;
      result = await callLlmJson({
        system: EXTRACTION_SYSTEM,
        user,
        temperature: 0.1,
        maxTokens: 2200,
      });
    } catch (error) {
      if (error instanceof LlmCallError) return { entry: null, error: error.message, calls, usage };
      throw error;
    }
    model = result.model;
    usage = {
      promptTokens: usage.promptTokens + result.usage.promptTokens,
      completionTokens: usage.completionTokens + result.usage.completionTokens,
      cachedTokens: usage.cachedTokens + result.usage.cachedTokens,
    };

    const parsed = ExtractedPageSchema.safeParse(result.data);
    if (!parsed.success) {
      lastError = summarizeZod(parsed.error);
      continue;
    }
    const pageResult: ExtractedPage = parsed.data;
    if (pageResult.useful && !pageResult.recipe) {
      lastError = 'useful=true, но recipe=null';
      continue;
    }
    if (!pageResult.useful && pageResult.recipe) {
      lastError = 'useful=false, но recipe заполнен';
      continue;
    }

    return {
      entry: {
        pageId: page.pageId,
        title: page.title,
        revision: page.revision,
        url: page.url,
        extractedAt: new Date().toISOString(),
        model,
        attempts: attempt,
        usage,
        result: pageResult,
      },
      error: null,
      calls,
      usage,
    };
  }
  return { entry: null, error: lastError || 'не удалось разобрать ответ', calls, usage };
}

async function main(): Promise<void> {
  loadLocalEnv();
  const args = parseArgs(process.argv.slice(2));
  const pagesFile = resolve(CACHE_DIR, 'pages.json');
  if (!existsSync(pagesFile)) {
    throw new Error('Нет .cache/catalog/pages.json — сначала запустите tools/catalog/fetch-pages.ts');
  }
  mkdirSync(resolve(CACHE_DIR, 'extracted'), { recursive: true });
  const pages = JSON.parse(readFileSync(pagesFile, 'utf8')) as RawPage[];
  const selected = pages.slice(args.offset, args.limit === null ? undefined : args.offset + args.limit);
  console.log(
    `extract: ${selected.length} pages (offset ${args.offset}), concurrency ${args.concurrency}, force=${args.force}`,
  );

  const queue = [...selected];
  const startedAt = Date.now();
  let done = 0;
  let cached = 0;
  let accepted = 0;
  let rejected = 0;
  let failed = 0;
  let calls = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  const failures: Array<{ title: string; error: string }> = [];
  const samples: string[] = [];

  async function worker(): Promise<void> {
    for (;;) {
      const page = queue.shift();
      if (!page) return;
      const cachedEntry = args.force ? null : readCache(page.pageId);
      if (cachedEntry) {
        cached += 1;
        if (cachedEntry.result.useful) accepted += 1;
        else rejected += 1;
      } else {
        const { entry, error, calls: usedCalls, usage } = await extractPage(page, args.maxChars);
        calls += usedCalls;
        promptTokens += usage.promptTokens;
        completionTokens += usage.completionTokens;
        cachedTokens += usage.cachedTokens;
        if (entry) {
          if (entry.result.useful) accepted += 1;
          else rejected += 1;
          writeFileSync(cachePath(page.pageId), JSON.stringify(entry), 'utf8');
          if (entry.result.useful && samples.length < 6 && entry.result.recipe) {
            samples.push(`${entry.result.recipe.title} [${entry.result.recipe.category}]`);
          }
        } else {
          failed += 1;
          failures.push({ title: page.title, error: error ?? 'unknown' });
          console.warn(`  ! ${page.title}: ${error}`);
        }
      }
      done += 1;
      if (done % 20 === 0 || done === selected.length) {
        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
        console.log(
          `[${done}/${selected.length}] accepted=${accepted} rejected=${rejected} cached=${cached} failed=${failed} calls=${calls} elapsed=${elapsed}s`,
        );
      }
    }
  }

  // Считаем usage по уже закэшированным при повторном запуске не нужно — только новый вызов.
  await Promise.all(Array.from({ length: Math.max(1, args.concurrency) }, () => worker()));

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('\n=== extract summary ===');
  console.log(
    JSON.stringify(
      {
        selected: selected.length,
        accepted,
        rejected,
        cached,
        failed,
        calls,
        elapsedSeconds: Number(elapsed),
        newCallsApproxCostUsd: Number(
          ((promptTokens * 0.28 + completionTokens * 0.42) / 1_000_000).toFixed(4),
        ),
      },
      null,
      2,
    ),
  );
  if (samples.length) console.log('samples:', samples.join(' | '));
  if (failures.length) {
    console.log('failures (first 10):');
    for (const failure of failures.slice(0, 10)) console.log(` - ${failure.title}: ${failure.error}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
