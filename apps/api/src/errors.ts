import type { ZodError } from 'zod';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers?: Record<string, string>;

  constructor(status: number, code: string, message: string, headers?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function humanizeValidation(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Некорректный запрос';
  const path = issue.path.join('.');
  const messages: Record<string, string> = {
    ingredients: `Поле ingredients: нужно от 1 до 15 продуктов, каждый до 40 символов`,
    timeMinutes: 'Поле timeMinutes: целое число минут от 10 до 180',
    servings: 'Поле servings: целое число порций от 1 до 8',
    note: 'Поле note: текст до 200 символов',
    excludeCatalogIds: 'Поле excludeCatalogIds: до 30 идентификаторов рецептов',
    email: 'Поле email: укажите корректный адрес почты (до 254 символов)',
    password: 'Поле password: пароль от 8 до 100 символов',
    name: 'Поле name: имя до 60 символов',
    days: 'Поле days: целое число дней от 1 до 7',
  };
  if (path && messages[path]) return messages[path]!;
  return `Некорректное поле ${path || 'запроса'}: ${issue.message}`;
}
