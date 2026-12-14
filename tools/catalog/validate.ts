/**
 * Проверяет каталог и словарь ингредиентов перед коммитом и в CI.
 * Запуск: npm run catalog:validate
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CatalogFileSchema,
  IngredientDictionarySchema,
  SUGGESTED_INGREDIENTS,
  normalizeIngredientText,
} from '@fridge-chef/contracts';
import { CATALOG_DIR } from './lib/env.js';

function main(): void {
  const errors: string[] = [];
  const recipesPath = resolve(CATALOG_DIR, 'recipes.json');
  const dictionaryPath = resolve(CATALOG_DIR, 'ingredients.json');
  if (!existsSync(recipesPath)) throw new Error(`Нет ${recipesPath}`);
  if (!existsSync(dictionaryPath)) throw new Error(`Нет ${dictionaryPath}`);

  const catalog = CatalogFileSchema.parse(JSON.parse(readFileSync(recipesPath, 'utf8')));
  const dictionary = IngredientDictionarySchema.parse(JSON.parse(readFileSync(dictionaryPath, 'utf8')));

  if (catalog.recipes.length === 0) errors.push('каталог пуст');
  if (catalog.license !== 'CC BY-SA 4.0') errors.push(`неожиданная лицензия каталога: ${catalog.license}`);

  const ids = new Set<string>();
  const dictionaryIds = new Set<string>();
  const aliasLookup = new Set<string>();
  for (const entry of dictionary.ingredients) {
    if (dictionaryIds.has(entry.id)) errors.push(`дубликат id в словаре: ${entry.id}`);
    dictionaryIds.add(entry.id);
    for (const key of [entry.name, ...entry.aliases]) {
      const normalized = normalizeIngredientText(key);
      if (normalized) aliasLookup.add(normalized);
    }
  }
  for (const suggestion of SUGGESTED_INGREDIENTS) {
    if (!aliasLookup.has(normalizeIngredientText(suggestion))) {
      errors.push(`подсказка «${suggestion}» не находится в словаре`);
    }
  }

  let catalogIngredients = 0;
  for (const recipe of catalog.recipes) {
    if (ids.has(recipe.id)) errors.push(`дубликат id рецепта: ${recipe.id}`);
    ids.add(recipe.id);
    if (!recipe.source.url.startsWith('https://ru.wikibooks.org/wiki/')) {
      errors.push(`${recipe.id}: неожиданный источник ${recipe.source.url}`);
    }
    if (recipe.source.license !== 'CC BY-SA 4.0') errors.push(`${recipe.id}: неожиданная лицензия источника`);
    if (recipe.steps.length < 2) errors.push(`${recipe.id}: меньше 2 шагов`);
    const nonPantry = recipe.ingredients.filter((ingredient) => !ingredient.pantry);
    if (nonPantry.length < 2) errors.push(`${recipe.id}: меньше 2 основных ингредиентов`);
    for (const ingredient of recipe.ingredients) {
      catalogIngredients += 1;
      if (!dictionaryIds.has(ingredient.id)) {
        errors.push(`${recipe.id}: ингредиент ${ingredient.id} («${ingredient.name}») отсутствует в словаре`);
      }
      if (!ingredient.amountText.trim()) errors.push(`${recipe.id}: пустое количество у ${ingredient.name}`);
    }
    if (recipe.kbjuPerServing) {
      const { kcal, protein, fat, carbs } = recipe.kbjuPerServing;
      if (![kcal, protein, fat, carbs].every((value) => Number.isFinite(value) && value >= 0)) {
        errors.push(`${recipe.id}: некорректное КБЖУ`);
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        catalogVersion: catalog.version,
        recipes: catalog.recipes.length,
        dictionaryEntries: dictionary.ingredients.length,
        catalogIngredients,
        pantryEntries: dictionary.ingredients.filter((entry) => entry.pantry).map((entry) => entry.name),
        suggestions: SUGGESTED_INGREDIENTS.length,
        errors: errors.length,
      },
      null,
      2,
    ),
  );
  if (errors.length > 0) {
    console.error(`\nКаталог не прошёл проверку (${errors.length} ошибок):`);
    for (const error of errors.slice(0, 40)) console.error(` - ${error}`);
    process.exit(1);
  }
  console.log('catalog OK');
}

main();
