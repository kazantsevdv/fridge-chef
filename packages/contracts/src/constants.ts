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
/** Заголовок с явным согласием на cookie: только при нём веб получает гостевую cookie fc_guest. */
export const COOKIE_CONSENT_HEADER = 'x-cookie-consent';
/** Токен гостевого профиля устройства для Android/API (аналог cookie fc_guest для браузера). */
export const GUEST_TOKEN_HEADER = 'x-guest-token';

/** Аккаунты: регистрация, вход, сессии. */
export const AUTH_LIMITS = {
  passwordMinLength: 8,
  passwordMaxLength: 100,
  nameMaxLength: 60,
  emailMaxLength: 254,
  sessionTtlDays: 30,
  /** Сколько единиц лимита списывает попытка входа/регистрации. */
  rateLimitMax: 30,
  rateLimitWindowMs: 10 * 60_000,
} as const;

/** Меню на несколько дней: детерминированный подбор без LLM. */
export const MENU_LIMITS = {
  daysMin: 1,
  daysMax: 7,
  daysDefault: 5,
  ingredientsMax: LIMITS.ingredientsMax,
  ingredientMaxLength: LIMITS.ingredientMaxLength,
  noteMaxLength: LIMITS.noteMaxLength,
  excludeIdsMax: LIMITS.excludeIdsMax,
  timeMinMinutes: LIMITS.timeMinMinutes,
  timeMaxMinutes: LIMITS.timeMaxMinutes,
  servingsMin: LIMITS.servingsMin,
  servingsMax: LIMITS.servingsMax,
  historyLimitDefault: 10,
  historyLimitMax: 20,
} as const;

/** Параметры встроенного AI-помощника (агент с инструментами). */
export const ASSISTANT_LIMITS = {
  messageMinLength: 2,
  messageMaxLength: 1000,
  /** Максимум обращений к LLM на один запрос пользователя (защита от зацикливания). */
  maxSteps: 6,
  /** Сколько живёт запрос на подтверждение изменения данных, мс. */
  confirmationTtlMs: 15 * 60_000,
  /** Сколько единиц AI-лимита списывает одно сообщение помощнику. */
  rateWeight: 3,
  /** Сколько последних сообщений диалога отправляем модели. */
  historyMessagesMax: 40,
} as const;
