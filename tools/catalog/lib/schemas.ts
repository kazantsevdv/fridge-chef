import { z } from 'zod';
import { KbjuSchema } from '@fridge-chef/contracts';

/** Категории каталога — фиксированный список, чтобы карточки и фильтры были единообразными. */
export const CATALOG_CATEGORIES = [
  'Завтраки',
  'Салаты',
  'Супы',
  'Основные блюда',
  'Выпечка',
  'Десерты',
  'Напитки',
  'Соусы',
  'Закуски',
] as const;

export const ExtractedIngredientSchema = z.object({
  name: z.string().min(1).max(60),
  amount: z.number().positive().nullable().optional(),
  unit: z.string().max(24).nullable().optional(),
  note: z.string().max(60).nullable().optional(),
  amountText: z.string().min(1).max(60),
  pantry: z.boolean().optional(),
});

export const ExtractedRecipeSchema = z.object({
  title: z.string().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  category: z.enum(CATALOG_CATEGORIES),
  cuisines: z.array(z.string().min(1).max(40)).max(5).optional(),
  timeMinutes: z.number().int().min(5).max(240),
  servings: z.number().int().min(1).max(12),
  ingredients: z.array(ExtractedIngredientSchema).min(2).max(25),
  steps: z.array(z.string().min(3).max(800)).min(2).max(20),
  kbjuPerServing: KbjuSchema.nullable().optional(),
  tip: z.string().max(400).nullable().optional(),
  tags: z.array(z.string().min(1).max(30)).max(10).optional(),
});

export const ExtractedPageSchema = z.object({
  useful: z.boolean(),
  rejectReason: z.string().max(200).nullable().optional(),
  recipe: ExtractedRecipeSchema.nullable(),
});

export type ExtractedIngredient = z.infer<typeof ExtractedIngredientSchema>;
export type ExtractedRecipe = z.infer<typeof ExtractedRecipeSchema>;
export type ExtractedPage = z.infer<typeof ExtractedPageSchema>;

export interface ExtractionCacheEntry {
  pageId: number;
  title: string;
  revision: number;
  url: string;
  extractedAt: string;
  model: string;
  attempts: number;
  usage: { promptTokens: number; completionTokens: number; cachedTokens: number };
  result: ExtractedPage;
}
