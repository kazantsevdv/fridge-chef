import type { Recipe } from '@fridge-chef/contracts';
import { capitalize, plural } from '../lib/format';
import {
  BasketIcon,
  BookIcon,
  CheckIcon,
  ClockIcon,
  FlameIcon,
  RefreshIcon,
  SparklesIcon,
  UsersIcon,
} from './Icons';

interface RecipeViewProps {
  recipe: Recipe;
  origin: 'live' | 'history';
  variantLoading: boolean;
  onVariant: () => void;
}

function SourceBadge({ source }: { source: Recipe['source'] }) {
  return (
    <span className={`source-badge source-badge--${source}`}>
      {source === 'catalog' ? <BookIcon width={15} height={15} /> : <SparklesIcon width={15} height={15} />}
      {source === 'catalog' ? 'Из каталога' : 'Придумано AI'}
    </span>
  );
}

export function SourceBadgeMini({ source }: { source: Recipe['source'] }) {
  return (
    <span className={`source-badge source-badge--mini source-badge--${source}`}>
      {source === 'catalog' ? <BookIcon width={12} height={12} /> : <SparklesIcon width={12} height={12} />}
      {source === 'catalog' ? 'Каталог' : 'AI'}
    </span>
  );
}

export function RecipeLoading() {
  return (
    <div className="recipe-card recipe-loading" role="status" aria-live="polite">
      <div className="recipe-loading__head">
        <span className="spinner spinner--accent" aria-hidden="true" />
        <div>
          <strong>Смотрим каталог и спрашиваем AI…</strong>
          <p>Проверяем, что уже есть в каталоге, и подбираем вариант под ваши продукты.</p>
        </div>
      </div>
      <div className="skeleton skeleton--badge" />
      <div className="skeleton skeleton--title" />
      <div className="skeleton skeleton--line" />
      <div className="skeleton skeleton--line skeleton--short" />
      <div className="skeleton-grid">
        <div>
          <div className="skeleton skeleton--sub" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line skeleton--short" />
        </div>
        <div>
          <div className="skeleton skeleton--sub" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line skeleton--short" />
        </div>
      </div>
    </div>
  );
}

export function RecipeEmpty() {
  return (
    <div className="empty-state">
      <div className="empty-state__icon">
        <FlameIcon width={30} height={30} />
      </div>
      <h2>Здесь появится ваш рецепт</h2>
      <p>
        Отметьте продукты слева, выберите, сколько есть времени, — и мы найдём подходящий рецепт в каталоге
        или придумаем новый.
      </p>
      <ol className="empty-steps">
        <li>
          <span>1</span>Что есть дома
        </li>
        <li>
          <span>2</span>Время и порции
        </li>
        <li>
          <span>3</span>Готовим!
        </li>
      </ol>
    </div>
  );
}

function IngredientList({
  title,
  kind,
  items,
}: {
  title: string;
  kind: 'have' | 'missing';
  items: Recipe['ingredients'];
}) {
  if (items.length === 0) return null;
  return (
    <div className={`ing-group ing-group--${kind}`}>
      <h4 className="ing-group__title">
        {kind === 'have' ? <CheckIcon width={14} height={14} /> : <BasketIcon width={14} height={14} />}
        {title}
      </h4>
      <ul className="ing-list">
        {items.map((ingredient, index) => (
          <li key={`${ingredient.name}-${index}`}>
            <span className="ing-name">
              {capitalize(ingredient.name)}
              {ingredient.pantry && <em className="tag-pantry">базовое</em>}
            </span>
            <span className="ing-amount">{ingredient.amount}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RecipeView({ recipe, origin, variantLoading, onVariant }: RecipeViewProps) {
  const have = recipe.ingredients.filter((ingredient) => ingredient.have);
  const missing = recipe.ingredients.filter((ingredient) => !ingredient.have);
  const kbju = recipe.kbjuPerServing;

  return (
    <article className={`recipe-card recipe-card--${recipe.source}`} aria-live="polite">
      <header className="recipe-card__top">
        <div className="badge-row">
          <SourceBadge source={recipe.source} />
          {recipe.source === 'catalog' && recipe.meta.aiUsed && <span className="subtle-badge">выбрал AI</span>}
          {recipe.source === 'catalog' && !recipe.meta.aiUsed && (
            <span className="subtle-badge subtle-badge--muted">AI недоступен · лучшее совпадение</span>
          )}
          {origin === 'history' && <span className="subtle-badge subtle-badge--muted">из истории</span>}
        </div>
        <div className="facts">
          <span className="fact">
            <ClockIcon width={16} height={16} />
            {recipe.timeMinutes} мин
          </span>
          <span className="fact">
            <UsersIcon width={16} height={16} />
            {recipe.servings} {plural(recipe.servings, ['порция', 'порции', 'порций'])}
          </span>
        </div>
      </header>

      <h2 className="recipe-card__title">{recipe.title}</h2>
      {recipe.description && <p className="recipe-card__desc">{recipe.description}</p>}

      <div className="reason">
        <SparklesIcon width={17} height={17} />
        <p>
          <strong>Почему этот рецепт:</strong> {recipe.reason}
        </p>
      </div>

      <div className="recipe-grid">
        <section className="recipe-section">
          <h3>
            Ингредиенты <span>на {recipe.servings} {plural(recipe.servings, ['порцию', 'порции', 'порций'])}</span>
          </h3>
          <IngredientList title="Есть у вас" kind="have" items={have} />
          <IngredientList title="Докупить" kind="missing" items={missing} />
        </section>

        <section className="recipe-section">
          <h3>Как готовить</h3>
          <ol className="steps-list">
            {recipe.steps.map((step, index) => (
              <li key={index}>
                <span className="step-num">{index + 1}</span>
                <p>{step}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {kbju && (
        <div className="kbju">
          <span className="kbju__label">Примерно на порцию</span>
          <div className="kbju__items">
            <div>
              <strong>{Math.round(kbju.kcal)}</strong>
              <span>ккал</span>
            </div>
            <div>
              <strong>{Math.round(kbju.protein)} г</strong>
              <span>белки</span>
            </div>
            <div>
              <strong>{Math.round(kbju.fat)} г</strong>
              <span>жиры</span>
            </div>
            <div>
              <strong>{Math.round(kbju.carbs)} г</strong>
              <span>углеводы</span>
            </div>
          </div>
        </div>
      )}

      {recipe.tip && (
        <div className="tip">
          <strong>Совет:</strong> {recipe.tip}
        </div>
      )}

      <footer className="recipe-card__foot">
        <div className="recipe-source">
          {recipe.catalog ? (
            <>
              <BookIcon width={15} height={15} />
              <span>
                Источник:{' '}
                <a href={recipe.catalog.sourceUrl} target="_blank" rel="noreferrer">
                  {recipe.catalog.sourceName}
                </a>{' '}
                · {recipe.catalog.license}
                {recipe.catalog.revision ? ` · рев. ${recipe.catalog.revision}` : ''}
              </span>
            </>
          ) : (
            <>
              <SparklesIcon width={15} height={15} />
              <span>
                Сгенерировано моделью {recipe.meta.model ?? 'AI'} · промпт {recipe.meta.promptVersion}
              </span>
            </>
          )}
        </div>
        {origin === 'live' && (
          <button type="button" className="btn btn--secondary" onClick={onVariant} disabled={variantLoading}>
            {variantLoading ? (
              <>
                <span className="spinner spinner--dark" aria-hidden="true" /> Придумываем ещё…
              </>
            ) : (
              <>
                <RefreshIcon width={16} height={16} /> Ещё вариант
              </>
            )}
          </button>
        )}
      </footer>

      <div className="recipe-technical" title="Служебные метаданные ответа API">
        <span>запрос {recipe.meta.requestId}</span>
        <span>клиент: {recipe.meta.client}</span>
        <span>{recipe.meta.latencyMs} мс</span>
        <span>hash {recipe.meta.inputHash.slice(0, 10)}</span>
      </div>
    </article>
  );
}
