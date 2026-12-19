import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CatalogFileSchema,
  IngredientDictionarySchema,
  normalizeIngredientText,
  stemRu,
  type CatalogFile,
  type CatalogIngredient,
  type CatalogRecipe,
  type GenerateRecipeRequest,
  type IngredientDictionary,
  type IngredientDictionaryEntry,
} from '@fridge-chef/contracts';

/** Базовые продукты: считаем, что они есть, даже если пользователь их не ввёл. */
const PANTRY_NAMES = new Set([
  'соль',
  'перец',
  'перец черный',
  'перец красный',
  'перец молотый',
  'вода',
  'масло растительное',
  'растительное масло',
  'масло подсолнечное',
  'подсолнечное масло',
]);

export const RETRIEVAL_LIMIT = 8;
export const MIN_COVERAGE = 0.5;
export const MAX_MISSING = 3;

export interface CanonicalizedIngredients {
  canonicalIds: Set<string>;
  byRaw: Map<string, string | null>;
}

export interface RetrievalCandidate {
  recipe: CatalogRecipe;
  score: number;
  coverage: number;
  matchedCount: number;
  missing: string[];
  haveById: Map<string, boolean>;
}

export class Catalog {
  readonly recipes: CatalogRecipe[];
  readonly version: string;
  private readonly byId = new Map<string, CatalogRecipe>();
  private readonly entriesById = new Map<string, IngredientDictionaryEntry>();
  private readonly aliasToId = new Map<string, string>();
  private readonly stemToIds = new Map<string, Set<string>>();

  constructor(
    readonly file: CatalogFile,
    readonly dictionary: IngredientDictionary,
  ) {
    this.recipes = file.recipes;
    this.version = file.version;
    for (const recipe of file.recipes) this.byId.set(recipe.id, recipe);
    for (const entry of dictionary.ingredients) {
      this.entriesById.set(entry.id, entry);
      const keys = new Set<string>([entry.id, entry.name, ...entry.aliases].map(normalizeIngredientText));
      for (const key of keys) {
        if (!key) continue;
        if (!this.aliasToId.has(key)) this.aliasToId.set(key, entry.id);
        const stem = stemRu(key);
        if (stem.length >= 4 && stem !== key) {
          const set = this.stemToIds.get(stem) ?? new Set<string>();
          set.add(entry.id);
          this.stemToIds.set(stem, set);
        }
      }
    }
  }

  get size(): number {
    return this.recipes.length;
  }

  getRecipe(id: string): CatalogRecipe | undefined {
    return this.byId.get(id);
  }

  getEntry(id: string): IngredientDictionaryEntry | undefined {
    return this.entriesById.get(id);
  }

  /** Ищет канонический id ингредиента по названию: точное совпадение, затем грубый стем. */
  resolveIngredientId(raw: string): string | null {
    const normalized = normalizeIngredientText(raw);
    if (!normalized) return null;
    const exact = this.aliasToId.get(normalized);
    if (exact) return exact;
    const stem = stemRu(normalized);
    const stemmed = this.stemToIds.get(stem);
    if (stemmed && stemmed.size === 1) return [...stemmed][0]!;
    return null;
  }

  /**
   * Детерминированно находит упоминания продуктов в свободной фразе (для работы без LLM):
   * точные алиасы, многословные названия и грубый стеммер для падежей.
   */
  findIngredientMentions(text: string, limit = 15): Array<{ id: string; name: string }> {
    const tokens = normalizeIngredientText(text)
      .split(' ')
      .filter((token) => token.length >= 3);
    if (tokens.length === 0) return [];
    const found: Array<{ id: string; name: string }> = [];
    const seen = new Set<string>();
    const noiseWords = new Set([
      'суп', 'салат', 'соус', 'каша', 'десерт', 'закуска', 'напиток', 'выпечка', 'блюдо',
      'завтрак', 'обед', 'ужин', 'перекус',
    ]);
    const add = (id: string, token?: string): void => {
      if (token && noiseWords.has(token)) return;
      if (seen.has(id) || found.length >= limit) return;
      const entry = this.entriesById.get(id);
      if (!entry || entry.pantry) return;
      seen.add(id);
      const name = entry.name ? `${entry.name[0]!.toLowerCase()}${entry.name.slice(1)}` : id;
      found.push({ id, name });
    };

    let index = 0;
    while (index < tokens.length && found.length < limit) {
      let matchedLength = 0;
      for (let length = Math.min(3, tokens.length - index); length >= 2; length -= 1) {
        const phrase = tokens.slice(index, index + length).join(' ');
        const id = this.aliasToId.get(phrase);
        if (id) {
          add(id, phrase);
          matchedLength = length;
          break;
        }
      }
      if (matchedLength > 0) {
        index += matchedLength;
        continue;
      }
      const token = tokens[index]!;
      const direct = this.aliasToId.get(token);
      if (direct) {
        add(direct, token);
      } else if (!noiseWords.has(token)) {
        const stem = stemRu(token);
        if (stem.length >= 4) {
          const stemmed = this.stemToIds.get(stem);
          if (stemmed && stemmed.size === 1) add([...stemmed][0]!, token);
          else if (stemmed && stemmed.size > 1) {
            // Неоднозначный стем — берём только если среди кандидатов есть точное слово с тем же началом.
            const exactPrefix = [...stemmed].filter((id) => {
              const entry = this.entriesById.get(id);
              if (!entry) return false;
              return normalizeIngredientText(entry.name).startsWith(stem);
            });
            if (exactPrefix.length === 1) add(exactPrefix[0]!, token);
          }
        }
      }
      index += 1;
    }
    return found;
  }

  isPantry(name: string): boolean {
    const normalized = normalizeIngredientText(name);
    const id = this.resolveIngredientId(name);
    if (id) {
      const entry = this.entriesById.get(id);
      if (entry?.pantry) return true;
    }
    if (PANTRY_NAMES.has(normalized)) return true;
    // «соль поваренная», «перец чёрный молотый» и т.п.
    for (const pantry of PANTRY_NAMES) {
      if (normalized === pantry || normalized.startsWith(`${pantry} `)) return true;
    }
    return false;
  }

  canonicalizeIngredients(rawIngredients: string[]): CanonicalizedIngredients {
    const canonicalIds = new Set<string>();
    const byRaw = new Map<string, string | null>();
    for (const raw of rawIngredients) {
      const id = this.resolveIngredientId(raw);
      byRaw.set(raw, id);
      if (id) canonicalIds.add(id);
    }
    return { canonicalIds, byRaw };
  }

  retrieve(
    request: Pick<GenerateRecipeRequest, 'ingredients' | 'timeMinutes'> & {
      excludeCatalogIds?: string[];
    },
    limit: number = RETRIEVAL_LIMIT,
  ): RetrievalCandidate[] {
    const excluded = new Set(request.excludeCatalogIds ?? []);
    const { canonicalIds } = this.canonicalizeIngredients(request.ingredients);
    const userCount = Math.max(1, canonicalIds.size);
    const scored: RetrievalCandidate[] = [];

    for (const recipe of this.recipes) {
      if (excluded.has(recipe.id)) continue;
      if (recipe.timeMinutes > request.timeMinutes) continue;

      const required = recipe.ingredients.filter((ingredient) => !ingredient.pantry);
      if (required.length === 0) continue;

      const haveById = new Map<string, boolean>();
      const missing: string[] = [];
      let matchedCount = 0;
      for (const ingredient of recipe.ingredients) {
        const have = ingredient.pantry || canonicalIds.has(ingredient.id);
        haveById.set(ingredient.id, have);
        if (!ingredient.pantry) {
          if (have) matchedCount += 1;
          else missing.push(ingredient.name);
        }
      }

      const coverage = matchedCount / required.length;
      if (coverage < MIN_COVERAGE || missing.length > MAX_MISSING) continue;

      // Насколько рецепт закрывает продукты пользователя (usage) и насколько он готов из того, что есть (coverage).
      const usage = matchedCount / userCount;
      const score =
        Math.round(
          (coverage * 60 + usage * 40 - missing.length * 7 + (missing.length === 0 ? 5 : 0)) * 10,
        ) / 10;

      scored.push({ recipe, score, coverage, matchedCount, missing, haveById });
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.missing.length - b.missing.length ||
        a.recipe.timeMinutes - b.recipe.timeMinutes ||
        a.recipe.title.localeCompare(b.recipe.title, 'ru'),
    );

    // Сначала разнообразие по категориям, затем добираем лучшими по score.
    const selected: RetrievalCandidate[] = [];
    const selectedIds = new Set<string>();
    const perCategory = new Map<string, number>();
    for (const candidate of scored) {
      if (selected.length >= limit) break;
      const category = candidate.recipe.category;
      if ((perCategory.get(category) ?? 0) >= 2) continue;
      selected.push(candidate);
      selectedIds.add(candidate.recipe.id);
      perCategory.set(category, (perCategory.get(category) ?? 0) + 1);
    }
    for (const candidate of scored) {
      if (selected.length >= limit) break;
      if (selectedIds.has(candidate.recipe.id)) continue;
      selected.push(candidate);
      selectedIds.add(candidate.recipe.id);
    }
    return selected;
  }
}

export function loadCatalog(catalogDir: string): Catalog {
  const recipesPath = resolve(catalogDir, 'recipes.json');
  const dictionaryPath = resolve(catalogDir, 'ingredients.json');
  if (!existsSync(recipesPath)) {
    throw new Error(`Каталог не найден: ${recipesPath}. Соберите его: npm run catalog:build`);
  }
  if (!existsSync(dictionaryPath)) {
    throw new Error(`Словарь ингредиентов не найден: ${dictionaryPath}. Соберите его: npm run catalog:build`);
  }
  const file = CatalogFileSchema.parse(JSON.parse(readFileSync(recipesPath, 'utf8')));
  const dictionary = IngredientDictionarySchema.parse(JSON.parse(readFileSync(dictionaryPath, 'utf8')));
  return new Catalog(file, dictionary);
}

/** Для тестов и утилит: оценка, какие ингредиенты рецепта есть у пользователя. */
export function catalogIngredientHave(
  ingredient: CatalogIngredient,
  canonicalIds: Set<string>,
): boolean {
  return ingredient.pantry || canonicalIds.has(ingredient.id);
}
