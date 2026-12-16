import {
  normalizeIngredientText,
  stemRu,
  type CatalogRecipe,
  type IngredientDictionaryEntry,
} from '@fridge-chef/contracts';
import type { Catalog } from './catalog.js';

const STOP_WORDS = new Set([
  'и', 'в', 'во', 'на', 'с', 'со', 'что', 'как', 'у', 'меня', 'есть', 'можно', 'ли', 'из',
  'без', 'для', 'или', 'а', 'но', 'не', 'по', 'к', 'ко', 'о', 'об', 'от', 'до', 'за', 'при',
  'это', 'этот', 'эта', 'эти', 'какой', 'какие', 'сколько', 'рецепт', 'рецепты', 'рецептов',
  'приготовить', 'сделать', 'пожалуйста', 'мне', 'мой', 'моя', 'мое', 'мои', 'нужно', 'нужен',
  'нужна', 'дай', 'покажи', 'найди', 'подбери', 'расскажи', 'про', 'чем', 'который', 'которая',
  'которые', 'все', 'еще', 'только', 'очень', 'хочу', 'хотелось', 'бы', 'него', 'нее', 'них',
  'его', 'ее', 'их', 'так', 'там', 'тут', 'то', 'же', 'быть', 'был', 'была', 'были',
]);

const K1 = 1.2;
const B = 0.75;

export interface RagPassage {
  kind: 'recipe' | 'ingredient';
  id: string;
  title: string;
  /** Короткий фрагмент знания для промпта. */
  text: string;
  score: number;
}

interface RagDocument {
  kind: 'recipe' | 'ingredient';
  id: string;
  title: string;
  snippet: string;
  terms: Map<string, number>;
  length: number;
  recipe?: CatalogRecipe;
}

function tokenize(text: string): string[] {
  return normalizeIngredientText(text)
    .split(/[^a-zа-я0-9]+/)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word))
    .map((word) => stemRu(word))
    .filter((word) => word.length >= 2);
}

function addTerms(target: Map<string, number>, text: string, weight: number): void {
  for (const term of tokenize(text)) {
    target.set(term, (target.get(term) ?? 0) + weight);
  }
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function recipeSnippet(recipe: CatalogRecipe): string {
  const ingredients = recipe.ingredients.map((ingredient) => ingredient.name);
  const shown = ingredients.slice(0, 10).join(', ');
  const rest = ingredients.length > 10 ? ` и ещё ${ingredients.length - 10}` : '';
  const description = recipe.description ? ` ${recipe.description}` : '';
  return truncate(
    `${recipe.category}, ${recipe.timeMinutes} мин, ${recipe.servings} порц. Продукты: ${shown}${rest}.${description}`,
    420,
  );
}

function ingredientSnippet(entry: IngredientDictionaryEntry): string {
  const parts = [
    entry.category ? `категория: ${entry.category}` : null,
    entry.aliases.length > 0 ? `синонимы: ${entry.aliases.slice(0, 8).join(', ')}` : null,
    entry.pantry ? 'базовый продукт (считается, что есть дома)' : null,
  ].filter(Boolean);
  return truncate(parts.join('; ') || 'продукт из словаря каталога', 260);
}

/**
 * RAG-индекс по предметным данным сервиса: рецептам каталога и словарю ингредиентов.
 * Лексический поиск BM25 с грубым русским стеммингом и расширением по каноническим id продуктов.
 */
export class KnowledgeBase {
  private readonly docs: RagDocument[] = [];
  private readonly recipeDocs: RagDocument[] = [];
  private readonly df = new Map<string, number>();
  private readonly avgLength: number;
  private readonly tokenToIngredientIds = new Map<string, Set<string>>();

  constructor(private readonly catalog: Catalog) {
    for (const entry of catalog.dictionary.ingredients) {
      const words = normalizeIngredientText(`${entry.name} ${entry.aliases.join(' ')}`)
        .split(/[^a-zа-я0-9]+/)
        .filter(Boolean);
      for (const word of words) {
        for (const key of [word, stemRu(word)]) {
          const ids = this.tokenToIngredientIds.get(key) ?? new Set<string>();
          ids.add(entry.id);
          this.tokenToIngredientIds.set(key, ids);
        }
      }
      this.docs.push(this.buildIngredientDoc(entry));
    }

    for (const recipe of catalog.recipes) {
      this.docs.push(this.buildRecipeDoc(recipe));
    }
    this.recipeDocs = this.docs.filter((doc) => doc.kind === 'recipe');

    const totalLength = this.docs.reduce((sum, doc) => sum + doc.length, 0);
    this.avgLength = this.docs.length > 0 ? totalLength / this.docs.length : 1;

    for (const doc of this.docs) {
      for (const term of doc.terms.keys()) {
        this.df.set(term, (this.df.get(term) ?? 0) + 1);
      }
    }
  }

  private finalizeDoc(doc: Omit<RagDocument, 'length'>): RagDocument {
    let length = 0;
    for (const weight of doc.terms.values()) length += weight;
    return { ...doc, length: Math.max(1, length) };
  }

  private buildRecipeDoc(recipe: CatalogRecipe): RagDocument {
    const terms = new Map<string, number>();
    addTerms(terms, recipe.title, 3);
    addTerms(terms, recipe.category, 2);
    addTerms(terms, recipe.tags.join(' '), 2);
    addTerms(terms, recipe.cuisines.join(' '), 1.5);
    for (const ingredient of recipe.ingredients) {
      addTerms(terms, ingredient.name, 2);
      terms.set(`ing:${ingredient.id}`, (terms.get(`ing:${ingredient.id}`) ?? 0) + 1.5);
    }
    if (recipe.description) addTerms(terms, recipe.description, 1.2);
    addTerms(terms, recipe.steps.join(' ').slice(0, 1600), 0.5);
    return this.finalizeDoc({
      kind: 'recipe',
      id: recipe.id,
      title: recipe.title,
      snippet: recipeSnippet(recipe),
      terms,
      recipe,
    });
  }

  private buildIngredientDoc(entry: IngredientDictionaryEntry): RagDocument {
    const terms = new Map<string, number>();
    addTerms(terms, entry.name, 3);
    addTerms(terms, entry.aliases.join(' '), 1.5);
    if (entry.category) addTerms(terms, entry.category, 1);
    return this.finalizeDoc({
      kind: 'ingredient',
      id: entry.id,
      title: entry.name,
      snippet: ingredientSnippet(entry),
      terms,
    });
  }

  private buildQueryTerms(query: string): Map<string, number> {
    const terms = new Map<string, number>();
    for (const term of tokenize(query)) {
      terms.set(term, (terms.get(term) ?? 0) + 1);
    }

    const words = normalizeIngredientText(query)
      .split(/[^a-zа-я0-9]+/)
      .filter(Boolean);
    const ingredientIds = new Set<string>();
    for (const [index, word] of words.entries()) {
      const direct = this.catalog.resolveIngredientId(word);
      if (direct) ingredientIds.add(direct);
      for (const key of [word, stemRu(word)]) {
        const mapped = this.tokenToIngredientIds.get(key);
        if (mapped && mapped.size <= 4) {
          for (const id of mapped) ingredientIds.add(id);
        }
      }
      const next = words[index + 1];
      if (next) {
        const pair = this.catalog.resolveIngredientId(`${word} ${next}`);
        if (pair) ingredientIds.add(pair);
      }
    }
    for (const id of ingredientIds) {
      terms.set(`ing:${id}`, (terms.get(`ing:${id}`) ?? 0) + 2.5);
    }
    return terms;
  }

  private score(doc: RagDocument, queryTerms: Map<string, number>): number {
    let score = 0;
    for (const [term, queryWeight] of queryTerms) {
      const tf = doc.terms.get(term);
      if (!tf) continue;
      const df = this.df.get(term) ?? 0;
      const idf = Math.log(1 + (this.docs.length - df + 0.5) / (df + 0.5));
      const normalizer = tf + K1 * (1 - B + B * (doc.length / this.avgLength));
      score += (queryWeight * idf * (tf * (K1 + 1))) / normalizer;
    }
    return score;
  }

  /** Только рецепты каталога, отсортированные по релевантности запросу. */
  searchRecipes(
    query: string,
    limit = 5,
  ): Array<{ recipe: CatalogRecipe; score: number }> {
    const terms = this.buildQueryTerms(query);
    if (terms.size === 0) return [];
    const scored: Array<{ recipe: CatalogRecipe; score: number }> = [];
    for (const doc of this.recipeDocs) {
      const score = this.score(doc, terms);
      if (score > 0 && doc.recipe) scored.push({ recipe: doc.recipe, score });
    }
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.recipe.timeMinutes - b.recipe.timeMinutes ||
        a.recipe.title.localeCompare(b.recipe.title, 'ru'),
    );
    return scored.slice(0, limit);
  }

  /** RAG-контекст: рецепты + при необходимости словарная статья продукта. */
  retrieve(query: string, k = 5): RagPassage[] {
    const terms = this.buildQueryTerms(query);
    if (terms.size === 0) return [];

    const scoredRecipes = this.recipeDocs
      .map((doc) => ({ doc, score: this.score(doc, terms) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title, 'ru'));

    const scoredIngredients = this.docs
      .filter((doc) => doc.kind === 'ingredient')
      .map((doc) => ({ doc, score: this.score(doc, terms) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title, 'ru'));

    const picked: Array<{ doc: RagDocument; score: number }> = scoredRecipes.slice(0, k);
    const bestIngredient = scoredIngredients[0];
    if (bestIngredient && k > 1) picked.push(bestIngredient);

    picked.sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title, 'ru'));
    return picked.slice(0, k).map(({ doc, score }) => ({
      kind: doc.kind,
      id: doc.id,
      title: doc.title,
      text: doc.snippet,
      score: Math.round(score * 100) / 100,
    }));
  }
}

export function formatRagContext(passages: RagPassage[]): string {
  if (passages.length === 0) {
    return '=== ДАННЫЕ КАТАЛОГА (RAG) ===\nПо запросу пользователя ничего не найдено. Опирайся на инструменты и не выдумывай факты.';
  }
  const lines = passages.map((passage, index) => {
    const label =
      passage.kind === 'recipe' ? `рецепт ${passage.id} «${passage.title}»` : `продукт «${passage.title}»`;
    return `${index + 1}. [${label}] ${passage.text}`;
  });
  return [
    '=== ДАННЫЕ КАТАЛОГА (RAG) ===',
    'Фрагменты каталога и словаря, найденные по запросу пользователя. Это источник фактов: используй названия, id, время и продукты только из них и из результатов инструментов. Если данных не хватает — скажи об этом или вызови инструмент.',
    ...lines,
  ].join('\n');
}
