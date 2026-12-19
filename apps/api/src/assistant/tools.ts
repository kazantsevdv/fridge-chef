import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  normalizeIngredientText,
  stemRu,
  type CatalogRecipe,
  type ClientKind,
} from '@fridge-chef/contracts';
import type { LlmToolSpec } from '../ai/provider.js';
import type { Catalog } from '../catalog.js';
import type { RecipeStore } from '../db.js';
import type { KnowledgeBase } from '../rag.js';

export class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

export interface ToolContext {
  catalog: Catalog;
  store: RecipeStore;
  rag: KnowledgeBase;
  client: ClientKind;
  requestId: string;
  /** Владелец личных данных: id пользователя или 'guest'. */
  ownerId?: string;
}

export interface ToolExecutionResult {
  result: unknown;
  summary: string;
}

export interface MutationPreview {
  /** Нормализованные аргументы, которые будут выполнены после подтверждения. */
  args: Record<string, unknown>;
  title: string;
  summary: string;
  details: string[];
}

export interface MutationExecutionResult {
  result: unknown;
  summary: string;
  reply: string;
}

export const READ_TOOLS = [
  'search_recipes',
  'filter_recipes',
  'count_recipes',
  'get_recipe',
  'list_favorites',
  'get_shopping_list',
] as const;
export const MUTATING_TOOLS = ['save_favorite', 'add_to_shopping_list', 'update_shopping_item'] as const;
export type ReadToolName = (typeof READ_TOOLS)[number];
export type MutatingToolName = (typeof MUTATING_TOOLS)[number];
export type AssistantToolName = ReadToolName | MutatingToolName | 'ask_clarification';

export function isMutatingTool(name: string): name is MutatingToolName {
  return (MUTATING_TOOLS as readonly string[]).includes(name);
}

export function isReadTool(name: string): name is ReadToolName {
  return (READ_TOOLS as readonly string[]).includes(name);
}

/* ------------------------------------------------------------------ */
/* JSON Schema инструментов для модели                                 */
/* ------------------------------------------------------------------ */

export const ASSISTANT_TOOL_SPECS: LlmToolSpec[] = [
  {
    name: 'search_recipes',
    description:
      'Найти рецепты в каталоге по смыслу/ключевым словам и/или по имеющимся продуктам. Возвращает id (wb-…), названия, категорию, время, продукты и количество найденных. Используй для подбора рецепта из продуктов пользователя («что приготовить из курицы и картофеля за 30 минут»).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Ключевые слова: тип блюда, название, тег, кухня. Например: «суп», «завтрак без духовки», «салат».',
        },
        ingredients: {
          type: 'array',
          items: { type: 'string' },
          description: 'Продукты, которые есть у пользователя. Например: ["курица", "картофель", "лук"].',
        },
        maxTimeMinutes: { type: 'integer', description: 'Максимальное время приготовления, минут.' },
        category: { type: 'string', description: 'Категория блюда: Супы, Салаты, Завтраки, Основные блюда и т.п.' },
        limit: { type: 'integer', description: 'Сколько рецептов вернуть, от 1 до 10. По умолчанию 5.' },
      },
    },
  },
  {
    name: 'filter_recipes',
    description:
      'Отфильтровать каталог рецептов по точным признакам: категория, максимальное время, обязательный или исключённый продукт, тег, кухня. Возвращает список подходящих рецептов с id и количеством.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Категория, например «Супы».' },
        maxTimeMinutes: { type: 'integer', description: 'Максимальное время приготовления, минут.' },
        ingredient: { type: 'string', description: 'Продукт, который обязательно должен быть в рецепте.' },
        excludeIngredient: { type: 'string', description: 'Продукт, которого в рецепте быть не должно.' },
        tag: { type: 'string', description: 'Тег рецепта, например «суп» или «завтрак».' },
        cuisine: { type: 'string', description: 'Кухня, например «русская».' },
        limit: { type: 'integer', description: 'Сколько рецептов вернуть, от 1 до 20. По умолчанию 8.' },
      },
    },
  },
  {
    name: 'count_recipes',
    description:
      'Посчитать количество рецептов каталога, подходящих под фильтры (категория, максимальное время, продукт, исключённый продукт, тег, кухня). Без фильтров возвращает размер всего каталога и разбивку по категориям.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Категория, например «Супы».' },
        maxTimeMinutes: { type: 'integer', description: 'Максимальное время приготовления, минут.' },
        ingredient: { type: 'string', description: 'Продукт, который обязательно должен быть в рецепте.' },
        excludeIngredient: { type: 'string', description: 'Продукт, которого в рецепте быть не должно.' },
        tag: { type: 'string', description: 'Тег рецепта.' },
        cuisine: { type: 'string', description: 'Кухня.' },
      },
    },
  },
  {
    name: 'get_recipe',
    description:
      'Получить полный рецепт по id: состав, количества, шаги, КБЖУ, совет, источник. Работает для рецептов каталога (id вида wb-…) и сохранённых рецептов истории (id вида rcp_…). Если id неверный — вернёт ошибку RECIPE_NOT_FOUND.',
    parameters: {
      type: 'object',
      properties: {
        recipeId: { type: 'string', description: 'id рецепта из результатов search_recipes/filter_recipes/list_favorites или истории.' },
      },
      required: ['recipeId'],
    },
  },
  {
    name: 'list_favorites',
    description: 'Показать избранные рецепты пользователя (общие для веба и Android).',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Сколько записей вернуть, от 1 до 50. По умолчанию 20.' },
      },
    },
  },
  {
    name: 'get_shopping_list',
    description:
      'Показать текущий список покупок с id пунктов, количеством и статусом «куплено». Вызывай перед update_shopping_item, чтобы узнать itemId.',
    parameters: {
      type: 'object',
      properties: {
        includeDone: { type: 'boolean', description: 'Показывать ли уже купленные пункты. По умолчанию true.' },
      },
    },
  },
  {
    name: 'save_favorite',
    description:
      'ИЗМЕНЯЕТ ДАННЫЕ (требует подтверждения пользователя): добавить рецепт из каталога или истории в избранное. Сервер не выполнит действие сразу — пользователь увидит карточку подтверждения.',
    parameters: {
      type: 'object',
      properties: {
        recipeId: { type: 'string', description: 'id рецепта (wb-… из каталога или rcp_… из истории).' },
      },
      required: ['recipeId'],
    },
  },
  {
    name: 'add_to_shopping_list',
    description:
      'ИЗМЕНЯЕТ ДАННЫЕ (требует подтверждения пользователя): добавить продукты в список покупок. Укажи recipeId (тогда добавятся все небазовые продукты рецепта) и/или свой список items. Сервер не выполнит действие сразу — пользователь увидит карточку подтверждения.',
    parameters: {
      type: 'object',
      properties: {
        recipeId: { type: 'string', description: 'id рецепта, из которого взять продукты (необязательно).' },
        items: {
          type: 'array',
          description: 'Продукты для добавления вручную.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Название продукта.' },
              amount: { type: 'string', description: 'Количество, например «1 л» или «2 шт.».' },
            },
            required: ['name'],
          },
        },
      },
    },
  },
  {
    name: 'update_shopping_item',
    description:
      'ИЗМЕНЯЕТ ДАННЫЕ (требует подтверждения пользователя): обновить пункт списка покупок по itemId — отметить купленным/некупленным, изменить название или количество. Сначала узнай itemId через get_shopping_list. Сервер не выполнит действие сразу — пользователь увидит карточку подтверждения.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'id пункта списка покупок из get_shopping_list.' },
        done: { type: 'boolean', description: 'true — куплено, false — ещё нужно купить.' },
        amount: { type: 'string', description: 'Новое количество.' },
        name: { type: 'string', description: 'Новое название.' },
      },
      required: ['itemId'],
    },
  },
  {
    name: 'ask_clarification',
    description:
      'Задать пользователю один короткий уточняющий вопрос, если для ответа или вызова инструмента не хватает обязательных данных (например, не сказано, что именно добавить в список покупок или какой рецепт сохранить). Не выдумывай недостающие данные.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Короткий уточняющий вопрос на русском.' },
      },
      required: ['question'],
    },
  },
];

/* ------------------------------------------------------------------ */
/* Разбор аргументов и общие помощники                                 */
/* ------------------------------------------------------------------ */

function parseArgs<T>(schema: z.ZodType<T>, rawArgs: Record<string, unknown>, toolName: string): T {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawArgs)) {
    if (value === null || value === undefined) continue;
    cleaned[key] = value;
  }
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.') || 'аргументы'}: ${issue.message}`)
      .join('; ');
    throw new ToolError('INVALID_ARGUMENTS', `Некорректные аргументы ${toolName}: ${details}`);
  }
  return parsed.data;
}

function pluralRu(n: number, forms: [string, string, string]): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function textMatches(value: string, wanted: string): boolean {
  const a = normalizeIngredientText(value);
  const b = normalizeIngredientText(wanted);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  return stemRu(a) === stemRu(b);
}

function recipeHasIngredient(catalog: Catalog, recipe: CatalogRecipe, raw: string): boolean {
  const id = catalog.resolveIngredientId(raw);
  if (id) return recipe.ingredients.some((ingredient) => ingredient.id === id);
  const needle = normalizeIngredientText(raw);
  if (!needle) return false;
  const needleStem = stemRu(needle);
  return recipe.ingredients.some((ingredient) => {
    const name = normalizeIngredientText(ingredient.name);
    if (name === needle || name.includes(needle) || needle.includes(name)) return true;
    return name.split(' ').some((word) => stemRu(word) === needleStem);
  });
}

interface ResolvedRecipe {
  kind: 'catalog' | 'history';
  id: string;
  title: string;
  timeMinutes: number;
  category: string | null;
  ingredients: Array<{ name: string; amount: string; pantry: boolean }>;
  full: Record<string, unknown>;
}

function resolveRecipe(catalog: Catalog, store: RecipeStore, recipeIdRaw: string, ownerId = 'guest'): ResolvedRecipe {
  const recipeId = recipeIdRaw.trim();
  if (!recipeId) {
    throw new ToolError('INVALID_ARGUMENTS', 'Укажите recipeId рецепта.');
  }
  const catalogRecipe = catalog.getRecipe(recipeId);
  if (catalogRecipe) {
    return {
      kind: 'catalog',
      id: catalogRecipe.id,
      title: catalogRecipe.title,
      timeMinutes: catalogRecipe.timeMinutes,
      category: catalogRecipe.category,
      ingredients: catalogRecipe.ingredients.map((ingredient) => ({
        name: ingredient.name,
        amount: ingredient.amountText,
        pantry: ingredient.pantry,
      })),
      full: {
        source: 'catalog',
        id: catalogRecipe.id,
        title: catalogRecipe.title,
        description: catalogRecipe.description,
        category: catalogRecipe.category,
        cuisines: catalogRecipe.cuisines,
        timeMinutes: catalogRecipe.timeMinutes,
        servings: catalogRecipe.servings,
        ingredients: catalogRecipe.ingredients.map((ingredient) => ({
          name: ingredient.name,
          amount: ingredient.amountText,
          pantry: ingredient.pantry,
        })),
        steps: catalogRecipe.steps,
        kbjuPerServing: catalogRecipe.kbjuPerServing,
        tip: catalogRecipe.tip,
        tags: catalogRecipe.tags,
        sourceRef: catalogRecipe.source,
      },
    };
  }
  const historyRecipe = store.get(recipeId, ownerId);
  if (historyRecipe) {
    return {
      kind: 'history',
      id: historyRecipe.id,
      title: historyRecipe.title,
      timeMinutes: historyRecipe.timeMinutes,
      category: null,
      ingredients: historyRecipe.ingredients.map((ingredient) => ({
        name: ingredient.name,
        amount: ingredient.amount,
        pantry: ingredient.pantry,
      })),
      full: {
        source: historyRecipe.source,
        id: historyRecipe.id,
        title: historyRecipe.title,
        description: historyRecipe.description,
        timeMinutes: historyRecipe.timeMinutes,
        servings: historyRecipe.servings,
        ingredients: historyRecipe.ingredients,
        steps: historyRecipe.steps,
        kbjuPerServing: historyRecipe.kbjuPerServing,
        tip: historyRecipe.tip,
        reason: historyRecipe.reason,
        catalogId: historyRecipe.catalog?.id ?? null,
      },
    };
  }
  throw new ToolError(
    'RECIPE_NOT_FOUND',
    `Рецепт с id «${recipeId}» не найден ни в каталоге, ни в истории. Возьми id из результатов search_recipes, filter_recipes или list_favorites.`,
  );
}

function recipeSummary(recipe: CatalogRecipe): Record<string, unknown> {
  return {
    id: recipe.id,
    title: recipe.title,
    category: recipe.category,
    timeMinutes: recipe.timeMinutes,
    servings: recipe.servings,
    ingredients: recipe.ingredients.map((ingredient) => ingredient.name),
    tags: recipe.tags,
    description: recipe.description ? truncate(recipe.description, 180) : null,
  };
}

function listSummary(items: Array<{ id?: string; recipeId?: string; title: string }>): string {
  return items
    .slice(0, 3)
    .map((item) => `«${item.title}» (${item.id ?? item.recipeId ?? ''})`)
    .join(', ');
}

/* ------------------------------------------------------------------ */
/* Чтение: поиск, фильтр, подсчёт, детали, избранное, покупки          */
/* ------------------------------------------------------------------ */

const SearchArgsSchema = z.object({
  query: z.string().trim().min(1).max(200).optional(),
  ingredients: z.array(z.string().trim().min(1).max(60)).min(1).max(15).optional(),
  maxTimeMinutes: z.number().int().min(5).max(240).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  limit: z.number().int().min(1).max(10).optional().default(5),
});

const FilterArgsSchema = z.object({
  category: z.string().trim().min(1).max(60).optional(),
  maxTimeMinutes: z.number().int().min(5).max(240).optional(),
  ingredient: z.string().trim().min(1).max(60).optional(),
  excludeIngredient: z.string().trim().min(1).max(60).optional(),
  tag: z.string().trim().min(1).max(60).optional(),
  cuisine: z.string().trim().min(1).max(60).optional(),
  limit: z.number().int().min(1).max(20).optional().default(8),
});

const CountArgsSchema = FilterArgsSchema.omit({ limit: true });

type FilterArgs = z.infer<typeof CountArgsSchema>;

function applyFilters(catalog: Catalog, filters: FilterArgs): CatalogRecipe[] {
  return catalog.recipes.filter((recipe) => {
    if (filters.category && !textMatches(recipe.category, filters.category)) return false;
    if (filters.maxTimeMinutes !== undefined && recipe.timeMinutes > filters.maxTimeMinutes) return false;
    if (filters.ingredient && !recipeHasIngredient(catalog, recipe, filters.ingredient)) return false;
    if (filters.excludeIngredient && recipeHasIngredient(catalog, recipe, filters.excludeIngredient)) return false;
    if (filters.tag && !recipe.tags.some((tag) => textMatches(tag, filters.tag!))) return false;
    if (filters.cuisine && !recipe.cuisines.some((cuisine) => textMatches(cuisine, filters.cuisine!))) return false;
    return true;
  });
}

function cleanFilters(filters: FilterArgs): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function runSearchRecipes(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const args = parseArgs(SearchArgsSchema, rawArgs, 'search_recipes');
  if (!args.query && !args.ingredients) {
    throw new ToolError(
      'INVALID_ARGUMENTS',
      'Укажите query (ключевые слова: тип блюда, название) и/или ingredients (продукты, которые есть).',
    );
  }

  const queryScores = args.query
    ? new Map(ctx.rag.searchRecipes(args.query, 2000).map((item) => [item.recipe.id, item.score]))
    : null;
  const ingredientIds = args.ingredients
    ? ctx.catalog.canonicalizeIngredients(args.ingredients).canonicalIds
    : null;

  const ranked: Array<{ recipe: CatalogRecipe; score: number; missing?: number; matched?: number }> = [];
  for (const recipe of ctx.catalog.recipes) {
    if (args.maxTimeMinutes !== undefined && recipe.timeMinutes > args.maxTimeMinutes) continue;
    if (args.category && !textMatches(recipe.category, args.category)) continue;

    let queryScore = 0;
    if (queryScores) {
      queryScore = queryScores.get(recipe.id) ?? 0;
      if (queryScore <= 0) continue;
    }

    let ingredientScore = 0;
    let matched: number | undefined;
    let missing: number | undefined;
    if (ingredientIds) {
      const required = recipe.ingredients.filter((ingredient) => !ingredient.pantry);
      if (required.length === 0) continue;
      const haveCount = required.filter((ingredient) => ingredientIds.has(ingredient.id)).length;
      if (haveCount === 0) continue;
      matched = haveCount;
      missing = required.length - haveCount;
      const coverage = haveCount / required.length;
      const usage = haveCount / Math.max(1, ingredientIds.size);
      ingredientScore = coverage * 60 + usage * 40 - missing * 7 + (missing === 0 ? 5 : 0);
    }

    ranked.push({ recipe, score: queryScore * 2.5 + ingredientScore, matched, missing });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      a.recipe.timeMinutes - b.recipe.timeMinutes ||
      a.recipe.title.localeCompare(b.recipe.title, 'ru'),
  );
  const items = ranked.slice(0, args.limit).map(({ recipe, matched, missing }) => ({
    ...recipeSummary(recipe),
    ...(matched !== undefined ? { matchedIngredients: matched, missingCount: missing } : {}),
  }));
  const result = {
    total: ranked.length,
    count: items.length,
    items,
  };
  const summary =
    ranked.length === 0
      ? 'Ничего не найдено'
      : `Найдено ${ranked.length}: ${listSummary(ranked.slice(0, args.limit).map((r) => r.recipe))}`;
  return { result, summary };
}

function runFilterRecipes(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const args = parseArgs(FilterArgsSchema, rawArgs, 'filter_recipes');
  const { limit, ...filters } = args;
  const hasFilter = Object.values(filters).some((value) => value !== undefined);
  if (!hasFilter) {
    throw new ToolError(
      'INVALID_ARGUMENTS',
      'Укажите хотя бы один фильтр: category, maxTimeMinutes, ingredient, excludeIngredient, tag или cuisine.',
    );
  }
  const matched = applyFilters(ctx.catalog, filters);
  const items = matched.slice(0, limit).map(recipeSummary);
  const result = {
    total: matched.length,
    count: items.length,
    filters: cleanFilters(filters),
    items,
  };
  const summary =
    matched.length === 0
      ? 'По фильтру ничего не найдено'
      : `По фильтру найдено ${matched.length}: ${listSummary(matched.slice(0, limit))}`;
  return { result, summary };
}

function runCountRecipes(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const filters = parseArgs(CountArgsSchema, rawArgs, 'count_recipes');
  const matched = applyFilters(ctx.catalog, filters);
  const byCategory: Record<string, number> = {};
  for (const recipe of matched) {
    byCategory[recipe.category] = (byCategory[recipe.category] ?? 0) + 1;
  }
  const result = {
    count: matched.length,
    catalogSize: ctx.catalog.size,
    filters: cleanFilters(filters),
    byCategory,
  };
  const summary = `Рецептов по фильтру: ${matched.length} из ${ctx.catalog.size}`;
  return { result, summary };
}

function runGetRecipe(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const args = parseArgs(z.object({ recipeId: z.string().trim().min(1).max(80) }), rawArgs, 'get_recipe');
  const recipe = resolveRecipe(ctx.catalog, ctx.store, args.recipeId, ctx.ownerId);
  return {
    result: recipe.full,
    summary: `Рецепт «${recipe.title}» (${recipe.id}): ${recipe.timeMinutes} мин, ингредиентов: ${recipe.ingredients.length}`,
  };
}

function runListFavorites(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const args = parseArgs(z.object({ limit: z.number().int().min(1).max(50).optional().default(20) }), rawArgs, 'list_favorites');
  const items = ctx.store.listFavorites(args.limit, ctx.ownerId);
  const total = ctx.store.countFavorites(ctx.ownerId);
  const result = { total, items };
  const summary =
    total === 0 ? 'В избранном пока пусто' : `В избранном ${total}: ${listSummary(items)}`;
  return { result, summary };
}

function runGetShoppingList(rawArgs: Record<string, unknown>, ctx: ToolContext): ToolExecutionResult {
  const args = parseArgs(
    z.object({ includeDone: z.boolean().optional().default(true) }),
    rawArgs,
    'get_shopping_list',
  );
  const items = ctx.store.listShoppingItems(args.includeDone, ctx.ownerId);
  const openCount = ctx.store.listShoppingItems(false, ctx.ownerId).length;
  const result = {
    total: items.length,
    openCount,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      amount: item.amount,
      done: item.done,
      sourceTitle: item.sourceTitle,
    })),
  };
  const summary = `В списке покупок ${items.length} ${pluralRu(items.length, ['пункт', 'пункта', 'пунктов'])}, не куплено ${openCount}`;
  return { result, summary };
}

export function executeReadTool(
  name: ReadToolName,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): ToolExecutionResult {
  switch (name) {
    case 'search_recipes':
      return runSearchRecipes(rawArgs, ctx);
    case 'filter_recipes':
      return runFilterRecipes(rawArgs, ctx);
    case 'count_recipes':
      return runCountRecipes(rawArgs, ctx);
    case 'get_recipe':
      return runGetRecipe(rawArgs, ctx);
    case 'list_favorites':
      return runListFavorites(rawArgs, ctx);
    case 'get_shopping_list':
      return runGetShoppingList(rawArgs, ctx);
  }
}

/* ------------------------------------------------------------------ */
/* Изменение данных: сначала предпросмотр, потом выполнение            */
/* ------------------------------------------------------------------ */

const SaveFavoriteArgsSchema = z.object({
  recipeId: z.string().trim().min(1).max(80),
});

const ShoppingItemsSchema = z
  .array(
    z.union([
      z.string().trim().min(1).max(80).transform((name) => ({ name, amount: '' })),
      z.object({
        name: z.string().trim().min(1).max(80),
        amount: z
          .string()
          .trim()
          .max(60)
          .optional()
          .transform((value) => value ?? ''),
      }),
    ]),
  )
  .min(1)
  .max(30);

const AddToShoppingListArgsSchema = z.object({
  recipeId: z.string().trim().min(1).max(80).optional(),
  items: ShoppingItemsSchema.optional(),
});

const UpdateShoppingItemArgsSchema = z.object({
  itemId: z.string().trim().min(1).max(80),
  done: z.boolean().optional(),
  amount: z.string().trim().min(1).max(60).optional(),
  name: z.string().trim().min(1).max(80).optional(),
});

interface ShoppingEntry {
  name: string;
  amount: string;
}

function buildShoppingEntries(
  catalog: Catalog,
  store: RecipeStore,
  args: z.infer<typeof AddToShoppingListArgsSchema>,
  ownerId = 'guest',
): { entries: ShoppingEntry[]; source: ResolvedRecipe | null } {
  let source: ResolvedRecipe | null = null;
  const entries: ShoppingEntry[] = [];
  const seen = new Set<string>();
  const push = (name: string, amount: string): void => {
    const key = normalizeIngredientText(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    entries.push({ name: name.trim(), amount: amount.trim() });
  };

  if (args.recipeId) {
    source = resolveRecipe(catalog, store, args.recipeId, ownerId);
    for (const ingredient of source.ingredients) {
      if (!ingredient.pantry) push(ingredient.name, ingredient.amount);
    }
  }
  for (const item of args.items ?? []) push(item.name, item.amount);

  if (entries.length === 0) {
    throw new ToolError(
      'EMPTY_ITEMS',
      args.recipeId
        ? 'В этом рецепте только базовые продукты — добавлять в список покупок нечего.'
        : 'Не указано, какие продукты добавить в список покупок.',
    );
  }
  return { entries, source };
}

function previewMutation(
  name: MutatingToolName,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): MutationPreview {
  if (name === 'save_favorite') {
    const args = parseArgs(SaveFavoriteArgsSchema, rawArgs, name);
    const recipe = resolveRecipe(ctx.catalog, ctx.store, args.recipeId, ctx.ownerId);
    return {
      args: { recipeId: recipe.id },
      title: 'Добавить в избранное',
      summary: `Сохранить рецепт «${recipe.title}» в избранное`,
      details: [
        `Рецепт: ${recipe.title} (${recipe.id})`,
        `Время: ${recipe.timeMinutes} мин`,
        ...(recipe.category ? [`Категория: ${recipe.category}`] : []),
      ],
    };
  }

  if (name === 'add_to_shopping_list') {
    const args = parseArgs(AddToShoppingListArgsSchema, rawArgs, name);
    if (!args.recipeId && (!args.items || args.items.length === 0)) {
      throw new ToolError(
        'INVALID_ARGUMENTS',
        'Укажите recipeId (рецепт, из которого взять продукты) или items (список продуктов с названиями).',
      );
    }
    const { entries, source } = buildShoppingEntries(ctx.catalog, ctx.store, args, ctx.ownerId);
    const shown = entries.slice(0, 12).map((entry) => `— ${entry.name}${entry.amount ? `: ${entry.amount}` : ''}`);
    if (entries.length > 12) shown.push(`… и ещё ${entries.length - 12}`);
    return {
      args: {
        ...(args.recipeId ? { recipeId: args.recipeId } : {}),
        ...(args.items ? { items: args.items } : {}),
      },
      title: 'Добавить в список покупок',
      summary: source
        ? `Добавить в список покупок ${entries.length} ${pluralRu(entries.length, ['продукт', 'продукта', 'продуктов'])} из рецепта «${source.title}»`
        : `Добавить в список покупок: ${entries
            .slice(0, 4)
            .map((entry) => entry.name)
            .join(', ')}${entries.length > 4 ? ` и ещё ${entries.length - 4}` : ''}`,
      details: [
        ...(source ? [`Рецепт: ${source.title} (${source.id})`] : []),
        ...shown,
      ],
    };
  }

  const args = parseArgs(UpdateShoppingItemArgsSchema, rawArgs, name);
  if (args.done === undefined && args.amount === undefined && args.name === undefined) {
    throw new ToolError(
      'INVALID_ARGUMENTS',
      'Укажите, что изменить в пункте списка покупок: done (куплено), name или amount.',
    );
  }
  const item = ctx.store.getShoppingItem(args.itemId, ctx.ownerId);
  if (!item) {
    throw new ToolError(
      'SHOPPING_ITEM_NOT_FOUND',
      `Пункт списка покупок с id «${args.itemId}» не найден. Получи актуальный список через get_shopping_list.`,
    );
  }
  const details: string[] = [];
  if (args.name !== undefined && args.name !== item.name) {
    details.push(`Название: «${item.name}» → «${args.name}»`);
  }
  if (args.amount !== undefined && args.amount !== item.amount) {
    details.push(`Количество: «${item.amount || 'не указано'}» → «${args.amount}»`);
  }
  if (args.done !== undefined && args.done !== item.done) {
    details.push(`Статус: ${item.done ? 'куплено' : 'не куплено'} → ${args.done ? 'куплено' : 'не куплено'}`);
  }
  if (details.length === 0) {
    throw new ToolError('NO_CHANGES', `Пункт «${item.name}» уже имеет указанные значения — менять нечего.`);
  }
  const onlyDone = args.done !== undefined && args.name === undefined && args.amount === undefined;
  return {
    args: {
      itemId: item.id,
      ...(args.done !== undefined ? { done: args.done } : {}),
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
    },
    title: 'Изменить список покупок',
    summary: onlyDone
      ? `Отметить «${item.name}» как ${args.done ? 'купленный' : 'не купленный'}`
      : `Изменить пункт списка покупок «${item.name}»`,
    details: [`Пункт: ${item.name} (${item.id})`, ...details],
  };
}

export function prepareMutation(
  name: MutatingToolName,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): MutationPreview {
  return previewMutation(name, rawArgs, ctx);
}

function executeMutation(
  name: MutatingToolName,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): MutationExecutionResult {
  const now = new Date().toISOString();

  if (name === 'save_favorite') {
    const args = parseArgs(SaveFavoriteArgsSchema, rawArgs, name);
    const recipe = resolveRecipe(ctx.catalog, ctx.store, args.recipeId, ctx.ownerId);
    const { favorite, created } = ctx.store.addFavorite(
      {
        recipeId: recipe.id,
        kind: recipe.kind,
        title: recipe.title,
        timeMinutes: recipe.timeMinutes,
        category: recipe.category,
        savedAt: now,
      },
      ctx.ownerId,
    );
    return {
      result: { favorite, alreadySaved: !created },
      summary: created
        ? `Рецепт «${recipe.title}» добавлен в избранное`
        : `Рецепт «${recipe.title}» уже был в избранном`,
      reply: created
        ? `Готово: рецепт «${recipe.title}» добавлен в избранное.`
        : `Рецепт «${recipe.title}» уже был в избранном — ничего не меняю.`,
    };
  }

  if (name === 'add_to_shopping_list') {
    const args = parseArgs(AddToShoppingListArgsSchema, rawArgs, name);
    const { entries, source } = buildShoppingEntries(ctx.catalog, ctx.store, args, ctx.ownerId);
    const openNames = new Set(
      ctx.store.listShoppingItems(false, ctx.ownerId).map((item) => normalizeIngredientText(item.name)),
    );
    const added: Array<{ id: string; name: string; amount: string }> = [];
    const skipped: string[] = [];
    for (const entry of entries) {
      const key = normalizeIngredientText(entry.name);
      if (openNames.has(key)) {
        skipped.push(entry.name);
        continue;
      }
      openNames.add(key);
      const saved = ctx.store.addShoppingItem({
        id: `shop_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        name: entry.name,
        amount: entry.amount,
        sourceRecipeId: source?.id ?? null,
        sourceTitle: source?.title ?? null,
        client: ctx.client,
        createdAt: now,
      }, ctx.ownerId);
      added.push({ id: saved.id, name: saved.name, amount: saved.amount });
    }
    const addedLabel = `${added.length} ${pluralRu(added.length, ['продукт', 'продукта', 'продуктов'])}`;
    let reply: string;
    if (added.length === 0) {
      reply = `Все эти продукты уже есть в списке покупок (${skipped.join(', ')}) — дубликаты не добавляю.`;
    } else if (skipped.length > 0) {
      reply = `Готово: добавил в список покупок ${addedLabel}${source ? ` из рецепта «${source.title}»` : ''}. Уже были в списке: ${skipped.join(', ')}.`;
    } else {
      reply = `Готово: добавил в список покупок ${addedLabel}${source ? ` из рецепта «${source.title}»` : ''}.`;
    }
    return {
      result: {
        added,
        skipped,
        count: added.length,
        recipeId: source?.id ?? null,
        recipeTitle: source?.title ?? null,
      },
      summary:
        added.length === 0
          ? 'Дубликаты не добавлены — продукты уже в списке'
          : `В список покупок добавлено: ${added.map((item) => item.name).slice(0, 4).join(', ')}${added.length > 4 ? '…' : ''}`,
      reply,
    };
  }

  const args = parseArgs(UpdateShoppingItemArgsSchema, rawArgs, name);
  const updated = ctx.store.updateShoppingItem(
    args.itemId,
    {
      ...(args.done !== undefined ? { done: args.done } : {}),
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.amount !== undefined ? { amount: args.amount } : {}),
    },
    now,
    ctx.ownerId,
  );
  if (!updated) {
    throw new ToolError(
      'SHOPPING_ITEM_NOT_FOUND',
      `Пункт списка покупок с id «${args.itemId}» больше не найден.`,
    );
  }
  const onlyDone = args.done !== undefined && args.name === undefined && args.amount === undefined;
  const reply = onlyDone
    ? `Готово: «${updated.name}» ${updated.done ? 'отмечен как купленный' : 'снова в списке покупок'}.`
    : `Готово: пункт «${updated.name}» обновлён.`;
  return {
    result: { item: updated },
    summary: onlyDone
      ? `«${updated.name}» ${updated.done ? 'отмечен как купленный' : 'возвращён в список покупок'}`
      : `Пункт «${updated.name}» обновлён`,
    reply,
  };
}

export function executeMutationTool(
  name: MutatingToolName,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
): MutationExecutionResult {
  return executeMutation(name, rawArgs, ctx);
}

/** Человекочитаемое описание аргументов для трассы (без огромных списков). */
export function compactArgs(args: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (Array.isArray(value) && value.length > 8) {
      result[key] = [...value.slice(0, 8), `… ещё ${value.length - 8}`];
    } else if (typeof value === 'string' && value.length > 300) {
      result[key] = truncate(value, 300);
    } else {
      result[key] = value;
    }
  }
  return result;
}
