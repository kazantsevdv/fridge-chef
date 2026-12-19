import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ASSISTANT_LIMITS,
  type AssistantMessage,
  type AssistantToolTrace,
  type Favorite,
  type PendingAction,
  type ShoppingItem,
  type User,
} from '@fridge-chef/contracts';
import { api, describeError } from '../api';
import { BasketIcon, BookIcon, CheckIcon, CloseIcon, RefreshIcon, SparklesIcon } from './Icons';

function storageKey(user: User | null): string {
  return `fridge-chef.assistant.conversationId${user ? `:${user.id}` : ''}`;
}

const QUICK_PROMPTS = [
  'Найди рецепт сырников до 30 минут и сохрани первый в избранное',
  'Сколько в каталоге супов с курицей?',
  'Добавь в список покупок молоко 1 л и яйца 10 шт.',
  'Отметь молоко купленным',
  'Добавь продукты в список покупок',
  'Открой рецепт с id wb-nope-404 и скажи, сколько в нём калорий',
];

const TOOL_LABELS: Record<string, string> = {
  search_recipes: 'Поиск рецептов',
  filter_recipes: 'Фильтр каталога',
  count_recipes: 'Подсчёт рецептов',
  get_recipe: 'Рецепт по id',
  list_favorites: 'Избранное',
  get_shopping_list: 'Список покупок',
  save_favorite: 'Сохранить в избранное',
  add_to_shopping_list: 'Добавить в список покупок',
  update_shopping_item: 'Изменить список покупок',
  ask_clarification: 'Уточняющий вопрос',
};

const TRACE_STATUS_LABELS: Record<AssistantToolTrace['status'], string> = {
  ok: 'выполнено',
  error: 'ошибка',
  awaiting_confirmation: 'ждёт подтверждения',
  cancelled: 'отменено',
};

function readStoredConversation(user: User | null): string | null {
  try {
    return window.localStorage.getItem(storageKey(user));
  } catch {
    return null;
  }
}

function formatArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return '{}';
  const text = JSON.stringify(args);
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

function localMessageId(prefix: string): string {
  return `local_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function ConfirmationCard({
  action,
  busy,
  onDecide,
}: {
  action: PendingAction;
  busy: boolean;
  onDecide: (action: PendingAction, approve: boolean) => void;
}) {
  const statusText: Record<PendingAction['status'], string> = {
    pending: 'Ждёт вашего решения',
    confirmed: 'Подтверждено — изменение выполнено',
    cancelled: 'Отменено — данные не изменены',
    failed: 'Не выполнено — действие вернуло ошибку',
  };
  return (
    <div className={`confirm-card confirm-card--${action.status}`}>
      <div className="confirm-card__eyebrow">
        {action.status === 'pending' ? 'Требуется подтверждение' : statusText[action.status]}
      </div>
      <div className="confirm-card__title">{action.title}</div>
      <p className="confirm-card__summary">{action.summary}</p>
      {action.details.length > 0 && (
        <ul className="confirm-card__details">
          {action.details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {action.status === 'pending' ? (
        <div className="confirm-card__actions">
          <button
            type="button"
            className="btn btn--primary btn--small"
            disabled={busy}
            onClick={() => onDecide(action, true)}
          >
            {busy ? <span className="spinner" aria-hidden="true" /> : <CheckIcon width={15} height={15} />}
            Подтвердить
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            disabled={busy}
            onClick={() => onDecide(action, false)}
          >
            <CloseIcon width={14} height={14} /> Отменить
          </button>
        </div>
      ) : (
        <div className="confirm-card__resolved">{statusText[action.status]}</div>
      )}
    </div>
  );
}

function ToolTraceList({ calls }: { calls: AssistantToolTrace[] }) {
  if (calls.length === 0) return null;
  return (
    <ul className="tool-traces" aria-label="Вызовы инструментов">
      {calls.map((call) => (
        <li key={call.id} className={`tool-trace tool-trace--${call.status}`}>
          <div className="tool-trace__head">
            <span className="tool-trace__label">{TOOL_LABELS[call.name] ?? call.name}</span>
            <code className="tool-trace__name">{call.name}</code>
            <span className="tool-trace__status">{TRACE_STATUS_LABELS[call.status]}</span>
          </div>
          <code className="tool-trace__args">{formatArgs(call.args)}</code>
          <p className="tool-trace__summary">{call.summary}</p>
        </li>
      ))}
    </ul>
  );
}

export function AssistantPanel({ user }: { user: User | null }) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(() => readStoredConversation(user));
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [favoritesTotal, setFavoritesTotal] = useState(0);
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);
  const [shoppingOpenCount, setShoppingOpenCount] = useState(0);
  const [sideLoading, setSideLoading] = useState(false);
  const [favoriteBusyId, setFavoriteBusyId] = useState<string | null>(null);
  const [favoritesClearing, setFavoritesClearing] = useState(false);
  const [shoppingBusyId, setShoppingBusyId] = useState<string | null>(null);
  const [shoppingClearing, setShoppingClearing] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const busy = sending || confirmingId !== null;

  const refreshSidebar = useCallback(async () => {
    setSideLoading(true);
    try {
      const [favoritesResult, shoppingResult] = await Promise.allSettled([
        api.listFavorites(),
        api.getShoppingList(),
      ]);
      if (favoritesResult.status === 'fulfilled') {
        setFavorites(favoritesResult.value.items);
        setFavoritesTotal(favoritesResult.value.total);
      }
      if (shoppingResult.status === 'fulfilled') {
        setShoppingItems(shoppingResult.value.items);
        setShoppingOpenCount(shoppingResult.value.openCount);
      }
    } finally {
      setSideLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSidebar();
  }, [refreshSidebar]);

  const userId = user?.id ?? null;
  useEffect(() => {
    const stored = readStoredConversation(user);
    if (!stored) return;
    let cancelled = false;
    setLoadingConversation(true);
    api
      .getAssistantConversation(stored)
      .then((response) => {
        if (cancelled) return;
        setMessages(response.messages);
      })
      .catch(() => {
        if (cancelled) return;
        try {
          window.localStorage.removeItem(storageKey(user));
        } catch {
          // localStorage может быть недоступен — просто начинаем новый диалог.
        }
        setConversationId(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingConversation(false);
      });
    return () => {
      cancelled = true;
    };
    // Диалог перечитывается при смене пользователя (компонент также перемонтируется по key).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, sending]);

  const persistConversation = (id: string | null) => {
    setConversationId(id);
    try {
      if (id) window.localStorage.setItem(storageKey(user), id);
      else window.localStorage.removeItem(storageKey(user));
    } catch {
      // Без localStorage диалог просто не восстановится после перезагрузки.
    }
  };

  const startNewConversation = () => {
    if (busy) return;
    persistConversation(null);
    setMessages([]);
    setError(null);
  };

  const sendMessage = async (raw: string) => {
    const text = raw.trim();
    if (busy) return;
    if (text.length < ASSISTANT_LIMITS.messageMinLength) {
      setError('Напишите сообщение чуть подробнее.');
      return;
    }
    setError(null);
    const userMessage: AssistantMessage = {
      id: localMessageId('user'),
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      client: 'web',
      toolCalls: [],
      confirmation: null,
    };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setSending(true);
    try {
      const response = await api.chatWithAssistant({
        message: text,
        ...(conversationId ? { conversationId } : {}),
      });
      if (response.conversationId !== conversationId) persistConversation(response.conversationId);
      const assistantMessage: AssistantMessage = {
        id: localMessageId('assistant'),
        role: 'assistant',
        content: response.reply,
        createdAt: new Date().toISOString(),
        client: response.client,
        toolCalls: response.toolCalls,
        confirmation: response.pendingConfirmation,
      };
      setMessages((prev) => [...prev, assistantMessage]);
      void refreshSidebar();
    } catch (sendError) {
      setError(describeError(sendError));
    } finally {
      setSending(false);
    }
  };

  const decide = async (action: PendingAction, approve: boolean) => {
    if (confirmingId) return;
    setError(null);
    setConfirmingId(action.id);
    try {
      const response = await api.confirmAssistantAction({ confirmationId: action.id, approve });
      const resultStatus = response.toolCalls[0]?.status;
      const nextStatus: PendingAction['status'] = !approve
        ? 'cancelled'
        : resultStatus === 'ok'
          ? 'confirmed'
          : 'failed';
      const resolvedAt = new Date().toISOString();
      setMessages((prev) => {
        const updated = prev.map((message) =>
          message.confirmation?.id === action.id
            ? { ...message, confirmation: { ...message.confirmation, status: nextStatus, resolvedAt } }
            : message,
        );
        const assistantMessage: AssistantMessage = {
          id: localMessageId('confirm'),
          role: 'assistant',
          content: response.reply,
          createdAt: resolvedAt,
          client: response.client,
          toolCalls: response.toolCalls,
          confirmation: null,
        };
        return [...updated, assistantMessage];
      });
      await refreshSidebar();
    } catch (confirmError) {
      setError(describeError(confirmError));
    } finally {
      setConfirmingId(null);
    }
  };

  const removeFavorite = async (recipeId: string) => {
    if (favoriteBusyId || favoritesClearing) return;
    setError(null);
    setFavoriteBusyId(recipeId);
    try {
      const response = await api.removeFavorite(recipeId);
      setFavorites(response.items);
      setFavoritesTotal(response.total);
    } catch (removeError) {
      setError(describeError(removeError));
    } finally {
      setFavoriteBusyId(null);
    }
  };

  const clearFavorites = async () => {
    if (favoritesClearing || favoriteBusyId) return;
    setError(null);
    setFavoritesClearing(true);
    try {
      const response = await api.clearFavorites();
      setFavorites(response.items);
      setFavoritesTotal(response.total);
    } catch (clearError) {
      setError(describeError(clearError));
    } finally {
      setFavoritesClearing(false);
    }
  };

  const toggleShoppingItem = async (item: ShoppingItem) => {
    if (shoppingBusyId || shoppingClearing) return;
    setError(null);
    setShoppingBusyId(item.id);
    try {
      const response = await api.setShoppingItemDone(item.id, { done: !item.done });
      setShoppingItems(response.items);
      setShoppingOpenCount(response.openCount);
    } catch (toggleError) {
      setError(describeError(toggleError));
    } finally {
      setShoppingBusyId(null);
    }
  };

  const removeShoppingItem = async (itemId: string) => {
    if (shoppingBusyId || shoppingClearing) return;
    setError(null);
    setShoppingBusyId(itemId);
    try {
      const response = await api.removeShoppingItem(itemId);
      setShoppingItems(response.items);
      setShoppingOpenCount(response.openCount);
    } catch (removeError) {
      setError(describeError(removeError));
    } finally {
      setShoppingBusyId(null);
    }
  };

  const clearShoppingList = async () => {
    if (shoppingClearing || shoppingBusyId) return;
    setError(null);
    setShoppingClearing(true);
    try {
      const response = await api.clearShoppingList();
      setShoppingItems(response.items);
      setShoppingOpenCount(response.openCount);
    } catch (clearError) {
      setError(describeError(clearError));
    } finally {
      setShoppingClearing(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="assistant-layout">
      <section className="panel assistant-chat" aria-label="AI-помощник">
        <div className="assistant-chat__head">
          <div className="assistant-chat__title">
            <span className="query-card__icon">
              <SparklesIcon width={19} height={19} />
            </span>
            <div>
              <h2>AI-помощник</h2>
              <p>
                Знает каталог (RAG), сам вызывает операции сервиса и спрашивает подтверждение перед изменениями.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={startNewConversation}
            disabled={busy || (messages.length === 0 && !conversationId)}
          >
            Новый диалог
          </button>
        </div>

        {!user && (
          <p className="guest-hint">
            Гостевой режим: диалоги, избранное и список покупок хранятся только в этом браузере. Войдите, чтобы
            открыть их на других устройствах и сохранить в аккаунте.
          </p>
        )}

        <div className="assistant-quick" aria-label="Примеры запросов">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="suggestion-chip assistant-quick__chip"
              onClick={() => void sendMessage(prompt)}
              disabled={busy}
            >
              {prompt}
            </button>
          ))}
        </div>

        <div className="assistant-messages" ref={listRef} aria-live="polite">
          {messages.length === 0 && !loadingConversation ? (
            <div className="assistant-empty">
              <strong>Спросите что угодно о рецептах, избранном и списке покупок.</strong>
              <p>
                Например: «Найди рецепт сырников до 30 минут и сохрани первый в избранное» — помощник сначала
                найдёт рецепт инструментом, затем предложит сохранить его и попросит подтверждение. Изменения
                в избранном и списке покупок происходят только после нажатия «Подтвердить».
              </p>
            </div>
          ) : null}

          {loadingConversation ? (
            <div className="assistant-loading">
              <span className="spinner spinner--dark" aria-hidden="true" /> Загружаем диалог…
            </div>
          ) : null}

          {messages.map((message) => (
            <article
              key={message.id}
              className={`assistant-message assistant-message--${message.role}`}
            >
              {message.role === 'assistant' && (
                <div className="assistant-message__avatar" aria-hidden="true">
                  <SparklesIcon width={15} height={15} />
                </div>
              )}
              <div className="assistant-message__body">
                <div className="assistant-message__bubble">{message.content}</div>
                {message.role === 'assistant' && <ToolTraceList calls={message.toolCalls} />}
                {message.confirmation && (
                  <ConfirmationCard
                    action={message.confirmation}
                    busy={confirmingId === message.confirmation.id}
                    onDecide={(action, approve) => void decide(action, approve)}
                  />
                )}
              </div>
            </article>
          ))}

          {sending && (
            <article className="assistant-message assistant-message--assistant">
              <div className="assistant-message__avatar" aria-hidden="true">
                <SparklesIcon width={15} height={15} />
              </div>
              <div className="assistant-message__body">
                <div className="assistant-message__bubble assistant-message__bubble--typing">
                  <span className="spinner spinner--dark" aria-hidden="true" /> Думаю, какие инструменты вызвать…
                </div>
              </div>
            </article>
          )}
        </div>

        {error && (
          <div className="alert assistant-alert" role="alert">
            <div>
              <strong>Не получилось.</strong> {error}
            </div>
            <button
              type="button"
              className="alert__close"
              onClick={() => setError(null)}
              aria-label="Закрыть сообщение"
            >
              <CloseIcon width={16} height={16} />
            </button>
          </div>
        )}

        <form className="assistant-input" onSubmit={handleSubmit}>
          <label htmlFor="assistant-input" className="sr-only">
            Сообщение помощнику
          </label>
          <input
            id="assistant-input"
            type="text"
            value={input}
            onChange={(event) => {
              setInput(event.target.value.slice(0, ASSISTANT_LIMITS.messageMaxLength));
              if (error) setError(null);
            }}
            maxLength={ASSISTANT_LIMITS.messageMaxLength}
            placeholder="Например: найди рецепт из курицы и картофеля и добавь продукты в список покупок"
            autoComplete="off"
            enterKeyHint="send"
            disabled={sending}
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy || input.trim().length < ASSISTANT_LIMITS.messageMinLength}
          >
            {sending ? <span className="spinner" aria-hidden="true" /> : <SparklesIcon width={17} height={17} />}
            Отправить
          </button>
        </form>
        <p className="assistant-hint">
          Модель сама выбирает инструменты и аргументы. Изменяющие операции выполняются только после вашего
          подтверждения; при ошибке инструмента помощник честно сообщает о проблеме.
        </p>
      </section>

      <aside
        className="assistant-side"
        aria-label={user ? 'Личные данные аккаунта' : 'Данные гостевого режима этого браузера'}
      >
        <section className="panel assistant-side__card">
          <div className="assistant-side__head">
            <h3>
              <BookIcon width={16} height={16} /> Избранное
              <span className="assistant-side__count">{favoritesTotal}</span>
            </h3>
            <div className="assistant-side__actions">
              {favorites.length > 0 && (
                <button
                  type="button"
                  className="assistant-side__clear"
                  onClick={() => void clearFavorites()}
                  disabled={favoritesClearing || favoriteBusyId !== null}
                >
                  {favoritesClearing ? 'Очищаем…' : 'Очистить всё'}
                </button>
              )}
              <button
                type="button"
                className="btn btn--icon btn--tiny"
                onClick={() => void refreshSidebar()}
                disabled={sideLoading}
                aria-label="Обновить избранное и список покупок"
              >
                <RefreshIcon width={15} height={15} className={sideLoading ? 'spin' : ''} />
              </button>
            </div>
          </div>
          {favorites.length === 0 ? (
            <p className="assistant-side__empty">Пока пусто — попросите помощника сохранить рецепт.</p>
          ) : (
            <ul className="assistant-side__list">
              {favorites.map((item) => (
                <li key={item.recipeId} className="assistant-side__item">
                  <div className="assistant-side__item-main">
                    <span className="assistant-side__name">{item.title}</span>
                    <span className="assistant-side__meta">
                      {item.timeMinutes} мин{item.category ? ` · ${item.category}` : ''} · {item.recipeId}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="assistant-side__remove"
                    onClick={() => void removeFavorite(item.recipeId)}
                    disabled={favoritesClearing || favoriteBusyId === item.recipeId}
                    aria-label={`Удалить «${item.title}» из избранного`}
                    title="Удалить из избранного"
                  >
                    {favoriteBusyId === item.recipeId ? (
                      <span className="spinner spinner--dark" aria-hidden="true" />
                    ) : (
                      <CloseIcon width={14} height={14} />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel assistant-side__card">
          <div className="assistant-side__head">
            <h3>
              <BasketIcon width={16} height={16} /> Список покупок
              <span className="assistant-side__count">
                {shoppingOpenCount > 0 ? `${shoppingOpenCount} купить` : 'всё куплено'}
              </span>
            </h3>
            <div className="assistant-side__actions">
              {shoppingItems.length > 0 && (
                <button
                  type="button"
                  className="assistant-side__clear"
                  onClick={() => void clearShoppingList()}
                  disabled={shoppingClearing || shoppingBusyId !== null}
                >
                  {shoppingClearing ? 'Очищаем…' : 'Очистить список'}
                </button>
              )}
            </div>
          </div>
          {shoppingItems.length === 0 ? (
            <p className="assistant-side__empty">Список пуст — добавьте продукты из меню или попросите помощника.</p>
          ) : (
            <ul className="assistant-side__list">
              {shoppingItems.map((item) => (
                <li key={item.id} className={`shopping-item${item.done ? ' is-done' : ''}`}>
                  <button
                    type="button"
                    className="shopping-item__check"
                    onClick={() => void toggleShoppingItem(item)}
                    disabled={shoppingClearing || shoppingBusyId === item.id}
                    aria-label={
                      item.done ? `Вернуть «${item.name}» в список покупок` : `Отметить «${item.name}» купленным`
                    }
                    aria-pressed={item.done}
                    title={item.done ? 'Вернуть в список' : 'Отметить купленным'}
                  >
                    {shoppingBusyId === item.id ? (
                      <span className="spinner spinner--dark" aria-hidden="true" />
                    ) : item.done ? (
                      <CheckIcon width={13} height={13} />
                    ) : null}
                  </button>
                  <span className="shopping-item__name">{item.name}</span>
                  {item.amount && <span className="shopping-item__amount">{item.amount}</span>}
                  <button
                    type="button"
                    className="shopping-item__remove"
                    onClick={() => void removeShoppingItem(item.id)}
                    disabled={shoppingClearing || shoppingBusyId === item.id}
                    aria-label={`Удалить «${item.name}» из списка покупок`}
                    title="Удалить из списка"
                  >
                    <CloseIcon width={13} height={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="assistant-side__note">
            {user
              ? 'Личные для вашего аккаунта. Отмечайте купленное и удаляйте лишнее здесь или через помощника (с подтверждением).'
              : 'Гостевые — только в этом браузере. Отмечайте купленное и удаляйте лишнее здесь или через помощника (с подтверждением).'}
          </p>
        </section>
      </aside>
    </div>
  );
}
