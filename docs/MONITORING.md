# Мониторинг и агент-наблюдатель

Стек мониторинга поднимается вместе с сервисом на том же VPS через `deploy/docker-compose.yml`: **Prometheus**, **Grafana**, **монитор-агент** и сам **API** с инструментированными метриками. Никакой ручной настройки на сервере: конфиги лежат в репозитории, CI доставляет их на VPS и перезапускает compose.

```
                    HTTPS /api/*                    ┌──────────────┐
  Web / Android ─────────────────▶ Caddy ──────────▶│  API (Node)  │
                                   │                │ /metrics     │
                    /grafana/*     │                │ /api/v1/     │
                                   ▼                │ monitoring/* │
                              ┌──────────┐          └──────┬───────┘
                              │ Grafana  │                 │ scrape 10s
                              │ (Viewer) │          ┌──────▼───────┐
                              └────┬─────┘          │  Prometheus  │
                                   │ datasource     │  (15d TSDB)  │
                                   └───────────────▶└──────▲───────┘
                                                           │
                              ┌────────────────────────────┴──────┐
                              │ monitor-agent (Node, контейнер)   │
                              │ • сводка по расписанию            │
                              │ • алерты каждые 30 с              │
                              │ • Telegram / webhook / файл+лог   │
                              └───────────────────────────────────┘
```

## Что собирается по каждому запросу к модели

Каждый вызов LLM (выбор из каталога, генерация, разбор фразы, каждый шаг агента-помощника) проходит через `InstrumentedProvider` (`apps/api/src/monitoring/provider.ts`) и попадает одновременно в Prometheus и в SQLite-таблицу `llm_requests`:

| Что | Prometheus | SQLite / API мониторинга |
|---|---|---|
| Количество токенов | `fridge_llm_tokens_total{operation,model,type="prompt\|completion"}` | `tokens.prompt/completion/total` |
| Стоимость | `fridge_llm_cost_usd_total{operation,model}` | `cost.totalUsd`, `topExpensive`, `budget.costUsd` (цена за 1M токенов настраивается `LLM_PRICE_INPUT_PER_1M_USD` / `LLM_PRICE_OUTPUT_PER_1M_USD`, по умолчанию $0.27 / $1.10) |
| Время ответа | `fridge_llm_request_duration_seconds` (histogram, перцентили в Grafana) | `latency.avg/p50/p95/p99/max`, `topSlowest`, длительность каждого запроса |
| Ошибки | `fridge_llm_requests_total{status="error",error_type}` | `requests.errors`, `requests.errorRate`, `errorsByType`, `recentErrors` |
| Тип ошибки | `error_type`: `unavailable`, `provider_http`, `timeout`, `network`, `overloaded`, `invalid_output`, `budget_exceeded`, `internal` | то же |
| Повторные запросы | `fridge_llm_retries_total{operation,reason="repair"}` | `requests.retries`, `attempt > 1` у строки запроса |
| Инструменты помощника | `fridge_assistant_tool_calls_total{tool,status}` | `tools.items[]` (вызовы и ошибки по каждому инструменту) |
| HTTP-ошибки API | `fridge_api_errors_total{code,status}`, `fridge_api_requests_total{method,route,status}` | `apiErrors.byCode`, `apiErrors.recent`, `apiErrors.serverErrors` |
| Дневной бюджет | `fridge_ai_daily_calls{limit}`, `fridge_ai_daily_cost_usd` | `budget` (вызовы/лимит, расход/бюджет, превышение) |
| Кэш ответов | `fridge_cache_events_total{kind,result="hit\|miss\|coalesced"}` | `cache` (попадания, промахи, склейка, hitRate, по видам) |
| Очередь к модели | `fridge_llm_inflight`, `fridge_llm_queue_waiting`, `fridge_llm_queue_rejected_total{reason}` | — (счётчики в `/metrics`) |
| Повторы провайдера (таймаут/сеть/5xx) | `fridge_llm_retries_total{operation,reason="timeout\|network\|provider_http\|repair"}` | `requests.retries` учитывает ремонтные повторы |

Метрики отдаются на `GET /metrics` внутри Docker-сети (наружу Caddy этот путь не проксирует). Prometheus скрапит `api:8080/metrics` каждые 10 секунд, хранит 15 дней в volume `prometheus_data`.

Невалидный ответ модели (не прошёл Zod-схему или проверку `validate`) учитывается как ошибка `invalid_output` с потраченными токенами и стоимостью; следующая попытка помечается `attempt=2` и считается в `retries`.

## API мониторинга (для агента и для вас)

Доступно по тому же домену, что и сервис, через Caddy (`/api/*`):

```bash
BASE=https://84-243-180-54.sslip.io

# Сводка за период: запросы, токены, стоимость, задержки, топ дорогих/медленных, инструменты, ошибки, бюджет
curl -sS "$BASE/api/v1/monitoring/summary?minutes=60"

# Текущие сработавшие алерты (окно по умолчанию 5 минут, можно ?minutes=)
curl -sS "$BASE/api/v1/monitoring/alerts"

# Список запросов к модели: sort=recent|cost|duration, status=success|error, operation=...
curl -sS "$BASE/api/v1/monitoring/requests?minutes=60&sort=cost&limit=10"

# Статистика вызовов инструментов помощника
curl -sS "$BASE/api/v1/monitoring/tools?minutes=60"

# Последняя сводка/алерт, которые сформировал агент-наблюдатель
curl -sS "$BASE/api/v1/monitoring/reports/latest"
```

Параметры `minutes` — от 1 до 10080, `limit` — от 1 до 100. Сводка включает статус Prometheus (`prometheus.reachable`, `apiTargetUp`), так что агент видит и проблемы самого мониторинга. API остаётся доступным, даже если Prometheus временно недоступен: агрегаты считаются по строкам `llm_requests` в SQLite, поле `source` показывает `sqlite+prometheus` или `sqlite`.

## Grafana

- URL: `https://<APP_DOMAIN>/grafana/` (локально `http://localhost:8080/grafana/`).
- Дашборд **«Fridge Chef — AI и мониторинг»** провижинится из `deploy/grafana/dashboards/fridge-chef.json` и открывается как домашний.
- Анонимный просмотр включён (роль Viewer), форма логина отключена; дашборд только для чтения.
- Панели: обращения к LLM по статусу, p50/p95/p99 задержки, токены/сек, стоимость по операциям, вызовы инструментов, ошибки LLM/API и ретраи, дневной расход/вызовы, состояние target API в Prometheus.
- Provisioning: `deploy/grafana/provisioning/datasources/prometheus.yml` (datasource `http://prometheus:9090`), `deploy/grafana/provisioning/dashboards/dashboards.yml`.

## Агент-наблюдатель

Код: `tools/monitoring/lib.mjs`, `tools/monitoring/agent.mjs`; контейнер собирается из `deploy/Dockerfile.monitor`. Агент **сам ходит в API мониторинга** (`/api/v1/monitoring/summary`, `/alerts`) и ничего не угадывает — в ответах и отчётах указывает источник и конкретные цифры.

### Режим демона (контейнер `monitor-agent`)

- При старте (если `REPORT_ON_START=true`) сразу отправляет сводку за 24 часа.
- Далее отправляет сводку по расписанию: ежедневно в `REPORT_AT_UTC` (по умолчанию `09:00` UTC) или каждые `REPORT_INTERVAL_MINUTES` минут, если он задан (> 0).
- Каждые `ALERT_CHECK_INTERVAL_SECONDS` (30 с) опрашивает `/api/v1/monitoring/alerts`; при появлении сработавшего алерта сразу отправляет уведомление, повторно — не чаще `ALERT_COOLDOWN_MINUTES` (15 мин), при смене набора алертов — сразу. После снятия всех алертов отправляет сообщение о восстановлении.
- Каналы доставки:
  - **Telegram** — `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` (секреты GitHub Actions);
  - **Webhook** — `ALERT_WEBHOOK_URL` / `REPORT_WEBHOOK_URL` (POST JSON `{kind, text, data, generatedAt}`);
  - **Файл + лог** — всегда: `latest-summary.json/.md`, `latest-alert.json/.md` в volume `monitor_reports`, доступны через `GET /api/v1/monitoring/reports/latest`, и дублируются в `docker logs monitor-agent`.
- Если Telegram/вебхук не заданы, отчёты всё равно формируются по расписанию и доступны через API/логи; для доставки в Telegram достаточно добавить два секрета в GitHub без изменения кода.

Переменные окружения (все необязательные, значения по умолчанию в `deploy/docker-compose.yml` и `.env.example`):

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `REPORT_AT_UTC` | `09:00` | Время ежедневной сводки (UTC) |
| `REPORT_INTERVAL_MINUTES` | `0` | Если > 0 — периодическая сводка каждые N минут вместо ежедневной |
| `REPORT_ON_START` | `true` | Отправить сводку сразу после старта |
| `ALERT_CHECK_INTERVAL_SECONDS` | `30` | Период проверки алертов |
| `ALERT_COOLDOWN_MINUTES` | `15` | Повторная отправка того же алерта не чаще |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | — | Telegram-канал |
| `ALERT_WEBHOOK_URL`, `REPORT_WEBHOOK_URL` | — | Webhook-канал |
| `ALERT_WINDOW_MINUTES` | `5` | Окно оценки ошибок/задержки |
| `ALERT_ERROR_RATE_THRESHOLD` | `0.2` | Порог доли ошибок LLM |
| `ALERT_MIN_REQUESTS` | `3` | Минимум запросов в окне для алерта |
| `ALERT_P95_LATENCY_MS` | `10000` | Порог p95 задержки LLM |
| `DAILY_BUDGET_USD` | `5` | Дневной бюджет расходов на LLM |
| `LLM_PRICE_INPUT_PER_1M_USD` / `LLM_PRICE_OUTPUT_PER_1M_USD` | `0.27` / `1.10` | Тариф для расчёта стоимости |

### CLI: спросить агента

```bash
# через живой API
MONITORING_API_URL=https://84-243-180-54.sslip.io \
  node tools/monitoring/agent.mjs ask "Что происходит с сервисом за последний час?"

# сводка за период, при желании отправить в каналы
MONITORING_API_URL=https://84-243-180-54.sslip.io \
  node tools/monitoring/agent.mjs summary --minutes 60

# только алерты
MONITORING_API_URL=https://84-243-180-54.sslip.io \
  node tools/monitoring/agent.mjs alerts
```

`ask` понимает период из фразы («за 15 минут», «за последний час», «за сутки», «за неделю»), сам забирает `summary` и `alerts` и отвечает по темам: диагностика/что сломалось, расход и токены, бюджет, медленные запросы, самые дорогие запросы, инструменты, ошибки. В диагностике указывает долю ошибок, доминирующий тип ошибки и его вероятную причину, операции с ошибками, последние requestId, p95/max задержки, HTTP 5xx и сработавшие правила алертов; если аномалий нет — так и говорит, без выдумок.

### Правила алертов

| Правило | Условие | Severity |
|---|---|---|
| `llm_error_rate` | за окно ≥ `ALERT_MIN_REQUESTS` запросов и доля ошибок LLM ≥ `ALERT_ERROR_RATE_THRESHOLD` | critical |
| `llm_latency_p95` | p95 задержки LLM за окно ≥ `ALERT_P95_LATENCY_MS` | warning |
| `daily_cost_budget` | расход на LLM за сегодня (UTC) ≥ `DAILY_BUDGET_USD` | critical |
| `daily_call_limit` | фактических вызовов LLM за сегодня ≥ `AI_DAILY_LIMIT` | critical |
| `api_5xx_errors` | хотя бы один HTTP 5xx ответ API за окно | critical |

## Проверка «сломай намеренно»

Для контролируемой проверки в API есть эндпоинт инъекции сбоя. Он выключен, пока не задан `FAULT_INJECTION_TOKEN`; запрос без заголовка `X-Fault-Token` получает `403`, при пустом токене — `404`:

```bash
# включить недоступность модели на 180 секунд
curl -sS -X POST "$BASE/api/v1/monitoring/fault" \
  -H 'content-type: application/json' -H "x-fault-token: $FAULT_INJECTION_TOKEN" \
  -d '{"mode":"fail_llm","durationSeconds":180}'
# режимы: fail_llm | slow_llm (delayMs 1..30000) | off
```

На локальном Docker-стенде (полный compose: api, web/Caddy, Prometheus, Grafana, monitor-agent) проверено:

1. Реальные запросы к DeepSeek (`POST /recipes`, `POST /recipes/query`, `POST /assistant/chat` с `search_recipes`): в сводке 6 обращений к модели, 12 233 токена (11 432 prompt + 801 completion), расход $0.00396774 по тарифу, p95 2.15 с, `topExpensive` и `topSlowest` с requestId, `tools`: `search_recipes — 1`; Prometheus отдаёт `fridge_llm_requests_total` по операциям и `fridge_llm_cost_usd_total`; Grafana провижинит дашборд (`fridge-chef-monitoring`), `/grafana/api/health` → `{"database":"ok"}`.
2. Инъекция `fail_llm` → два запроса `POST /recipes/query` вернули `502 AI_UNAVAILABLE`. Через ≤30 с:
   - `/api/v1/monitoring/alerts` → сработали `llm_error_rate` (25.0% = 2/8 при пороге 20%, тип `unavailable: 2`) и `api_5xx_errors` (2 = `AI_UNAVAILABLE:2`);
   - агент-наблюдатель сам отправил алерт (канал file/лог): `🚨 ALERT fridge-chef ... llm_error_rate ... api_5xx_errors`;
   - `node tools/monitoring/agent.mjs ask "Что происходит с сервисом? Что сломалось за последние 5 минут?"` ответил по метрикам: «ошибок 2 (25.0%)… доминирующий тип ошибок — unavailable: ошибки/недоступность провайдера LLM… операции с ошибками parse_query (2/3)… HTTP 5xx API: 2 (AI_UNAVAILABLE:2)… Сработавшие правила: llm_error_rate, api_5xx_errors».
3. Периодическая сводка проверена запуском агента с `REPORT_INTERVAL_MINUTES=0.05` (каждые 3 с): две доставки подряд с обновлёнными цифрами (`summary delivered [{"channel":"file","ok":true,...}]`).
4. Автотесты: `apps/api/test/monitoring.test.ts` (7 тестов: метрики/стоимость/токены/`/metrics`, ремонтный ретрай и `error_type=invalid_output`, ошибка LLM и HTTP 502, бюджетный алерт, инструменты помощника, инъекция сбоя, чтение отчёта) и `tools/monitoring/lib.test.mjs` (10 тестов: периоды, отчёт, диагностика ошибок/здорового состояния, расход/медленные/инструменты, алерты, доставка в Telegram/webhook/файл, расписание, реальный HTTP-запрос к API).

## Проверено на живом VPS

Ветка `day33-monitoring` задеплоена на VPS (`/opt/fridge-chef`) автоматически через GitHub Actions без слияния в `main`: CI собрал образы `api`, `web`, `monitor`, доставил их и конфиги Prometheus/Grafana, поднял весь compose и прошёл smoke-проверки.

- `GET https://84-243-180-54.sslip.io/api/v1/health` → `version = 98d2138…` (SHA ветки).
- `GET /api/v1/monitoring/summary?minutes=60` → `source: "sqlite+prometheus"`, `prometheus: {configured: true, reachable: true, apiTargetUp: true}`; после боевого запроса `POST /api/v1/recipes` (каталог, 201) в сводке 2 обращения к модели (включая smoke деплоя), 3 733 токена, $0.00108593, p95 990 мс, `byOperation: select — 2`, `topSlowest` с requestId; дневной бюджет 21/300 вызовов.
- `GET /api/v1/monitoring/alerts` → 5 правил, `firing: []`; `GET /api/v1/monitoring/reports/latest` → `available: true`, стартовая сводка агента записана в volume и доступна через API.
- Grafana: `GET https://84-243-180-54.sslip.io/grafana/api/health` → `{"database":"ok","version":"11.6.0"}`, `/grafana/` → 200, дашборд `fridge-chef-monitoring` в списке.
- `MONITORING_API_URL=https://84-243-180-54.sslip.io node tools/monitoring/agent.mjs ask "Что происходит с сервисом за последний час? Какой расход и самые медленные запросы?"` → агент сходил в боевой API и ответил по метрикам: 2 запроса, 0 ошибок, p95 990 мс, расход $0.0011, токены 3 733, топ медленных `select/deepseek-flash [req_…] 1.00 с`, «аномалий не обнаружено».

## Развёртывание

- `deploy/docker-compose.yml` поднимает `api`, `prometheus`, `grafana`, `monitor-agent`, `web` (Caddy). Все сервисы с `restart: unless-stopped` — после перезагрузки VPS мониторинг поднимается сам.
- Caddy проксирует `/api/*` в API и `/grafana/*` в Grafana; Prometheus и Grafana не публикуют порты на хост (UFW по-прежнему открывает только 22/80/443).
- CI (`.github/workflows/pipeline.yml`) собирает образ `fridge-chef-monitor`, доставляет три образа на VPS, синхронизирует `deploy/docker-compose.yml`, `deploy/prometheus` и `deploy/grafana`, обновляет `.env` и запускает `docker compose up -d --no-build --remove-orphans`; после деплоя проверяет `/api/v1/monitoring/summary`, `/alerts`, health Grafana и наличие отчёта агента. Деплой идёт при push в `main` и (для проверки этой задачи) в ветку `day33-monitoring`.
- `deploy/bootstrap.sh` на чистом VPS записывает те же переменные мониторинга в `/opt/fridge-chef/.env` и поднимает весь compose одной командой.
- Секреты для каналов и порогов можно задать в GitHub: Secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ALERT_WEBHOOK_URL`, `REPORT_WEBHOOK_URL`, `FAULT_INJECTION_TOKEN`; Variables `DAILY_BUDGET_USD`, `ALERT_*`, `LLM_PRICE_*`, `REPORT_*`.

## Ограничения

- Стоимость считается по тарифу из переменных окружения (usage из ответа DeepSeek: prompt/completion tokens), без учёта кэширования prompt-токенов и изменения тарифа — при смене тарифа обновите `LLM_PRICE_*`.
- SQLite-журнал `llm_requests`/`assistant_tool_calls`/`api_errors` растёт вместе с трафиком; для демо-стенда этого достаточно, при больших объёмах стоит добавить ретеншн или выгружать в Prometheus/ClickHouse.
- Prometheus хранит метрики 15 дней; Grafana доступна анонимно только на чтение (без логина администратора).
- Агент-наблюдатель — отдельный контейнер с детерминированным разбором вопросов по метрикам (без вызовов LLM), поэтому не тратит бюджет модели и даёт воспроизводимые ответы; для свободных формулировок можно подключить его CLI как инструмент к внешнему LLM-агенту.
