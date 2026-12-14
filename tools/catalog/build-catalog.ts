/**
 * Собирает финальный каталог из извлечённых рецептов и словаря ингредиентов:
 *   - нормализует ингредиенты и количества;
 *   - применяет гейт качества и дедупликацию;
 *   - пишет catalog/recipes.json, catalog/REPORT.md, catalog/SOURCES.md, catalog/LICENSE.
 *
 * Запуск: npx tsx tools/catalog/build-catalog.ts
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CatalogFileSchema,
  IngredientDictionarySchema,
  normalizeIngredientText,
  type CatalogFile,
  type CatalogIngredient,
  type CatalogRecipe,
  type IngredientDictionary,
  type IngredientDictionaryEntry,
  type Kbju,
} from '@fridge-chef/contracts';
import { CATALOG_DIR, CACHE_DIR, loadLocalEnv } from './lib/env.js';
import type { ExtractionCacheEntry, ExtractedRecipe } from './lib/schemas.js';

const EXTRACTED_DIR = resolve(CACHE_DIR, 'extracted');

function capitalize(value: string): string {
  const trimmed = value.trim();
  return trimmed ? trimmed[0]!.toUpperCase() + trimmed.slice(1) : trimmed;
}

function cleanText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function roundAmount(value: number): number {
  return Math.round(value * 100) / 100;
}

function cleanSteps(steps: string[]): string[] {
  return steps
    .map((step) =>
      step
        .replace(/\s+/g, ' ')
        .replace(/^\s*(?:[#*•-]|\d+[.)])\s*/u, '')
        .trim(),
    )
    .filter((step) => step.length >= 3);
}

function formatAmountText(amount: number | null, unit: string | null, note: string | null): string {
  const parts: string[] = [];
  if (amount !== null && unit) parts.push(`${String(amount).replace('.', ',')} ${unit}`);
  if (note) parts.push(note);
  return parts.join(', ').slice(0, 80);
}

interface GateResult {
  ok: boolean;
  reason?: string;
}

function qualityGate(recipe: ExtractedRecipe, ingredients: CatalogIngredient[], steps: string[]): GateResult {
  const nonPantry = ingredients.filter((ingredient) => !ingredient.pantry);
  if (nonPantry.length < 2) return { ok: false, reason: 'меньше 2 основных ингредиентов' };
  if (ingredients.length < 2) return { ok: false, reason: 'меньше 2 ингредиентов' };
  if (steps.length < 2) return { ok: false, reason: 'меньше 2 шагов' };
  const stepsLength = steps.reduce((sum, step) => sum + step.length, 0);
  if (stepsLength < 70) return { ok: false, reason: 'слишком короткие шаги (< 70 символов)' };
  if (recipe.title.trim().length < 3) return { ok: false, reason: 'слишком короткое название' };
  if (/^(рецепт|блюдо|еда)$/i.test(recipe.title.trim())) return { ok: false, reason: 'служебное название' };
  return { ok: true };
}

function buildKbju(kbju: ExtractedRecipe['kbjuPerServing']): Kbju | null {
  if (!kbju) return null;
  const values = [kbju.kcal, kbju.protein, kbju.fat, kbju.carbs];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) return null;
  if (kbju.kcal <= 0) return null;
  return {
    kcal: Math.round(kbju.kcal),
    protein: Math.round(kbju.protein),
    fat: Math.round(kbju.fat),
    carbs: Math.round(kbju.carbs),
  };
}

interface Candidate {
  recipe: CatalogRecipe;
  quality: number;
}

function main(): void {
  loadLocalEnv();
  const dictionaryPath = resolve(CATALOG_DIR, 'ingredients.json');
  if (!existsSync(dictionaryPath)) {
    throw new Error('Нет catalog/ingredients.json — сначала запустите tools/catalog/build-dictionary.ts');
  }
  const dictionary = IngredientDictionarySchema.parse(JSON.parse(readFileSync(dictionaryPath, 'utf8')));
  const entriesById = new Map<string, IngredientDictionaryEntry>();
  const aliasToId = new Map<string, string>();
  for (const entry of dictionary.ingredients) {
    entriesById.set(entry.id, entry);
    for (const key of [entry.name, ...entry.aliases]) {
      const normalized = normalizeIngredientText(key);
      if (normalized && !aliasToId.has(normalized)) aliasToId.set(normalized, entry.id);
    }
  }

  const cacheEntries = readdirSync(EXTRACTED_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(resolve(EXTRACTED_DIR, file), 'utf8')) as ExtractionCacheEntry)
    .sort((a, b) => a.pageId - b.pageId);

  const rejectionReasons = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string): void => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  let usefulCount = 0;
  const unresolvedNames = new Set<string>();
  const byTitle = new Map<string, Candidate>();

  for (const entry of cacheEntries) {
    if (!entry.result.useful || !entry.result.recipe) continue;
    usefulCount += 1;
    const raw = entry.result.recipe;

    const steps = cleanSteps(raw.steps);
    const ingredients: CatalogIngredient[] = [];
    const indexById = new Map<string, number>();
    for (const item of raw.ingredients) {
      const cleanName = cleanText(item.name, 60);
      if (!cleanName) continue;
      const normalizedName = normalizeIngredientText(cleanName);
      const ingredientId = aliasToId.get(normalizedName);
      if (!ingredientId) {
        unresolvedNames.add(normalizedName);
        continue;
      }
      const dictEntry = entriesById.get(ingredientId)!;
      const roundedAmount =
        typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount > 0
          ? roundAmount(item.amount)
          : null;
      const amount = roundedAmount !== null && roundedAmount > 0 ? roundedAmount : null;
      const rawUnit = cleanText(item.unit ?? null, 24);
      const unit = amount !== null && rawUnit ? rawUnit : null;
      const note = cleanText(item.note ?? null, 60);
      const amountText =
        cleanText(item.amountText, 80) ??
        formatAmountText(amount, unit, note) ??
        (note ?? 'по вкусу');
      const ingredient: CatalogIngredient = {
        id: ingredientId,
        name: capitalize(cleanName),
        amount,
        unit,
        note: amount !== null && note && amountText.includes(note) ? note : note,
        amountText,
        pantry: dictEntry.pantry,
      };

      const existingIndex = indexById.get(ingredientId);
      if (existingIndex !== undefined) {
        // Два названия сгруппировались в один канонический продукт — объединяем количества.
        const existing = ingredients[existingIndex]!;
        existing.amountText = `${existing.amountText} + ${ingredient.amountText}`.slice(0, 80);
        existing.amount = null;
        existing.unit = null;
        existing.note = null;
      } else {
        indexById.set(ingredientId, ingredients.length);
        ingredients.push(ingredient);
      }
    }

    if (unresolvedNames.size > 0 && ingredients.length === 0) {
      bump(rejectionReasons, 'ингредиенты не найдены в словаре');
      continue;
    }

    const gate = qualityGate(raw, ingredients, steps);
    if (!gate.ok) {
      bump(rejectionReasons, gate.reason ?? 'гейт качества');
      continue;
    }

    const normalizedTitle = normalizeIngredientText(raw.title);
    const ingredientsCount = ingredients.filter((ingredient) => !ingredient.pantry).length;
    const quality = ingredientsCount * 100 + steps.reduce((sum, step) => sum + step.length, 0);

    const kbju = buildKbju(raw.kbjuPerServing ?? null);
    const recipe: CatalogRecipe = {
      id: `wb-${entry.pageId}`,
      title: cleanText(raw.title, 120) ?? `Рецепт ${entry.pageId}`,
      description: cleanText(raw.description ?? null, 600),
      category: raw.category,
      cuisines: [...new Set((raw.cuisines ?? []).map((c) => cleanText(c, 60)).filter((c): c is string => Boolean(c)))].slice(0, 5),
      timeMinutes: raw.timeMinutes,
      servings: raw.servings,
      ingredients,
      steps,
      kbjuPerServing: kbju,
      tip: cleanText(raw.tip ?? null, 600),
      tags: [
        ...new Set(
          (raw.tags ?? [])
            .map((tag) => normalizeIngredientText(tag))
            .filter((tag) => tag.length >= 2 && tag.length <= 30),
        ),
      ].slice(0, 6),
      source: {
        name: 'Викиучебник',
        url: entry.url,
        revision: entry.revision,
        license: 'CC BY-SA 4.0',
      },
    };

    const existing = byTitle.get(normalizedTitle);
    if (existing) {
      bump(rejectionReasons, 'дубликат по названию (отброшен)');
      if (quality > existing.quality) byTitle.set(normalizedTitle, { recipe, quality });
      continue;
    }
    byTitle.set(normalizedTitle, { recipe, quality });
  }

  if (unresolvedNames.size > 0) {
    console.warn(`! unresolved ingredient names in catalog build: ${unresolvedNames.size}`);
    console.warn('  ' + [...unresolvedNames].slice(0, 25).join(', '));
  }

  const recipes = [...byTitle.values()]
    .map((candidate) => candidate.recipe)
    .sort((a, b) => a.title.localeCompare(b.title, 'ru'));

  // Дополнительная проверка: каждый ингредиент должен ссылаться на словарь.
  for (const recipe of recipes) {
    for (const ingredient of recipe.ingredients) {
      if (!entriesById.has(ingredient.id)) {
        throw new Error(`Ингредиент ${ingredient.id} в рецепте ${recipe.id} отсутствует в словаре`);
      }
    }
  }

  const now = new Date();
  const generatedAt = now.toISOString();
  const version = `${generatedAt.slice(0, 10)}.${recipes.length}`;
  const catalog: CatalogFile = CatalogFileSchema.parse({
    version,
    generatedAt,
    license: 'CC BY-SA 4.0',
    sourceNote:
      'Рецепты из русского Викиучебника (ru.wikibooks.org), извлечены и структурированы для каталога fridge-chef. Тексты изменены: сокращены и нормализованы.',
    recipes,
  });

  mkdirSync(CATALOG_DIR, { recursive: true });
  writeFileSync(resolve(CATALOG_DIR, 'recipes.json'), `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');

  // ---------- Отчёт ----------
  const categoryCounts = new Map<string, number>();
  const ingredientCounts = new Map<string, number>();
  for (const recipe of recipes) {
    bump(categoryCounts, recipe.category);
    for (const ingredient of recipe.ingredients) {
      if (!ingredient.pantry) bump(ingredientCounts, ingredient.name);
    }
  }
  const extractedRejected = cacheEntries.filter((entry) => !entry.result.useful);
  const extractionRejectReasons = new Map<string, number>();
  for (const entry of extractedRejected) {
    bump(extractionRejectReasons, (entry.result.rejectReason ?? 'без причины').slice(0, 80));
  }
  const avgIngredients = recipes.reduce((sum, recipe) => sum + recipe.ingredients.length, 0) / Math.max(1, recipes.length);
  const avgSteps = recipes.reduce((sum, recipe) => sum + recipe.steps.length, 0) / Math.max(1, recipes.length);
  const avgTime = recipes.reduce((sum, recipe) => sum + recipe.timeMinutes, 0) / Math.max(1, recipes.length);
  const pantryRecipes = recipes.filter((recipe) => recipe.ingredients.some((i) => i.pantry)).length;
  const uniqueIngredients = new Set(recipes.flatMap((recipe) => recipe.ingredients.map((i) => i.id))).size;

  let totalPages = cacheEntries.length;
  try {
    const pagesFile = resolve(CACHE_DIR, 'pages.json');
    if (existsSync(pagesFile)) {
      totalPages = (JSON.parse(readFileSync(pagesFile, 'utf8')) as unknown[]).length;
    }
  } catch {
    // оставляем значение по кэшу извлечений
  }
  const failedExtraction = Math.max(0, totalPages - cacheEntries.length);

  const report: string[] = [];
  report.push('# Отчёт сборки каталога', '');
  report.push(`Сгенерировано: ${generatedAt}`, '');
  report.push('## Воронка', '', '| Этап | Количество |', '|---|---:|');
  report.push(`| Страниц в категории «Рецепты» (ns 104) | ${totalPages} |`);
  report.push(`| Не удалось разобрать при извлечении | ${failedExtraction} |`);
  report.push(`| Извлечение признало пригодными | ${usefulCount} |`);
  report.push(`| Отсеяно при извлечении | ${extractedRejected.length} |`);
  const gateRejected = [...rejectionReasons.entries()].filter(([reason]) => !reason.startsWith('дубликат'));
  const duplicatesRejected = rejectionReasons.get('дубликат по названию (отброшен)') ?? 0;
  for (const [reason, count] of gateRejected) report.push(`| − ${reason} | ${count} |`);
  report.push(`| − дубликаты по названию | ${duplicatesRejected} |`);
  report.push(`| **В финальном каталоге** | **${recipes.length}** |`, '');
  report.push('## Каталог', '', '| Показатель | Значение |', '|---|---:|');
  report.push(`| Рецептов | ${recipes.length} |`);
  report.push(`| Уникальных ингредиентов | ${uniqueIngredients} |`);
  report.push(`| В среднем ингредиентов на рецепт | ${avgIngredients.toFixed(1)} |`);
  report.push(`| В среднем шагов на рецепт | ${avgSteps.toFixed(1)} |`);
  report.push(`| Среднее время, мин | ${avgTime.toFixed(0)} |`);
  report.push(`| Рецептов с базовыми продуктами | ${pantryRecipes} |`);
  report.push(`| Словарь ингредиентов | ${dictionary.ingredients.length} канонических продуктов |`, '');
  report.push('## По категориям', '', '| Категория | Рецептов |', '|---|---:|');
  for (const [category, count] of [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])) {
    report.push(`| ${category} | ${count} |`);
  }
  report.push('', '## Топ-20 основных ингредиентов', '', '| Ингредиент | Рецептов |', '|---|---:|');
  for (const [name, count] of [...ingredientCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    report.push(`| ${name} | ${count} |`);
  }
  if (extractionRejectReasons.size > 0) {
    report.push('', '## Причины отказа на этапе извлечения', '', '| Причина | Страниц |', '|---|---:|');
    for (const [reason, count] of [...extractionRejectReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
      report.push(`| ${reason.replace(/\|/g, '/')} | ${count} |`);
    }
  }
  report.push('', '## Лицензия', '', 'Каталог — производная от текстов Викиучебника и распространяется под [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).', 'Ссылки на исходные страницы и ревизии — в [SOURCES.md](SOURCES.md).', '');
  writeFileSync(resolve(CATALOG_DIR, 'REPORT.md'), report.join('\n'), 'utf8');

  // ---------- Источники ----------
  const sources: string[] = [];
  sources.push('# Источники каталога', '');
  sources.push('Все рецепты взяты из русского Викиучебника (`ru.wikibooks.org`) и адаптированы: текст сокращён, структурирован, ингредиенты нормализованы, время/порции при отсутствии оценены. Исходные страницы доступны по ссылкам под лицензией [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).', '');
  sources.push('| id | Рецепт | Страница-источник | Ревизия |', '|---|---|---|---:|');
  for (const recipe of recipes) {
    const title = recipe.title.replace(/\|/g, '\\|');
    sources.push(`| ${recipe.id} | ${title} | [${recipe.source.name}](${recipe.source.url}) | ${recipe.source.revision ?? '—'} |`);
  }
  sources.push('');
  writeFileSync(resolve(CATALOG_DIR, 'SOURCES.md'), sources.join('\n'), 'utf8');

  writeFileSync(
    resolve(CATALOG_DIR, 'LICENSE'),
    `Каталог рецептов (catalog/recipes.json, catalog/ingredients.json, catalog/SOURCES.md, catalog/REPORT.md)\n` +
      `является производной работой от материалов русского Викиучебника (https://ru.wikibooks.org)\n` +
      `и распространяется по лицензии Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0):\n` +
      `https://creativecommons.org/licenses/by-sa/4.0/\n\n` +
      `Изменения: тексты рецептов сокращены и структурированы, ингредиенты нормализованы,\n` +
      `отсутствующие время и число порций оценены, ссылки на исходные страницы и ревизии — в SOURCES.md.\n\n` +
      `Исходный код сервиса распространяется по лицензии MIT (см. LICENSE в корне репозитория).\n`,
    'utf8',
  );

  console.log('=== build-catalog summary ===');
  console.log(
    JSON.stringify(
      {
        extractedPages: cacheEntries.length,
        useful: usefulCount,
        rejectedExtraction: extractedRejected.length,
        finalRecipes: recipes.length,
        uniqueIngredients,
        catalogVersion: version,
        rejectionReasons: Object.fromEntries(rejectionReasons),
        unresolvedNames: unresolvedNames.size,
      },
      null,
      2,
    ),
  );
}

main();
