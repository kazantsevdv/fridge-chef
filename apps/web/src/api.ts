import { ApiError, createApiClient } from '@fridge-chef/api-client';
import { COOKIE_CONSENT_HEADER } from '@fridge-chef/contracts';
import { readCookieConsent } from './lib/consent';

const baseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || '/api/v1';

export const api = createApiClient({
  baseUrl,
  client: 'web',
  timeoutMs: 15_000,
  generationTimeoutMs: 120_000,
  credentials: 'include',
  // Гостевую cookie fc_guest сервер выдаёт только после явного согласия на cookie.
  getHeaders: (): Record<string, string> =>
    readCookieConsent() === 'accepted' ? { [COOKIE_CONSENT_HEADER]: 'accepted' } : {},
});

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.requestId ? `${error.message} Код запроса: ${error.requestId}.` : error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Неизвестная ошибка';
}
