/**
 * Строит словарь канонических ингредиентов из извлечённых рецептов:
 *   1) LLM группирует сырые названия продуктов в батчах;
 *   2) второй проход объединяет канонические названия между батчами;
 *   3) в словарь добавляются подсказки для частых пользовательских продуктов.
 * Результат: catalog/ingredients.json
 *
 * Запуск: npx tsx tools/catalog/build-dictionary.ts
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  IngredientDictionarySchema,
  normalizeIngredientText,
  slugifyRu,
  SUGGESTED_INGREDIENTS,
} from '@fridge-chef/contracts';
import { CACHE_DIR, CATALOG_DIR, loadLocalEnv } from './lib/env.js';
import { callLlmJson } from './lib/llm.js';
import type { ExtractionCacheEntry } from './lib/schemas.js';

const EXTRACTED_DIR = resolve(CACHE_DIR, 'extracted');
const BATCH_CACHE_DIR = resolve(CACHE_DIR, 'dict-batches');
const BATCH_SIZE = 60;

const CATEGORY_ENUM = [
  'Овощи',
  'Фрукты',
  'Ягоды',
  'Грибы',
  'Зелень и травы',
  'Мясо и птица',
  'Рыба и морепродукты',
  'Молочные продукты',
  'Яйца',
  'Крупы и макароны',
  'Бобовые',
  'Орехи и семена',
  'Хлеб и выпечка',
  'Специи и приправы',
  'Соусы',
  'Масла и жиры',
  'Сахар и сладости',
  'Напитки',
  'Прочее',
] as const;

const PANTRY_CANONICALS = new Set([
  'соль',
  'перец',
  'перец черный',
  'перец красный',
  'вода',
  'масло растительное',
  'растительное масло',
]);

/** Дополнительные синонимы, чтобы продукты из подсказок и частый ввод пользователя точно находили канонику. */
const EXTRA_ALIASES: Record<string, string[]> = {
  'Яйцо': ['яйца', 'яйцо куриное', 'яйца куриные'],
  'Помидор': ['помидоры', 'томат', 'томаты', 'помидор свежий'],
  'Помидоры': ['помидор', 'томат', 'томаты', 'помидор свежий'],
  'Курица': ['куриная грудка', 'куриное филе', 'куриное мясо', 'куриные бедра', 'куриные ножки'],
  'Сыр': ['сыр твёрдый', 'сыр твердый', 'твёрдый сыр', 'твердый сыр'],
  'Лук': ['лук репчатый', 'репчатый лук', 'луковица'],
  'Морковь': ['морковка', 'морковь свежая'],
  'Макароны': ['паста', 'спагетти', 'макаронные изделия', 'рожки', 'пенне'],
  'Грибы': ['шампиньоны', 'грибы свежие', 'лесные грибы'],
  'Болгарский перец': ['перец болгарский', 'сладкий перец', 'перец сладкий'],
  'Овсянка': ['овсяные хлопья', 'хлопья овсяные', 'геркулес'],
  'Овсяные хлопья': ['овсянка', 'овсяные хлопья', 'хлопья овсяные', 'геркулес'],
  'Рыба': ['рыбное филе', 'филе рыбы', 'белая рыба'],
  'Картофель': ['картошка', 'картофелина', 'картофель молодой'],
  'Растительное масло': ['масло растительное', 'подсолнечное масло', 'масло подсолнечное'],
  'Сливочное масло': ['масло сливочное'],
  'Фарш': ['мясной фарш', 'фарш мясной', 'фарш свино-говяжий'],
  'Капуста': ['капуста белокочанная', 'белокочанная капуста'],
  'Творог': ['творог зернёный', 'творог зерненый'],
  'Сметана': ['сметана 15%', 'сметана 20%'],
  'Хлеб': ['хлеб белый', 'хлеб чёрствый', 'хлеб черствый', 'батон'],
};

const ClustersSchema = z.object({
  groups: z
    .array(
      z.object({
        canonical: z.string().min(1).max(60),
        aliases: z.array(z.string().min(1).max(80)),
        category: z.string().min(1).max(60),
        pantry: z.boolean().optional(),
      }),
    )
    .min(1),
});
type Clusters = z.infer<typeof ClustersSchema>;

interface Cluster {
  canonical: string;
  aliases: string[];
  category: string;
  pantry: boolean;
}

const CLUSTER_SYSTEM_FIRST = `Ты — редактор словаря продуктов для кулинарного сервиса. Тебе дан JSON-массив названий ингредиентов из рецептов (в нижнем регистре; там есть синонимы и падежные формы). Сгруппируй их в канонические продукты.

Правила:
1. Объединяй синонимы и близкие формы одного продукта: "яйцо", "яйца", "яйцо куриное" → "Яйцо"; "помидор", "помидоры", "томат" → "Помидор"; "курица", "куриная грудка", "куриное филе" → "Курица"; "лук", "репчатый лук", "лук репчатый" → "Лук".
2. НЕ объединяй разные продукты: "сливочное масло" и "растительное масло" — разные; "лук" и "зелёный лук" — разные; "сыр" и "плавленый сыр" — разные; "молоко" и "сгущённое молоко" — разные; "перец" (приправа) и "болгарский перец" (овощ) — разные; "сок лимона" и "лимон" — разные.
3. canonical — название в именительном падеже, с заглавной буквы, в единственном числе (например: "Яйцо", "Помидор", "Картофель", "Курица", "Сыр", "Молоко", "Мука", "Сахар", "Соль").
4. aliases — все исходные названия из данного списка, вошедшие в группу (ровно так, как они даны в списке).
5. category — строго одно из: ${CATEGORY_ENUM.map((c) => `"${c}"`).join(', ')}.
6. pantry=true только для канонических "Соль", "Перец" (приправа), "Вода", "Растительное масло". Всё остальное pantry=false.
7. Каждое исходное название из списка должно попасть ровно в одну группу. Не теряй названия и не придумывай новых.
8. Ответ — строго один JSON-объект без markdown:
{"groups":[{"canonical":"Яйцо","aliases":["яйца","яйцо"],"category":"Яйца","pantry":false}]}`;

const CLUSTER_SYSTEM_SECOND = `Ты — редактор словаря продуктов. Тебе дан JSON-массив канонических названий продуктов, полученных при разборе разных частей каталога. Объедини дубликаты и близкие синонимы в единые канонические продукты.

Правила:
1. Объединяй только явные дубликаты/синонимы одного продукта: "Помидор" и "Томат" → "Помидор"; "Яйца" и "Яйцо" → "Яйцо"; "Куриная грудка" и "Курица" → "Курица"; "Масло растительное" и "Растительное масло" → "Растительное масло".
2. Не объединяй разные продукты: "Сливочное масло" ≠ "Растительное масло"; "Лук" ≠ "Зелёный лук"; "Сыр" ≠ "Плавленый сыр"; "Молоко" ≠ "Сгущённое молоко"; "Перец" (специя) ≠ "Болгарский перец".
3. canonical — итоговое название в именительном падеже, с заглавной буквы, единственное число.
4. aliases — все исходные названия из данного списка, вошедшие в группу (ровно как в списке).
5. category — строго одно из: ${CATEGORY_ENUM.map((c) => `"${c}"`).join(', ')}.
6. pantry=true только для "Соль", "Перец" (специя), "Вода", "Растительное масло".
7. Каждое исходное название должно попасть ровно в одну группу.
8. Ответ — строго один JSON-объект без Markdown:
{"groups":[{"canonical":"Помидор","aliases":["Помидор","Томат"],"category":"Овощи","pantry":false}]}`;

function batchCacheFile(pass: 'p1' | 'p2', system: string, names: string[]): string {
  const hash = createHash('sha1').update(system).update('\n').update(JSON.stringify(names)).digest('hex').slice(0, 16);
  return resolve(BATCH_CACHE_DIR, `${pass}-${hash}.json`);
}

function isPantryCanonical(key: string): boolean {
  if (key === 'соль' || key.startsWith('соль ')) return true;
  if (key === 'вода' || key.startsWith('вода ')) return true;
  if (key === 'перец' || key.startsWith('перец ') || key.startsWith('черный перец') || key.startsWith('чёрный перец')) {
    return !key.includes('болгарск') && !key.includes('сладк') && !key.includes('стручков');
  }
  return (
    key === 'растительное масло' ||
    key === 'масло растительное' ||
    key === 'подсолнечное масло' ||
    key === 'масло подсолнечное'
  );
}

function normalizeCategory(category: string): string {
  const trimmed = category.trim();
  const found = CATEGORY_ENUM.find((item) => item.toLowerCase() === trimmed.toLowerCase());
  return found ?? 'Прочее';
}

function capitalize(value: string): string {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value;
}

async function clusterBatch(
  pass: 'p1' | 'p2',
  system: string,
  names: string[],
  label: string,
): Promise<Cluster[]> {
  mkdirSync(BATCH_CACHE_DIR, { recursive: true });
  const cacheFile = batchCacheFile(pass, system, names);
  if (existsSync(cacheFile)) {
    try {
      return ClustersSchema.parse(JSON.parse(readFileSync(cacheFile, 'utf8'))).groups;
    } catch {
      // перезапросим
    }
  }

  const baseUser = `${JSON.stringify(names)}`;
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const user =
      attempt === 1
        ? baseUser
        : `${baseUser}\n\nПредыдущий ответ не прошёл проверку: ${lastError}. Верни заново только корректный JSON.`;
    const result = await callLlmJson({ system, user, temperature: 0.05, maxTokens: 8000, timeoutMs: 120_000 });
    const parsed = ClustersSchema.safeParse(result.data);
    if (!parsed.success) {
      lastError = parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      continue;
    }
    const groups = parsed.data.groups.map((group) => ({
      canonical: group.canonical.trim(),
      aliases: group.aliases.map((a) => a.trim()).filter(Boolean),
      category: normalizeCategory(group.category),
      pantry: Boolean(group.pantry),
    }));
    writeFileSync(cacheFile, JSON.stringify({ groups }, null, 2), 'utf8');
    console.log(`  ${label}: ${names.length} names → ${groups.length} groups`);
    return groups;
  }
  console.warn(`  ! ${label}: не удалось разобрать ответ (${lastError}); делаю одиночные группы`);
  return names.map((name) => ({
    canonical: capitalize(name),
    aliases: [name],
    category: 'Прочее',
    pantry: PANTRY_CANONICALS.has(name),
  }));
}

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

async function main(): Promise<void> {
  loadLocalEnv();
  if (!existsSync(EXTRACTED_DIR)) throw new Error('Нет .cache/catalog/extracted — сначала запустите extract.ts');
  const entries = readdirSync(EXTRACTED_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(resolve(EXTRACTED_DIR, file), 'utf8')) as ExtractionCacheEntry)
    .filter((entry) => entry.result.useful && entry.result.recipe);
  console.log(`dictionary: ${entries.length} extracted recipes`);

  // Собираем сырые названия ингредиентов и их частоты.
  const frequency = new Map<string, number>();
  for (const entry of entries) {
    for (const ingredient of entry.result.recipe!.ingredients) {
      const key = normalizeIngredientText(ingredient.name);
      if (!key) continue;
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
    }
  }
  // Отбрасываем слишком длинные/мусорные строки (> 60 символов или > 5 слов) — им не место в словаре.
  const rawNames = [...frequency.keys()]
    .filter((name) => name.length <= 60 && name.split(' ').length <= 6)
    .sort((a, b) => a.localeCompare(b, 'ru'));
  console.log(`dictionary: ${rawNames.length} unique raw ingredient names`);

  // Проход 1: сырые названия → промежуточные канонические группы.
  const rawToPrelim = new Map<string, string>(); // raw → preliminary canonical key
  const prelimCanonical = new Map<string, string>(); // key → display canonical
  const batches = chunk(rawNames, BATCH_SIZE);
  for (let i = 0; i < batches.length; i += 1) {
    const names = batches[i]!;
    const groups = await clusterBatch('p1', CLUSTER_SYSTEM_FIRST, names, `pass1 ${i + 1}/${batches.length}`);
    const namesSet = new Set(names);
    for (const group of groups) {
      const key = normalizeIngredientText(group.canonical);
      if (!key) continue;
      if (!prelimCanonical.has(key)) prelimCanonical.set(key, capitalize(group.canonical.trim()));
      for (const alias of group.aliases) {
        const normalized = normalizeIngredientText(alias);
        if (namesSet.has(normalized) && !rawToPrelim.has(normalized)) rawToPrelim.set(normalized, key);
      }
    }
    for (const name of names) {
      if (!rawToPrelim.has(name)) {
        const key = name;
        if (!prelimCanonical.has(key)) prelimCanonical.set(key, capitalize(name));
        rawToPrelim.set(name, key);
      }
    }
  }

  // Проход 2: объединяем промежуточные канонические названия между батчами.
  const prelimKeys = [...prelimCanonical.keys()].sort((a, b) => a.localeCompare(b, 'ru'));
  const prelimToFinal = new Map<string, string>();
  const finalCanonical = new Map<string, string>();
  const secondBatches = chunk(prelimKeys, 60);
  const secondResults: Array<{ keys: string[]; groups: Cluster[] }> = new Array(secondBatches.length);
  let nextSecondBatch = 0;
  async function secondPassWorker(): Promise<void> {
    for (;;) {
      const index = nextSecondBatch;
      nextSecondBatch += 1;
      if (index >= secondBatches.length) return;
      const keys = secondBatches[index]!;
      const displayNames = keys.map((key) => prelimCanonical.get(key)!);
      const groups = await clusterBatch(
        'p2',
        CLUSTER_SYSTEM_SECOND,
        displayNames,
        `pass2 ${index + 1}/${secondBatches.length}`,
      );
      secondResults[index] = { keys, groups };
    }
  }
  await Promise.all(Array.from({ length: 4 }, () => secondPassWorker()));
  for (let i = 0; i < secondResults.length; i += 1) {
    const { keys, groups } = secondResults[i]!;
    const displayToKey = new Map(keys.map((key) => [normalizeIngredientText(prelimCanonical.get(key)!), key]));
    for (const group of groups) {
      const finalKey = normalizeIngredientText(group.canonical);
      if (!finalKey) continue;
      if (!finalCanonical.has(finalKey)) finalCanonical.set(finalKey, capitalize(group.canonical.trim()));
      for (const alias of group.aliases) {
        const prelimKey = displayToKey.get(normalizeIngredientText(alias));
        if (prelimKey && !prelimToFinal.has(prelimKey)) prelimToFinal.set(prelimKey, finalKey);
      }
    }
    for (const key of keys) {
      if (!prelimToFinal.has(key)) {
        if (!finalCanonical.has(key)) finalCanonical.set(key, prelimCanonical.get(key)!);
        prelimToFinal.set(key, key);
      }
    }
  }

  // Собираем финальные группы: алиасы (сырые названия) + голоса за категорию/pantry.
  interface Accumulator {
    key: string;
    canonical: string;
    aliases: Set<string>;
    categories: Map<string, number>;
    pantryVotes: number;
    totalVotes: number;
  }
  const accumulators = new Map<string, Accumulator>();
  for (const [raw, prelimKey] of rawToPrelim) {
    const finalKey = prelimToFinal.get(prelimKey) ?? prelimKey;
    let acc = accumulators.get(finalKey);
    if (!acc) {
      acc = {
        key: finalKey,
        canonical: finalCanonical.get(finalKey) ?? prelimCanonical.get(prelimKey) ?? capitalize(raw),
        aliases: new Set(),
        categories: new Map(),
        pantryVotes: 0,
        totalVotes: 0,
      };
      accumulators.set(finalKey, acc);
    }
    acc.aliases.add(raw);
  }

  // Категории и pantry берём из первых групп (по батчам) — для этого ещё раз читаем кэш батчей.
  for (const entry of entries) {
    for (const ingredient of entry.result.recipe!.ingredients) {
      const raw = normalizeIngredientText(ingredient.name);
      if (raw.length > 60 || raw.split(' ').length > 6) continue;
      const prelimKey = rawToPrelim.get(raw);
      if (!prelimKey) continue;
      const finalKey = prelimToFinal.get(prelimKey) ?? prelimKey;
      const acc = accumulators.get(finalKey);
      if (!acc) continue;
      const isPantry = Boolean(ingredient.pantry) || PANTRY_CANONICALS.has(raw);
      acc.totalVotes += 1;
      if (isPantry) acc.pantryVotes += 1;
    }
  }
  // Категории: голосуем по группам первого прохода (файлы p1-*.json).
  for (const file of readdirSync(BATCH_CACHE_DIR)) {
    if (!file.startsWith('p1-') || !file.endsWith('.json')) continue;
    try {
      const parsed = ClustersSchema.parse(JSON.parse(readFileSync(resolve(BATCH_CACHE_DIR, file), 'utf8')));
      for (const group of parsed.groups) {
        const prelimKey = normalizeIngredientText(group.canonical);
        const finalKey = prelimToFinal.get(prelimKey) ?? prelimKey;
        const acc = accumulators.get(finalKey);
        if (!acc) continue;
        const cat = normalizeCategory(group.category);
        acc.categories.set(cat, (acc.categories.get(cat) ?? 0) + 1);
      }
    } catch {
      // ignore broken cache
    }
  }

  // Формируем записи словаря.
  const usedIds = new Set<string>();
  const entriesOut = [...accumulators.values()]
    .map((acc) => {
      let canonical = acc.canonical.trim();
      // Применяем ручные подсказки: и по каноническому имени, и по алиасам.
      const aliasSet = new Set(acc.aliases);
      for (const [hintCanonical, hints] of Object.entries(EXTRA_ALIASES)) {
        const hintKey = normalizeIngredientText(hintCanonical);
        if (acc.key === hintKey || aliasSet.has(hintKey) || hints.some((h) => aliasSet.has(normalizeIngredientText(h)))) {
          for (const hint of hints) aliasSet.add(normalizeIngredientText(hint));
          if (hintKey === acc.key) canonical = hintCanonical;
        }
      }
      const normalizedCanonical = normalizeIngredientText(canonical);
      aliasSet.delete(normalizedCanonical);
      let id = slugifyRu(canonical);
      let n = 2;
      while (usedIds.has(id)) {
        id = `${slugifyRu(canonical)}-${n}`;
        n += 1;
      }
      usedIds.add(id);
      const pantry = isPantryCanonical(normalizedCanonical);
      const category = [...acc.categories.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Прочее';
      return {
        id,
        name: canonical,
        aliases: [...aliasSet].sort((a, b) => a.localeCompare(b, 'ru')),
        pantry,
        category,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  // Проверяем, что все подсказки пользователю находятся в словаре.
  const lookup = new Set<string>();
  for (const e of entriesOut) {
    for (const key of [e.name, ...e.aliases]) lookup.add(normalizeIngredientText(key));
  }
  const unresolved = SUGGESTED_INGREDIENTS.filter((item) => !lookup.has(normalizeIngredientText(item)));
  console.log(`dictionary: ${entriesOut.length} canonical ingredients, pantry: ${entriesOut.filter((e) => e.pantry).map((e) => e.name).join(', ')}`);
  if (unresolved.length) {
    console.warn('! unresolved SUGGESTED_INGREDIENTS:', unresolved.join(', '));
  } else {
    console.log('all SUGGESTED_INGREDIENTS resolve in dictionary');
  }

  const dictionary = IngredientDictionarySchema.parse({
    version: new Date().toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    ingredients: entriesOut,
  });
  mkdirSync(CATALOG_DIR, { recursive: true });
  writeFileSync(resolve(CATALOG_DIR, 'ingredients.json'), `${JSON.stringify(dictionary, null, 2)}\n`, 'utf8');
  console.log(`saved ${resolve(CATALOG_DIR, 'ingredients.json')}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
