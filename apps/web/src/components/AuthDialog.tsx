import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AUTH_LIMITS, type User } from '@fridge-chef/contracts';
import { api, describeError } from '../api';
import { CloseIcon, SparklesIcon } from './Icons';

interface AuthDialogProps {
  onClose: () => void;
  onAuthed: (user: User) => void;
  /** Принял ли пользователь сохранение cookie сессии. Без этого форма входа не показывается. */
  consentAccepted: boolean;
  onAcceptConsent: () => void;
}

export function AuthDialog({ onClose, onAuthed, consentAccepted, onAcceptConsent }: AuthDialogProps) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (consentAccepted) emailRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, consentAccepted]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail.includes('@')) {
      setError('Укажите корректный email.');
      return;
    }
    if (mode === 'register' && password.length < AUTH_LIMITS.passwordMinLength) {
      setError(`Пароль должен быть не короче ${AUTH_LIMITS.passwordMinLength} символов.`);
      return;
    }
    if (!password) {
      setError('Введите пароль.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const response =
        mode === 'register'
          ? await api.register({ email: trimmedEmail, password, name: name.trim() })
          : await api.login({ email: trimmedEmail, password });
      onAuthed(response.user);
    } catch (authError) {
      setError(describeError(authError));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
  };

  return (
    <div
      className="auth-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="auth-dialog panel" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button type="button" className="auth-dialog__close" onClick={onClose} aria-label="Закрыть">
          <CloseIcon width={18} height={18} />
        </button>
        <div className="auth-dialog__head">
          <span className="query-card__icon">
            <SparklesIcon width={19} height={19} />
          </span>
          <div>
            <h2 id="auth-title">{mode === 'register' ? 'Создайте аккаунт' : 'Вход в аккаунт'}</h2>
            <p>
              История, избранное, список покупок, диалоги с помощником и меню на неделю станут личными —
              их не увидят другие пользователи и гости.
            </p>
          </div>
        </div>

        {!consentAccepted ? (
          <div className="auth-consent">
            <p>
              Для аккаунта и личного гостевого профиля нужны обязательные HttpOnly-cookie: <code>fc_session</code>{' '}
              (сессия входа, до 30 дней) и <code>fc_guest</code> (гостевой профиль этого браузера, до 180 дней).
              Они недоступны скриптам страницы; других cookie мы не ставим. Гостевые данные перенесутся в аккаунт
              при регистрации или входе.
            </p>
            <div className="auth-consent__actions">
              <button type="button" className="btn btn--primary" onClick={onAcceptConsent}>
                Разрешить cookie и продолжить
              </button>
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Только гостевой режим
              </button>
            </div>
            <p className="auth-dialog__note">
              Без cookie можно пользоваться сервисом только в общем гостевом режиме — история, избранное, список
              покупок и меню будут общими для всех, кто не вошёл.
            </p>
          </div>
        ) : (
          <>
            <div className="auth-switch" role="tablist" aria-label="Вход или регистрация">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`auth-switch__tab${mode === 'register' ? ' is-active' : ''}`}
                onClick={() => switchMode('register')}
              >
                Регистрация
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`auth-switch__tab${mode === 'login' ? ' is-active' : ''}`}
                onClick={() => switchMode('login')}
              >
                Вход
              </button>
            </div>

            <form className="auth-form" onSubmit={submit} noValidate>
              {mode === 'register' && (
                <div className="field">
                  <label htmlFor="auth-name">
                    Имя <span className="optional">необязательно</span>
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value.slice(0, AUTH_LIMITS.nameMaxLength))}
                    maxLength={AUTH_LIMITS.nameMaxLength}
                    placeholder="Как к вам обращаться"
                    autoComplete="name"
                    disabled={busy}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="auth-email">Email</label>
                <input
                  ref={emailRef}
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) setError(null);
                  }}
                  maxLength={AUTH_LIMITS.emailMaxLength}
                  placeholder="you@example.com"
                  autoComplete="email"
                  disabled={busy}
                />
              </div>
              <div className="field">
                <label htmlFor="auth-password">Пароль</label>
                <input
                  id="auth-password"
                  type="password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  maxLength={AUTH_LIMITS.passwordMaxLength}
                  placeholder={mode === 'register' ? `От ${AUTH_LIMITS.passwordMinLength} символов` : 'Ваш пароль'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  disabled={busy}
                />
              </div>

              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}

              <button type="submit" className="btn btn--primary btn--submit" disabled={busy}>
                {busy ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Подождите…
                  </>
                ) : mode === 'register' ? (
                  'Зарегистрироваться'
                ) : (
                  'Войти'
                )}
              </button>
            </form>

            <p className="auth-dialog__note">
              Пароль хранится только в виде scrypt-хеша, сессия — в HttpOnly-cookie на 30 дней. В гостевом режиме
              данные хранятся в этом браузере (cookie fc_guest) и переносятся в аккаунт при входе.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
