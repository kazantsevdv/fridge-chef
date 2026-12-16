#!/usr/bin/env bash
set -euo pipefail

# Поднимает сервис на чистом VPS одной командой (запускать из корня репозитория):
#
#   DEEPSEEK_API_KEY=sk-... APP_DOMAIN=fridge.example.com \
#     ./deploy/bootstrap.sh root@203.0.113.10 [--identity ~/.ssh/vps] [--port 22] [--dir /opt/fridge-chef]
#
# Если DEEPSEEK_API_KEY и APP_DOMAIN не заданы в окружении, скрипт возьмёт их из ./.env
# (этот файл в .gitignore и в репозиторий не попадает).
# APP_DOMAIN — домен, направленный A-записью на VPS. Caddy сам выпустит HTTPS-сертификат.
# Без APP_DOMAIN сервис поднимется по HTTP на порту 80 (годится только для отладки).
#
# Что делает скрипт на VPS:
#   1. ставит Docker и compose-плагин (если их нет), включает автозапуск Docker;
#   2. копирует проект в /opt/fridge-chef (без .git, node_modules, Android и кэшей);
#   3. создаёт .env с секретами (права 600);
#   4. собирает образы и запускает контейнеры (restart: unless-stopped);
#   5. ждёт, пока HTTPS/HTTP-health ответит 200.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

TARGET=""
SSH_PORT="22"
IDENTITY=""
REMOTE_DIR="/opt/fridge-chef"
HTTP_PORT="80"
HTTPS_PORT="443"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) SSH_PORT="$2"; shift 2 ;;
    --identity) IDENTITY="$2"; shift 2 ;;
    --dir) REMOTE_DIR="$2"; shift 2 ;;
    --http-port) HTTP_PORT="$2"; shift 2 ;;
    --https-port) HTTPS_PORT="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "Неизвестный параметр: $1" >&2; exit 2 ;;
    *) TARGET="$1"; shift ;;
  esac
done
if [[ -z "$TARGET" ]]; then
  echo "Использование: $0 user@host [--identity path] [--port 22] [--dir /opt/fridge-chef]" >&2
  exit 2
fi

# Подхватываем значения из локального .env, не перетирая уже заданные переменные окружения.
if [[ -f "$ROOT/.env" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    value="${value%\"}"; value="${value#\"}"
    value="${value%\'}"; value="${value#\'}"
    if [[ -z "${!key:-}" ]]; then export "$key=$value"; fi
  done < "$ROOT/.env"
fi

if [[ -z "${DEEPSEEK_API_KEY:-}" ]]; then
  echo "DEEPSEEK_API_KEY не задан (ни в окружении, ни в ./.env)" >&2
  exit 1
fi
APP_DOMAIN="${APP_DOMAIN:-}"
if [[ -z "$APP_DOMAIN" ]]; then
  echo "Внимание: APP_DOMAIN не задан — поднимаю без HTTPS на порту ${HTTP_PORT}. Для продакшена укажите домен." >&2
  APP_DOMAIN=":80"
fi

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 -p "$SSH_PORT")
if [[ -n "$IDENTITY" ]]; then SSH_OPTS+=(-i "$IDENTITY"); fi
SSH_CMD=(ssh "${SSH_OPTS[@]}" "$TARGET")

echo "[1/5] Проверяю SSH-доступ к ${TARGET}…"
if ! "${SSH_CMD[@]}" 'echo ok' >/dev/null; then
  echo "Нет SSH-доступа к ${TARGET}. Проверьте адрес, пользователя и ключ (--identity)." >&2
  exit 1
fi

echo "[2/5] Готовлю Docker на VPS (если ещё не установлен)…"
"${SSH_CMD[@]}" "REMOTE_DIR='$REMOTE_DIR' bash -s" <<'REMOTE'
set -euo pipefail
if ! command -v docker >/dev/null 2>&1; then
  echo "  устанавливаю Docker…"
  curl -fsSL https://get.docker.com | sh
fi
SUDO=""
if [ "$(id -u)" -ne 0 ]; then SUDO="sudo"; fi
if ! $SUDO docker compose version >/dev/null 2>&1; then
  echo "  устанавливаю docker-compose-plugin…"
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -y >/dev/null
    $SUDO apt-get install -y docker-compose-plugin >/dev/null
  else
    echo "Docker Compose plugin не найден — установите его вручную" >&2
    exit 1
  fi
fi
$SUDO systemctl enable --now docker >/dev/null 2>&1 || true
if [ "$(id -u)" -ne 0 ]; then
  $SUDO usermod -aG docker "$(id -un)" >/dev/null 2>&1 || true
  $SUDO mkdir -p "$REMOTE_DIR"
  $SUDO chown "$(id -u):$(id -g)" "$REMOTE_DIR"
else
  mkdir -p "$REMOTE_DIR"
fi
echo "  $(docker --version 2>/dev/null || $SUDO docker --version)"
REMOTE

echo "[3/5] Копирую проект в ${REMOTE_DIR}…"
tar -C "$ROOT" -czf - \
  --exclude='./.git' \
  --exclude='./.cache' \
  --exclude='./node_modules' \
  --exclude='*/node_modules' \
  --exclude='./data' \
  --exclude='./.env' \
  --exclude='./apps/android' \
  --exclude='*/dist' \
  --exclude='*/build' \
  --exclude='*/.gradle' \
  --exclude='*.mp4' \
  --exclude='*.7z' \
  --exclude='./.idea' \
  --exclude='./.vscode' \
  . | "${SSH_CMD[@]}" "tar -xzf - -C '$REMOTE_DIR'"

echo "[4/5] Записываю .env и собираю контейнеры (это может занять пару минут)…"
{
  printf 'DEEPSEEK_API_KEY=%s\n' "$DEEPSEEK_API_KEY"
  printf 'APP_DOMAIN=%s\n' "$APP_DOMAIN"
  printf 'DEEPSEEK_MODEL=%s\n' "${DEEPSEEK_MODEL:-deepseek-chat}"
  printf 'DEEPSEEK_BASE_URL=%s\n' "${DEEPSEEK_BASE_URL:-https://api.deepseek.com}"
  printf 'IMAGE_TAG=bootstrap-%s\n' "$(date -u +%Y%m%d%H%M%S)"
  printf 'HTTP_PORT=%s\n' "$HTTP_PORT"
  printf 'HTTPS_PORT=%s\n' "$HTTPS_PORT"
  printf 'AI_RATE_LIMIT_MAX=%s\n' "${AI_RATE_LIMIT_MAX:-12}"
  printf 'AI_RATE_LIMIT_WINDOW_MS=%s\n' "${AI_RATE_LIMIT_WINDOW_MS:-600000}"
  printf 'AI_DAILY_LIMIT=%s\n' "${AI_DAILY_LIMIT:-300}"
  printf 'API_RATE_LIMIT_MAX=%s\n' "${API_RATE_LIMIT_MAX:-300}"
  printf 'API_RATE_LIMIT_WINDOW_MS=%s\n' "${API_RATE_LIMIT_WINDOW_MS:-60000}"
  printf 'PROMETHEUS_URL=http://prometheus:9090\n'
  printf 'LLM_PRICE_INPUT_PER_1M_USD=%s\n' "${LLM_PRICE_INPUT_PER_1M_USD:-0.27}"
  printf 'LLM_PRICE_OUTPUT_PER_1M_USD=%s\n' "${LLM_PRICE_OUTPUT_PER_1M_USD:-1.10}"
  printf 'DAILY_BUDGET_USD=%s\n' "${DAILY_BUDGET_USD:-5}"
  printf 'ALERT_ERROR_RATE_THRESHOLD=%s\n' "${ALERT_ERROR_RATE_THRESHOLD:-0.2}"
  printf 'ALERT_MIN_REQUESTS=%s\n' "${ALERT_MIN_REQUESTS:-3}"
  printf 'ALERT_P95_LATENCY_MS=%s\n' "${ALERT_P95_LATENCY_MS:-10000}"
  printf 'ALERT_WINDOW_MINUTES=%s\n' "${ALERT_WINDOW_MINUTES:-5}"
  if [[ "$APP_DOMAIN" == :* ]]; then
    printf 'GRAFANA_ROOT_URL=http://localhost:%s/grafana/\n' "$HTTP_PORT"
  else
    printf 'GRAFANA_ROOT_URL=https://%s/grafana/\n' "$APP_DOMAIN"
  fi
  printf 'TELEGRAM_BOT_TOKEN=%s\n' "${TELEGRAM_BOT_TOKEN:-}"
  printf 'TELEGRAM_CHAT_ID=%s\n' "${TELEGRAM_CHAT_ID:-}"
  printf 'ALERT_WEBHOOK_URL=%s\n' "${ALERT_WEBHOOK_URL:-}"
  printf 'REPORT_WEBHOOK_URL=%s\n' "${REPORT_WEBHOOK_URL:-}"
  printf 'REPORT_AT_UTC=%s\n' "${REPORT_AT_UTC:-09:00}"
  printf 'REPORT_INTERVAL_MINUTES=%s\n' "${REPORT_INTERVAL_MINUTES:-0}"
  printf 'REPORT_ON_START=%s\n' "${REPORT_ON_START:-true}"
  printf 'ALERT_CHECK_INTERVAL_SECONDS=%s\n' "${ALERT_CHECK_INTERVAL_SECONDS:-30}"
  printf 'ALERT_COOLDOWN_MINUTES=%s\n' "${ALERT_COOLDOWN_MINUTES:-15}"
} | "${SSH_CMD[@]}" "umask 077 && cat > '$REMOTE_DIR/.env'"

"${SSH_CMD[@]}" "REMOTE_DIR='$REMOTE_DIR' bash -s" <<'REMOTE'
set -euo pipefail
cd "$REMOTE_DIR"
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
"${DOCKER[@]}" compose -f deploy/docker-compose.yml --env-file .env up -d --build --remove-orphans
"${DOCKER[@]}" compose -f deploy/docker-compose.yml --env-file .env ps
REMOTE

TARGET_HOST="${TARGET#*@}"
TARGET_HOST="${TARGET_HOST%%:*}"
if [[ "$APP_DOMAIN" == :* ]]; then
  if [[ "$HTTP_PORT" == "80" ]]; then
    HEALTH_URL="http://${TARGET_HOST}/api/v1/health"
  else
    HEALTH_URL="http://${TARGET_HOST}:${HTTP_PORT}/api/v1/health"
  fi
elif [[ "$APP_DOMAIN" == http://* || "$APP_DOMAIN" == https://* ]]; then
  HEALTH_URL="${APP_DOMAIN%/}/api/v1/health"
else
  HEALTH_URL="https://${APP_DOMAIN}/api/v1/health"
fi

echo "[5/5] Жду готовности: ${HEALTH_URL}"
for _ in $(seq 1 45); do
  if body="$(curl -fsS --max-time 10 "$HEALTH_URL" 2>/dev/null)"; then
    echo "Готово: $body"
    echo "Открывайте: ${HEALTH_URL%/api/v1/health}"
    exit 0
  fi
  sleep 4
done

echo "Сервис не ответил по ${HEALTH_URL} за 180 секунд." >&2
echo "Проверьте логи: ssh -p ${SSH_PORT} ${TARGET} 'cd ${REMOTE_DIR} && (sudo docker compose -f deploy/docker-compose.yml --env-file .env logs --tail=100)'" >&2
exit 1
