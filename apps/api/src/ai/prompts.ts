import { PANTRY_ASSUMPTION_TEXT, type GenerateRecipeRequest } from '@fridge-chef/contracts';
import type { RetrievalCandidate } from '../catalog.js';

export const SELECT_PROMPT_VERSION = 'recipes.select.v1';
export const GENERATE_PROMPT_VERSION = 'recipes.generate.v1';
export const PARSE_QUERY_PROMPT_VERSION = 'recipes.parse_query.v1';

export interface PromptPair {
  system: string;
  user: string;
}

const QUERY_PARSE_SYSTEM = `Ты — помощник сервиса «Из холодильника». Пользователь одной фразой описывает, что хочет приготовить и какие продукты у него есть. Разбери фразу в структуру для поиска рецепта.

Правила:
1. ingredients — продукты, которые есть у пользователя (или которые он прямо называет основой блюда: «хочу суп из курицы и грибов» → «курица», «грибы»). Короткие названия в именительном падеже, без количеств («2 шт.», «немного»). Не включай соль, перец, воду и растительное масло. Не больше 15 продуктов. Если продуктов нет — [].
2. note — что хочет пользователь: тип блюда, ограничения и пожелания («суп», «без духовки», «сытно», «вегетарианское», «на ужин»). Не дублируй продукты, не указывай время и порции. Если пожеланий нет — "".
3. timeMinutes — выбери одно из 15, 30, 45, 60: если время названо («15 минут» → 15, «полчаса» → 30, «час» → 60) или сказано «быстро / на скорую руку» → 15; по умолчанию 30.
4. servings — целое число порций от 1 до 8, если названо («на двоих» → 2, «на 4 порции» → 4); по умолчанию 2.
5. Ответ — строго один JSON-объект без markdown и комментариев:
{"ingredients":["курица","картофель","лук"],"timeMinutes":30,"servings":2,"note":"суп, без духовки"}

Примеры:
«Хочу суп без духовки, у меня есть курица, картофель и лук» → {"ingredients":["курица","картофель","лук"],"timeMinutes":30,"servings":2,"note":"суп, без духовки"}
«Приготовь что-нибудь быстрое на двоих: есть яйца, помидоры и сыр» → {"ingredients":["яйца","помидоры","сыр"],"timeMinutes":15,"servings":2,"note":""}
«Хочу что-нибудь из картошки и капусты» → {"ingredients":["картофель","капуста"],"timeMinutes":30,"servings":2,"note":""}`;

export function buildQueryParsePrompt(query: string): PromptPair {
  return {
    system: QUERY_PARSE_SYSTEM,
    user: `Фраза пользователя: «${query}»`,
  };
}

const SELECTION_SYSTEM = `Ты — шеф-повар сервиса «Из холодильника». Сервер уже нашёл в открытом каталоге рецепты-кандидаты (они отсортированы по покрытию продуктов). Твоя задача — выбрать ОДИН лучший рецепт из списка под запрос пользователя или решить, что ни один не подходит и рецепт нужно придумать с нуля.

Правила:
1. Выбирай только из предложенных кандидатов. Поле catalogId должно быть точно равно id одного из кандидатов.
2. Учитывай продукты пользователя, доступное время (timeMinutes), число порций и пожелание в note (если оно есть). Кандидат, который явно противоречит пожеланию (например, требует духовку при «без духовки» или содержит продукт, который пользователь просит исключить), выбирать нельзя.
3. Предпочитай рецепт, где больше продуктов уже есть и меньше докупать, который реально укладывается во время и соответствует пожеланию.
4. Если среди кандидатов нет подходящего под пожелание или набор продуктов — верни decision="generate" и catalogId=null.
5. reason — одно короткое предложение на русском: почему выбран этот рецепт или почему решено придумать новый. Не пересказывай рецепт, не называй кандидата «единственным» (кандидатов может быть несколько) и не приписывай рецепту свойства, которых нет в его данных.
6. Ответ — строго один JSON-объект без markdown и комментариев:
{"decision":"catalog"|"generate","catalogId":"id кандидата или null","reason":"..."}`;

const GENERATION_SYSTEM = `Ты — шеф-повар сервиса «Из холодильника». Придумай один реалистичный рецепт под запрос пользователя: в каталоге не нашлось подходящего готового рецепта.

Требования:
- Блюдо должно быть выполнимо из продуктов пользователя. Если чего-то не хватает, честно пометь have=false и укажи количество для покупки. Не добавляй экзотические продукты без нужды.
- Базовые продукты (соль, перец, вода, растительное масло) считаются имеющимися: если используешь, укажи их с have=true.
- timeMinutes — реальное время приготовления, НЕ больше запрошенного времени.
- servings — ровно столько порций, сколько запросил пользователь.
- ingredients: название в именительном падеже, количество строкой ("2 шт.", "150 г", "по вкусу"); от 3 до 15 ингредиентов.
- steps: от 3 до 10 конкретных шагов с временем и огнём, без общих слов.
- kbjuPerServing — примерная оценка на порцию в числах (kcal, protein, fat, carbs) или null.
- tip — короткий практический совет или null.
- reason — одно короткое предложение на русском, почему этот рецепт подходит пользователю.
- Ответ — строго один JSON-объект без markdown и комментариев:
{"title":"...","description":"...","timeMinutes":30,"servings":2,"ingredients":[{"name":"...","amount":"...","have":true}],"steps":["..."],"kbjuPerServing":{"kcal":320,"protein":21,"fat":23,"carbs":6},"tip":"... или null","reason":"..."}`;

export function buildSelectionPrompt(
  request: GenerateRecipeRequest,
  candidates: RetrievalCandidate[],
): PromptPair {
  const payload = {
    request: {
      ingredients: request.ingredients,
      timeMinutes: request.timeMinutes,
      servings: request.servings,
      note: request.note || null,
    },
    pantryAssumption: PANTRY_ASSUMPTION_TEXT,
    candidates: candidates.map(({ recipe, coverage, missing, haveById }) => ({
      id: recipe.id,
      title: recipe.title,
      category: recipe.category,
      timeMinutes: recipe.timeMinutes,
      baseServings: recipe.servings,
      coverage: Math.round(coverage * 100),
      missing,
      ingredients: recipe.ingredients.map((ingredient) => ({
        name: ingredient.name,
        have: haveById.get(ingredient.id) ?? ingredient.pantry,
        pantry: ingredient.pantry,
      })),
      description: recipe.description ?? undefined,
    })),
  };
  return {
    system: SELECTION_SYSTEM,
    user: `Запрос пользователя и кандидаты из каталога:\n${JSON.stringify(payload, null, 2)}`,
  };
}

export function buildGenerationPrompt(request: GenerateRecipeRequest): PromptPair {
  const payload = {
    request: {
      ingredients: request.ingredients,
      timeMinutes: request.timeMinutes,
      servings: request.servings,
      note: request.note || null,
    },
    pantryAssumption: PANTRY_ASSUMPTION_TEXT,
  };
  return {
    system: GENERATION_SYSTEM,
    user: `Запрос пользователя:\n${JSON.stringify(payload, null, 2)}`,
  };
}
