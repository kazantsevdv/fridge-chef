import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_MONITORING_API_URL = 'http://127.0.0.1:8080';

export function normalizeBaseUrl(value) {
  return String(value || DEFAULT_MONITORING_API_URL).replace(/\/+$/, '');
}

export async function fetchJson(baseUrl, path, options = {}, timeoutMs = 15000) {
  const url = `${normalizeBaseUrl(baseUrl)}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: { accept: 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} ${path}${body ? `: ${body.slice(0, 300)}` : ''}`);
  }
  return response.json();
}

export function fetchSummary(baseUrl, minutes = 60) {
  return fetchJson(baseUrl, `/api/v1/monitoring/summary?minutes=${encodeURIComponent(minutes)}`);
}

export function fetchAlerts(baseUrl, minutes) {
  const suffix = minutes === undefined ? '' : `?minutes=${encodeURIComponent(minutes)}`;
  return fetchJson(baseUrl, `/api/v1/monitoring/alerts${suffix}`);
}

export function fetchRequests(baseUrl, options = {}) {
  const params = new URLSearchParams();
  if (options.minutes !== undefined) params.set('minutes', String(options.minutes));
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.sort) params.set('sort', options.sort);
  if (options.status) params.set('status', options.status);
  if (options.operation) params.set('operation', options.operation);
  const query = params.toString();
  return fetchJson(baseUrl, `/api/v1/monitoring/requests${query ? `?${query}` : ''}`);
}

export function fetchTools(baseUrl, minutes = 60) {
  return fetchJson(baseUrl, `/api/v1/monitoring/tools?minutes=${encodeURIComponent(minutes)}`);
}

export function fetchLatestReport(baseUrl) {
  return fetchJson(baseUrl, '/api/v1/monitoring/reports/latest');
}

/** Разбирает период из русского вопроса: «за последний час», «за 15 минут», «за сутки». */
export function parsePeriodMinutes(question, defaultMinutes = 60) {
  const text = String(question || '')
    .toLowerCase()
    .replace(/ё/g, 'е');
  const clamp = (value) => Math.min(10080, Math.max(1, Math.round(value)));

  const numeric =
    /(\d+)\s*(минут[а-я]*|мин(?![а-я])|час(?:а|ов)?(?![а-я])|ч(?![а-я])|сут[а-я]*|дн(?:я|ей)?(?![а-я])|недел[а-я]*)/.exec(
      text,
    );
  if (numeric) {
    const amount = Number(numeric[1]);
    const unit = numeric[2];
    if (unit.startsWith('минут') || unit.startsWith('мин')) return clamp(amount);
    if (unit.startsWith('час') || unit === 'ч') return clamp(amount * 60);
    if (unit.startsWith('сут') || unit.startsWith('дн') || unit.startsWith('день')) return clamp(amount * 1440);
    if (unit.startsWith('недел')) return clamp(amount * 10080);
  }
  if (/полчас/.test(text)) return 30;
  if (/недел/.test(text)) return 10080;
  if (/сутк|за день|последн\w* день|сегодня/.test(text)) return 1440;
  if (/час|hour/.test(text)) return 60;
  return defaultMinutes;
}

export function formatUsd(value) {
  const number = Number(value || 0);
  return `$${number.toFixed(number !== 0 && Math.abs(number) < 0.0001 ? 8 : 4)}`;
}

export function formatMs(value) {
  const number = Number(value || 0);
  if (number >= 1000) return `${(number / 1000).toFixed(2)} с`;
  return `${Math.round(number)} мс`;
}

export function formatPercent(value) {
  return `${(Number(value || 0) * 100).toFixed(1)}%`;
}

function describeRequest(item) {
  const status = item.status === 'error' ? `ошибка ${item.errorType || ''}`.trim() : 'ok';
  return `${item.operation}${item.model ? `/${item.model}` : ''} [${item.requestId}] — ${formatUsd(item.costUsd)}, ${item.totalTokens ?? item.promptTokens + item.completionTokens} ток., ${formatMs(item.durationMs)}, ${status}${item.attempt > 1 ? `, попытка ${item.attempt}` : ''}`;
}

export function buildSummaryReport(summary) {
  const periodMinutes = summary.period?.minutes ?? 60;
  const lines = [];
  lines.push('📊 Сводка мониторинга fridge-chef');
  lines.push(
    `Период: ${periodMinutes} мин (${summary.period?.from ?? '?'} — ${summary.period?.to ?? '?'}), версия ${summary.service?.version ?? '?'}`,
  );
  const req = summary.requests || {};
  lines.push(
    `Запросы к модели: ${req.total ?? 0} (успешно ${req.success ?? 0}, ошибок ${req.errors ?? 0} — ${formatPercent(req.errorRate ?? 0)}), повторов: ${req.retries ?? 0}`,
  );
  const tokens = summary.tokens || {};
  lines.push(
    `Токены: ${tokens.total ?? 0} (prompt ${tokens.prompt ?? 0} / completion ${tokens.completion ?? 0})`,
  );
  const cost = summary.cost || {};
  const budget = summary.budget || {};
  lines.push(
    `Расход: ${formatUsd(cost.totalUsd ?? 0)} (среднее ${formatUsd(cost.avgPerRequestUsd ?? 0)}/запрос); за день ${formatUsd(budget.costUsd ?? 0)} из бюджета ${formatUsd(budget.dailyBudgetUsd ?? 0)}, вызовов ${budget.calls ?? 0}/${budget.callLimit || '∞'}`,
  );
  const latency = summary.latency || {};
  lines.push(
    `Задержка ответа: avg ${formatMs(latency.avgMs)}, p50 ${formatMs(latency.p50Ms)}, p95 ${formatMs(latency.p95Ms)}, p99 ${formatMs(latency.p99Ms)}, max ${formatMs(latency.maxMs)}`,
  );
  if (summary.cache) {
    const cache = summary.cache;
    lines.push(
      `Кэш ответов: попаданий ${cache.hits ?? 0}, склеено одновременных ${cache.coalesced ?? 0}, промахов ${cache.misses ?? 0}, доля без LLM ${formatPercent(cache.hitRate ?? 0)}`,
    );
  }

  const ops = summary.byOperation || [];
  if (ops.length > 0) {
    lines.push(
      `По операциям: ${ops
        .map(
          (op) =>
            `${op.operation} — ${op.requests} запр. (ошибок ${op.errors}, ретраев ${op.retries ?? 0}), ${formatUsd(op.costUsd)}, p95 ${formatMs(op.p95LatencyMs)}`,
        )
        .join('; ')}`,
    );
  }

  const tools = summary.tools?.items || [];
  lines.push(
    tools.length > 0
      ? `Инструменты помощника: ${tools.map((tool) => `${tool.tool} — ${tool.calls}${tool.errors > 0 ? ` (ошибок ${tool.errors})` : ''}`).join(', ')}`
      : 'Инструменты помощника: вызовов не было',
  );

  const errorTypes = Object.entries(summary.errorsByType || {});
  lines.push(
    errorTypes.length > 0
      ? `Ошибки LLM по типам: ${errorTypes.map(([type, count]) => `${type}: ${count}`).join(', ')}`
      : 'Ошибки LLM: нет',
  );

  const apiErrors = summary.apiErrors || {};
  lines.push(
    apiErrors.total > 0
      ? `HTTP-ошибки API: ${apiErrors.total} (5xx: ${apiErrors.serverErrors ?? 0}; ${Object.entries(apiErrors.byCode || {}).map(([code, count]) => `${code}:${count}`).join(', ')})`
      : 'HTTP-ошибки API: нет',
  );
  if (Array.isArray(apiErrors.recent) && apiErrors.recent.length > 0) {
    lines.push(
      `Последние ошибки API: ${apiErrors.recent
        .slice(0, 3)
        .map((item) => `${item.method} ${item.route} → ${item.status} ${item.code} (${item.requestId})`)
        .join('; ')}`,
    );
  }

  const topExpensive = summary.topExpensive || [];
  lines.push('Топ дорогих запросов:');
  if (topExpensive.length === 0) lines.push('  — нет данных');
  else topExpensive.slice(0, 3).forEach((item, index) => lines.push(`  ${index + 1}. ${describeRequest(item)}`));

  const topSlowest = summary.topSlowest || [];
  lines.push('Топ медленных запросов:');
  if (topSlowest.length === 0) lines.push('  — нет данных');
  else topSlowest.slice(0, 3).forEach((item, index) => lines.push(`  ${index + 1}. ${describeRequest(item)}`));

  const prometheus = summary.prometheus || {};
  lines.push(
    prometheus.configured
      ? `Prometheus: ${prometheus.reachable ? 'доступен' : 'недоступен'}${prometheus.apiTargetUp === null || prometheus.apiTargetUp === undefined ? '' : `, target API ${prometheus.apiTargetUp ? 'up' : 'down'}`}${prometheus.error ? ` (${prometheus.error})` : ''}`
      : 'Prometheus: не настроен',
  );
  lines.push(`Источник данных: ${summary.source || 'monitoring-api'}`);
  return lines.join('\n');
}

export function buildAlertMessage(alertResult) {
  const firing = alertResult.firing || [];
  if (firing.length === 0) return null;
  const lines = [`🚨 ALERT fridge-chef (окно ${alertResult.windowMinutes ?? '?'} мин)`];
  for (const alert of firing) {
    lines.push(`- [${alert.severity || 'warning'}] ${alert.name}: ${alert.message}`);
  }
  lines.push(`Время проверки: ${alertResult.evaluatedAt || new Date().toISOString()}`);
  lines.push('Источник: GET /api/v1/monitoring/alerts');
  return lines.join('\n');
}

export function alertFingerprint(alertResult) {
  return (alertResult.firing || [])
    .map((alert) => alert.name)
    .sort()
    .join(',');
}

function errorsSection(summary) {
  const lines = [];
  const req = summary.requests || {};
  lines.push(
    `Ошибки модели: ${req.errors ?? 0} из ${req.total ?? 0} (${formatPercent(req.errorRate ?? 0)}), повторных попыток: ${req.retries ?? 0}.`,
  );
  const errorTypes = Object.entries(summary.errorsByType || {});
  if (errorTypes.length > 0) {
    lines.push(`Типы ошибок: ${errorTypes.map(([type, count]) => `${type} — ${count}`).join(', ')}.`);
  }
  const opsWithErrors = (summary.byOperation || []).filter((op) => op.errors > 0);
  if (opsWithErrors.length > 0) {
    lines.push(
      `Операции с ошибками: ${opsWithErrors.map((op) => `${op.operation} (${op.errors}/${op.requests})`).join(', ')}.`,
    );
  }
  const recent = summary.recentErrors || [];
  if (recent.length > 0) {
    lines.push(
      `Последние ошибки: ${recent
        .slice(0, 3)
        .map((item) => `${item.operation}/${item.errorType} [${item.requestId}] за ${formatMs(item.durationMs)}`)
        .join('; ')}.`,
    );
  }
  const apiErrors = summary.apiErrors || {};
  if (apiErrors.total > 0) {
    lines.push(
      `HTTP-ошибки API: ${apiErrors.total}, из них 5xx — ${apiErrors.serverErrors ?? 0}; коды: ${Object.entries(apiErrors.byCode || {}).map(([code, count]) => `${code}:${count}`).join(', ')}.`,
    );
  }
  return lines;
}

export function answerQuestion(question, summary, alerts = null) {
  const q = String(question || '')
    .toLowerCase()
    .replace(/ё/g, 'е');
  const minutes = summary.period?.minutes ?? 60;
  const lines = [];
  const req = summary.requests || {};
  const latency = summary.latency || {};
  const cost = summary.cost || {};
  const tokens = summary.tokens || {};
  const budget = summary.budget || {};
  const firing = alerts?.firing || [];

  const wantsDiagnosis = /что происходит|что с сервисом|сломал|проблем|диагност|не работает|падает|сбой|алерт|статус|состояни|проверь/.test(
    q,
  );
  const wantsCost = /расход|стоим|бюджет|деньг|токен|дорог|затрат/.test(q);
  const wantsLatency = /медлен|задержк|тормоз|latency|долго|скорост/.test(q);
  const wantsTools = /инструмент|\btool|помощник/.test(q);
  const wantsErrors = /ошибк|ошибок|доля ошибок|сбои/.test(q);
  const wantsSummary = /сводк|отчет|итог|обзор|полн/.test(q);

  if (wantsSummary) {
    return `${buildSummaryReport(summary)}\n\n${
      firing.length > 0
        ? `Сработавшие алерты: ${firing.map((alert) => `${alert.name} — ${alert.message}`).join('; ')}`
        : 'Сработавших алертов нет.'
    }`;
  }

  lines.push(
    `По данным API мониторинга (период ${minutes} мин, источник ${summary.source}, версия ${summary.service?.version ?? '?'}):`,
  );

  const hasProblem =
    firing.length > 0 ||
    (req.total > 0 && (req.errorRate >= 0.2 || req.errors >= 3)) ||
    (latency.p95Ms ?? 0) >= 10000 ||
    Boolean(budget.costExceeded || budget.callsExceeded);

  if (wantsDiagnosis || (!wantsCost && !wantsLatency && !wantsTools && !wantsErrors)) {
    lines.push(
      `- Запросы к модели: ${req.total ?? 0}, ошибок ${req.errors ?? 0} (${formatPercent(req.errorRate ?? 0)}), ретраев ${req.retries ?? 0}.`,
    );
    lines.push(
      `- Задержка: avg ${formatMs(latency.avgMs)}, p95 ${formatMs(latency.p95Ms)}, max ${formatMs(latency.maxMs)}.`,
    );
    lines.push(
      `- Расход: ${formatUsd(cost.totalUsd ?? 0)} за период; за день ${formatUsd(budget.costUsd ?? 0)} из ${formatUsd(budget.dailyBudgetUsd ?? 0)}, вызовов ${budget.calls ?? 0}/${budget.callLimit || '∞'}.`,
    );
    if ((req.errors ?? 0) > 0) {
      lines.push(...errorsSection(summary).map((line) => `- ${line}`));
    }
    const tools = summary.tools?.items || [];
    if (tools.length > 0) {
      lines.push(
        `- Инструменты: ${tools.map((tool) => `${tool.tool} — ${tool.calls} (ошибок ${tool.errors})`).join(', ')}.`,
      );
    }
    if (firing.length > 0) {
      lines.push(...firing.map((alert) => `- Алерт ${alert.name}: ${alert.message}`));
    }
    if (summary.prometheus?.configured && !summary.prometheus.reachable) {
      lines.push(`- Prometheus недоступен: ${summary.prometheus.error || 'нет ответа'}.`);
    }

    // Вывод строго из метрик, без догадок.
    const conclusions = [];
    const errorTypes = Object.entries(summary.errorsByType || {}).sort((a, b) => b[1] - a[1]);
    const topError = errorTypes[0]?.[0];
    if (req.total > 0 && req.errorRate >= 0.2 && req.errors > 0) {
      const cause =
        topError === 'budget_exceeded'
          ? 'исчерпан дневной бюджет/лимит обращений к LLM'
          : topError === 'invalid_output'
            ? 'модель возвращает некорректный вывод (валидация/ремонтные ретраи)'
            : topError === 'timeout'
              ? 'таймауты обращений к модели'
              : topError === 'provider_http' || topError === 'network' || topError === 'unavailable'
                ? 'ошибки/недоступность провайдера LLM'
                : 'внутренние ошибки при вызове модели';
      conclusions.push(
        `доля ошибок LLM ${formatPercent(req.errorRate)} (${req.errors}/${req.total}) выше нормы; доминирующий тип ошибок — ${topError || 'unknown'}: ${cause}`,
      );
    }
    if (Object.keys(summary.errorsByType || {}).includes('budget_exceeded') || budget.callsExceeded || budget.costExceeded) {
      conclusions.push(
        `бюджет: расход ${formatUsd(budget.costUsd ?? 0)} / ${formatUsd(budget.dailyBudgetUsd ?? 0)}, вызовов ${budget.calls ?? 0}/${budget.callLimit || '∞'}`,
      );
    }
    if ((latency.p95Ms ?? 0) >= 10000 || firing.some((alert) => alert.name === 'llm_latency_p95')) {
      conclusions.push(`p95 задержки ${formatMs(latency.p95Ms)} (max ${formatMs(latency.maxMs)}) — деградация времени ответа модели`);
    }
    if ((summary.apiErrors?.serverErrors ?? 0) > 0) {
      conclusions.push(`HTTP 5xx API: ${summary.apiErrors.serverErrors} (${Object.entries(summary.apiErrors.byCode || {}).map(([code, count]) => `${code}:${count}`).join(', ')})`);
    }

    if (conclusions.length > 0) {
      lines.push(`Вывод по метрикам: ${conclusions.join('; ')}.`);
      if (firing.length > 0) {
        lines.push(`Сработавшие правила: ${firing.map((alert) => alert.name).join(', ')}.`);
      }
    } else if (hasProblem) {
      lines.push('Вывод по метрикам: есть отклонения, но пороги алертов не превышены.');
    } else {
      lines.push(
        `Вывод по метрикам: аномалий не обнаружено (ошибок ${req.errors ?? 0} из ${req.total ?? 0}, p95 ${formatMs(latency.p95Ms)}, бюджет в норме).`,
      );
    }
  }

  if (wantsCost) {
    lines.push(
      `Расход: ${formatUsd(cost.totalUsd ?? 0)} за ${minutes} мин, среднее ${formatUsd(cost.avgPerRequestUsd ?? 0)}/запрос.`,
    );
    lines.push(
      `Токены: ${tokens.total ?? 0} (prompt ${tokens.prompt ?? 0}, completion ${tokens.completion ?? 0}). Тариф: ${formatUsd(summary.pricing?.inputPricePerMillionUsd ?? 0)}/1M вход, ${formatUsd(summary.pricing?.outputPricePerMillionUsd ?? 0)}/1M выход.`,
    );
    lines.push(
      `Дневной бюджет: ${formatUsd(budget.costUsd ?? 0)} из ${formatUsd(budget.dailyBudgetUsd ?? 0)}${budget.costExceeded ? ' — ПРЕВЫШЕН' : ''}; вызовов ${budget.calls ?? 0}/${budget.callLimit || '∞'}${budget.callsExceeded ? ' — ЛИМИТ ИСЧЕРПАН' : ''}.`,
    );
    const expensive = summary.topExpensive || [];
    lines.push(
      expensive.length > 0
        ? `Самые дорогие запросы: ${expensive.slice(0, 3).map(describeRequest).join('; ')}.`
        : 'Самых дорогих запросов нет (за период не было обращений к модели).',
    );
    if (summary.cache) {
      lines.push(
        `Кэш: попаданий ${summary.cache.hits ?? 0}, склеено ${summary.cache.coalesced ?? 0}, промахов ${summary.cache.misses ?? 0}, без вызова LLM ${formatPercent(summary.cache.hitRate ?? 0)}.`,
      );
    }
  }

  if (wantsLatency) {
    lines.push(
      `Задержка LLM: avg ${formatMs(latency.avgMs)}, p50 ${formatMs(latency.p50Ms)}, p95 ${formatMs(latency.p95Ms)}, p99 ${formatMs(latency.p99Ms)}, max ${formatMs(latency.maxMs)}.`,
    );
    const slow = summary.topSlowest || [];
    lines.push(
      slow.length > 0
        ? `Самые медленные запросы: ${slow.slice(0, 3).map(describeRequest).join('; ')}.`
        : 'Медленных запросов нет (за период не было обращений к модели).',
    );
  }

  if (wantsErrors) {
    lines.push(...errorsSection(summary));
  }

  if (wantsTools) {
    const tools = summary.tools?.items || [];
    lines.push(
      tools.length > 0
        ? `Вызовы инструментов за ${minutes} мин (всего ${summary.tools.totalCalls}): ${tools.map((tool) => `${tool.tool} — ${tool.calls} (ошибок ${tool.errors})`).join(', ')}.`
        : `За ${minutes} мин инструменты помощника не вызывались.`,
    );
  }

  lines.push('Источник: API мониторинга fridge-chef (/api/v1/monitoring/summary, /alerts).');
  return lines.join('\n');
}

export async function askQuestion(question, options = {}) {
  const apiUrl = options.apiUrl ?? DEFAULT_MONITORING_API_URL;
  const minutes = options.minutes ?? parsePeriodMinutes(question, 60);
  const getSummary = options.fetchSummaryFn ?? fetchSummary;
  const getAlerts = options.fetchAlertsFn ?? fetchAlerts;
  const summary = await getSummary(apiUrl, minutes);
  let alerts = null;
  try {
    alerts = await getAlerts(apiUrl);
  } catch {
    alerts = null;
  }
  return answerQuestion(question, summary, alerts);
}

export function writeReportFile(dir, kind, payload) {
  if (!dir) return null;
  mkdirSync(dir, { recursive: true });
  const base = kind === 'alert' ? 'latest-alert' : 'latest-summary';
  const jsonPath = join(dir, `${base}.json`);
  const mdPath = join(dir, `${base}.md`);
  writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, `${payload.text}\n`, 'utf8');
  return jsonPath;
}

export async function deliverReport(options) {
  const {
    text,
    kind,
    data,
    env = {},
    fetchImpl = fetch,
    reportsDir = env.MONITORING_REPORTS_DIR,
  } = options;
  const results = [];
  const generatedAt = new Date().toISOString();

  if (reportsDir) {
    try {
      const payload = { kind, generatedAt, text, data };
      writeReportFile(reportsDir, kind, payload);
      results.push({ channel: 'file', ok: true, target: reportsDir });
    } catch (error) {
      results.push({ channel: 'file', ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  console.log(`[monitor-agent] ${kind} report:\n${text}`);

  const telegramToken = env.TELEGRAM_BOT_TOKEN;
  const telegramChat = env.TELEGRAM_CHAT_ID;
  if (telegramToken && telegramChat) {
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: telegramChat, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body.ok !== false) {
        results.push({ channel: 'telegram', ok: true });
      } else {
        results.push({
          channel: 'telegram',
          ok: false,
          error: `HTTP ${response.status}${body.description ? `: ${body.description}` : ''}`,
        });
      }
    } catch (error) {
      results.push({ channel: 'telegram', ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  const webhookUrl =
    kind === 'alert'
      ? env.ALERT_WEBHOOK_URL || env.REPORT_WEBHOOK_URL
      : env.REPORT_WEBHOOK_URL || env.ALERT_WEBHOOK_URL;
  if (webhookUrl) {
    try {
      const response = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, text, data, generatedAt }),
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) results.push({ channel: 'webhook', ok: true });
      else results.push({ channel: 'webhook', ok: false, error: `HTTP ${response.status}` });
    } catch (error) {
      results.push({ channel: 'webhook', ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  if (results.length === 0) {
    results.push({ channel: 'stdout', ok: true });
  }
  return { kind, generatedAt, results };
}

export function parseScheduleTime(atUtc) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(atUtc || '09:00').trim());
  if (!match) return { hours: 9, minutes: 0 };
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return { hours, minutes };
}

/** Следующий момент отправки сводки: интервал в минутах или ежедневное время UTC. */
export function nextReportDelayMs(now, options = {}) {
  const intervalMinutes = Number(options.intervalMinutes || 0);
  if (intervalMinutes > 0) return intervalMinutes * 60_000;
  const { hours, minutes } = parseScheduleTime(options.atUtc);
  const next = new Date(now);
  next.setUTCHours(hours, minutes, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now;
}
