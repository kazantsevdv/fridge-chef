# Из холодильника · fridge-chef

AI-сервис, который подбирает рецепт из открытого каталога или придумывает новый из того, что есть дома. Один и тот же API используют веб-интерфейс, Android-приложение и smoke-тесты деплоя. Монорепа: бэкенд, фронтенд, мобильное приложение, общие контракты, каталог рецептов и автоматический деплой на VPS.

**Живой стенд:** https://84-243-180-54.sslip.io — VPS Ubuntu 26.04 (2 vCPU / 4 ГБ / 40 ГБ), домен `sslip.io`, TLS-сертификат Let's Encrypt выпускается Caddy автоматически.

<p align="center">
  <img src="docs/screenshots/web.png" width="62%" alt="Веб-интерфейс: рецепт из каталога" />
  <img src="docs/screenshots/android.png" width="30%" alt="Android-приложение: тот же рецепт из каталога" />
</p>

## Что умеет

- **Поиск одной фразой.** В вебе и Android есть строка «Скажите словами, что хотите приготовить»: пишете, например, «Хочу суп без духовки, у меня есть курица, картофель и лук» — сервер сам разбирает фразу на продукты, время, порции и пожелание, подбирает рецепт и заполняет форму, чтобы результат можно было поправить вручную.
- **Меню на неделю с общей корзиной.** Третья вкладка веба: отмечаете, что есть дома, число дней (1–7), время на блюдо, порции и пожелание — сервис **детерминированно, без вызова LLM**, собирает меню из каталога так, чтобы продукты переиспользовались между днями, а докупить нужно было минимум. Корзина складывает количества («помидоры 2 шт. + 2 шт. = 4 шт.», «мука 2 ст. л. + 60 г»), помнит дни и одной кнопкой добавляется в список покупок без дублей. Подробно — [docs/DAY35.md](docs/DAY35.md).
- **Аккаунты и личные данные.** Регистрация и вход по email/паролю (scrypt, сессии в SQLite, HttpOnly-cookie для веба или Bearer-токен для API/Android). История рецептов, избранное, список покупок, диалоги и подтверждения помощника, меню на неделю принадлежат пользователю и не видны другим. **Гостевой режим — персональный для каждого браузера и устройства**: после согласия на cookie браузер получает HttpOnly-cookie `fc_guest` (180 дней), Android/API — заголовок `X-Guest-Token`, поэтому два гостя на разных устройствах не видят корзину, избранное и историю друг друга; при регистрации или входе гостевые данные переносятся в аккаунт. Без согласия на cookie веб работает в общем legacy-режиме `guest`. Перед установкой cookie веб показывает баннер согласия: можно принять или остаться гостем. **Вход в Android** — тот же email/пароль, токен хранится в SharedPreferences и уходит в `Authorization: Bearer`; в шапке — «Войти» / имя пользователя и «Выйти». Избранное и список покупок можно чистить вручную: удалить одну запись или все, отметить пункт купленным/вернуть в список, удалить пункт и очистить список целиком (веб и Android). Восстановления пароля нет.
- **AI-помощник внутри продукта (агент с инструментами).** В вебе и Android есть вкладка «AI-помощник»: модель сама выбирает операции сервиса (найти, отфильтровать, посчитать, открыть рецепт, добавить в избранное, добавить в список покупок, изменить пункт списка), получает результат вызова и продолжает рассуждение. Помощник опирается на **RAG** по каталогу и словарю, уточняет недостающие данные, а любые изменения выполняет **только после подтверждения пользователя** кнопкой в карточке. Отказ инструмента честно сообщается, без выдуманных результатов. Подробно — [docs/ASSISTANT.md](docs/ASSISTANT.md).
- **Мониторинг и агент-наблюдатель.** Вместе с сервисом на VPS через Docker Compose поднимаются Prometheus, Grafana и контейнер `monitor-agent` (конфиги и дашборд в репозитории, ничего не настраивается руками). По каждому обращению к модели пишутся токены, расчётная стоимость, время ответа, ошибки, повторные запросы и вызовы инструментов помощника — в метрики Prometheus и в SQLite. API мониторинга (`/api/v1/monitoring/summary|alerts|requests|tools|reports/latest`) отдаёт сводку за период: расход, топ дорогих и медленных запросов, долю ошибок, инструменты, бюджет. Агент сам забирает метрики, отвечает на вопросы по состоянию сервиса (`ask "что происходит за час?"`), присылает сводку по расписанию в Telegram/webhook/файл и сразу сообщает о всплеске ошибок или превышении бюджета. Подробно — [docs/MONITORING.md](docs/MONITORING.md).
- **Надёжность и стоимость под нагрузкой.** Повторяющиеся запросы обслуживаются SQLite-кэшем (с TTL и склейкой одновременных одинаковых запросов), промпты сокращены, простые операции (`select`, `parse_query`) идут на дешёвую модель, расход ограничен лимитом на пользователя и жёстким дневным бюджетом. Отказы модели, зависания и очередь обрабатываются таймаутом с повтором, ограниченной очередью и понятной деградацией в каталог — вплоть до детерминированного разбора фразы без LLM. Подробно и с замером до/после — [docs/RELIABILITY.md](docs/RELIABILITY.md).
- **Гибридный AI-подбор.** Пользователь отмечает продукты, время и порции (опционально — пожелание). Сервер нормализует ингредиенты, детерминированно ищет кандидатов в каталоге из **1301 рецепта**, затем DeepSeek выбирает лучший из топ-8 и объясняет выбор — или решает, что подходящего нет, и **придумывает рецепт с нуля** по той же строгой схеме.
- **Один API — два клиента.** Веб (React + Vite) и Android (Kotlin + Jetpack Compose) работают с `/api/v1` и передают `X-Client: web|android`; история подборов личная при входе и гостевая без него (Android пока работает в гостевом режиме — API готов к Bearer-токену); `requestId`, `inputHash`, модель и версия промпта сохраняются в метаданных каждого рецепта.
- **Общий контракт.** Zod-схемы в `packages/contracts` — единственный источник правды: из них собираются TypeScript-типы, OpenAPI, JSON-фикстуры для Android-тестов; бэкенд валидирует ими и вход, и JSON от модели.
- **Каталог из открытого источника.** 1301 рецепт из русского Викиучебника (CC BY-SA 4.0) с атрибуцией, словарь из 973 канонических ингредиентов, отчёт сборки и воспроизводимый пайплайн.
- **Защита от ботов и расхода лимита модели.** Жёсткий лимит AI-запросов на IP (фраза «хочу…, есть…» стоит 2 единицы, обычный подбор — 1), общий лимит API на IP, глобальный дневной бюджет обращений к LLM в SQLite (переживает перезапуск) и перезапись `X-Forwarded-For` в Caddy, чтобы нельзя было подделать IP. При исчерпании бюджета сервер по возможности отдаёт рецепт из каталога без вызова AI.
- **Автодеплой.** Push в `main` → проверки → Docker-образы → доставка на VPS по SSH → `docker compose up` → health/smoke с проверкой версии = SHA коммита → автоматический откат при провале. Секреты — только в GitHub Secrets и `/opt/fridge-chef/.env` (chmod 600). Android-APK в GitHub Actions автоматически не собирается — только локально/вручную (см. раздел Android).
- **Поднимается с нуля одной командой.** `deploy/bootstrap.sh` на чистом VPS ставит Docker, копирует проект, собирает образы, запускает контейнеры и ждёт health. После перезагрузки VPS всё поднимается само (`restart: unless-stopped` + `systemctl enable docker`).

## Архитектура

```
        Веб (React + Vite)                 Android (Kotlin + Compose, APK)
        приложение в браузере               собирается локально/вручную
                 │                                       │
                 └────────── HTTPS /api/v1/* ────────────┘
                                    │
                         Caddy (TLS Let's Encrypt, статика веба)
                                    │  /api/*
                         Fastify API (TypeScript, Node 24)
                          │            │              │
                   каталог 1301   SQLite (volume)   AiProvider ──▶ DeepSeek API
                   рецепт + словарь  история          ключ только на сервере
```

Один домен: Caddy отдаёт статику веба и проксирует `/api/*` в API; API наружу не опубликован.

### Структура монорепы

```
apps/
  api/        Fastify + TypeScript: REST API, retrieval, AI-оркестрация, агент-помощник, RAG, мониторинг, SQLite (node:sqlite)
    src/assistant/  инструменты (JSON Schema + Zod), промпт, агентный цикл и подтверждения
    src/monitoring/ метрики Prometheus, журнал LLM/инструментов/ошибок, сводка и алерты, инъекция сбоя
    src/rag.ts      BM25-индекс по каталогу и словарю для RAG
    src/auth.ts     пароли scrypt, токены сессий, cookie и Bearer
    src/menu.ts     детерминированный подбор меню на неделю и агрегация корзины
  web/        React 19 + Vite + TypeScript (вкладки «Меню на неделю», «AI-помощник»; вход/регистрация и баннер cookie)
  android/    Kotlin + Jetpack Compose + Material 3, kotlinx.serialization, HttpURLConnection
packages/
  contracts/  Zod-схемы, константы, OpenAPI (openapi.json), общие JSON-фикстуры
  api-client/ типизированный клиент: веб, smoke-тесты, бенчмарк
catalog/
  recipes.json     1301 рецепт (CC BY-SA 4.0), ~5 МБ
  ingredients.json словарь 973 канонических ингредиентов и синонимов
  REPORT.md        воронка сборки, категории, топ ингредиентов
  SOURCES.md       ссылка и ревизия Викиучебника для каждого рецепта
  LICENSE          CC BY-SA 4.0
tools/
  catalog/    fetch-pages → extract → build-dictionary → build-catalog → validate
  bench/      замер на 20 запросах (docs/BENCH.md)
  monitoring/ агент-наблюдатель (CLI + демон): сводки по расписанию, алерты, вопросы по метрикам
deploy/
  Dockerfile.api, Dockerfile.web, Dockerfile.monitor, Caddyfile, docker-compose.yml, bootstrap.sh
  prometheus/ конфиг скрапинга API и Prometheus
  grafana/    provisioning datasource/дашборда и дашборд «Fridge Chef — AI и мониторинг»
.github/workflows/pipeline.yml   CI/CD: проверки, деплой (Android-APK в CI отключён)
docs/         BENCH.md, ASSISTANT.md, MONITORING.md, RELIABILITY.md, DAY35.md, bench.json, скриншоты (включая веб и Android с помощником, меню и cookie-баннер)
```

### Общий код между слоями

| Что | Где | Кто использует |
|---|---|---|
| Схемы запроса/ответа/ошибок, лимиты, подсказки, текст про базовые продукты | `packages/contracts/src` (Zod) | API (валидация входа и ответов LLM), веб, `api-client`, сборщик каталога |
| OpenAPI 3.1 | `packages/contracts/openapi.json` (генерируется из Zod, CI проверяет актуальность) | документация, будущие клиенты |
| Типизированный клиент | `packages/api-client` | веб, бенчмарк, smoke-тесты |
| Фикстуры ответов | `packages/contracts/fixtures/*.json` | тесты контрактов (TS) и `ContractFixturesTest` (Android) |
| Параметры UI | `GET /api/v1/meta` (лимиты, `timeOptions`, `suggestedIngredients`, `pantryAssumption`) | веб и Android получают одни и те же значения с сервера |

Android-модели повторяют контракт и проверяются теми же фикстурами, что и TypeScript: если контракт изменился, а Android — нет, `ContractFixturesTest` упадёт при локальном запуске `./gradlew :app:testDebugUnitTest`.

## AI-пайплайн

1. **Валидация входа** (`GenerateRecipeRequestSchema`): 1–15 продуктов, время 10–180 мин, 1–8 порций, пожелание до 200 символов, `excludeCatalogIds` до 30.
2. **Нормализация ингредиентов** по словарю: «яйца» → `yaytso`, «помидоры» → `pomidor`, «куриная грудка» → `kuritsa`; запасной вариант — грубый стеммер для падежных форм.
3. **Retrieval по каталогу (код, без LLM):** для каждого рецепта считаются покрытие обязательных ингредиентов (`coverage`), доля использованных продуктов пользователя (`usage`) и число недостающих; жёсткие фильтры — время и `excludeCatalogIds`. Берётся до 8 кандидатов с разнообразием по категориям.
4. **LLM-выбор (DeepSeek, `recipes.select.v1`):** модель получает запрос и топ-8 кандидатов и возвращает `{decision: "catalog", catalogId, reason}` или `{decision: "generate", reason}`. `catalogId` обязан быть из списка; ответ валидируется Zod, при ошибке — один ремонтный запрос. Текст, шаги и количества каталожного рецепта берутся **из каталога**, не из ответа модели; порции пересчитываются детерминированно.
5. **Генерация (DeepSeek, `recipes.generate.v1`):** если кандидатов нет или модель решила, что они не подходят, модель придумывает рецепт в JSON-режиме. Сервер проверяет схему, `timeMinutes ≤ доступного времени`, точное число порций, наличие `reason`; один ремонтный ретрай. Флаги `have` и `pantry` пересчитываются детерминированно.
6. **Сохранение:** каждый успешный результат — снапшот в SQLite с `source`, `catalogId`, `model`, `promptVersion`, `inputHash`, `client`, `requestId`, `latencyMs`.
7. **Деградация:** если LLM недоступен, но кандидаты в каталоге есть — возвращается лучший по score с `aiUsed: false` и пометкой в UI. Если кандидатов нет — `502 AI_UNAVAILABLE` по контракту ошибок.

### Поиск одной фразой

`POST /api/v1/recipes/query` с телом `{"query": "Хочу суп без духовки, у меня есть курица, картофель и лук"}`:

1. **Разбор фразы (DeepSeek, `recipes.parse_query.v1`):** модель возвращает `{ingredients, timeMinutes, servings, note}`; ответ проверяется `QueryParseDraftSchema` с одним ремонтным ретраем. Продукты чистятся от количеств и дублей (до 15), время приводится к одному из `15 / 30 / 45 / 60` (по умолчанию 30, «быстро» → 15), порции — к 1–8 (по умолчанию 2), пожелание обрезается до 200 символов.
2. Если во фразе не нашлось ни одного продукта — `400 QUERY_NOT_UNDERSTOOD` с подсказкой, как переформулировать; если модель недоступна — `502 AI_UNAVAILABLE`.
3. Нормализованные параметры запускают тот же гибридный подбор, что и обычный `POST /recipes` (каталог → выбор AI → генерация), и сохраняются в общую историю. Ответ — `{recipe, parsed}`; `latencyMs` в `recipe.meta` включает и разбор фразы.
4. Веб и Android подставляют `parsed` в форму (продукты, время, порции, пожелание) — видно, «что понял сервис», и можно сразу нажать «Ещё вариант» или поправить запрос вручную.

Базовые продукты (**соль, перец, вода, растительное масло**) считаются имеющимися: они не попадают в «докупить». Это явно написано в UI и в `/meta`.

### AI-помощник: инструменты, RAG и подтверждения

Помощник — полноценный агент внутри продукта, а не отдельный чат с промптом. Полное описание — [docs/ASSISTANT.md](docs/ASSISTANT.md).

<p align="center">
  <img src="docs/screenshots/web-assistant.png" width="62%" alt="Веб: помощник вызвал search_recipes и save_favorite, ждёт подтверждения" />
  <img src="docs/screenshots/android-assistant.png" width="30%" alt="Android: карточка подтверждения добавления продуктов в список покупок" />
</p>

- **Инструменты бэкенда.** `search_recipes` (найти по словам и/или продуктам), `filter_recipes` (отфильтровать по категории, времени, продукту, тегу, кухне), `count_recipes` (посчитать), `get_recipe` (полный рецепт по id из каталога или истории), `list_favorites`, `get_shopping_list` — читающие; `save_favorite`, `add_to_shopping_list`, `update_shopping_item` — изменяющие; `ask_clarification` — уточняющий вопрос. Модель сама выбирает инструмент и аргументы (DeepSeek function calling), сервер валидирует аргументы Zod-схемами и возвращает результат в модель; цикл — до 6 шагов.
- **RAG.** `KnowledgeBase` (`apps/api/src/rag.ts`) индексирует 1301 рецепт и 973 статьи словаря (BM25 + русский стемминг + расширение по каноническим id продуктов: «картошка» → `kartofel`). К каждому сообщению в system-промпт добавляются топ-5 релевантных фрагментов с id рецептов; тот же индекс использует `search_recipes`.
- **Подтверждение изменений.** Вызов изменяющего инструмента не выполняется: сервер создаёт `pending_actions` и возвращает `pendingConfirmation` (заголовок, описание, детали). В вебе и Android показывается карточка «Подтвердить / Отменить»; только `POST /assistant/confirm` выполняет действие (или отменяет его). Подтверждение живёт 15 минут, повторное — `409`, до подтверждения избранное и список покупок не меняются.
- **Уточнение и отказ.** Если не хватает данных («Добавь продукты в список покупок»), модель вызывает `ask_clarification` и не выбирает наугад. Если инструмент вернул ошибку (несуществующий id, внутренняя ошибка), модель получает `{ok:false,error}` и честно сообщает о проблеме, а не выдумывает результат.
- **Один API — два клиента.** Веб и Android показывают трассу вызовов (инструмент, аргументы, статус, результат), карточку подтверждения и общие избранное/список покупок; один и тот же сценарий с `X-Client: web` и `android` даёт одинаковые вызовы и результат. Веб восстанавливает диалог после перезагрузки, Android хранит его в `ViewModel`.
- **Защита.** `POST /assistant/chat` списывает 3 единицы AI-лимита на IP; каждый шаг агента (вызов LLM) учитывается в дневном бюджете `ai_usage`; `confirm` модель не вызывает.

### Меню на неделю

`POST /api/v1/menus` с телом `{"ingredients":["яйца","помидоры","сыр","лук","картофель"],"days":5,"timeMinutes":45,"servings":2,"note":"ужины без духовки"}`:

1. **Фильтры без LLM.** Время и `excludeCatalogIds`; категории по умолчанию — основные блюда, супы, салаты, завтраки и закуски (соусы/напитки/десерты/выпечка — только по пожеланию); «ужин» убирает завтраки, «без духовки» исключает рецепты с духовкой/запеканием, «вегетарианское»/«веганское» — мясо, рыбу (и яйца/молочное для вегана).
2. **Жадный выбор по дням.** На каждом дне оценка = покрытие домашних продуктов, доля задействованных продуктов, штраф за новые недостающие продукты и бонус за уже попавшие в корзину, разнообразие категорий и штраф за похожие блюда. Детерминированно, ~3–15 мс на каталоге 1301, без расхода AI-лимита и бюджета.
3. **Корзина.** Количества пересчитываются под порции и складываются по продукту и совместимым единицам (г/кг, мл/л; штучное округляется до целых), строки помнят дни. `POST /menus/:id/shopping-list` добавляет корзину в личный список покупок, пропуская уже открытые позиции.
4. **История.** Меню сохраняется в таблице `menus` с владельцем; `GET /menus` и `GET /menus/:id` возвращают только свои (или гостевые без входа).

### Аккаунты и согласие на cookie

- `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`. Пароль — scrypt с солью, в БД только хеш; сессия — случайный токен, в таблице `sessions` хранится только его SHA-256, живёт 30 дней. Веб получает HttpOnly-cookie `fc_session` (`SameSite=Lax`, `Secure` за HTTPS), API/Android — `Authorization: Bearer <token>`.
- Все личные таблицы (`recipes`, `favorites`, `shopping_items`, `pending_actions`, `assistant_conversations`, `menus`) привязаны к `user_id`; у избранного составной ключ `(user_id, recipe_id)`. Чужие объекты по id отвечают `404`. Старая база дня 34 мигрирует автоматически: её данные остаются в общем legacy-пространстве `guest`.
- **Гостевые профили.** Анонимный браузер после согласия на cookie получает HttpOnly-cookie `fc_guest` (токен 24 байта, `SameSite=Lax`, `Max-Age=180 дней`, `Secure` за HTTPS); в БД хранится только `guest_<sha256(токен)>`, поэтому утечка базы не даёт готовой cookie. Android при первом запуске генерирует такой же токен и хранит его в `SharedPreferences`, передавая в заголовке `X-Guest-Token`; API-клиенты могут делать так же. Клиенты без cookie и заголовка (curl, smoke-тесты) работают с общим legacy-владельцем `guest` — для обратной совместимости.
- **Перенос в аккаунт.** При `POST /auth/register` или `POST /auth/login` с гостевой cookie/токеном сервер в одной транзакции переносит `recipes`, `favorites` (без дублей), `shopping_items`, `pending_actions`, `assistant_conversations` и `menus` на `user_id` и очищает `fc_guest` (для cookie-браузера). Общий legacy-`guest` никогда не переносится.
- В вебе при первом визите показывается баннер «Мы используем cookie»: **«Принять»** или **«Только гость»**. Согласие хранится в `localStorage`; до него `X-Cookie-Consent` не отправляется и `fc_guest` не выдаётся, диалог входа показывает экран согласия и не отправляет register/login, а сервис остаётся в общем гостевом режиме. Подробности — [docs/DAY35.md](docs/DAY35.md).
- **Вход в Android.** В шапке главного экрана — чип «Войти» / имя пользователя и диалог аккаунта с «Выйти». Формы входа и регистрации повторяют веб. Токен сессии хранится в `SharedPreferences` (файл `fridge_chef_session`) и передаётся в каждом запросе как `Authorization: Bearer`; после входа/выхода личные данные (история, избранное, покупки, диалог помощника) перезагружаются.

**Один и тот же запрос с веба и Android** даёт одинаковый `inputHash` (SHA-256 от нормализованных продуктов, времени, порций, пожелания и `excludeCatalogIds`) и разные `requestId`/`client`. Метаданные видны в карточке рецепта и в логе API.

### Каталог

- Источник: [русский Викиучебник](https://ru.wikibooks.org/wiki/Категория:Рецепты), 1402 страницы, лицензия **CC BY-SA 4.0**.
- Воронка: 1402 страницы → 17 не разобрались при извлечении → 53 отклонены как непригодные → 30 отсеяны гейтом качества → 1 дубликат → **1301 рецепт**.
- В среднем 8.0 ингредиентов и 6.2 шага на рецепт; 1025 рецептов используют базовые продукты; 967 уникальных ингредиентов задействовано в рецептах, словарь — 973 позиции.
- Категории: основные блюда 444, соусы 181, супы 173, закуски 142, выпечка 128, десерты 112, салаты 71, напитки 32, завтраки 18. Подробнее — [catalog/REPORT.md](catalog/REPORT.md), атрибуция — [catalog/SOURCES.md](catalog/SOURCES.md).
- КБЖУ есть только у 3 рецептов, где оно было в исходнике; у AI-рецептов это оценка модели с пометкой «примерно». Время приготовления там, где его не было в тексте, оценено моделью на этапе сборки.
- Каталог и словарь лежат в репозитории и попадают в Docker-образ; в рантайме никаких запросов к Викиучебнику нет. Времена и порции в каталоге — базовые; при запросе на другое число порций числовые количества пересчитываются.

Пересобрать каталог (нужны сеть и `DEEPSEEK_API_KEY` в локальном `.env`; кэши в `.cache/catalog` не коммитятся):

```bash
npm run catalog:fetch
npm run catalog:extract -- --concurrency 12   # ~5 минут, ~$1.3 на DeepSeek
npm run catalog:dictionary                    # кластеризация 1977 названий в 973 канонических продукта
npm run catalog:build
npm run catalog:validate
```

### Замер на 20 запросах

Полная таблица — [docs/BENCH.md](docs/BENCH.md). Кратко (`tools/bench/bench.ts`, живой API + DeepSeek, каталог 1301):

| Показатель | Значение |
|---|---:|
| Успешных ответов | 20/20 |
| Выбрано из каталога | 10/20 |
| Придумано AI | 10/20 |
| Типовые наборы (q01–q13), попавшие в каталог | 8/13 |
| Среднее время ответа: каталог | ~0.8 с |
| Среднее время ответа: генерация | ~3.0 с |

## API

База: `/api/v1`. Полная спецификация — [packages/contracts/openapi.json](packages/contracts/openapi.json).

| Метод | Путь | Назначение |
|---|---|---|
| `GET` | `/health` | `{status, version, catalogSize, catalogVersion, time}` — используется healthcheck'ами и smoke-тестом деплоя |
| `GET` | `/meta` | лимиты, варианты времени, подсказки продуктов, текст про базовые продукты |
| `POST` | `/auth/register` | `{email, password, name?}` → `{user, token, expiresAt}` + HttpOnly-cookie сессии; `409 EMAIL_TAKEN` |
| `POST` | `/auth/login` | `{email, password}` → `{user, token, expiresAt}` + cookie; `401 INVALID_CREDENTIALS` |
| `POST` | `/auth/logout` | завершить текущую сессию и очистить cookie |
| `GET` | `/auth/me` | текущий пользователь или `{user: null}` для гостя |
| `POST` | `/menus` | меню на неделю: `{ingredients?, days?, timeMinutes?, servings?, note?, excludeCatalogIds?}` → меню, корзина, статистика (201); без LLM |
| `GET` | `/menus?limit=10` | сохранённые меню пользователя (или гостя), `limit` 1–20 |
| `GET` | `/menus/:id` | сохранённое меню по id (чужое — 404) |
| `POST` | `/menus/:id/shopping-list` | добавить корзину меню в список покупок без дублей |
| `POST` | `/recipes` | подобрать/сгенерировать рецепт по структурированному запросу, сохранить в историю; заголовок `X-Client: web\|android\|api\|test` |
| `POST` | `/recipes/query` | то же самое одной фразой: `{query: "Хочу суп, у меня есть курица, картофель и лук"}` → `{recipe, parsed}` |
| `GET` | `/recipes?limit=20` | история рецептов: личная с токеном/cookie, гостевая без входа, `limit` 1–50 |
| `GET` | `/recipes/:id` | рецепт из истории (чужой — 404) |
| `POST` | `/assistant/chat` | сообщение AI-помощнику: `{message, conversationId?}` → ответ, трасса вызовов инструментов, `pendingConfirmation`; статусы `completed` / `needs_clarification` / `awaiting_confirmation` |
| `POST` | `/assistant/confirm` | `{confirmationId, approve}` — выполнить или отменить изменение данных |
| `GET` | `/assistant/conversations/:id` | сообщения диалога с помощником и актуальное подтверждение |
| `GET` | `/favorites` | избранные рецепты пользователя (личные с аккаунтом, гостевые без входа) |
| `DELETE` | `/favorites/:recipeId` | удалить один рецепт из избранного → обновлённый список; чужой/отсутствующий — `404 FAVORITE_NOT_FOUND` |
| `DELETE` | `/favorites` | очистить всё избранное пользователя → пустой список |
| `GET` | `/shopping-list` | список покупок пользователя: `items`, `total`, `openCount` |
| `POST` | `/shopping-list/:id/done` | `{done: true\|false}` — отметить пункт купленным или вернуть в список → обновлённый список |
| `DELETE` | `/shopping-list/:id` | удалить один пункт списка покупок |
| `DELETE` | `/shopping-list` | очистить список покупок целиком |

```bash
# Обычный структурированный запрос
curl -sS -X POST http://127.0.0.1:8080/api/v1/recipes \
  -H 'content-type: application/json' -H 'x-client: api' \
  -d '{"ingredients":["яйца","помидоры","сыр"],"timeMinutes":30,"servings":2,"note":"без духовки"}'

# Одной фразой
curl -sS -X POST http://127.0.0.1:8080/api/v1/recipes/query \
  -H 'content-type: application/json' -H 'x-client: api' \
  -d '{"query":"Хочу суп без духовки, у меня есть курица, картофель и лук"}'
```

Ответ `/recipes/query` (201): `{"recipe": { ... }, "parsed": {"ingredients":["курица","картофель","лук"],"timeMinutes":30,"servings":2,"note":"суп, без духовки"}}`.

Ответ `201`:

```json
{
  "id": "rcp_...",
  "source": "catalog",
  "title": "Сыр в тесте",
  "timeMinutes": 20,
  "servings": 2,
  "ingredients": [{ "name": "Сыр твёрдых сортов", "amount": "100 г", "have": true, "pantry": false }],
  "steps": ["..."],
  "kbjuPerServing": null,
  "tip": null,
  "reason": "Этот рецепт использует больше всего имеющихся продуктов и укладывается в 30 минут на 2 порции.",
  "catalog": { "id": "wb-11492", "sourceName": "Викиучебник", "sourceUrl": "https://ru.wikibooks.org/wiki/...", "license": "CC BY-SA 4.0", "revision": 255306 },
  "meta": { "requestId": "req_...", "client": "api", "aiUsed": true, "model": "deepseek-chat", "promptVersion": "recipes.select.v1", "inputHash": "b3f4d232...", "createdAt": "...", "latencyMs": 936 }
}
```

Ошибки всегда в едином формате `{"error":{"code","message","requestId"}}`: `VALIDATION_ERROR` (400), `QUERY_NOT_UNDERSTOOD` (400, во фразе нет продуктов), `RECIPE_NOT_FOUND` / `NOT_FOUND` / `CONVERSATION_NOT_FOUND` / `CONFIRMATION_NOT_FOUND` (404), `CONFIRMATION_ALREADY_RESOLVED` / `CONFIRMATION_EXPIRED` (409), `RATE_LIMITED` (429 + `Retry-After`), `AI_BUDGET_EXCEEDED` (429, исчерпан дневной лимит обращений к LLM), `AI_UNAVAILABLE` / `AI_INVALID_OUTPUT` (502), `INTERNAL_ERROR` (500). `X-Request-Id` возвращается в каждом ответе.

Пример запроса к помощнику и подтверждения действия:

```bash
curl -sS -X POST http://127.0.0.1:8080/api/v1/assistant/chat \
  -H 'content-type: application/json' -H 'x-client: web' \
  -d '{"message":"Найди рецепт сырников до 30 минут и сохрани первый в избранное"}'
# В ответе будет pendingConfirmation.id — подтвердите его:
curl -sS -X POST http://127.0.0.1:8080/api/v1/assistant/confirm \
  -H 'content-type: application/json' -H 'x-client: android' \
  -d '{"confirmationId":"conf_…","approve":true}'
```

## Защита от ботов и лимиты

Модель платная, поэтому защита многослойная — снаружи и на стороне API:

| Слой | Что делает | Настройки по умолчанию |
|---|---|---|
| AI-лимит на IP | Fixed-window лимит только на AI-эндпоинты: `POST /recipes` списывает 1 единицу, `POST /recipes/query` (разбор фразы + выбор/генерация) — 2, `POST /assistant/chat` (агентный цикл) — 3 | `AI_RATE_LIMIT_MAX=12` за `AI_RATE_LIMIT_WINDOW_MS=600000` (10 минут); при превышении — `429 RATE_LIMITED` + `Retry-After` |
| Дневной бюджет AI | Глобальный счётчик фактических вызовов LLM (включая ремонтные ретраи и каждый шаг агента-помощника) по дню UTC; хранится в таблице `ai_usage` SQLite, переживает перезапуск и перезагрузку VPS | `AI_DAILY_LIMIT=300` вызовов/день; `0` — выключить лимит |
| Общий лимит API на IP | Защита от простого перебора и скрейпинга: все `/api/v1/*`, кроме `/health` | `API_RATE_LIMIT_MAX=300` за `API_RATE_LIMIT_WINDOW_MS=60000` |
| Лимит входа и регистрации | Отдельный fixed-window лимит на `POST /auth/register` и `POST /auth/login` (защита от перебора пароля) | `AUTH_RATE_LIMIT_MAX=30` за `AUTH_RATE_LIMIT_WINDOW_MS=600000` (10 минут) |
| Честный IP | Caddy перезаписывает `X-Forwarded-For`/`X-Real-IP` реальным адресом клиента (`{remote_host}`), API доверяет прокси — подменить заголовок и обойти лимит по IP нельзя | `deploy/Caddyfile` |
| Сеть | UFW: снаружи открыты только 22 (только ключ), 80 и 443; API и Caddy admin (2019) не опубликованы | `ufw`, `deploy/docker-compose.yml` |

Что происходит при исчерпании дневного бюджета:
- если для структурированного запроса в каталоге есть кандидаты — сервер отдаёт лучший каталожный рецепт с `aiUsed: false` (без вызова LLM), деградация не тратит деньги;
- если нужен именно LLM (нет кандидатов или это разбор фразы `/recipes/query`) — `429 AI_BUDGET_EXCEEDED` с понятным сообщением; каталог, история и `/meta` продолжают работать.

Веб и Android показывают текст ошибки и `requestId`; ключ DeepSeek и лимиты живут только на сервере. Это не полноценный WAF/DDoS-фильтр: для публичного запуска с большим трафиком стоит добавить Cloudflare/Turnstile или авторизацию, но для демо-стенда лимиты + UFW + ключи закрывают основной риск расхода модели.

### Безопасность

Что уже сделано и проверено при аудите дня 35:

- **Аккаунты и сессии.** Пароли — scrypt со случайной солью, в БД только хеш; токен сессии (32 случайных байта) хранится в БД как SHA-256; веб — HttpOnly-cookie `fc_session` с `SameSite=Lax`, `Path=/`, `Max-Age=30 дней` и `Secure` за HTTPS-прокси; API/Android — `Authorization: Bearer`. Вход с несуществующим email тоже прогоняет scrypt (по хешу-заглушке), чтобы не раскрывать наличие аккаунта по времени; ответы login/register не раскрывают лишнего. Лимит попыток входа/регистрации — 30 за 10 минут на IP.
- **Изоляция данных.** Все личные таблицы и запросы привязаны к владельцу (`user_id`), чужие объекты по id отвечают `404`; подтверждения и диалоги помощника проверяют владельца; инструменты помощника работают только с данными `ctx.ownerId`. Изоляция покрыта тестами (Алиса, Боб, гость) и миграцией старой БД.
- **Заголовки и кэш.** Caddy отдаёт `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, а для веба — строгий `Content-Security-Policy` (`default-src 'self'`, без inline-скриптов и сторонних источников; Grafana и API исключены). Все ответы `/api/*` получают `Cache-Control: no-store`.
- **Служебный контур.** Наружу опубликованы только 80/443 (Caddy); API, Prometheus, Grafana и monitor-agent доступны только во внутренней сети Docker. Caddy перезаписывает `X-Forwarded-For`/`X-Real-IP`. Инъекция сбоя `/monitoring/fault` выключена без `FAULT_INJECTION_TOKEN` и сравнивает токен за постоянное время. Зависимости `npm audit --omit=dev` — 0 уязвимостей; секреты не попадают в репозиторий, Docker-контекст и APK; Android release — `allowBackup=false`, cleartext запрещён кроме локального эмулятора.
- **Остаточные риски (осознанные для демо-стенда).** Мониторинговые API (`/api/v1/monitoring/*`) и Grafana доступны публично в режиме анонимного Viewer (только метрики и стоимость, без пользовательских данных); общий legacy-`guest` действует только для клиентов без `fc_guest`/`X-Guest-Token` (curl, API без согласия на cookie, smoke-тесты); подтверждения email и восстановления пароля нет; лимитеры в памяти одного инстанса; `trustProxy` в Fastify доверяет прокси, что безопасно только пока API не опубликован наружу.

## Локальный запуск

Нужны Node.js 24+ и npm. Для Android — JDK 17+ и Android SDK (compileSdk 37).

```bash
cp .env.example .env          # впишите DEEPSEEK_API_KEY; .env в .gitignore
npm install
npm run build:libs
npm run dev:api               # http://127.0.0.1:8080 (читает .env из корня)
npm run dev:web               # http://127.0.0.1:5173 (Vite проксирует /api на 8080)
```

Без `DEEPSEEK_API_KEY` сервер поднимется, но AI-эндпоинты будут отвечать `502` (каталожная деградация работает только при наличии кандидатов). Для реальных запросов ключ нужен в `.env`.

Проверки:

```bash
npm run typecheck
npm test                      # контракты (9), api-client (7), API (64 теста на Fastify inject + scripted LLM), мониторинг (10)
npm run catalog:validate
npm run build                 # контракты, api-client, API, веб
```

Android:

```bash
cd apps/android
ANDROID_HOME=$HOME/Android/Sdk ./gradlew :app:testDebugUnitTest :app:assembleDebug \
  -Pfridge.apiBaseUrl=http://10.0.2.2:8080/api/v1 --no-daemon
# APK: app/build/outputs/apk/debug/app-debug.apk (applicationId ...fridgechef.debug)
```

`10.0.2.2` — это localhost компьютера из эмулятора Android. Для release-сборки адрес API задаётся через `-Pfridge.apiBaseUrl=https://84-243-180-54.sslip.io/api/v1` или переменную `FRIDGE_API_BASE_URL`. **В GitHub Actions APK больше не собирается автоматически** — собирайте локально или вручную:

```bash
cd apps/android
ANDROID_HOME=$HOME/Android/Sdk ./gradlew :app:testDebugUnitTest :app:assembleRelease \
  -Pfridge.apiBaseUrl=https://84-243-180-54.sslip.io/api/v1 --no-daemon
# APK: app/build/outputs/apk/release/app-release.apk
```

Release-APK подписывается debug-ключом (для магазина добавьте собственный keystore). Ключ DeepSeek в APK не попадает — приложение ходит только в наш API. В release-APK с адресом `https://84-243-180-54.sslip.io/api/v1` работают вход, регистрация и личные история/избранное/покупки/диалоги; меню на неделю пока только в вебе.

Docker Compose локально (без TLS):

```bash
# в .env: DEEPSEEK_API_KEY=..., APP_DOMAIN=:80, HTTP_PORT=8080, HTTPS_PORT=8443
docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
curl http://127.0.0.1:8080/api/v1/health
```

## Деплой на VPS

### Что нужно

- VPS с Ubuntu 22.04/24.04 (или другим Linux с systemd и apt): 1–2 vCPU, 2 ГБ RAM, 10 ГБ диска достаточно — тяжёлая сборка идёт в CI, на VPS только Caddy, Node API и SQLite.
- SSH-доступ с правами root или `sudo` без пароля (ключ, например `~/.ssh/vps`).
- Открытые порты 80 и 443; A-запись домена указывает на IP VPS. Если своего домена нет, подойдёт `203-0-113-10.sslip.io` (IP с дефисами + `.sslip.io`) — Caddy выпустит сертификат Let's Encrypt.
- Репозиторий на GitHub; Actions включены.

### Секреты GitHub Actions

Добавьте в **Settings → Secrets and variables → Actions → Secrets**:

| Секрет | Значение |
|---|---|
| `VPS_HOST` | IP или хост VPS |
| `VPS_USER` | SSH-пользователь (например, `root` или `ubuntu`) |
| `VPS_SSH_KEY` | приватный SSH-ключ целиком (с `-----BEGIN ...-----`) |
| `VPS_PORT` | необязательно, по умолчанию 22 |
| `DEEPSEEK_API_KEY` | ключ DeepSeek; в репозиторий не попадает |
| `APP_DOMAIN` | домен без схемы, например `fridge.example.com` |

Необязательные **Variables**: `DEEPSEEK_MODEL` (по умолчанию `deepseek-chat`), `DEEPSEEK_BASE_URL`, `DAILY_BUDGET_USD`, `LLM_PRICE_INPUT_PER_1M_USD`, `LLM_PRICE_OUTPUT_PER_1M_USD`, `ALERT_*`, `REPORT_*`. Необязательные **Secrets** для каналов агента-наблюдателя: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ALERT_WEBHOOK_URL`, `REPORT_WEBHOOK_URL`, `FAULT_INJECTION_TOKEN`. Пока основные секреты не заданы, job `prepare` выставляет `deploy_ready=false`, и деплой пропускается с уведомлением — остальные проверки зелёные.

### Первый запуск на чистом VPS — одной командой

Из корня репозитория (ключ и домен можно не передавать в строке, а положить в локальный `.env`, который не коммитится):

```bash
DEEPSEEK_API_KEY=sk-... APP_DOMAIN=fridge.example.com \
  ./deploy/bootstrap.sh root@203.0.113.10 --identity ~/.ssh/vps
```

Скрипт: проверит SSH → поставит Docker и compose-плагин, включит автозапуск Docker → скопирует проект в `/opt/fridge-chef` (без `.git`, `node_modules`, Android и кэшей) → создаст `/opt/fridge-chef/.env` с правами 600 → соберёт образы и поднимет контейнеры → будет ждать `https://<домен>/api/v1/health` (или HTTP, если `APP_DOMAIN=:80`). Повторный запуск идемпотентен. Скрипт печатает итоговый URL и health-JSON.

### Что происходит после push в main

`.github/workflows/pipeline.yml`:

1. **`node-checks`** — `npm ci`, сборка общих пакетов, проверка актуальности OpenAPI/фикстур, typecheck, тесты, `catalog:validate`, сборка веба, скан секретов gitleaks.
2. **`prepare`** — проверяет, что ветка `main` и все секреты деплоя заданы.
3. **`deploy`** (ветка `main`, `day33-monitoring`, `day34-reliability` или `day35-accounts-menu` и при наличии секретов, после успеха `node-checks` и `prepare`):
   - собирает Docker-образы `fridge-chef-api:<sha>`, `fridge-chef-web:<sha>` и `fridge-chef-monitor:<sha>`;
   - доставляет их на VPS через `docker save | gzip | ssh … docker load` — без registry и лишних токенов;
   - синхронизирует `deploy/docker-compose.yml`, `deploy/prometheus/` и `deploy/grafana/` в `/opt/fridge-chef/deploy` и обновляет `.env` (chmod 600, `IMAGE_TAG=<sha>`, переменные мониторинга и каналов);
   - `docker compose up -d --no-build --remove-orphans` — поднимает API, Caddy, Prometheus, Grafana и monitor-agent (образы Prometheus/Grafana подтягиваются один раз);
   - ждёт, пока `https://<APP_DOMAIN>/api/v1/health` вернёт `version == <sha>` (до 2 минут), проверяет `/meta`, главную страницу, `/api/v1/monitoring/summary`, `/api/v1/monitoring/alerts`, health Grafana `/grafana/api/health` и что агент записал стартовую сводку, затем делает один AI-smoke-запрос;
   - при провале health-теста автоматически возвращает предыдущий `IMAGE_TAG` из `.env` и поднимает его (`up -d --no-build`), job падает.

Секреты не хранятся в репозитории: в нём только `.env.example`, `.env*` и keystore-файлы в `.gitignore`, а CI дополнительно прогоняет gitleaks. Ключ DeepSeek есть только в GitHub Secrets и `/opt/fridge-chef/.env` на VPS; в Docker-образы, веб-бандл, APK и логи он не попадает (в логах — только факт `deepseekConfigured`).

### Перезагрузка VPS

- Docker включён в автозапуск (`systemctl enable --now docker` в `bootstrap.sh`).
- У сервисов `restart: unless-stopped`, healthcheck у API, `depends_on: condition: service_healthy` у веба.
- Данные — в named volume `fridge_data` (SQLite), сертификаты Caddy — в `caddy_data`/`caddy_config`.

Проверка:

```bash
ssh root@<VPS_HOST> reboot
# через ~30–60 секунд:
curl -fsS https://<APP_DOMAIN>/api/v1/health
curl -fsS 'https://<APP_DOMAIN>/api/v1/recipes?limit=5'   # история сохранилась
```

### Ручной откат

```bash
ssh root@<VPS_HOST>
cd /opt/fridge-chef
# посмотреть доступные теги образов:
docker images | grep fridge-chef
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=<предыдущий-sha>/' .env
docker compose -f deploy/docker-compose.yml --env-file .env up -d --no-build --remove-orphans
```

## Проверка

Локально проверено (и воспроизводится командами из репозитория):

- `npm test` — 64 теста API: 56 прежних (подбор, генерация, разбор фразы, деградация, лимиты, бюджет, помощник, мониторинг, кэш, очередь, таймауты) + 8 в `apps/api/test/auth-menu.test.ts` (регистрация/вход/выход с cookie и Bearer; изоляция истории, избранного, покупок, диалогов и меню между двумя пользователями и гостем; миграция старой БД; подбор меню, масштабирование порций и агрегация корзины; фильтры и валидация; добавление корзины в список покупок без дублей; гостевые профили по `fc_guest`/`X-Guest-Token`, их изоляция и перенос данных в аккаунт; удаление одного/всех избранных и пунктов списка покупок, отметка «куплено» и изоляция владельцев), 9 тестов контрактов (фикстуры `auth-me.json`, `menu.json`, OpenAPI, схема `ShoppingItemDoneRequest`) и 7 тестов `api-client`; `catalog:validate` — 1301 рецепт, 0 ошибок; `ContractFixturesTest` в Android — 10 тестов (включая `auth-me.json`), `:app:testDebugUnitTest` и `:app:assembleDebug` собираются.
- Меню на неделю и аккаунты проверены в headless Chrome на реальном каталоге 1301 и локальном API: баннер «Мы используем cookie» → «Только гость» → «Войти» показывает экран согласия → «Разрешить cookie и продолжить» → регистрация «Алиса» → вкладка «Меню на неделю» («яйца, помидоры, сыр, лук, картофель», 5 дней, 45 минут, 2 порции, «ужины без духовки») → меню за ~12 мс без LLM (5 блюд, 5 из 5 домашних продуктов задействовано, 8 позиций докупить, 4 продукта повторяются) → «Добавить в список покупок» → 8 позиций в личном списке покупок (виден во вкладке «AI-помощник» с подписью «Личные для вашего аккаунта») → после перезагрузки сессия сохраняется (cookie `fc_session` HttpOnly, SameSite=Lax, `document.cookie` пуст), баннер больше не показывается. Изоляция пользователей и гостя, миграция старой БД и агрегация количеств покрыты тестами `auth-menu.test.ts`. Подробности — [docs/DAY35.md](docs/DAY35.md).
- AI-помощник проверен на реальном DeepSeek и каталоге 1301 в вебе (headless Chrome) и Android-эмуляторе (APK установлен через adb): «Найди рецепт сырников до 30 минут и сохрани первый в избранное» → `search_recipes` (`wb-1163`) → `save_favorite` → карточка подтверждения, до подтверждения избранное пусто → «Подтвердить» → «Готово: рецепт «Сырники» добавлен в избранное.». «Добавь продукты в список покупок» → `ask_clarification` без выдумывания; в Android на неоднозначный запрос «Найди сырники до 30 минут и сохрани в избранное» (два подходящих рецепта) помощник сам уточнил, какой рецепт сохранить. «Открой рецепт с id wb-nope-404 и скажи, сколько в нём калорий» → инструмент вернул `RECIPE_NOT_FOUND` (статус `error`), помощник сообщил, что рецепт не найден, и не назвал калории. С Android «Отметь молоко купленным» → `get_shopping_list → update_shopping_item` с реальным `itemId` → подтверждение → пункт отмечен купленным; избранное и список покупок с Android появились в вебе, диалог в вебе восстановился после перезагрузки. Подробный разбор — [docs/ASSISTANT.md](docs/ASSISTANT.md).
- Один и тот же запрос `["яйца","помидоры","сыр"], 30 мин, 2 порции` с веба и с Android-эмулятора (APK установлен через adb) вернул карточку «Сыр в тесте» из каталога; `inputHash` совпал (`b3f4d232af…`), `requestId` и `client` различаются; запись с Android появилась в истории веба и наоборот.
- Поиск одной фразой проверен на реальном DeepSeek из веба («Хочу суп без духовки, у меня есть курица, картофель и лук» → `parsed` с продуктами, временем 30, 2 порциями и пожеланием «суп, без духовки», рецепт «Куриный суп с картофелем и луком») и из Android-эмулятора (английская фраза про быстрый суп с курицей, картофелем и луком → 15 минут, 2 порции, рецепт «Быстрый куриный суп с картофелем и луком»); форма в обоих клиентах заполнилась разобранными параметрами.
- Docker Compose-стек (api + web/Caddy) поднят локально: `GET /` отдаёт SPA, `POST /api/v1/recipes` через Caddy возвращает рецепт и сохраняет его в volume; после `docker restart` контейнеров health и история на месте.
- `tools/bench/bench.ts`: 20/20 успешных ответов, 10 из каталога, 10 сгенерировано — см. [docs/BENCH.md](docs/BENCH.md).
- Мониторинг проверен локальным Docker Compose: Prometheus скрапит `/metrics`, Grafana отдаёт провижиненный дашборд (`/grafana/api/health` → `database: ok`), реальные запросы к DeepSeek дали 6 обращений к модели, 12 233 токена, $0.00396774, p95 2.15 с и `search_recipes — 1` в сводке. Инъекция `fail_llm` сломала модель: два запроса вернули `502 AI_UNAVAILABLE`, агент-наблюдатель сам отправил алерт `llm_error_rate` (25% = 2/8) и `api_5xx_errors`, а `agent.mjs ask "Что происходит?"` нашёл причину по метрикам (тип `unavailable`, операции `parse_query`, 5xx `AI_UNAVAILABLE`). Подробности и результаты — [docs/MONITORING.md](docs/MONITORING.md).

Проверено на живом VPS (`/opt/fridge-chef`, первичный деплой через `deploy/bootstrap.sh`):

- `https://84-243-180-54.sslip.io/api/v1/health` → `200`, каталог 1301; сертификат Let's Encrypt на `84-243-180-54.sslip.io` (Caddy, автообновление); HTTP → HTTPS редирект 308.
- Один и тот же запрос `["яйца","помидоры","сыр"], 30 мин, 2 порции` с `X-Client: web` и `X-Client: android` на боевом API → обе карточки «Сыр в тесте» (каталог `wb-11492`), `inputHash` совпал (`b3f4d232afa46157…`), `requestId` разные.
- `POST /api/v1/recipes/query` на боевом API: «Хочу суп без духовки, у меня есть курица, картофель и лук» → `parsed` (курица, картофель, лук; 30 мин; 2 порции; «суп, без духовки») → рецепт «Куриный суп с картофелем и луком».
- Снаружи открыты только 22, 80 и 443 (`8080`, `3000`, `9090`, `9100`, `5432`, `6379`, `2019` фильтруются UFW); на хосте слушают только sshd и docker-proxy на 80/443.
- SSH: вход только по ключу (`PasswordAuthentication no`, `PermitRootLogin prohibit-password`), проверено — попытка только по паролю получает `Permission denied (publickey)`.
- Перезагрузка VPS (`reboot`): health вернулся через ~12 секунд, контейнеры `api` (healthy) и `web` поднялись сами, история из SQLite (3 записи) сохранилась.
- Создан swap 2 ГБ; `deploy/bootstrap.sh` на чистом VPS отработал целиком (Docker установлен, образы собраны, контейнеры запущены, health дождались).
- День 35 задеплоен из ветки `day35-accounts-menu` (без слияния в `main`): `https://84-243-180-54.sslip.io/api/v1/health` → `version` = SHA коммита (каталог 1301), `GET /api/v1/auth/me` → `{"user":null}`, `POST /api/v1/menus` для гостя вернул меню из 2 блюд и корзину с `aiUsed:false`, в вебе есть вкладка «Меню на неделю» и баннер cookie. Release-APK с боевым API собран локально (вход, регистрация, личные данные).
- Мониторинг развёрнут на VPS из ветки `day33-monitoring` (без слияния в `main`): `https://84-243-180-54.sslip.io/api/v1/monitoring/summary?minutes=60` → `source: sqlite+prometheus`, `prometheus.reachable=true`, `apiTargetUp=true`; Grafana `https://84-243-180-54.sslip.io/grafana/` → 200 и `database: ok`, дашборд «Fridge Chef — AI и мониторинг» провижинится; агент-наблюдатель записал стартовую сводку (`/api/v1/monitoring/reports/latest` → `available: true`); после боевого `POST /api/v1/recipes` метрики показали 2 обращения к модели, 3 733 токена, $0.00108593, p95 990 мс, а `agent.mjs ask` на боевом API ответил по метрикам. Подробнее — [docs/MONITORING.md](docs/MONITORING.md).
- Защита от ботов активна на VPS: в контейнере `AI_RATE_LIMIT_MAX=12`, `AI_RATE_LIMIT_WINDOW_MS=600000`, `AI_DAILY_LIMIT=300`, `API_RATE_LIMIT_MAX=300`, `API_RATE_LIMIT_WINDOW_MS=60000`; Caddy перезаписывает `X-Forwarded-For`/`X-Real-IP`; после запроса `/recipes/query` счётчик `ai_usage` за день вырос на 2 (разбор фразы + выбор из каталога). На локальном Docker-стенде проверено, что запрос с поддельным `X-Forwarded-For` не обходит лимит (второй запрос с другим «IP» получает `429 RATE_LIMITED`).

Чек-лист для проверки после push (когда добавлены секреты GitHub Actions):

```bash
# 1. Health и версия = SHA последнего коммита в main
curl -fsS https://84-243-180-54.sslip.io/api/v1/health
# 2. Один и тот же запрос с разных клиентов; сверить inputHash/requestId в ответах
curl -fsS -X POST https://84-243-180-54.sslip.io/api/v1/recipes -H 'content-type: application/json' -H 'x-client: web' \
  -d '{"ingredients":["яйца","помидоры","сыр"],"timeMinutes":30,"servings":2}'
curl -fsS -X POST https://84-243-180-54.sslip.io/api/v1/recipes -H 'content-type: application/json' -H 'x-client: android' \
  -d '{"ingredients":["яйца","помидоры","сыр"],"timeMinutes":30,"servings":2}'
# 3. История общая
curl -fsS 'https://84-243-180-54.sslip.io/api/v1/recipes?limit=3'
```

## Ограничения и что можно улучшить

- Аккаунты без подтверждения email, восстановления пароля, ролей и админки: мониторинг остаётся общим. Гостевые профили хранятся в браузере (`fc_guest`) или на устройстве (`X-Guest-Token`); при отказе от cookie в вебе и для API-клиентов без токена остаётся общий legacy-`guest` — это явно подписано в интерфейсе. Cookie-согласие — клиентский гейт: прямой запрос к API в обход веба с `X-Cookie-Consent: accepted` тоже получает `fc_guest`. AI-эндпоинты прикрыты лимитом на IP и общим дневным бюджетом LLM, но это не замена WAF/DDoS-защите для публичного продакшена.
- SQLite (история, счётчик дневного бюджета AI, диалоги помощника, подтверждения, избранное и список покупок) и in-memory лимитеры рассчитаны на один инстанс API; при масштабировании — Postgres/Redis и общий лимитер.
- AI-помощник: ответы без стриминга, RAG лексический (BM25 + стемминг + синонимы словаря, без векторных эмбеддингов); с аккаунтом диалоги, избранное и списки личные, в гостевом режиме — в пределах браузера/устройства (или общие в legacy-режиме без токена); подтверждение действует 15 минут; подробнее — [docs/ASSISTANT.md](docs/ASSISTANT.md).
- Меню на неделю: подбор эвристический (жадный по дням), а не глобально оптимальный; качество блюд зависит от каталога Викиучебника (встречаются простые или странные рецепты); корзина объединяет только совместимые единицы (г/кг, мл/л), экзотические единицы и диапазоны вроде «1–5 шт.» остаются строкой-текстом; в Android пока нет UI меню на неделю (API и контракты готовы), зато есть вход и регистрация.
- 1301 рецепт из Викиучебника неоднородны по качеству: время приготовления часто оценено моделью, КБЖУ почти нигде нет, встречаются неудачные формулировки в шагах. Гейт качества и отчёт сборки лежат в `tools/catalog` и `catalog/REPORT.md`.
- Android-APK в GitHub Actions не собирается (отключено, чтобы не тратить минуты CI): тесты и release-сборка запускаются локально командами из раздела Android; APK подписывается debug-ключом (для магазина нужен собственный keystore). Стриминга ответа нет (ни у подбора, ни у помощника); «Ещё вариант» исключает уже показанные каталожные рецепты и переспрашивает модель.
- Кэш извлечения каталога (`.cache/catalog`) намеренно не коммитится; для пересборки каталога нужен сетевой доступ к Викиучебнику и ключ DeepSeek.

## Лицензии

- Код сервиса — MIT (см. [LICENSE](LICENSE)).
- Каталог рецептов и производные данные (`catalog/`) — CC BY-SA 4.0, происходит от русского Викиучебника; атрибуция и ревизии — в [catalog/SOURCES.md](catalog/SOURCES.md), условия — в [catalog/LICENSE](catalog/LICENSE).
