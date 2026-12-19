import { createHash, randomUUID } from 'node:crypto';
import {
  normalizeIngredientText,
  type CatalogIngredient,
  type CatalogRecipe,
  type ClientKind,
  type GenerateMenuRequest,
  type Menu,
  type MenuBasketItem,
  type MenuIngredient,
  type MenuRecipe,
} from '@fridge-chef/contracts';
import type { Catalog } from './catalog.js';
import type { RecipeStore } from './db.js';

export interface MenuServiceDeps {
  catalog: Catalog;
  now?: () => Date;
}

export interface GenerateMenuArgs {
  request: GenerateMenuRequest;
  client: ClientKind;
  requestId: string;
}

interface Candidate {
  recipe: CatalogRecipe;
  haveIds: Set<string>;
  missing: CatalogIngredient[];
  coverage: number;
  usage: number;
  baseScore: number;
}

interface SelectedDay {
  candidate: Candidate;
  reusedMissingCount: number;
}

const MEAT_CATEGORIES = new Set(['Мясо и птица', 'Рыба и морепродукты']);
const ANIMAL_CATEGORIES = new Set([...MEAT_CATEGORIES, 'Яйца', 'Молочные продукты']);
const OVEN_RE = /духовк|запека|запечь|запечён|запечен/;

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

export function menuInputHash(request: GenerateMenuRequest): string {
  const canonical = JSON.stringify({
    ingredients: [...request.ingredients].map(normalizeIngredientText).sort(),
    days: request.days,
    timeMinutes: request.timeMinutes,
    servings: request.servings,
    note: normalizeIngredientText(request.note ?? ''),
    excludeCatalogIds: [...(request.excludeCatalogIds ?? [])].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** Масштабирует количество ингредиента под число порций (та же логика, что в подборе рецепта). */
const COUNTABLE_UNIT_RE = /^(шт\.?|зуб\.?|пучок|веточка|перо|лист|ломтик|кусок)$/i;

export function formatScaledAmount(ingredient: CatalogIngredient, factor: number): string {
  if (ingredient.amount !== null && ingredient.unit) {
    const scaled = ingredient.amount * factor;
    let rounded: number;
    if (COUNTABLE_UNIT_RE.test(ingredient.unit.trim())) rounded = Math.max(1, Math.round(scaled));
    else if (scaled >= 20) rounded = Math.round(scaled);
    else if (scaled >= 1) rounded = Math.round(scaled * 10) / 10;
    else rounded = Math.round(scaled * 100) / 100;
    const number = String(rounded).replace('.', ',');
    const base = `${number} ${ingredient.unit}`;
    const text = ingredient.note ? `${base} (${ingredient.note})` : base;
    return text.slice(0, 80);
  }
  return ingredient.amountText.slice(0, 80);
}

/** Единицы, которые можно складывать между собой: масса (г/кг) и объём (мл/л). */
interface UnitFamily {
  family: 'g' | 'ml' | string;
  factor: number;
  /** Единица для показа итога. */
  displayUnit: string;
}

function unitFamily(unit: string): UnitFamily {
  const normalized = normalizeText(unit).replace(/\s+/g, '');
  if (normalized === 'г' || normalized === 'гр' || normalized === 'g') {
    return { family: 'g', factor: 1, displayUnit: 'г' };
  }
  if (normalized === 'кг' || normalized === 'kg') {
    return { family: 'g', factor: 1000, displayUnit: 'г' };
  }
  if (normalized === 'мл' || normalized === 'ml') {
    return { family: 'ml', factor: 1, displayUnit: 'мл' };
  }
  if (normalized === 'л' || normalized === 'l') {
    return { family: 'ml', factor: 1000, displayUnit: 'мл' };
  }
  return { family: `unit:${normalized}`, factor: 1, displayUnit: unit.trim() };
}

function roundAmount(value: number): number {
  if (value >= 20) return Math.round(value);
  if (value >= 1) return Math.round(value * 10) / 10;
  return Math.round(value * 100) / 100;
}

function formatNumber(value: number): string {
  return String(roundAmount(value)).replace('.', ',');
}

function formatAggregated(value: number, unit: string): string {
  const normalized = normalizeText(unit);
  if ((unit === 'г' || unit === 'гр') && value >= 1000) {
    return `${formatNumber(value / 1000)} кг`;
  }
  if (normalized === 'мл' && value >= 1000) {
    return `${formatNumber(value / 1000)} л`;
  }
  if (COUNTABLE_UNIT_RE.test(unit.trim())) {
    return `${Math.max(1, Math.round(value))} ${unit}`;
  }
  return `${formatNumber(value)} ${unit}`;
}

interface BasketAccumulator {
  ingredientId: string;
  name: string;
  days: number[];
  numeric: Map<string, { amount: number; unit: string }>;
  textNotes: string[];
}

function addToBasket(
  acc: Map<string, BasketAccumulator>,
  ingredient: CatalogIngredient,
  scaledFactor: number,
  day: number,
): void {
  let entry = acc.get(ingredient.id);
  if (!entry) {
    entry = {
      ingredientId: ingredient.id,
      name: ingredient.name,
      days: [],
      numeric: new Map(),
      textNotes: [],
    };
    acc.set(ingredient.id, entry);
  }
  if (!entry.days.includes(day)) entry.days.push(day);
  if (ingredient.amount !== null && ingredient.unit) {
    const unit = unitFamily(ingredient.unit);
    const current = entry.numeric.get(unit.family) ?? { amount: 0, unit: unit.displayUnit };
    current.amount += ingredient.amount * scaledFactor * unit.factor;
    entry.numeric.set(unit.family, current);
  } else {
    const note = (ingredient.note ?? ingredient.amountText ?? '').trim() || 'по вкусу';
    if (!entry.textNotes.includes(note)) entry.textNotes.push(note);
  }
}

function finalizeBasket(acc: Map<string, BasketAccumulator>): MenuBasketItem[] {
  const items: MenuBasketItem[] = [];
  for (const entry of acc.values()) {
    const parts: string[] = [];
    for (const { amount, unit } of entry.numeric.values()) {
      parts.push(formatAggregated(amount, unit));
    }
    for (const note of entry.textNotes) parts.push(note);
    const amountText = parts.join(' + ').slice(0, 80) || 'по вкусу';
    items.push({
      ingredientId: entry.ingredientId,
      name: entry.name.slice(0, 80),
      amountText,
      days: [...entry.days].sort((a, b) => a - b),
    });
  }
  items.sort((a, b) => (a.days[0] ?? 0) - (b.days[0] ?? 0) || a.name.localeCompare(b.name, 'ru'));
  return items;
}

function titleTokens(title: string): Set<string> {
  return new Set(
    normalizeText(title)
      .replace(/[^a-zа-я0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4),
  );
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

export class MenuService {
  private readonly now: () => Date;

  constructor(private readonly deps: MenuServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Детерминированно подбирает меню на несколько дней: без вызовов LLM и без расхода бюджета. */
  generate(args: GenerateMenuArgs): Menu {
    const startedAt = Date.now();
    const { catalog } = this.deps;
    const { request, client, requestId } = args;

    const canonical = catalog.canonicalizeIngredients(request.ingredients);
    const haveIds = new Set(
      [...canonical.canonicalIds].filter((id) => !catalog.getEntry(id)?.pantry),
    );
    const note = normalizeText(request.note ?? '');
    const noOven = /без духовк/.test(note);
    const vegan = /веган/.test(note);
    const vegetarian = vegan || /вегетариан/.test(note);
    const excluded = new Set(request.excludeCatalogIds ?? []);

    // Меню — это приёмы пищи, а не соусы и напитки: по умолчанию берём основные блюда, супы,
    // салаты, завтраки и закуски; остальные категории — только если о них попросили в пожелании.
    const allowedCategories = new Set(['Основные блюда', 'Супы', 'Салаты', 'Завтраки', 'Закуски']);
    if (/ужин|обед/.test(note)) allowedCategories.delete('Завтраки');
    if (/завтрак/.test(note)) {
      allowedCategories.clear();
      allowedCategories.add('Завтраки');
    }
    if (/десерт|сладк|выпечк/.test(note)) {
      allowedCategories.add('Десерты');
      allowedCategories.add('Выпечка');
    }
    if (/напит/.test(note)) allowedCategories.add('Напитки');
    if (/соус/.test(note)) allowedCategories.add('Соусы');

    const pool: Candidate[] = [];
    for (const recipe of catalog.recipes) {
      if (excluded.has(recipe.id)) continue;
      if (recipe.timeMinutes > request.timeMinutes) continue;
      if (!allowedCategories.has(recipe.category)) continue;
      const required = recipe.ingredients.filter((ingredient) => !ingredient.pantry);
      if (required.length < 2) continue;
      if (noOven) {
        const haystack = `${recipe.title} ${recipe.description ?? ''} ${recipe.steps.join(' ')}`;
        if (OVEN_RE.test(normalizeText(haystack))) continue;
      }
      if (vegetarian) {
        const hasAnimal = recipe.ingredients.some((ingredient) => {
          const category = catalog.getEntry(ingredient.id)?.category ?? '';
          return (vegan ? ANIMAL_CATEGORIES : MEAT_CATEGORIES).has(category);
        });
        if (hasAnimal) continue;
      }

      const have = required.filter((ingredient) => haveIds.has(ingredient.id));
      const missing = required.filter((ingredient) => !haveIds.has(ingredient.id));
      const coverage = have.length / required.length;
      const usage = haveIds.size > 0 ? have.length / haveIds.size : 0;
      const baseScore =
        coverage * 70 +
        usage * 25 -
        missing.length * 7 +
        (missing.length === 0 ? 8 : 0) -
        (required.length < 3 ? 10 : 0);
      pool.push({
        recipe,
        haveIds: new Set(have.map((ingredient) => ingredient.id)),
        missing,
        coverage,
        usage,
        baseScore,
      });
    }

    if (pool.length === 0) {
      throw new MenuEmptyError(
        'Не нашлось блюд под эти условия. Увеличьте время, добавьте продукты или уберите ограничения в пожелании.',
      );
    }

    const selected: SelectedDay[] = [];
    const selectedIds = new Set<string>();
    const selectedTitleTokens: Array<Set<string>> = [];
    const selectedIngredientSets: Array<Set<string>> = [];
    const plannedMissing = new Set<string>();
    const categoryCount = new Map<string, number>();
    const maxPerCategory = Math.max(2, Math.ceil(request.days / 2));

    for (let day = 1; day <= request.days; day += 1) {
      let best: { candidate: Candidate; score: number; reusedMissingCount: number } | null = null;
      for (const candidate of pool) {
        if (selectedIds.has(candidate.recipe.id)) continue;
        const missingIds = candidate.missing.map((ingredient) => ingredient.id);
        const newMissing = missingIds.filter((id) => !plannedMissing.has(id)).length;
        const reusedMissingCount = missingIds.length - newMissing;
        const category = candidate.recipe.category;
        const usedInCategory = categoryCount.get(category) ?? 0;
        const tokens = titleTokens(candidate.recipe.title);
        const maxSimilarity = selectedTitleTokens.reduce(
          (max, other) => Math.max(max, similarity(tokens, other)),
          0,
        );
        const ingredients = new Set(candidate.recipe.ingredients.map((ingredient) => ingredient.id));
        const maxIngredientOverlap = selectedIngredientSets.reduce(
          (max, other) => Math.max(max, similarity(ingredients, other)),
          0,
        );

        let score = candidate.baseScore - newMissing * 10 + reusedMissingCount * 12;
        // Если дома что-то есть, блюдо, не использующее ни одного домашнего продукта, — крайний вариант.
        if (haveIds.size > 0 && candidate.haveIds.size === 0) score -= 80;
        if (usedInCategory === 0) score += 8;
        else if (usedInCategory >= maxPerCategory) score -= 40;
        else score -= usedInCategory * 4;
        // Не ставим в меню два почти одинаковых блюда (по названию или составу).
        if (maxSimilarity >= 0.5 || maxIngredientOverlap >= 0.65) score -= 25;
        // Лёгкий бонус за скорость и за блюда, где дома есть почти всё.
        score -= candidate.recipe.timeMinutes / 120;

        if (
          !best ||
          score > best.score + 1e-9 ||
          (Math.abs(score - best.score) < 1e-9 &&
            (candidate.baseScore > best.candidate.baseScore ||
              (candidate.baseScore === best.candidate.baseScore &&
                candidate.recipe.title.localeCompare(best.candidate.recipe.title, 'ru') < 0)))
        ) {
          best = { candidate, score, reusedMissingCount };
        }
      }
      if (!best) break;

      selectedIds.add(best.candidate.recipe.id);
      selectedTitleTokens.push(titleTokens(best.candidate.recipe.title));
      selectedIngredientSets.push(new Set(best.candidate.recipe.ingredients.map((ingredient) => ingredient.id)));
      categoryCount.set(
        best.candidate.recipe.category,
        (categoryCount.get(best.candidate.recipe.category) ?? 0) + 1,
      );
      for (const ingredient of best.candidate.missing) plannedMissing.add(ingredient.id);
      selected.push({ candidate: best.candidate, reusedMissingCount: best.reusedMissingCount });
    }

    if (selected.length === 0) {
      throw new MenuEmptyError(
        'Не нашлось блюд под эти условия. Увеличьте время, добавьте продукты или уберите ограничения в пожелании.',
      );
    }

    const basketAcc = new Map<string, BasketAccumulator>();
    const ingredientDays = new Map<string, Set<number>>();
    const haveUsed = new Set<string>();
    const missingByName = new Map<string, CatalogIngredient>();
    const days: MenuRecipe[] = [];

    for (const [index, dayEntry] of selected.entries()) {
      const day = index + 1;
      const { candidate, reusedMissingCount } = dayEntry;
      const recipe = candidate.recipe;
      const factor = request.servings / recipe.servings;

      const ingredients: MenuIngredient[] = recipe.ingredients.map((ingredient) => {
        const have = ingredient.pantry || haveIds.has(ingredient.id);
        if (!ingredient.pantry) {
          if (!ingredientDays.has(ingredient.id)) ingredientDays.set(ingredient.id, new Set());
          ingredientDays.get(ingredient.id)!.add(day);
        }
        return {
          id: ingredient.id,
          name: ingredient.name,
          amountText: formatScaledAmount(ingredient, factor),
          have,
          pantry: ingredient.pantry,
        };
      });

      for (const ingredient of candidate.missing) {
        addToBasket(basketAcc, ingredient, factor, day);
        if (!missingByName.has(ingredient.id)) missingByName.set(ingredient.id, ingredient);
      }
      for (const id of candidate.haveIds) haveUsed.add(id);

      const haveCount = candidate.haveIds.size;
      const requiredCount = haveCount + candidate.missing.length;
      const reasonParts = [
        haveCount === requiredCount ? 'всё есть дома' : `дома есть ${haveCount} из ${requiredCount} продуктов`,
        `готовится за ${recipe.timeMinutes} мин`,
      ];
      if (reusedMissingCount > 0) {
        reasonParts.push(`ещё ${reusedMissingCount} ${reusedMissingCount === 1 ? 'продукт' : 'продукта'} уже в корзине других дней`);
      }
      const reason = `В меню: ${reasonParts.join(', ')}.`.slice(0, 400);

      const missing = candidate.missing.map(
        (ingredient) => `${ingredient.name} — ${formatScaledAmount(ingredient, factor)}`,
      );

      days.push({
        day,
        catalogId: recipe.id,
        title: recipe.title,
        description: recipe.description,
        category: recipe.category,
        timeMinutes: recipe.timeMinutes,
        servings: request.servings,
        ingredients,
        steps: recipe.steps,
        kbjuPerServing: recipe.kbjuPerServing,
        tip: recipe.tip,
        sourceName: recipe.source.name,
        sourceUrl: recipe.source.url,
        license: recipe.source.license,
        revision: recipe.source.revision,
        reason,
        missing: missing.map((item) => item.slice(0, 80)),
      });
    }

    const basket = finalizeBasket(basketAcc);
    const repeatedProducts = [...ingredientDays.values()].filter((set) => set.size >= 2).length;
    const menu: Menu = {
      id: `menu_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      days,
      basket,
      stats: {
        days: selected.length,
        haveUsed: haveUsed.size,
        haveTotal: haveIds.size,
        basketCount: basket.length,
        repeatedProducts,
        totalMinutes: days.reduce((sum, day) => sum + day.timeMinutes, 0),
      },
      meta: {
        requestId,
        client,
        inputHash: menuInputHash(request),
        createdAt: this.now().toISOString(),
        latencyMs: Math.max(0, Date.now() - startedAt),
        catalogVersion: catalog.version,
        aiUsed: false,
      },
    };

    return menu;
  }
}

/** Ошибка «под условия не нашлось ни одного блюда» (например, слишком мало времени и жёсткие фильтры). */
export class MenuEmptyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MenuEmptyError';
  }
}

/**
 * Добавляет агрегированную корзину меню в список покупок пользователя.
 * Открытые пункты с тем же названием не дублируются (как в инструменте помощника).
 */
export function addMenuBasketToShoppingList(
  store: RecipeStore,
  menu: Menu,
  ownerId: string,
  client: ClientKind,
  nowIso: string,
): { added: Array<{ id: string; name: string; amount: string }>; skipped: string[] } {
  const openNames = new Set(
    store.listShoppingItems(false, ownerId).map((item) => normalizeIngredientText(item.name)),
  );
  const added: Array<{ id: string; name: string; amount: string }> = [];
  const skipped: string[] = [];
  for (const entry of menu.basket) {
    const key = normalizeIngredientText(entry.name);
    if (openNames.has(key)) {
      skipped.push(entry.name);
      continue;
    }
    openNames.add(key);
    const saved = store.addShoppingItem(
      {
        id: `shop_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        name: entry.name,
        amount: entry.amountText,
        sourceRecipeId: menu.id,
        sourceTitle: `Меню на ${menu.stats.days} дн.`,
        client,
        createdAt: nowIso,
      },
      ownerId,
    );
    added.push({ id: saved.id, name: saved.name, amount: saved.amount });
  }
  return { added, skipped };
}
