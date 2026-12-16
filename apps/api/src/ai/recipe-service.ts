import { createHash, randomUUID } from 'node:crypto';
import {
  GeneratedRecipeDraftSchema,
  LIMITS,
  ParsedQuerySchema,
  QueryParseDraftSchema,
  RecipeSchema,
  SelectionResultSchema,
  TIME_OPTIONS,
  normalizeIngredientText,
  type CatalogIngredient,
  type ClientKind,
  type GenerateRecipeRequest,
  type GeneratedRecipeDraft,
  type Kbju,
  type ParsedQuery,
  type QueryParseDraft,
  type Recipe,
  type RecipeIngredient,
  type RecipeQueryResponse,
} from '@fridge-chef/contracts';
import type { ZodError, ZodType } from 'zod';
import type { Catalog, CanonicalizedIngredients, RetrievalCandidate } from '../catalog.js';
import type { RecipeStore } from '../db.js';
import { ApiError } from '../errors.js';
import { LlmBudgetExceededError } from './budget.js';
import {
  GENERATE_PROMPT_VERSION,
  SELECT_PROMPT_VERSION,
  buildGenerationPrompt,
  buildQueryParsePrompt,
  buildSelectionPrompt,
} from './prompts.js';
import { LlmInvalidOutputError, LlmUnavailableError, type LlmProvider } from './provider.js';

export interface RecipeServiceDeps {
  catalog: Catalog;
  store: RecipeStore;
  provider: LlmProvider;
}

export interface GenerateRecipeArgs {
  request: GenerateRecipeRequest;
  client: ClientKind;
  requestId: string;
  signal?: AbortSignal;
  /** Момент начала обработки запроса (для честной latency, если до этого был разбор фразы). */
  startedAt?: number;
}

export interface GenerateByQueryArgs {
  query: string;
  excludeCatalogIds?: string[];
  client: ClientKind;
  requestId: string;
  signal?: AbortSignal;
}

type BuiltRecipe = Omit<Recipe, 'id' | 'meta'> & {
  aiUsed: boolean;
  model: string | null;
  promptVersion: string | null;
};

type SelectionOutcome =
  | {
      kind: 'catalog';
      candidate: RetrievalCandidate;
      reason: string;
      aiUsed: boolean;
      model: string | null;
      promptVersion: string | null;
    }
  | { kind: 'generate' }
  | { kind: 'degraded'; candidate: RetrievalCandidate };

function computeInputHash(request: GenerateRecipeRequest): string {
  const canonical = JSON.stringify({
    ingredients: request.ingredients.map(normalizeIngredientText),
    timeMinutes: request.timeMinutes,
    servings: request.servings,
    note: normalizeIngredientText(request.note ?? ''),
    excludeCatalogIds: [...(request.excludeCatalogIds ?? [])].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** Приводит сырой разбор фразы к параметрам обычного запроса: чистит, ограничивает, выбирает ближайшее время. */
function normalizeParsedQuery(draft: QueryParseDraft): ParsedQuery {
  const seen = new Set<string>();
  const ingredients: string[] = [];
  for (const raw of draft.ingredients) {
    const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, LIMITS.ingredientMaxLength);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ingredients.push(cleaned);
    if (ingredients.length >= LIMITS.ingredientsMax) break;
  }
  if (ingredients.length === 0) {
    throw new ApiError(
      400,
      'QUERY_NOT_UNDERSTOOD',
      'Не нашёл в запросе продукты. Напишите, что есть дома, например: «Хочу суп, у меня есть курица, картофель и лук».',
    );
  }

  const rawTime = draft.timeMinutes ?? 30;
  const timeMinutes = TIME_OPTIONS.reduce<number>(
    (best, option) => (Math.abs(option - rawTime) < Math.abs(best - rawTime) ? option : best),
    TIME_OPTIONS[0],
  );
  const servings = Math.min(
    LIMITS.servingsMax,
    Math.max(LIMITS.servingsMin, Math.round(draft.servings ?? 2)),
  );
  const note = (draft.note ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.noteMaxLength);

  return ParsedQuerySchema.parse({ ingredients, timeMinutes, servings, note });
}

function summarizeZodError(error: ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

async function callWithRepair<T>(options: {
  provider: LlmProvider;
  system: string;
  user: string;
  schema: ZodType<T>;
  validate?: (data: T) => string | null;
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
  operation: string;
  requestId: string;
  client: ClientKind;
}): Promise<{ data: T; model: string }> {
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const user =
      attempt === 1
        ? options.user
        : `${options.user}\n\nПредыдущий ответ не прошёл проверку: ${lastError}. Верни заново ТОЛЬКО корректный JSON по схеме, без пояснений.`;
    let response;
    try {
      response = await options.provider.completeJson(
        {
          system: options.system,
          user,
          temperature: options.temperature,
          maxTokens: options.maxTokens,
        },
        {
          signal: options.signal,
          meta: {
            operation: options.operation,
            requestId: options.requestId,
            client: options.client,
            attempt,
          },
          validate: (data) => {
            const parsed = options.schema.safeParse(data);
            if (!parsed.success) return summarizeZodError(parsed.error);
            return options.validate?.(parsed.data) ?? null;
          },
        },
      );
    } catch (error) {
      if (error instanceof LlmInvalidOutputError) {
        lastError = error.message;
        continue;
      }
      throw error;
    }
    const parsed = options.schema.safeParse(response.data);
    if (!parsed.success) {
      lastError = summarizeZodError(parsed.error);
      continue;
    }
    const customError = options.validate?.(parsed.data) ?? null;
    if (customError) {
      lastError = customError;
      continue;
    }
    return { data: parsed.data, model: response.model };
  }
  throw new LlmInvalidOutputError(lastError || 'Модель вернула некорректный ответ');
}

function formatScaledAmount(ingredient: CatalogIngredient, factor: number): string {
  if (ingredient.amount !== null && ingredient.unit) {
    const scaled = ingredient.amount * factor;
    let rounded: number;
    if (scaled >= 20) rounded = Math.round(scaled);
    else if (scaled >= 1) rounded = Math.round(scaled * 10) / 10;
    else rounded = Math.round(scaled * 100) / 100;
    const number = String(rounded).replace('.', ',');
    const base = `${number} ${ingredient.unit}`;
    const text = ingredient.note ? `${base} (${ingredient.note})` : base;
    return text.slice(0, 80);
  }
  return ingredient.amountText.slice(0, 80);
}

function buildCatalogRecipe(
  request: GenerateRecipeRequest,
  candidate: RetrievalCandidate,
  canonical: CanonicalizedIngredients,
  reason: string,
  aiUsed: boolean,
  model: string | null,
  promptVersion: string | null,
): BuiltRecipe {
  const recipe = candidate.recipe;
  const factor = request.servings / recipe.servings;
  const ingredients: RecipeIngredient[] = recipe.ingredients.map((ingredient) => ({
    name: ingredient.name,
    amount: formatScaledAmount(ingredient, factor),
    have: ingredient.pantry || canonical.canonicalIds.has(ingredient.id),
    pantry: ingredient.pantry,
  }));
  return {
    source: 'catalog',
    title: recipe.title,
    description: recipe.description,
    timeMinutes: recipe.timeMinutes,
    servings: request.servings,
    ingredients,
    steps: recipe.steps,
    kbjuPerServing: recipe.kbjuPerServing,
    tip: recipe.tip,
    reason: reason.slice(0, 600),
    catalog: {
      id: recipe.id,
      title: recipe.title,
      sourceName: recipe.source.name,
      sourceUrl: recipe.source.url,
      license: recipe.source.license,
      revision: recipe.source.revision,
    },
    aiUsed,
    model,
    promptVersion,
  };
}

function roundKbju(kbju: Kbju): Kbju {
  return {
    kcal: Math.max(0, Math.round(kbju.kcal)),
    protein: Math.max(0, Math.round(kbju.protein)),
    fat: Math.max(0, Math.round(kbju.fat)),
    carbs: Math.max(0, Math.round(kbju.carbs)),
  };
}

function buildGeneratedRecipe(
  draft: GeneratedRecipeDraft,
  canonical: CanonicalizedIngredients,
  catalog: Catalog,
  model: string,
): BuiltRecipe {
  const ingredients: RecipeIngredient[] = draft.ingredients.map((ingredient) => {
    const name = ingredient.name.trim().slice(0, 80);
    const pantry = catalog.isPantry(name);
    const canonicalId = catalog.resolveIngredientId(name);
    const have = pantry || (canonicalId ? canonical.canonicalIds.has(canonicalId) : ingredient.have);
    return {
      name,
      amount: ingredient.amount.trim().slice(0, 80),
      have,
      pantry,
    };
  });
  return {
    source: 'generated',
    title: draft.title.trim().slice(0, 120),
    description: draft.description.trim().slice(0, 600),
    timeMinutes: draft.timeMinutes,
    servings: draft.servings,
    ingredients,
    steps: draft.steps.map((step) => step.trim().slice(0, 1200)),
    kbjuPerServing: draft.kbjuPerServing ? roundKbju(draft.kbjuPerServing) : null,
    tip: draft.tip?.trim() ? draft.tip.trim().slice(0, 600) : null,
    reason: draft.reason!.trim().slice(0, 600),
    catalog: null,
    aiUsed: true,
    model,
    promptVersion: GENERATE_PROMPT_VERSION,
  };
}

function validateDraftAgainstRequest(
  draft: GeneratedRecipeDraft,
  request: GenerateRecipeRequest,
): string | null {
  if (draft.timeMinutes > request.timeMinutes) {
    return `timeMinutes=${draft.timeMinutes} больше доступного времени ${request.timeMinutes}. Придумай блюдо, которое укладывается в ${request.timeMinutes} минут.`;
  }
  if (draft.servings !== request.servings) {
    return `servings должен быть ровно ${request.servings}.`;
  }
  if (!draft.reason || draft.reason.trim().length < 3) {
    return 'Поле reason обязательно: одно короткое предложение, почему рецепт подходит.';
  }
  return null;
}

export class RecipeService {
  constructor(private readonly deps: RecipeServiceDeps) {}

  /** Разбирает фразу «хочу то-то, у меня есть то-то» и сразу запускает обычный гибридный подбор. */
  async generateByQuery(args: GenerateByQueryArgs): Promise<RecipeQueryResponse> {
    const startedAt = Date.now();
    const prompt = buildQueryParsePrompt(args.query);

    let draft: QueryParseDraft;
    try {
      const result = await callWithRepair({
        provider: this.deps.provider,
        system: prompt.system,
        user: prompt.user,
        schema: QueryParseDraftSchema,
        temperature: 0.1,
        maxTokens: 500,
        signal: args.signal,
        operation: 'parse_query',
        requestId: args.requestId,
        client: args.client,
      });
      draft = result.data;
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) {
        throw new ApiError(
          429,
          'AI_BUDGET_EXCEEDED',
          'Дневной лимит обращений к AI исчерпан. Попробуйте завтра — каталог и история остаются доступны.',
        );
      }
      if (error instanceof LlmUnavailableError) {
        throw new ApiError(502, 'AI_UNAVAILABLE', 'AI-сервис сейчас недоступен. Попробуйте ещё раз чуть позже.');
      }
      if (error instanceof LlmInvalidOutputError) {
        throw new ApiError(502, 'AI_INVALID_OUTPUT', 'AI не смог разобрать описание запроса. Попробуйте переформулировать.');
      }
      throw error;
    }

    const parsed = normalizeParsedQuery(draft);
    const recipe = await this.generate({
      request: {
        ingredients: parsed.ingredients,
        timeMinutes: parsed.timeMinutes,
        servings: parsed.servings,
        note: parsed.note,
        excludeCatalogIds: (args.excludeCatalogIds ?? []).slice(0, LIMITS.excludeIdsMax),
      },
      client: args.client,
      requestId: args.requestId,
      signal: args.signal,
      startedAt,
    });

    return { recipe, parsed };
  }

  async generate(args: GenerateRecipeArgs): Promise<Recipe> {
    const startedAt = args.startedAt ?? Date.now();
    const { request, client, requestId, signal } = args;
    const { catalog, store, provider } = this.deps;

    const inputHash = computeInputHash(request);
    const canonical = catalog.canonicalizeIngredients(request.ingredients);
    const candidates = catalog.retrieve(request);

    let built: BuiltRecipe | null = null;

    if (candidates.length > 0) {
      const outcome = await this.select(candidates, request, requestId, client, signal);
      if (outcome.kind === 'catalog') {
        built = buildCatalogRecipe(
          request,
          outcome.candidate,
          canonical,
          outcome.reason,
          outcome.aiUsed,
          outcome.model,
          outcome.promptVersion,
        );
      } else if (outcome.kind === 'degraded') {
        built = buildCatalogRecipe(
          request,
          outcome.candidate,
          canonical,
          'AI сейчас не смог выбрать — показываю лучшее совпадение из каталога.',
          false,
          null,
          null,
        );
      }
    }

    if (!built) {
      try {
        const prompt = buildGenerationPrompt(request);
        const result = await callWithRepair({
          provider,
          system: prompt.system,
          user: prompt.user,
          schema: GeneratedRecipeDraftSchema,
          validate: (draft) => validateDraftAgainstRequest(draft, request),
          temperature: 0.6,
          maxTokens: 1800,
          signal,
          operation: 'generate',
          requestId,
          client,
        });
        built = buildGeneratedRecipe(result.data, canonical, catalog, result.model);
      } catch (error) {
        if (error instanceof LlmUnavailableError || error instanceof LlmInvalidOutputError) {
          const top = candidates[0];
          if (top) {
            built = buildCatalogRecipe(
              request,
              top,
              canonical,
              'AI не смог придумать рецепт — показываю лучшее совпадение из каталога.',
              false,
              null,
              null,
            );
          } else if (error instanceof LlmBudgetExceededError) {
            throw new ApiError(
              429,
              'AI_BUDGET_EXCEEDED',
              'Дневной лимит обращений к AI исчерпан. Попробуйте завтра — каталог и история остаются доступны.',
            );
          } else if (error instanceof LlmUnavailableError) {
            throw new ApiError(502, 'AI_UNAVAILABLE', 'AI-сервис сейчас недоступен. Попробуйте ещё раз чуть позже.');
          } else {
            throw new ApiError(502, 'AI_INVALID_OUTPUT', 'AI вернул некорректный ответ. Попробуйте ещё раз.');
          }
        } else {
          throw error;
        }
      }
    }

    const { aiUsed, model, promptVersion, ...fields } = built;
    const recipe: Recipe = {
      id: `rcp_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      ...fields,
      meta: {
        requestId,
        client,
        aiUsed,
        model,
        promptVersion,
        inputHash,
        createdAt: new Date().toISOString(),
        latencyMs: Math.max(0, Date.now() - startedAt),
      },
    };

    RecipeSchema.parse(recipe);
    store.save(recipe);
    return recipe;
  }

  private async select(
    candidates: RetrievalCandidate[],
    request: GenerateRecipeRequest,
    requestId: string,
    client: ClientKind,
    signal?: AbortSignal,
  ): Promise<SelectionOutcome> {
    const prompt = buildSelectionPrompt(request, candidates);
    try {
      const result = await callWithRepair({
        provider: this.deps.provider,
        system: prompt.system,
        user: prompt.user,
        schema: SelectionResultSchema,
        temperature: 0.1,
        maxTokens: 400,
        signal,
        operation: 'select',
        requestId,
        client,
        validate: (selection) => {
          if (selection.decision !== 'catalog') return null;
          if (!selection.catalogId) {
            return 'При decision="catalog" поле catalogId обязательно и должно быть id одного из кандидатов.';
          }
          if (!candidates.some((candidate) => candidate.recipe.id === selection.catalogId)) {
            return `catalogId "${selection.catalogId}" отсутствует среди кандидатов. Выбери id строго из списка.`;
          }
          return null;
        },
      });

      if (result.data.decision === 'generate') return { kind: 'generate' };
      const candidate = candidates.find((item) => item.recipe.id === result.data.catalogId);
      if (!candidate) return { kind: 'degraded', candidate: candidates[0]! };
      return {
        kind: 'catalog',
        candidate,
        reason: result.data.reason.trim(),
        aiUsed: true,
        model: result.model,
        promptVersion: SELECT_PROMPT_VERSION,
      };
    } catch (error) {
      if (error instanceof LlmUnavailableError || error instanceof LlmInvalidOutputError) {
        return { kind: 'degraded', candidate: candidates[0]! };
      }
      throw error;
    }
  }
}
