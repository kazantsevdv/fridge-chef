import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  LIMITS,
  PANTRY_ASSUMPTION_TEXT,
  SUGGESTED_INGREDIENTS,
  TIME_OPTIONS,
  type GenerateRecipeRequestInput,
  type HealthResponse,
  type MetaResponse,
  type Recipe,
  type User,
} from '@fridge-chef/contracts';
import { api, describeError } from './api';
import {
  ArrowRightIcon,
  BasketIcon,
  BookIcon,
  CalendarIcon,
  ChefHatIcon,
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  UserIcon,
} from './components/Icons';
import { AssistantPanel } from './components/AssistantPanel';
import { AuthDialog } from './components/AuthDialog';
import { CookieBanner } from './components/CookieBanner';
import { MenuPanel } from './components/MenuPanel';
import { RecipeEmpty, RecipeLoading, RecipeView, SourceBadgeMini } from './components/RecipeCard';
import { readCookieConsent, saveCookieConsent, type CookieConsent } from './lib/consent';
import { clientLabel, formatDateTime, plural } from './lib/format';

type BaseRequest = Omit<GenerateRecipeRequestInput, 'excludeCatalogIds'>;

const FALLBACK_LIMITS = {
  ingredientsMin: LIMITS.ingredientsMin,
  ingredientsMax: LIMITS.ingredientsMax,
  ingredientMaxLength: LIMITS.ingredientMaxLength,
  noteMaxLength: LIMITS.noteMaxLength,
  queryMinLength: LIMITS.queryMinLength,
  queryMaxLength: LIMITS.queryMaxLength,
  servingsMin: LIMITS.servingsMin,
  servingsMax: LIMITS.servingsMax,
};

function fallbackMeta(): MetaResponse {
  return {
    appName: 'fridge-chef',
    version: 'dev',
    catalogSize: 0,
    catalogVersion: 'dev',
    limits: {
      ...FALLBACK_LIMITS,
      timeMinMinutes: LIMITS.timeMinMinutes,
      timeMaxMinutes: LIMITS.timeMaxMinutes,
    },
    timeOptions: [...TIME_OPTIONS],
    suggestedIngredients: [...SUGGESTED_INGREDIENTS],
    pantryAssumption: PANTRY_ASSUMPTION_TEXT,
  };
}

export default function App() {
  const [mode, setMode] = useState<'chef' | 'menu' | 'assistant'>('chef');
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [cookieConsent, setCookieConsent] = useState<CookieConsent | null>(() => readCookieConsent());
  // После принятия cookie сервер выдаёт гостевую cookie fc_guest — перечитываем данные уже под новым профилем.
  const [guestEpoch, setGuestEpoch] = useState(0);

  const [ingredients, setIngredients] = useState<string[]>([]);
  const [ingredientInput, setIngredientInput] = useState('');
  const [timeMinutes, setTimeMinutes] = useState<number>(30);
  const [servings, setServings] = useState(2);
  const [note, setNote] = useState('');
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);

  const [query, setQuery] = useState('');
  const [queryError, setQueryError] = useState<string | null>(null);
  const [loadingMode, setLoadingMode] = useState<'manual' | 'query' | null>(null);
  const loading = loadingMode !== null;

  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [resultOrigin, setResultOrigin] = useState<'live' | 'history'>('live');
  const [variantLoading, setVariantLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState<BaseRequest | null>(null);
  const [excludeIds, setExcludeIds] = useState<string[]>([]);

  const [history, setHistory] = useState<Recipe[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);

  const resultRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const effectiveMeta = meta ?? fallbackMeta();
  const limits = effectiveMeta.limits;
  const catalogSize = Math.max(effectiveMeta.catalogSize, health?.catalogSize ?? 0);

  const refreshHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const response = await api.listRecipes(LIMITS.historyLimitDefault);
      setHistory(response.items);
      setHistoryTotal(response.total);
    } catch (refreshError) {
      setError(describeError(refreshError));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [metaResponse, healthResponse, meResponse] = await Promise.all([
          api.meta(),
          api.health(),
          api.me(),
        ]);
        if (cancelled) return;
        setMeta(metaResponse);
        setHealth(healthResponse);
        setUser(meResponse.user);
      } catch (loadError) {
        if (!cancelled) setError(`Не удалось загрузить данные сервиса. ${describeError(loadError)}`);
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // При смене пользователя (вход/выход) сбрасываем личные результаты и перечитываем историю.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    setRecipe(null);
    setResultOrigin('live');
    setActiveHistoryId(null);
    setExcludeIds([]);
    setLastRequest(null);
    setError(null);
    setQueryError(null);
    setHistory([]);
    setHistoryTotal(0);
    setHistoryLoading(true);
    api
      .listRecipes(LIMITS.historyLimitDefault)
      .then((response) => {
        if (cancelled) return;
        setHistory(response.items);
        setHistoryTotal(response.total);
      })
      .catch(() => {
        // История обновится при следующем действии или по кнопке «Обновить».
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, authReady, guestEpoch]);

  const handleAuthed = (authed: User) => {
    setUser(authed);
    setAuthOpen(false);
  };

  const acceptCookies = () => {
    saveCookieConsent('accepted');
    setCookieConsent('accepted');
    setGuestEpoch((value) => value + 1);
  };

  const declineCookies = () => {
    saveCookieConsent('declined');
    setCookieConsent('declined');
  };

  const handleLogout = async () => {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      await api.logout();
    } catch {
      // Даже если сервер недоступен, локально выходим из аккаунта.
    } finally {
      setUser(null);
      setAuthOpen(false);
      setLogoutBusy(false);
    }
  };

  const suggestionPool = effectiveMeta.suggestedIngredients;
  const remainingSuggestions = useMemo(
    () => suggestionPool.filter((item) => !ingredients.some((selected) => selected.toLowerCase() === item.toLowerCase())),
    [suggestionPool, ingredients],
  );
  const visibleSuggestions = showAllSuggestions ? remainingSuggestions : remainingSuggestions.slice(0, 12);
  const hiddenSuggestions = Math.max(0, remainingSuggestions.length - 12);

  const scrollToResultOnMobile = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches) {
      window.requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };

  const addIngredient = (raw: string): string[] | null => {
    const value = raw.trim().replace(/\s+/g, ' ').slice(0, limits.ingredientMaxLength + 1);
    if (!value) return ingredients;
    if (value.length > limits.ingredientMaxLength) {
      setFormError(`Название продукта — не длиннее ${limits.ingredientMaxLength} символов.`);
      return null;
    }
    if (ingredients.some((item) => item.toLowerCase() === value.toLowerCase())) {
      setFormError(`«${value}» уже в списке.`);
      return null;
    }
    if (ingredients.length >= limits.ingredientsMax) {
      setFormError(`Можно выбрать не больше ${limits.ingredientsMax} продуктов.`);
      return null;
    }
    const next = [...ingredients, value];
    setIngredients(next);
    setIngredientInput('');
    setFormError(null);
    return next;
  };

  const removeIngredient = (name: string) => {
    setIngredients((prev) => prev.filter((item) => item !== name));
    setFormError(null);
  };

  const runGenerate = async (request: GenerateRecipeRequestInput, mode: 'new' | 'variant') => {
    setError(null);
    setFormError(null);
    if (mode === 'new') setLoadingMode('manual');
    else setVariantLoading(true);
    try {
      const generated = await api.generateRecipe(request);
      setRecipe(generated);
      setResultOrigin('live');
      setActiveHistoryId(null);
      const nextExclude = Array.from(
        new Set([
          ...(request.excludeCatalogIds ?? []),
          ...(generated.source === 'catalog' && generated.catalog ? [generated.catalog.id] : []),
        ]),
      ).slice(0, LIMITS.excludeIdsMax);
      setExcludeIds(nextExclude);
      scrollToResultOnMobile();
      try {
        const historyResponse = await api.listRecipes(LIMITS.historyLimitDefault);
        setHistory(historyResponse.items);
        setHistoryTotal(historyResponse.total);
      } catch {
        // История обновится при следующем действии — сам рецепт уже получен.
      }
    } catch (generateError) {
      setError(describeError(generateError));
    } finally {
      if (mode === 'new') setLoadingMode(null);
      setVariantLoading(false);
    }
  };

  const runQuery = async (rawQuery: string) => {
    const text = rawQuery.trim();
    if (text.length < limits.queryMinLength) {
      setQueryError(
        'Опишите запрос чуть подробнее — например: «Хочу суп без духовки, у меня есть курица, картофель и лук».',
      );
      return;
    }
    setQueryError(null);
    setError(null);
    setFormError(null);
    setLoadingMode('query');
    scrollToResultOnMobile();
    try {
      const response = await api.generateRecipeByQuery({ query: text });
      const parsed = response.parsed;
      const options = effectiveMeta.timeOptions;
      const parsedTime = options.includes(parsed.timeMinutes)
        ? parsed.timeMinutes
        : options.reduce(
            (best, option) =>
              Math.abs(option - parsed.timeMinutes) < Math.abs(best - parsed.timeMinutes) ? option : best,
            options[0] ?? 30,
          );
      const parsedServings = Math.min(limits.servingsMax, Math.max(limits.servingsMin, parsed.servings));

      setRecipe(response.recipe);
      setResultOrigin('live');
      setActiveHistoryId(null);
      setIngredients(parsed.ingredients);
      setIngredientInput('');
      setShowAllSuggestions(false);
      setTimeMinutes(parsedTime);
      setServings(parsedServings);
      setNote(parsed.note);
      setLastRequest({
        ingredients: parsed.ingredients,
        timeMinutes: parsedTime,
        servings: parsedServings,
        note: parsed.note,
      });
      setExcludeIds(response.recipe.catalog ? [response.recipe.catalog.id] : []);
      scrollToResultOnMobile();
      try {
        const historyResponse = await api.listRecipes(LIMITS.historyLimitDefault);
        setHistory(historyResponse.items);
        setHistoryTotal(historyResponse.total);
      } catch {
        // История обновится при следующем действии — сам рецепт уже получен.
      }
    } catch (queryRunError) {
      setQueryError(describeError(queryRunError));
    } finally {
      setLoadingMode(null);
    }
  };

  const handleQuerySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading || variantLoading) return;
    void runQuery(query);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading || variantLoading) return;

    let selected = ingredients;
    const pending = ingredientInput.trim().replace(/\s+/g, ' ');
    if (pending) {
      const duplicate = ingredients.some((item) => item.toLowerCase() === pending.toLowerCase());
      if (duplicate) {
        setIngredientInput('');
      } else {
        const added = addIngredient(pending);
        if (!added) return;
        selected = added;
      }
    }
    if (selected.length === 0) {
      setFormError('Добавьте хотя бы один продукт — например, яйца или картофель.');
      inputRef.current?.focus();
      return;
    }
    if (selected.length < limits.ingredientsMin) {
      setFormError(`Нужно выбрать хотя бы ${limits.ingredientsMin} продукт.`);
      return;
    }

    const request: BaseRequest = {
      ingredients: selected,
      timeMinutes,
      servings,
      note: note.trim(),
    };
    setLastRequest(request);
    void runGenerate({ ...request, excludeCatalogIds: [] }, 'new');
  };

  const handleVariant = () => {
    if (!lastRequest || loading || variantLoading) return;
    const exclude = Array.from(
      new Set([...(recipe?.catalog ? [recipe.catalog.id] : []), ...excludeIds]),
    ).slice(0, LIMITS.excludeIdsMax);
    void runGenerate({ ...lastRequest, excludeCatalogIds: exclude }, 'variant');
  };

  const openHistory = async (item: Recipe) => {
    setResultOrigin('history');
    setRecipe(item);
    setActiveHistoryId(item.id);
    setError(null);
    setQueryError(null);
    scrollToResultOnMobile();
    try {
      const fresh = await api.getRecipe(item.id);
      setRecipe(fresh);
    } catch {
      // Оставляем снапшот из списка истории.
    }
  };

  const visibleHistory = showAllHistory ? history : history.slice(0, 6);
  const catalogLabel = catalogSize > 0 ? `${new Intl.NumberFormat('ru-RU').format(catalogSize)} ${plural(catalogSize, ['рецепт', 'рецепта', 'рецептов'])}` : 'загружается…';

  return (
    <div className="app">
      <div className="bg-blob bg-blob--one" aria-hidden="true" />
      <div className="bg-blob bg-blob--two" aria-hidden="true" />

      <header className="topbar">
        <a className="brand" href="/" aria-label="Из холодильника — на главную">
          <span className="brand__mark">
            <ChefHatIcon />
          </span>
          <span className="brand__text">
            <strong>Из холодильника</strong>
            <small>fridge-chef</small>
          </span>
        </a>
        <div className="topbar__meta">
          <span className="pill pill--catalog" title="Открытый каталог рецептов из Викиучебника (CC BY-SA 4.0)">
            <BookIcon width={14} height={14} />
            <span className="pill__long">{catalogLabel}</span>
            <span className="pill__short">
              {catalogSize > 0 ? new Intl.NumberFormat('ru-RU').format(catalogSize) : '…'}
            </span>
          </span>
          {health && (
            <span className="pill pill--version" title="Версия API, задеплоенного на сервере">
              API {health.version}
            </span>
          )}
          {user ? (
            <>
              <span className="pill pill--user" title={`Вы вошли как ${user.email}`}>
                <UserIcon width={14} height={14} />
                <span className="pill__long">{user.name}</span>
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--pill"
                onClick={() => void handleLogout()}
                disabled={logoutBusy}
              >
                Выйти
              </button>
            </>
          ) : (
            <>
              <span className="pill pill--guest" title="Гостевой режим: данные общие для всех">
                <UserIcon width={14} height={14} />
                <span className="pill__long">Гость</span>
              </span>
              <button type="button" className="btn btn--primary btn--pill" onClick={() => setAuthOpen(true)}>
                Войти
              </button>
            </>
          )}
        </div>
      </header>

      <main className="page">
        <section className="hero">
          <p className="eyebrow">AI-подбор рецептов</p>
          <h1>
            Что приготовить из того, <em>что есть?</em>
          </h1>
          <p className="hero__lead">
            Напишите одной фразой, что хотите приготовить и что есть дома, — или отметьте продукты вручную.
            Сервис выберет рецепт из открытого каталога, придумает новый или составит меню на неделю с общей
            корзиной. Войдите, чтобы история, избранное, покупки и меню были личными.
          </p>
        </section>

        <div className="mode-tabs" role="tablist" aria-label="Режим работы">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'chef'}
            className={`mode-tab${mode === 'chef' ? ' is-active' : ''}`}
            onClick={() => setMode('chef')}
          >
            <ChefHatIcon width={18} height={18} /> Подобрать рецепт
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'menu'}
            className={`mode-tab${mode === 'menu' ? ' is-active' : ''}`}
            onClick={() => setMode('menu')}
          >
            <CalendarIcon width={18} height={18} /> Меню на неделю
            <span className="mode-tab__badge">план · корзина · без AI</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'assistant'}
            className={`mode-tab${mode === 'assistant' ? ' is-active' : ''}`}
            onClick={() => setMode('assistant')}
          >
            <SparklesIcon width={18} height={18} /> AI-помощник
            <span className="mode-tab__badge">инструменты · RAG · подтверждения</span>
          </button>
        </div>

        {mode === 'assistant' ? (
          <AssistantPanel key={`${user?.id ?? 'guest'}-${guestEpoch}`} user={user} />
        ) : mode === 'menu' ? (
          <MenuPanel
            key={`${user?.id ?? 'guest'}-${guestEpoch}`}
            suggestedIngredients={effectiveMeta.suggestedIngredients}
            timeOptions={effectiveMeta.timeOptions}
            user={user}
          />
        ) : (
          <>
        <form className="query-card" onSubmit={handleQuerySubmit} aria-label="Поиск рецепта по описанию">
          <div className="query-card__head">
            <span className="query-card__icon">
              <SparklesIcon width={19} height={19} />
            </span>
            <div>
              <label htmlFor="query-input">Скажите словами, что хотите приготовить</label>
              <p>Например: «Хочу суп без духовки, у меня есть курица, картофель и лук»</p>
            </div>
          </div>
          <div className="query-row">
            <input
              id="query-input"
              type="text"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (queryError) setQueryError(null);
              }}
              maxLength={limits.queryMaxLength}
              placeholder="Хочу…, у меня есть…"
              autoComplete="off"
              enterKeyHint="search"
              disabled={loading || variantLoading}
            />
            <button
              type="submit"
              className="btn btn--primary btn--query"
              disabled={loading || variantLoading || !query.trim()}
            >
              {loadingMode === 'query' ? (
                <>
                  <span className="spinner" aria-hidden="true" /> Разбираем запрос…
                </>
              ) : (
                <>
                  <SparklesIcon width={17} height={17} /> Найти рецепт
                </>
              )}
            </button>
          </div>
          {queryError && (
            <p className="form-error query-error" role="alert">
              {queryError}
            </p>
          )}
        </form>

        <div className="layout">
          <aside className="panel form-card" aria-label="Параметры подбора">
            <form onSubmit={handleSubmit} noValidate>
              <div className="field">
                <div className="field__head">
                  <label htmlFor="ingredient-input">Что есть в холодильнике?</label>
                  <span className="counter">
                    {ingredients.length}/{limits.ingredientsMax}
                  </span>
                </div>

                {ingredients.length > 0 && (
                  <ul className="selected-chips" aria-label="Выбранные продукты">
                    {ingredients.map((item) => (
                      <li key={item} className="chip">
                        <span>{item}</span>
                        <button
                          type="button"
                          onClick={() => removeIngredient(item)}
                          aria-label={`Убрать ${item}`}
                        >
                          <CloseIcon width={13} height={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="ingredient-entry">
                  <input
                    ref={inputRef}
                    id="ingredient-input"
                    type="text"
                    value={ingredientInput}
                    onChange={(event) => {
                      setIngredientInput(event.target.value);
                      if (formError) setFormError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addIngredient(ingredientInput);
                      }
                    }}
                    maxLength={limits.ingredientMaxLength}
                    placeholder="Например, кабачок"
                    autoComplete="off"
                    enterKeyHint="done"
                  />
                  <button
                    type="button"
                    className="btn btn--ghost btn--add"
                    onClick={() => addIngredient(ingredientInput)}
                    disabled={!ingredientInput.trim()}
                  >
                    <PlusIcon width={16} height={16} /> Добавить
                  </button>
                </div>

                {remainingSuggestions.length > 0 && (
                  <div className="suggestions">
                    <span className="suggestions__label">Часто выбирают:</span>
                    <div className="suggestions__list">
                      {visibleSuggestions.map((item) => (
                        <button
                          type="button"
                          key={item}
                          className="suggestion-chip"
                          onClick={() => addIngredient(item)}
                        >
                          <PlusIcon width={12} height={12} />
                          {item}
                        </button>
                      ))}
                    </div>
                    {hiddenSuggestions > 0 || showAllSuggestions ? (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setShowAllSuggestions((value) => !value)}
                      >
                        {showAllSuggestions ? 'Свернуть' : `Ещё ${hiddenSuggestions}`}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>

              <div className="field">
                <span className="field__label" id="time-label">
                  Сколько есть времени?
                </span>
                <div className="segmented" role="group" aria-labelledby="time-label">
                  {effectiveMeta.timeOptions.map((option) => (
                    <button
                      type="button"
                      key={option}
                      className={option === timeMinutes ? 'is-active' : ''}
                      aria-pressed={option === timeMinutes}
                      onClick={() => setTimeMinutes(option)}
                    >
                      {option} мин
                    </button>
                  ))}
                </div>
              </div>

              <div className="field field--inline">
                <span className="field__label" id="servings-label">
                  Порции
                </span>
                <div className="stepper" role="group" aria-labelledby="servings-label">
                  <button
                    type="button"
                    aria-label="Уменьшить число порций"
                    onClick={() => setServings((value) => Math.max(limits.servingsMin, value - 1))}
                    disabled={servings <= limits.servingsMin}
                  >
                    −
                  </button>
                  <span aria-live="polite">{servings}</span>
                  <button
                    type="button"
                    aria-label="Увеличить число порций"
                    onClick={() => setServings((value) => Math.min(limits.servingsMax, value + 1))}
                    disabled={servings >= limits.servingsMax}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="note-input">
                  Пожелание <span className="optional">необязательно</span>
                </label>
                <input
                  id="note-input"
                  type="text"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={limits.noteMaxLength}
                  placeholder="Например: без духовки или хочу суп"
                  autoComplete="off"
                />
              </div>

              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                className="btn btn--primary btn--submit"
                disabled={loading || variantLoading}
              >
                {loadingMode === 'manual' ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Подбираем рецепт…
                  </>
                ) : (
                  <>
                    <SparklesIcon width={18} height={18} /> Подобрать рецепт
                    <ArrowRightIcon width={18} height={18} />
                  </>
                )}
              </button>

              <p className="pantry-note">
                <BasketIcon width={15} height={15} /> {effectiveMeta.pantryAssumption}
              </p>
            </form>
          </aside>

          <section className="content" aria-label="Результат и история">
            {error && (
              <div className="alert" role="alert">
                <div>
                  <strong>Не получилось.</strong> {error}
                </div>
                <button type="button" className="alert__close" onClick={() => setError(null)} aria-label="Закрыть сообщение">
                  <CloseIcon width={16} height={16} />
                </button>
              </div>
            )}

            <div ref={resultRef} className="result-anchor">
              {loading ? (
                <RecipeLoading />
              ) : recipe ? (
                <RecipeView
                  recipe={recipe}
                  origin={resultOrigin}
                  variantLoading={variantLoading}
                  onVariant={handleVariant}
                />
              ) : (
                <RecipeEmpty />
              )}
            </div>

            <section className="history" aria-label="История рецептов">
              <div className="history__head">
                <div>
                  <h2>История подборов</h2>
                  <p>
                    {user
                      ? `Личная история аккаунта ${user.name} (веб и Android)`
                      : 'Гостевая история — только в этом браузере. Войдите, чтобы открыть её на других устройствах'}{' '}
                    · {historyTotal} {plural(historyTotal, ['запись', 'записи', 'записей'])}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn--icon"
                  onClick={() => void refreshHistory()}
                  disabled={historyLoading}
                  aria-label="Обновить историю"
                >
                  <RefreshIcon width={16} height={16} className={historyLoading ? 'spin' : ''} /> Обновить
                </button>
              </div>

              {history.length === 0 ? (
                <p className="history__empty">
                  {user
                    ? 'Пока пусто. Первый подобранный рецепт появится здесь и будет виден только вам — в вебе и Android.'
                    : 'Пока пусто. В гостевом режиме история хранится только в этом браузере; войдите, чтобы она была в аккаунте.'}
                </p>
              ) : (
                <>
                  <ul className="history__list">
                    {visibleHistory.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className={`history-item${activeHistoryId === item.id ? ' is-active' : ''}`}
                          onClick={() => void openHistory(item)}
                        >
                          <span className="history-item__top">
                            <SourceBadgeMini source={item.source} />
                            <span className="history-item__time">{formatDateTime(item.meta.createdAt)}</span>
                          </span>
                          <span className="history-item__title">{item.title}</span>
                          <span className="history-item__meta">
                            {item.timeMinutes} мин · {item.servings} {plural(item.servings, ['порция', 'порции', 'порций'])} · {clientLabel(item.meta.client)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {history.length > 6 && (
                    <button
                      type="button"
                      className="link-btn history__more"
                      onClick={() => setShowAllHistory((value) => !value)}
                    >
                      {showAllHistory ? 'Показать меньше' : `Показать все (${history.length})`}
                    </button>
                  )}
                </>
              )}
            </section>

            <footer className="footer">
              <span>fridge-chef · веб, Android и API в одном монорепо</span>
              {health && <span>сборка {health.version} · каталог {health.catalogVersion}</span>}
            </footer>
          </section>
        </div>
          </>
        )}
      </main>

      {cookieConsent === null && (
        <CookieBanner onAccept={acceptCookies} onDecline={declineCookies} />
      )}

      {authOpen && (
        <AuthDialog
          onClose={() => setAuthOpen(false)}
          onAuthed={handleAuthed}
          consentAccepted={cookieConsent === 'accepted'}
          onAcceptConsent={acceptCookies}
        />
      )}
    </div>
  );
}
