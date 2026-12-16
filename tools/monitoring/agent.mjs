#!/usr/bin/env node
import {
  DEFAULT_MONITORING_API_URL,
  alertFingerprint,
  askQuestion,
  buildAlertMessage,
  buildSummaryReport,
  deliverReport,
  fetchAlerts,
  fetchSummary,
  nextReportDelayMs,
} from './lib.mjs';

const env = process.env;
const apiUrl = env.MONITORING_API_URL || DEFAULT_MONITORING_API_URL;

function parseCli(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--send' || arg === '--json' || arg === '--save') {
      flags[arg.slice(2)] = true;
    } else if (arg === '--minutes' || arg === '--question') {
      flags[arg.slice(2)] = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--minutes=')) {
      flags.minutes = arg.slice('--minutes='.length);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function log(...args) {
  console.log(`[monitor-agent ${new Date().toISOString()}]`, ...args);
}

async function runSummary(minutes, { send }) {
  const summary = await fetchSummary(apiUrl, minutes);
  const text = buildSummaryReport(summary);
  if (!send) {
    console.log(text);
    return text;
  }
  const delivery = await deliverReport({ text, kind: 'summary', data: summary, env });
  log('summary delivered', JSON.stringify(delivery.results));
  return text;
}

async function waitForApi(attempts = 30, delayMs = 2000) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await fetchSummary(apiUrl, 1);
      return;
    } catch (error) {
      log(`API недоступен (попытка ${attempt}/${attempts}): ${error instanceof Error ? error.message : error}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error(`API мониторинга недоступен: ${apiUrl}`);
}

async function runDaemon() {
  const alertIntervalSeconds = Math.max(10, Number(env.ALERT_CHECK_INTERVAL_SECONDS || 30));
  const cooldownMs = Math.max(0, Number(env.ALERT_COOLDOWN_MINUTES || 15)) * 60_000;
  const intervalMinutes = Number(env.REPORT_INTERVAL_MINUTES || 0);
  const atUtc = env.REPORT_AT_UTC || '09:00';
  const reportMinutes = intervalMinutes > 0 ? Math.max(1, intervalMinutes) : 1440;

  log(
    `запуск агента-наблюдателя: api=${apiUrl}, расписание=${intervalMinutes > 0 ? `каждые ${intervalMinutes} мин` : `${atUtc} UTC`}, алерты каждые ${alertIntervalSeconds} с`,
  );
  await waitForApi();

  if (env.REPORT_ON_START !== 'false') {
    try {
      await runSummary(reportMinutes, { send: true });
    } catch (error) {
      log('не удалось отправить стартовую сводку:', error instanceof Error ? error.message : error);
    }
  }

  let lastFingerprint = '';
  let lastSentAt = 0;
  let wasFiring = false;

  const checkAlerts = async () => {
    try {
      const result = await fetchAlerts(apiUrl);
      const firing = result.firing || [];
      const fingerprint = alertFingerprint(result);
      const now = Date.now();
      if (firing.length > 0) {
        const changed = fingerprint !== lastFingerprint;
        const cooledDown = now - lastSentAt >= cooldownMs;
        if (changed || cooledDown) {
          const text = buildAlertMessage(result);
          const delivery = await deliverReport({ text, kind: 'alert', data: result, env });
          log('alert delivered', JSON.stringify(delivery.results));
          lastFingerprint = fingerprint;
          lastSentAt = now;
        } else {
          log(`алерт ${fingerprint} уже отправлен, ждём cooldown`);
        }
        wasFiring = true;
      } else if (wasFiring) {
        const text = `✅ Восстановление fridge-chef: активных алертов нет (окно ${result.windowMinutes} мин).`;
        await deliverReport({ text, kind: 'alert', data: result, env });
        log('recovery delivered');
        wasFiring = false;
        lastFingerprint = '';
      }
    } catch (error) {
      log('ошибка проверки алертов:', error instanceof Error ? error.message : error);
    }
  };

  await checkAlerts();
  const alertTimer = setInterval(() => void checkAlerts(), alertIntervalSeconds * 1000);

  const scheduleNextSummary = () => {
    const delay = nextReportDelayMs(Date.now(), { intervalMinutes, atUtc });
    log(`следующая сводка через ${Math.round(delay / 60000)} мин`);
    const timer = setTimeout(async () => {
      try {
        await runSummary(reportMinutes, { send: true });
      } catch (error) {
        log('не удалось отправить сводку:', error instanceof Error ? error.message : error);
      } finally {
        scheduleNextSummary();
      }
    }, delay);
    timer.unref?.();
  };
  scheduleNextSummary();

  const keepAlive = setInterval(() => {}, 60_000);
  const shutdown = () => {
    clearInterval(alertTimer);
    clearInterval(keepAlive);
    log('остановка агента-наблюдателя');
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

async function main() {
  const [command = 'daemon', ...rest] = process.argv.slice(2);
  const { positional, flags } = parseCli(rest);
  if (command === 'daemon') {
    await runDaemon();
    return;
  }
  if (command === 'summary') {
    const minutes = flags.minutes ? Number(flags.minutes) : 60;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
      throw new Error('--minutes должен быть целым числом от 1 до 10080');
    }
    await runSummary(minutes, { send: Boolean(flags.send || flags.save) });
    return;
  }
  if (command === 'ask') {
    const question = [...positional, flags.question].filter(Boolean).join(' ').trim();
    if (!question) throw new Error('Использование: agent.mjs ask "что происходит за последний час?"');
    const options = { apiUrl };
    if (flags.minutes) {
      const minutes = Number(flags.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
        throw new Error('--minutes должен быть целым числом от 1 до 10080');
      }
      options.minutes = minutes;
    }
    const answer = await askQuestion(question, options);
    console.log(answer);
    return;
  }
  if (command === 'alerts') {
    const result = await fetchAlerts(apiUrl);
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else if ((result.firing || []).length === 0) {
      console.log(`Активных алертов нет (окно ${result.windowMinutes} мин).`);
    } else {
      console.log(buildAlertMessage(result));
    }
    return;
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(`Использование:
  agent.mjs daemon                      — отчёты по расписанию и алерты (для контейнера)
  agent.mjs summary [--minutes 60] [--send]
  agent.mjs ask "что происходит за последний час?"
  agent.mjs alerts [--json]
Переменные: MONITORING_API_URL, MONITORING_REPORTS_DIR, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
  ALERT_WEBHOOK_URL, REPORT_WEBHOOK_URL, REPORT_AT_UTC, REPORT_INTERVAL_MINUTES,
  REPORT_ON_START, ALERT_CHECK_INTERVAL_SECONDS, ALERT_COOLDOWN_MINUTES.`);
    return;
  }
  throw new Error(`Неизвестная команда: ${command}`);
}

main().catch((error) => {
  console.error(`[monitor-agent] ошибка: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
