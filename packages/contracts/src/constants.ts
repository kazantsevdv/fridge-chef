export const APP_NAME = 'fridge-chef';
export const APP_TITLE = 'Из холодильника';
export const API_PREFIX = '/api/v1';

export const SOURCE_LICENSE = 'CC BY-SA 4.0';
export const SOURCE_NAME = 'Викиучебник';

export const PANTRY_ASSUMPTION_TEXT =
  'Считаем, что соль, перец, вода и растительное масло у вас есть.';

export const LIMITS = {
  ingredientsMin: 1,
  ingredientsMax: 15,
  ingredientMaxLength: 40,
  noteMaxLength: 200,
  queryMinLength: 3,
  queryMaxLength: 500,
  servingsMin: 1,
  servingsMax: 8,
  timeMinMinutes: 10,
  timeMaxMinutes: 180,
  excludeIdsMax: 30,
  historyLimitDefault: 20,
  historyLimitMax: 50,
} as const;

export const TIME_OPTIONS = [15, 30, 45, 60] as const;

export const SUGGESTED_INGREDIENTS = [
  'яйца',
  'картофель',
  'курица',
  'помидоры',
  'сыр',
  'лук',
  'морковь',
  'рис',
  'макароны',
  'кабачок',
  'грибы',
  'молоко',
  'творог',
  'хлеб',
  'капуста',
  'фарш',
  'болгарский перец',
  'баклажан',
  'чеснок',
  'сметана',
  'сливочное масло',
  'лимон',
  'банан',
  'овсянка',
  'мука',
  'сахар',
  'яблоко',
  'рыба',
] as const;

export const CLIENT_HEADER = 'x-client';
export const REQUEST_ID_HEADER = 'x-request-id';
