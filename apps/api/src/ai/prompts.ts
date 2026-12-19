import type { GenerateRecipeRequest } from '@fridge-chef/contracts';
import type { RetrievalCandidate } from '../catalog.js';

export const SELECT_PROMPT_VERSION = 'recipes.select.v1';
export const GENERATE_PROMPT_VERSION = 'recipes.generate.v1';
export const PARSE_QUERY_PROMPT_VERSION = 'recipes.parse_query.v1';

export interface PromptPair {
  system: string;
  user: string;
}

const QUERY_PARSE_SYSTEM = `Ты — разборщик фраз сервиса «Из холодильника». Разбери фразу пользователя в JSON для поиска рецепта.
Правила:
1. ingredients — продукты из фразы (именительный падеж, без количеств, без соли, перца, воды и растительного масла), до 15; если продуктов нет — [].
2. note — тип блюда и пожелания («суп», «без духовки», «вегетарианское»), без продуктов, времени и порций; если нет — "".
3. timeMinutes — одно из 15, 30, 45, 60 (по умолчанию 30, «быстро» → 15). servings — целое 1..8 (по умолчанию 2).
Ответ — строго JSON без markdown:
{"ingredients":["курица","картофель","лук"],"timeMinutes":30,"servings":2,"note":"суп, без духовки"}
Пример: «Хочу суп без духовки, есть курица, картофель и лук» → {"ingredients":["курица","картофель","лук"],"timeMinutes":30,"servings":2,"note":"суп, без духовки"}`;

export function buildQueryParsePrompt(query: string): PromptPair {
  return {
    system: QUERY_PARSE_SYSTEM,
    user: `Фраза пользователя: «${query}»`,
  };
}

const SELECTION_SYSTEM = `Ты — шеф-повар сервиса «Из холодильника». Выбери один лучший рецепт из кандидатов под запрос или верни decision="generate", если ни один не подходит.
Правила:
1. catalogId — строго id одного из кандидатов.
2. Учитывай продукты (have), доступное время, порции и note; рецепт, противоречащий note или исключающему продукту, не выбирай.
3. Предпочитай рецепт, где больше продуктов уже есть и меньше докупать.
4. reason — одно короткое предложение на русском, без выдуманных свойств.
Ответ — строго JSON без markdown:
{"decision":"catalog"|"generate","catalogId":"id кандидата или null","reason":"..."}`;

const GENERATION_SYSTEM = `Ты — шеф-повар сервиса «Из холодильника». Придумай один реалистичный рецепт под запрос пользователя, если в каталоге нет подходящего. Соль, перец, вода и растительное масло считаются имеющимися (have=true).
Требования:
- Блюдо выполнимо из продуктов пользователя; чего не хватает — have=false и количество для покупки. Без экзотических продуктов без нужды.
- timeMinutes — реальное время, НЕ больше доступного. servings — ровно столько порций, сколько запрошено.
- ingredients: 3–15 позиций, название в именительном падеже, количество строкой («2 шт.», «150 г», «по вкусу»).
- steps: 3–10 конкретных шагов с временем и огнём.
- kbjuPerServing — примерная оценка на порцию (kcal, protein, fat, carbs) или null; tip — короткий совет или null.
- reason — одно короткое предложение на русском, почему рецепт подходит.
Ответ — строго JSON без markdown:
{"title":"...","description":"...","timeMinutes":30,"servings":2,"ingredients":[{"name":"...","amount":"...","have":true}],"steps":["..."],"kbjuPerServing":{"kcal":320,"protein":21,"fat":23,"carbs":6},"tip":"... или null","reason":"..."}`;

function requestPayload(request: GenerateRecipeRequest): Record<string, unknown> {
  return {
    ingredients: request.ingredients,
    timeMinutes: request.timeMinutes,
    servings: request.servings,
    ...(request.note ? { note: request.note } : {}),
  };
}

export function buildSelectionPrompt(
  request: GenerateRecipeRequest,
  candidates: RetrievalCandidate[],
): PromptPair {
  const payload = {
    request: requestPayload(request),
    candidates: candidates.map(({ recipe, missing, haveById }) => ({
      id: recipe.id,
      title: recipe.title,
      timeMinutes: recipe.timeMinutes,
      ...(recipe.description ? { description: recipe.description.slice(0, 160) } : {}),
      missing,
      ingredients: recipe.ingredients
        .filter((ingredient) => !ingredient.pantry)
        .map((ingredient) => ({
          name: ingredient.name,
          have: haveById.get(ingredient.id) ?? false,
        })),
    })),
  };
  return {
    system: SELECTION_SYSTEM,
    user: `Запрос и кандидаты (JSON):\n${JSON.stringify(payload)}`,
  };
}

export function buildGenerationPrompt(request: GenerateRecipeRequest): PromptPair {
  return {
    system: GENERATION_SYSTEM,
    user: `Запрос пользователя (JSON):\n${JSON.stringify({ request: requestPayload(request) })}`,
  };
}
