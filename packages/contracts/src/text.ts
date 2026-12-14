/**
 * Нормализация названий продуктов. Используется и API, и сборщиком каталога,
 * чтобы одинаково понимать «Яйца», «яйцо» и «яйцо куриное».
 */
export function normalizeIngredientText(value: string): string {
  return value
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[«»"'`]/g, '')
    .replace(/[.,;:!?()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RU_ENDINGS = [
  'иями',
  'ями',
  'ами',
  'ов',
  'ев',
  'ей',
  'ой',
  'ый',
  'ий',
  'ая',
  'яя',
  'ое',
  'ее',
  'ые',
  'ие',
  'ую',
  'юю',
  'ах',
  'ях',
  'ам',
  'ям',
  'ом',
  'ем',
  'у',
  'ю',
  'ы',
  'и',
  'а',
  'я',
  'о',
  'е',
  'ь',
];

/** Грубый стеммер для запасного поиска по словарю («курицу» → «куриц»). */
export function stemRu(normalized: string): string {
  const word = normalized.trim();
  if (word.length <= 4) return word;
  for (const ending of RU_ENDINGS) {
    if (word.endsWith(ending) && word.length - ending.length >= 4) {
      return word.slice(0, word.length - ending.length);
    }
  }
  return word;
}

/** Транслитерация в ASCII-слаг для стабильных id ингредиентов. */
export function slugifyRu(value: string): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
    ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e',
    ю: 'yu', я: 'ya',
  };
  const slug = normalizeIngredientText(value)
    .split('')
    .map((ch) => map[ch] ?? (/[a-z0-9]/.test(ch) ? ch : '-'))
    .join('')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'ingredient';
}
