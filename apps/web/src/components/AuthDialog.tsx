import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AUTH_LIMITS, type User } from '@fridge-chef/contracts';
import { api, describeError } from '../api';
import { CloseIcon, SparklesIcon } from './Icons';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

interface AuthDialogProps {
  onClose: () => void;
  onAuthed: (user: User) => void;
  /** Принял ли пользователь сохранение cookie сессии. Без этого форма входа не показывается. */
  consentAccepted: boolean;
  onAcceptConsent: () => void;
}

const TITLES: Record<AuthMode, string> = {
  login: 'Вход в аккаунт',
  register: 'Создайте аккаунт',
  forgot: 'Восстановление пароля',
  reset: 'Новый пароль',
};

const SUBTITLES: Record<AuthMode, string> = {
  login: 'История, избранное, список покупок, диалоги с помощником и меню на неделю станут личными — их не увидят другие пользователи и гости.',
  register:
    'История, избранное, список покупок, диалоги с помощником и меню на неделю станут личными — их не увидят другие пользователи и гости.',
  forgot: 'Укажите email аккаунта — мы создадим одноразовый код на 15 минут. Наличие аккаунта не раскрывается.',
  reset: 'Введите код из письма и новый пароль. Все старые сессии закроются, вы сразу войдёте с новым паролем.',
};

export function AuthDialog({ onClose, onAuthed, consentAccepted, onAcceptConsent }: AuthDialogProps) {
  const [mode, setMode] = useState<AuthMode>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  const [demoCode, setDemoCode] = useState<string | null>(null);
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

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setInfo(null);
    setDemoCode(null);
  };

  const submitAuth = async (trimmedEmail: string) => {
    if (mode === 'register' && password.length < AUTH_LIMITS.passwordMinLength) {
      setError(`Пароль должен быть не короче ${AUTH_LIMITS.passwordMinLength} символов.`);
      return;
    }
    if (!password) {
      setError('Введите пароль.');
      return;
    }
    const response =
      mode === 'register'
        ? await api.register({ email: trimmedEmail, password, name: name.trim() })
        : await api.login({ email: trimmedEmail, password });
    onAuthed(response.user);
  };

  const submitForgot = async (trimmedEmail: string) => {
    const response = await api.forgotPassword({ email: trimmedEmail });
    setMode('reset');
    setPassword('');
    if (response.delivery === 'demo' && response.demoCode) {
      setDemoCode(response.demoCode);
      setCode(response.demoCode);
      setInfo(
        `Почта на сервере не настроена (демо-режим стенда): код — ${response.demoCode}. Он действует 15 минут и подставлен ниже.`,
      );
    } else if (response.delivery === 'email') {
      setDemoCode(null);
      setInfo('Если такой email зарегистрирован, мы отправили на него письмо с кодом. Проверьте почту.');
    } else {
      setDemoCode(null);
      setInfo('Почта на сервере не настроена: код записан в лог сервера.');
    }
  };

  const submitReset = async (trimmedEmail: string) => {
    if (!new RegExp(`^\\d{${AUTH_LIMITS.resetCodeLength}}$`).test(code.trim())) {
      setError(`Введите ${AUTH_LIMITS.resetCodeLength}-значный код из письма.`);
      return;
    }
    if (newPassword.length < AUTH_LIMITS.passwordMinLength) {
      setError(`Новый пароль должен быть не короче ${AUTH_LIMITS.passwordMinLength} символов.`);
      return;
    }
    const response = await api.resetPassword({ email: trimmedEmail, code: code.trim(), password: newPassword });
    onAuthed(response.user);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail.includes('@')) {
      setError('Укажите корректный email.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      if (mode === 'forgot') await submitForgot(trimmedEmail);
      else if (mode === 'reset') await submitReset(trimmedEmail);
      else await submitAuth(trimmedEmail);
    } catch (authError) {
      setError(describeError(authError));
    } finally {
      setBusy(false);
    }
  };

  const isResetFlow = mode === 'forgot' || mode === 'reset';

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
            <h2 id="auth-title">{TITLES[mode]}</h2>
            <p>{SUBTITLES[mode]}</p>
          </div>
        </div>

        {!consentAccepted ? (
          <div className="auth-consent">
            <p>
              Для входа и регистрации нужна одна обязательная HttpOnly-cookie <code>fc_session</code>: она хранит
              сессию аккаунта до 30 дней и недоступна скриптам страницы. Других cookie мы не ставим.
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
              Отказ от cookie не мешает пользоваться сервисом как гость — но история, избранное, список покупок
              и меню в гостевом режиме общие для всех.
            </p>
          </div>
        ) : (
          <>
            {isResetFlow ? (
              <button type="button" className="link-btn auth-back" onClick={() => switchMode('login')}>
                ← Вернуться ко входу
              </button>
            ) : (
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
            )}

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

              {(mode === 'login' || mode === 'register') && (
                <>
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
                  {mode === 'login' && (
                    <button type="button" className="link-btn auth-forgot" onClick={() => switchMode('forgot')}>
                      Забыли пароль?
                    </button>
                  )}
                </>
              )}

              {mode === 'reset' && (
                <>
                  {info && (
                    <div className={`auth-info${demoCode ? ' auth-info--demo' : ''}`} role="status">
                      {info}
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="auth-code">Код из письма</label>
                    <input
                      id="auth-code"
                      type="text"
                      inputMode="numeric"
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value.replace(/\D/g, '').slice(0, AUTH_LIMITS.resetCodeLength));
                        if (error) setError(null);
                      }}
                      maxLength={AUTH_LIMITS.resetCodeLength}
                      placeholder={'0'.repeat(AUTH_LIMITS.resetCodeLength)}
                      autoComplete="one-time-code"
                      disabled={busy}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="auth-new-password">Новый пароль</label>
                    <input
                      id="auth-new-password"
                      type="password"
                      value={newPassword}
                      onChange={(event) => {
                        setNewPassword(event.target.value);
                        if (error) setError(null);
                      }}
                      maxLength={AUTH_LIMITS.passwordMaxLength}
                      placeholder={`От ${AUTH_LIMITS.passwordMinLength} символов`}
                      autoComplete="new-password"
                      disabled={busy}
                    />
                  </div>
                </>
              )}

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
                ) : mode === 'login' ? (
                  'Войти'
                ) : mode === 'forgot' ? (
                  'Получить код'
                ) : (
                  'Сменить пароль и войти'
                )}
              </button>
            </form>

            <p className="auth-dialog__note">
              Пароль хранится только в виде scrypt-хеша, сессия — в HttpOnly-cookie на 30 дней. После сброса
              пароля все старые сессии закрываются.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
