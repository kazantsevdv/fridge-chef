import { CheckIcon, CloseIcon } from './Icons';

export function CookieBanner({
  onAccept,
  onDecline,
}: {
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <aside className="cookie-banner" role="region" aria-label="Согласие на использование cookie">
      <div className="cookie-banner__text">
        <strong>Мы используем cookie</strong>
        <p>
          Только необходимые: HttpOnly-cookie <code>fc_session</code> хранит сессию входа в аккаунт (до 30 дней).
          Без неё аккаунт, личные история, избранное, список покупок и меню недоступны — сервис работает в
          гостевом режиме. Согласие хранится в этом браузере.
        </p>
      </div>
      <div className="cookie-banner__actions">
        <button type="button" className="btn btn--primary btn--small" onClick={onAccept}>
          <CheckIcon width={15} height={15} /> Принять
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={onDecline}>
          <CloseIcon width={14} height={14} /> Только гость
        </button>
      </div>
    </aside>
  );
}
