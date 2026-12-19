export type CookieConsent = 'accepted' | 'declined';

const CONSENT_KEY = 'fridge-chef.cookie-consent';

/** Выбор пользователя хранится в localStorage, а не в cookie: до согласия cookie не используются. */
export function readCookieConsent(): CookieConsent | null {
  try {
    const value = window.localStorage.getItem(CONSENT_KEY);
    return value === 'accepted' || value === 'declined' ? value : null;
  } catch {
    return null;
  }
}

export function saveCookieConsent(value: CookieConsent): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, value);
  } catch {
    // Если localStorage недоступен, согласие действует до перезагрузки страницы.
  }
}
