import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  MENU_LIMITS,
  type Menu,
  type MenuRecipe,
  type User,
} from '@fridge-chef/contracts';
import { api, describeError } from '../api';
import { formatDateTime, plural } from '../lib/format';
import {
  BasketIcon,
  CalendarIcon,
  CheckIcon,
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
} from './Icons';

interface MenuPanelProps {
  suggestedIngredients: readonly string[];
  timeOptions: readonly number[];
  user: User | null;
}

interface AddResult {
  menuId: string;
  added: string[];
  skipped: string[];
}

function dayLabel(days: number[]): string {
  return `дни ${days.join(', ')}`;
}

function MarketDay({
  day,
  open,
  onToggle,
}: {
  day: MenuRecipe;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <article className={`panel menu-day${open ? ' is-open' : ''}`}>
      <button type="button" className="menu-day__head" onClick={onToggle} aria-expanded={open}>
        <span className="menu-day__num">
          <CalendarIcon width={15} height={15} /> День {day.day}
        </span>
        <span className="menu-day__title-wrap">
          <span className="menu-day__title">{day.title}</span>
          <span className="menu-day__meta">
            {day.category} · {day.timeMinutes} мин · {day.servings}{' '}
            {plural(day.servings, ['порция', 'порции', 'порций'])}
            {day.kbjuPerServing ? ` · ~${day.kbjuPerServing.kcal} ккал/порц.` : ''}
          </span>
        </span>
        <span className="menu-day__toggle">{open ? 'Свернуть' : 'Показать рецепт'}</span>
      </button>

      <p className="menu-day__reason">{day.reason}</p>
      {day.missing.length > 0 ? (
        <p className="menu-day__missing">
          <strong>Докупить:</strong> {day.missing.join(' · ')}
        </p>
      ) : (
        <p className="menu-day__missing menu-day__missing--ok">
          <CheckIcon width={14} height={14} /> Все продукты для этого блюда уже есть дома
        </p>
      )}

      {open && (
        <div className="menu-day__body">
          {day.description && <p className="menu-day__desc">{day.description}</p>}
          <div className="menu-day__cols">
            <div>
              <h4>Ингредиенты</h4>
              <ul className="menu-day__ingredients">
                {day.ingredients.map((ingredient) => (
                  <li
                    key={`${ingredient.id}-${ingredient.amountText}`}
                    className={ingredient.have ? 'is-have' : 'is-missing'}
                  >
                    <span className="menu-day__ing-name">
                      {ingredient.name}
                      {ingredient.pantry && <em> базовый</em>}
                    </span>
                    <span className="menu-day__ing-amount">{ingredient.amountText}</span>
                    {!ingredient.pantry && (
                      <span className={`menu-day__mark${ingredient.have ? ' is-have' : ''}`}>
                        {ingredient.have ? 'есть' : 'купить'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Как готовить</h4>
              <ol className="menu-day__steps">
                {day.steps.map((step, index) => (
                  <li key={index}>
                    <span>{index + 1}</span>
                    <p>{step}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
          {day.tip && (
            <p className="menu-day__tip">
              <strong>Совет:</strong> {day.tip}
            </p>
          )}
          <p className="menu-day__source">
            Источник:{' '}
            <a href={day.sourceUrl} target="_blank" rel="noreferrer">
              {day.sourceName}
            </a>{' '}
            · {day.license} · {day.catalogId}
          </p>
        </div>
      )}
    </article>
  );
}

export function MenuPanel({ suggestedIngredients, timeOptions, user }: MenuPanelProps) {
  const options = timeOptions.length > 0 ? timeOptions : [15, 30, 45, 60];
  const defaultTime = options.includes(45) ? 45 : options[options.length - 1] ?? 45;

  const [ingredients, setIngredients] = useState<string[]>([]);
  const [ingredientInput, setIngredientInput] = useState('');
  const [days, setDays] = useState<number>(MENU_LIMITS.daysDefault);
  const [timeMinutes, setTimeMinutes] = useState<number>(defaultTime);
  const [servings, setServings] = useState(2);
  const [note, setNote] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [expandedDay, setExpandedDay] = useState<number | null>(1);
  const [adding, setAdding] = useState(false);
  const [addResult, setAddResult] = useState<AddResult | null>(null);

  const [savedMenus, setSavedMenus] = useState<Menu[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);

  const refreshSaved = useCallback(async () => {
    setSavedLoading(true);
    try {
      const response = await api.listMenus(5);
      setSavedMenus(response.items);
    } catch {
      // История меню не критична для текущего экрана.
    } finally {
      setSavedLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  const remainingSuggestions = useMemo(
    () =>
      suggestedIngredients.filter(
        (item) => !ingredients.some((selected) => selected.toLowerCase() === item.toLowerCase()),
      ),
    [suggestedIngredients, ingredients],
  );

  const addIngredient = (raw: string): boolean => {
    const value = raw.trim().replace(/\s+/g, ' ').slice(0, MENU_LIMITS.ingredientMaxLength + 1);
    if (!value) return false;
    if (value.length > MENU_LIMITS.ingredientMaxLength) {
      setFormError(`Название продукта — не длиннее ${MENU_LIMITS.ingredientMaxLength} символов.`);
      return false;
    }
    if (ingredients.some((item) => item.toLowerCase() === value.toLowerCase())) {
      setFormError(`«${value}» уже в списке.`);
      return false;
    }
    if (ingredients.length >= MENU_LIMITS.ingredientsMax) {
      setFormError(`Можно выбрать не больше ${MENU_LIMITS.ingredientsMax} продуктов.`);
      return false;
    }
    setIngredients((prev) => [...prev, value]);
    setIngredientInput('');
    setFormError(null);
    return true;
  };

  const removeIngredient = (name: string) => {
    setIngredients((prev) => prev.filter((item) => item !== name));
    setFormError(null);
  };

  const generate = async (excludeIds: string[]) => {
    setError(null);
    setLoading(true);
    setAddResult(null);
    try {
      const result = await api.generateMenu({
        ingredients,
        days,
        timeMinutes,
        servings,
        note: note.trim(),
        excludeCatalogIds: excludeIds.slice(0, MENU_LIMITS.excludeIdsMax),
      });
      setMenu(result);
      setExpandedDay(1);
      void refreshSaved();
    } catch (generateError) {
      setError(describeError(generateError));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    if (ingredientInput.trim()) {
      const added = addIngredient(ingredientInput);
      if (!added) return;
    }
    void generate([]);
  };

  const handleAnother = () => {
    if (!menu || loading) return;
    void generate(menu.days.map((day) => day.catalogId));
  };

  const addToShoppingList = async () => {
    if (!menu || adding) return;
    setAdding(true);
    setError(null);
    try {
      const response = await api.addMenuToShoppingList(menu.id);
      setAddResult({
        menuId: menu.id,
        added: response.added.map((item) => `${item.name}${item.amount ? ` — ${item.amount}` : ''}`),
        skipped: response.skipped,
      });
    } catch (addError) {
      setError(describeError(addError));
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="layout menu-layout">
      <aside className="panel form-card menu-form" aria-label="Параметры меню">
        <form onSubmit={handleSubmit} noValidate>
          <div className="menu-form__head">
            <span className="query-card__icon">
              <CalendarIcon width={19} height={19} />
            </span>
            <div>
              <h2>Меню на неделю</h2>
              <p>
                Блюда подбираются без AI — детерминированно, с переиспользованием продуктов между днями.
              </p>
            </div>
          </div>

          <div className="field">
            <div className="field__head">
              <label htmlFor="menu-ingredient-input">Что уже есть дома?</label>
              <span className="counter">
                {ingredients.length}/{MENU_LIMITS.ingredientsMax}
              </span>
            </div>

            {ingredients.length > 0 && (
              <ul className="selected-chips" aria-label="Выбранные продукты">
                {ingredients.map((item) => (
                  <li key={item} className="chip">
                    <span>{item}</span>
                    <button type="button" onClick={() => removeIngredient(item)} aria-label={`Убрать ${item}`}>
                      <CloseIcon width={13} height={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="ingredient-entry">
              <input
                id="menu-ingredient-input"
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
                maxLength={MENU_LIMITS.ingredientMaxLength}
                placeholder="Например, курица"
                autoComplete="off"
                enterKeyHint="done"
                disabled={loading}
              />
              <button
                type="button"
                className="btn btn--ghost btn--add"
                onClick={() => addIngredient(ingredientInput)}
                disabled={!ingredientInput.trim() || loading}
              >
                <PlusIcon width={16} height={16} /> Добавить
              </button>
            </div>

            {remainingSuggestions.length > 0 && (
              <div className="suggestions">
                <span className="suggestions__label">Часто выбирают:</span>
                <div className="suggestions__list">
                  {remainingSuggestions.slice(0, 10).map((item) => (
                    <button
                      type="button"
                      key={item}
                      className="suggestion-chip"
                      onClick={() => addIngredient(item)}
                      disabled={loading}
                    >
                      <PlusIcon width={12} height={12} />
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="field field--inline">
            <span className="field__label" id="menu-days-label">
              Дней в меню
            </span>
            <div className="stepper" role="group" aria-labelledby="menu-days-label">
              <button
                type="button"
                aria-label="Уменьшить число дней"
                onClick={() => setDays((value) => Math.max(MENU_LIMITS.daysMin, value - 1))}
                disabled={days <= MENU_LIMITS.daysMin || loading}
              >
                −
              </button>
              <span aria-live="polite">{days}</span>
              <button
                type="button"
                aria-label="Увеличить число дней"
                onClick={() => setDays((value) => Math.min(MENU_LIMITS.daysMax, value + 1))}
                disabled={days >= MENU_LIMITS.daysMax || loading}
              >
                +
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field__label" id="menu-time-label">
              Сколько времени на блюдо?
            </span>
            <div className="segmented" role="group" aria-labelledby="menu-time-label">
              {options.map((option) => (
                <button
                  type="button"
                  key={option}
                  className={option === timeMinutes ? 'is-active' : ''}
                  aria-pressed={option === timeMinutes}
                  onClick={() => setTimeMinutes(option)}
                  disabled={loading}
                >
                  {option} мин
                </button>
              ))}
            </div>
          </div>

          <div className="field field--inline">
            <span className="field__label" id="menu-servings-label">
              Порции
            </span>
            <div className="stepper" role="group" aria-labelledby="menu-servings-label">
              <button
                type="button"
                aria-label="Уменьшить число порций"
                onClick={() => setServings((value) => Math.max(MENU_LIMITS.servingsMin, value - 1))}
                disabled={servings <= MENU_LIMITS.servingsMin || loading}
              >
                −
              </button>
              <span aria-live="polite">{servings}</span>
              <button
                type="button"
                aria-label="Увеличить число порций"
                onClick={() => setServings((value) => Math.min(MENU_LIMITS.servingsMax, value + 1))}
                disabled={servings >= MENU_LIMITS.servingsMax || loading}
              >
                +
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="menu-note-input">
              Пожелание <span className="optional">необязательно</span>
            </label>
            <input
              id="menu-note-input"
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={MENU_LIMITS.noteMaxLength}
              placeholder="Например: без духовки или вегетарианское"
              autoComplete="off"
              disabled={loading}
            />
          </div>

          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}

          <button type="submit" className="btn btn--primary btn--submit" disabled={loading}>
            {loading ? (
              <>
                <span className="spinner" aria-hidden="true" /> Собираем меню…
              </>
            ) : (
              <>
                <SparklesIcon width={18} height={18} /> Составить меню
              </>
            )}
          </button>

          <p className="pantry-note">
            <BasketIcon width={15} height={15} /> Соль, перец, вода и растительное масло считаются имеющимися.
          </p>
        </form>
      </aside>

      <section className="menu-content" aria-label="Меню и корзина">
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

        {loading && (
          <div className="panel menu-empty menu-loading" aria-live="polite">
            <span className="spinner spinner--dark" aria-hidden="true" /> Подбираем блюда и складываем корзину…
          </div>
        )}

        {!loading && !menu && (
          <div className="panel menu-empty">
            <h2>Спланируйте неделю одним нажатием</h2>
            <p>
              Отметьте, что есть дома, выберите число дней и время — сервис соберёт меню из 1301 рецепта так,
              чтобы продукты переиспользовались между блюдами, а докупить нужно было минимум.
            </p>
            <ul className="menu-empty__points">
              <li>
                <SparklesIcon width={16} height={16} /> Детерминированный подбор без вызова LLM: мгновенно и
                бесплатно, работает даже при недоступной модели.
              </li>
              <li>
                <BasketIcon width={16} height={16} /> Корзина складывает количества: «курица 400 г + 600 г =
                1 кг», дни покупки подписаны.
              </li>
              <li>
                <CalendarIcon width={16} height={16} /> Меню сохраняется в истории: у аккаунта — личное, в
                гостевом режиме — общее.
              </li>
            </ul>
          </div>
        )}

        {!loading && menu && (
          <>
            <div className="panel menu-hero">
              <div className="menu-hero__head">
                <div>
                  <p className="eyebrow">Меню · {menu.stats.days} {plural(menu.stats.days, ['день', 'дня', 'дней'])}</p>
                  <h2>
                    {menu.days.map((day) => day.title).slice(0, 2).join(' · ')}
                    {menu.days.length > 2 ? ' …' : ''}
                  </h2>
                  <p className="menu-hero__sub">
                    Подобрано детерминированно, без AI · {formatDateTime(menu.meta.createdAt)} · {menu.meta.latencyMs} мс
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn--secondary btn--small"
                  onClick={handleAnother}
                  disabled={loading}
                >
                  <RefreshIcon width={15} height={15} /> Другое меню
                </button>
              </div>
              <ul className="menu-stats" aria-label="Сводка меню">
                <li>
                  <strong>{menu.stats.days}</strong>
                  <span>{plural(menu.stats.days, ['блюдо', 'блюда', 'блюд'])}</span>
                </li>
                <li>
                  <strong>
                    {menu.stats.haveUsed} из {menu.stats.haveTotal}
                  </strong>
                  <span>продуктов дома задействовано</span>
                </li>
                <li>
                  <strong>{menu.stats.basketCount}</strong>
                  <span>{plural(menu.stats.basketCount, ['позиция', 'позиции', 'позиций'])} докупить</span>
                </li>
                <li>
                  <strong>{menu.stats.repeatedProducts}</strong>
                  <span>{plural(menu.stats.repeatedProducts, ['продукт', 'продукта', 'продуктов'])} повторяются</span>
                </li>
                <li>
                  <strong>{menu.stats.totalMinutes} мин</strong>
                  <span>суммарно на готовку</span>
                </li>
              </ul>
              {menu.days.length < days && (
                <p className="menu-hero__note">
                  Под эти условия нашлось только {menu.days.length} {plural(menu.days.length, ['блюдо', 'блюда', 'блюд'])} из {days} —
                  увеличьте время или уберите ограничения, чтобы заполнить все дни.
                </p>
              )}
            </div>

            <section className="panel menu-basket" aria-label="Корзина меню">
              <div className="menu-basket__head">
                <h3>
                  <BasketIcon width={17} height={17} /> Докупить · {menu.basket.length}{' '}
                  {plural(menu.basket.length, ['позиция', 'позиции', 'позиций'])}
                </h3>
                {menu.basket.length > 0 && (
                  <button
                    type="button"
                    className="btn btn--primary btn--small"
                    onClick={() => void addToShoppingList()}
                    disabled={adding}
                  >
                    {adding ? (
                      <span className="spinner" aria-hidden="true" />
                    ) : (
                      <PlusIcon width={15} height={15} />
                    )}
                    Добавить в список покупок
                  </button>
                )}
              </div>

              {addResult && addResult.menuId === menu.id && (
                <div className="menu-basket__result" role="status">
                  {addResult.added.length > 0 ? (
                    <>
                      <strong>
                        Добавлено в список покупок: {addResult.added.length}{' '}
                        {plural(addResult.added.length, ['позиция', 'позиции', 'позиций'])}.
                      </strong>{' '}
                      {addResult.added.join(' · ')}
                      {addResult.skipped.length > 0
                        ? ` Уже были в списке: ${addResult.skipped.join(', ')}.`
                        : ''}
                    </>
                  ) : (
                    <>
                      <strong>Всё уже есть в списке покупок</strong>
                      {addResult.skipped.length > 0 ? `: ${addResult.skipped.join(', ')}.` : '.'}
                    </>
                  )}
                </div>
              )}

              {menu.basket.length === 0 ? (
                <p className="menu-basket__empty">
                  Всё есть дома и в базовых продуктах — покупать ничего не нужно.
                </p>
              ) : (
                <ul className="menu-basket__list">
                  {menu.basket.map((item) => (
                    <li key={`${item.ingredientId}-${item.amountText}`}>
                      <span className="menu-basket__name">{item.name}</span>
                      <span className="menu-basket__amount">{item.amountText}</span>
                      <span className="menu-basket__days">{dayLabel(item.days)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="menu-basket__note">
                {user
                  ? `Добавится в ваш личный список покупок (${user.email}).`
                  : 'Гостевой режим: список покупок хранится только в этом браузере. Войдите, чтобы он был в аккаунте.'}
              </p>
            </section>

            <div className="menu-days">
              {menu.days.map((day) => (
                <MarketDay
                  key={`${day.day}-${day.catalogId}`}
                  day={day}
                  open={expandedDay === day.day}
                  onToggle={() => setExpandedDay(expandedDay === day.day ? null : day.day)}
                />
              ))}
            </div>
          </>
        )}

        {savedMenus.length > 0 && (
          <section className="panel menu-saved" aria-label="Сохранённые меню">
            <div className="menu-saved__head">
              <div>
                <h3>Сохранённые меню</h3>
                <p>
                  {user ? 'Личная история вашего аккаунта' : 'Гостевая история — только в этом браузере'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn--icon btn--small"
                onClick={() => void refreshSaved()}
                disabled={savedLoading}
                aria-label="Обновить сохранённые меню"
              >
                <RefreshIcon width={15} height={15} className={savedLoading ? 'spin' : ''} /> Обновить
              </button>
            </div>
            <ul className="menu-saved__list">
              {savedMenus.map((saved) => (
                <li key={saved.id}>
                  <button
                    type="button"
                    className={`menu-saved__item${menu?.id === saved.id ? ' is-active' : ''}`}
                    onClick={() => {
                      setMenu(saved);
                      setExpandedDay(1);
                      setAddResult(null);
                    }}
                  >
                    <span className="menu-saved__date">{formatDateTime(saved.meta.createdAt)}</span>
                    <span className="menu-saved__title">
                      {saved.stats.days} {plural(saved.stats.days, ['день', 'дня', 'дней'])} ·{' '}
                      {saved.days.map((day) => day.title).join(' · ')}
                    </span>
                    <span className="menu-saved__meta">
                      докупить: {saved.stats.basketCount} · повторяются: {saved.stats.repeatedProducts}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </section>
    </div>
  );
}
