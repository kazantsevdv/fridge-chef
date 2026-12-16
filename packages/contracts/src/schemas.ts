import { z } from 'zod';
import { ASSISTANT_LIMITS, LIMITS } from './constants.js';

/* ------------------------------------------------------------------ */
/* Общие типы                                                          */
/* ------------------------------------------------------------------ */

export const ClientKindSchema = z.enum(['web', 'android', 'api', 'test']);
export type ClientKind = z.infer<typeof ClientKindSchema>;

export const RecipeSourceSchema = z.enum(['catalog', 'generated']);
export type RecipeSource = z.infer<typeof RecipeSourceSchema>;

/* ------------------------------------------------------------------ */
/* Запрос и ответы API                                                 */
/* ------------------------------------------------------------------ */

export const GenerateRecipeRequestSchema = z.object({
  ingredients: z
    .array(z.string().trim().min(1).max(LIMITS.ingredientMaxLength))
    .min(LIMITS.ingredientsMin)
    .max(LIMITS.ingredientsMax),
  timeMinutes: z
    .number()
    .int()
    .min(LIMITS.timeMinMinutes)
    .max(LIMITS.timeMaxMinutes),
  servings: z.number().int().min(LIMITS.servingsMin).max(LIMITS.servingsMax),
  note: z.string().trim().max(LIMITS.noteMaxLength).optional().default(''),
  excludeCatalogIds: z.array(z.string().min(1)).max(LIMITS.excludeIdsMax).optional().default([]),
});
export type GenerateRecipeRequest = z.infer<typeof GenerateRecipeRequestSchema>;
export type GenerateRecipeRequestInput = z.input<typeof GenerateRecipeRequestSchema>;

export const KbjuSchema = z.object({
  kcal: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
});
export type Kbju = z.infer<typeof KbjuSchema>;

export const RecipeIngredientSchema = z.object({
  name: z.string().min(1).max(80),
  amount: z.string().min(1).max(80),
  have: z.boolean(),
  pantry: z.boolean(),
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

export const CatalogRefSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  sourceName: z.string().min(1),
  sourceUrl: z.url(),
  license: z.string().min(1),
  revision: z.number().int().nullable(),
});
export type CatalogRef = z.infer<typeof CatalogRefSchema>;

export const RecipeMetaSchema = z.object({
  requestId: z.string().min(1),
  client: ClientKindSchema,
  aiUsed: z.boolean(),
  model: z.string().nullable(),
  promptVersion: z.string().nullable(),
  inputHash: z.string().min(16),
  createdAt: z.iso.datetime(),
  latencyMs: z.number().int().nonnegative(),
});
export type RecipeMeta = z.infer<typeof RecipeMetaSchema>;

export const RecipeSchema = z.object({
  id: z.string().min(1),
  source: RecipeSourceSchema,
  title: z.string().min(1).max(120),
  description: z.string().max(600).nullable(),
  timeMinutes: z.number().int().min(1).max(600),
  servings: z.number().int().min(1).max(24),
  ingredients: z.array(RecipeIngredientSchema).min(1).max(40),
  steps: z.array(z.string().min(1).max(1200)).min(1).max(40),
  kbjuPerServing: KbjuSchema.nullable(),
  tip: z.string().max(600).nullable(),
  reason: z.string().min(1).max(600),
  catalog: CatalogRefSchema.nullable(),
  meta: RecipeMetaSchema,
});
export type Recipe = z.infer<typeof RecipeSchema>;

export const RecipeListResponseSchema = z.object({
  items: z.array(RecipeSchema),
  total: z.number().int().nonnegative(),
  catalogSize: z.number().int().nonnegative(),
});
export type RecipeListResponse = z.infer<typeof RecipeListResponseSchema>;

/* ------------------------------------------------------------------ */
/* Запрос одной фразой: «хочу то-то, у меня есть то-то»                */
/* ------------------------------------------------------------------ */

export const GenerateRecipeByQueryRequestSchema = z.object({
  query: z.string().trim().min(LIMITS.queryMinLength).max(LIMITS.queryMaxLength),
  excludeCatalogIds: z.array(z.string().min(1)).max(LIMITS.excludeIdsMax).optional().default([]),
});
export type GenerateRecipeByQueryRequest = z.infer<typeof GenerateRecipeByQueryRequestSchema>;
export type GenerateRecipeByQueryRequestInput = z.input<typeof GenerateRecipeByQueryRequestSchema>;

/** Результат разбора фразы: что понял сервис. Совпадает по смыслу с обычным запросом. */
export const ParsedQuerySchema = z.object({
  ingredients: z
    .array(z.string().min(1).max(LIMITS.ingredientMaxLength))
    .min(LIMITS.ingredientsMin)
    .max(LIMITS.ingredientsMax),
  timeMinutes: z.number().int().min(LIMITS.timeMinMinutes).max(LIMITS.timeMaxMinutes),
  servings: z.number().int().min(LIMITS.servingsMin).max(LIMITS.servingsMax),
  note: z.string().max(LIMITS.noteMaxLength),
});
export type ParsedQuery = z.infer<typeof ParsedQuerySchema>;

export const RecipeQueryResponseSchema = z.object({
  recipe: RecipeSchema,
  parsed: ParsedQuerySchema,
});
export type RecipeQueryResponse = z.infer<typeof RecipeQueryResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string().min(1),
  catalogSize: z.number().int().nonnegative(),
  catalogVersion: z.string().min(1),
  time: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MetaResponseSchema = z.object({
  appName: z.string().min(1),
  version: z.string().min(1),
  catalogSize: z.number().int().nonnegative(),
  catalogVersion: z.string().min(1),
  limits: z.object({
    ingredientsMin: z.number().int().positive(),
    ingredientsMax: z.number().int().positive(),
    ingredientMaxLength: z.number().int().positive(),
    noteMaxLength: z.number().int().positive(),
    queryMinLength: z.number().int().positive(),
    queryMaxLength: z.number().int().positive(),
    servingsMin: z.number().int().positive(),
    servingsMax: z.number().int().positive(),
    timeMinMinutes: z.number().int().positive(),
    timeMaxMinutes: z.number().int().positive(),
  }),
  timeOptions: z.array(z.number().int().positive()),
  suggestedIngredients: z.array(z.string().min(1)),
  pantryAssumption: z.string().min(1),
});
export type MetaResponse = z.infer<typeof MetaResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

/* ------------------------------------------------------------------ */
/* AI-помощник внутри продукта: сообщения, инструменты, подтверждения  */
/* ------------------------------------------------------------------ */

export const AssistantChatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(ASSISTANT_LIMITS.messageMinLength)
    .max(ASSISTANT_LIMITS.messageMaxLength),
  conversationId: z.string().regex(/^conv_[a-z0-9]{6,32}$/).optional(),
});
export type AssistantChatRequest = z.infer<typeof AssistantChatRequestSchema>;
export type AssistantChatRequestInput = z.input<typeof AssistantChatRequestSchema>;

export const AssistantConfirmRequestSchema = z.object({
  confirmationId: z.string().min(1).max(80),
  approve: z.boolean(),
});
export type AssistantConfirmRequest = z.infer<typeof AssistantConfirmRequestSchema>;

/** Статус шага агента: чтение выполнено, ошибка инструмента или ожидание подтверждения. */
export const AssistantToolTraceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  status: z.enum(['ok', 'error', 'awaiting_confirmation', 'cancelled']),
  summary: z.string(),
});
export type AssistantToolTrace = z.infer<typeof AssistantToolTraceSchema>;

/** Действие, меняющее данные: создаётся при вызове инструмента и ждёт решения пользователя. */
export const PendingActionSchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  title: z.string().min(1),
  summary: z.string().min(1),
  details: z.array(z.string()),
  status: z.enum(['pending', 'confirmed', 'cancelled', 'failed']),
  createdAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
});
export type PendingAction = z.infer<typeof PendingActionSchema>;

export const AssistantMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: z.iso.datetime(),
  client: ClientKindSchema.nullable(),
  toolCalls: z.array(AssistantToolTraceSchema),
  confirmation: PendingActionSchema.nullable(),
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

export const AssistantChatResponseSchema = z.object({
  conversationId: z.string().min(1),
  reply: z.string().min(1),
  status: z.enum(['completed', 'needs_clarification', 'awaiting_confirmation']),
  toolCalls: z.array(AssistantToolTraceSchema),
  pendingConfirmation: PendingActionSchema.nullable(),
  model: z.string().nullable(),
  promptVersion: z.string().min(1),
  requestId: z.string().min(1),
  client: ClientKindSchema,
  latencyMs: z.number().int().nonnegative(),
});
export type AssistantChatResponse = z.infer<typeof AssistantChatResponseSchema>;
export type AssistantConfirmResponse = AssistantChatResponse;

export const AssistantConversationResponseSchema = z.object({
  conversationId: z.string().min(1),
  messages: z.array(AssistantMessageSchema),
  pendingConfirmation: PendingActionSchema.nullable(),
});
export type AssistantConversationResponse = z.infer<typeof AssistantConversationResponseSchema>;

/** Избранные рецепты (общие для веба и Android, меняются только через подтверждение). */
export const FavoriteSchema = z.object({
  recipeId: z.string().min(1),
  kind: z.enum(['catalog', 'history']),
  title: z.string().min(1),
  timeMinutes: z.number().int().positive(),
  category: z.string().nullable(),
  savedAt: z.iso.datetime(),
});
export type Favorite = z.infer<typeof FavoriteSchema>;

export const FavoritesResponseSchema = z.object({
  items: z.array(FavoriteSchema),
  total: z.number().int().nonnegative(),
});
export type FavoritesResponse = z.infer<typeof FavoritesResponseSchema>;

/** Список покупок: общий для устройств, меняется только через подтверждение помощника. */
export const ShoppingItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  amount: z.string(),
  done: z.boolean(),
  sourceRecipeId: z.string().nullable(),
  sourceTitle: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ShoppingItem = z.infer<typeof ShoppingItemSchema>;

export const ShoppingListResponseSchema = z.object({
  items: z.array(ShoppingItemSchema),
  total: z.number().int().nonnegative(),
  openCount: z.number().int().nonnegative(),
});
export type ShoppingListResponse = z.infer<typeof ShoppingListResponseSchema>;

/* ------------------------------------------------------------------ */
/* Каталог рецептов (общий контракт для сборщика каталога и API)       */
/* ------------------------------------------------------------------ */

export const CatalogIngredientSchema = z.object({
  /** Канонический id ингредиента из словаря, напр. "potato" */
  id: z.string().min(1),
  /** Название для показа, напр. "Картофель" */
  name: z.string().min(1).max(80),
  /** Числовое количество на базовые порции (если удалось выделить) */
  amount: z.number().positive().nullable(),
  /** Единица измерения для числового количества, напр. "г", "шт." */
  unit: z.string().min(1).max(24).nullable(),
  /** Текстовое пояснение: "по вкусу", "для жарки" */
  note: z.string().max(80).nullable(),
  /** Готовая строка количества на базовые порции */
  amountText: z.string().min(1).max(80),
  /** Базовый продукт: соль, перец, вода, растительное масло */
  pantry: z.boolean(),
});
export type CatalogIngredient = z.infer<typeof CatalogIngredientSchema>;

export const CatalogSourceSchema = z.object({
  name: z.string().min(1),
  url: z.url(),
  revision: z.number().int().nullable(),
  license: z.string().min(1),
});
export type CatalogSource = z.infer<typeof CatalogSourceSchema>;

export const CatalogRecipeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  description: z.string().max(600).nullable(),
  category: z.string().min(1).max(60),
  cuisines: z.array(z.string().min(1).max(60)),
  timeMinutes: z.number().int().min(5).max(240),
  servings: z.number().int().min(1).max(12),
  ingredients: z.array(CatalogIngredientSchema).min(2).max(30),
  steps: z.array(z.string().min(3).max(1200)).min(2).max(30),
  kbjuPerServing: KbjuSchema.nullable(),
  tip: z.string().max(600).nullable(),
  tags: z.array(z.string().min(1).max(40)),
  source: CatalogSourceSchema,
});
export type CatalogRecipe = z.infer<typeof CatalogRecipeSchema>;

export const CatalogFileSchema = z.object({
  version: z.string().min(1),
  generatedAt: z.iso.datetime(),
  license: z.string().min(1),
  sourceNote: z.string().min(1),
  recipes: z.array(CatalogRecipeSchema),
});
export type CatalogFile = z.infer<typeof CatalogFileSchema>;

export const IngredientDictionaryEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  aliases: z.array(z.string().min(1).max(80)),
  pantry: z.boolean(),
  category: z.string().min(1).max(60).nullable(),
});
export type IngredientDictionaryEntry = z.infer<typeof IngredientDictionaryEntrySchema>;

export const IngredientDictionarySchema = z.object({
  version: z.string().min(1),
  generatedAt: z.iso.datetime(),
  ingredients: z.array(IngredientDictionaryEntrySchema).min(1),
});
export type IngredientDictionary = z.infer<typeof IngredientDictionarySchema>;

/* ------------------------------------------------------------------ */
/* Структурированные ответы LLM (валидируются на сервере)              */
/* ------------------------------------------------------------------ */

/** Сырой ответ LLM при разборе фразы (до нормализации сервером). */
export const QueryParseDraftSchema = z.object({
  ingredients: z.array(z.string().max(120)).max(40),
  timeMinutes: z.number().finite().min(1).max(720).nullable().optional(),
  servings: z.number().int().min(1).max(50).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});
export type QueryParseDraft = z.infer<typeof QueryParseDraftSchema>;

export const SelectionResultSchema = z.object({
  decision: z.enum(['catalog', 'generate']),
  catalogId: z.string().min(1).nullable().optional(),
  reason: z.string().min(3).max(400),
});
export type SelectionResult = z.infer<typeof SelectionResultSchema>;

export const GeneratedRecipeDraftSchema = z.object({
  title: z.string().min(2).max(120),
  description: z.string().min(5).max(500),
  timeMinutes: z.number().int().min(5).max(240),
  servings: z.number().int().min(1).max(12),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1).max(70),
        amount: z.string().min(1).max(60),
        have: z.boolean(),
      }),
    )
    .min(2)
    .max(30),
  steps: z.array(z.string().min(3).max(800)).min(2).max(25),
  kbjuPerServing: KbjuSchema.nullable().optional(),
  tip: z.string().max(400).nullable().optional(),
  reason: z.string().min(3).max(400).optional(),
});
export type GeneratedRecipeDraft = z.infer<typeof GeneratedRecipeDraftSchema>;
