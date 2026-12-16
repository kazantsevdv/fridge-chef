import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  alertFingerprint,
  answerQuestion,
  askQuestion,
  buildAlertMessage,
  buildSummaryReport,
  deliverReport,
  fetchSummary,
  nextReportDelayMs,
  parsePeriodMinutes,
} from './lib.mjs';

function sampleSummary(overrides = {}) {
  const base = {
    period: {
      from: '2026-12-16T09:00:00.000Z',
      to: '2026-12-16T10:00:00.000Z',
      minutes: 60,
    },
    service: { status: 'ok', version: 'abc123', generatedAt: '2026-12-16T10:00:00.000Z' },
    requests: { total: 10, success: 6, errors: 4, errorRate: 0.4, retries: 2 },
    tokens: { prompt: 10000, completion: 2000, total: 12000 },
    cost: { totalUsd: 0.0049, avgPerRequestUsd: 0.00049 },
    latency: { avgMs: 1200, p50Ms: 900, p95Ms: 14500, p99Ms: 15000, maxMs: 15200 },
    errorsByType: { unavailable: 3, timeout: 1 },
    byOperation: [
      { operation: 'parse_query', requests: 6, errors: 4, retries: 2, tokens: 7000, costUsd: 0.003, avgLatencyMs: 2000, p95LatencyMs: 15000 },
      { operation: 'select', requests: 4, errors: 0, retries: 0, tokens: 5000, costUsd: 0.0019, avgLatencyMs: 900, p95LatencyMs: 1100 },
    ],
    byModel: [{ model: 'deepseek-chat', requests: 10, errors: 4, costUsd: 0.0049, tokens: 12000 }],
    recentErrors: [
      {
        id: 9,
        createdAt: '2026-12-16T09:55:00.000Z',
        requestId: 'req_bad1',
        operation: 'parse_query',
        model: null,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        durationMs: 15200,
        status: 'error',
        errorType: 'unavailable',
        attempt: 1,
        client: 'web',
      },
    ],
    topExpensive: [
      {
        id: 3,
        createdAt: '2026-12-16T09:30:00.000Z',
        requestId: 'req_expensive',
        operation: 'parse_query',
        model: 'deepseek-chat',
        promptTokens: 4000,
        completionTokens: 800,
        totalTokens: 4800,
        costUsd: 0.002,
        durationMs: 1500,
        status: 'success',
        errorType: null,
        attempt: 1,
        client: 'web',
      },
    ],
    topSlowest: [
      {
        id: 9,
        createdAt: '2026-12-16T09:55:00.000Z',
        requestId: 'req_slow',
        operation: 'parse_query',
        model: null,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        durationMs: 15200,
        status: 'error',
        errorType: 'unavailable',
        attempt: 1,
        client: 'web',
      },
    ],
    tools: {
      totalCalls: 2,
      items: [
        { tool: 'search_recipes', calls: 2, errors: 1 },
        { tool: 'save_favorite', calls: 1, errors: 0 },
      ],
    },
    apiErrors: {
      total: 4,
      serverErrors: 3,
      byCode: { AI_UNAVAILABLE: 3, VALIDATION_ERROR: 1 },
      recent: [
        {
          createdAt: '2026-12-16T09:55:00.000Z',
          requestId: 'req_bad1',
          method: 'POST',
          route: '/api/v1/recipes/query',
          status: 502,
          code: 'AI_UNAVAILABLE',
          message: 'AI-сервис сейчас недоступен.',
        },
      ],
    },
    budget: {
      day: '2026-12-16',
      calls: 10,
      callLimit: 300,
      callsUtilization: 0.0333,
      callsExceeded: false,
      costUsd: 0.0049,
      dailyBudgetUsd: 5,
      costUtilization: 0.001,
      costExceeded: false,
    },
    pricing: { currency: 'USD', inputPricePerMillionUsd: 0.27, outputPricePerMillionUsd: 1.1 },
    prometheus: { configured: true, reachable: true, apiTargetUp: true, error: null },
    source: 'sqlite+prometheus',
  };
  return {
    ...base,
    ...overrides,
    requests: { ...base.requests, ...(overrides.requests || {}) },
    latency: { ...base.latency, ...(overrides.latency || {}) },
    budget: { ...base.budget, ...(overrides.budget || {}) },
  };
}

const errorAlerts = {
  evaluatedAt: '2026-12-16T10:00:00.000Z',
  windowMinutes: 5,
  firing: [
    {
      name: 'llm_error_rate',
      severity: 'critical',
      firing: true,
      value: 0.4,
      threshold: 0.2,
      message: 'Доля ошибок LLM 40.0% (4/10) за 5 мин при пороге 20%; типы ошибок: unavailable: 3, timeout: 1',
    },
    {
      name: 'llm_latency_p95',
      severity: 'warning',
      firing: true,
      value: 14500,
      threshold: 10000,
      message: 'p95 задержки LLM 14500 мс за 5 мин при пороге 10000 мс',
    },
  ],
  alerts: [],
};

test('parsePeriodMinutes понимает русские периоды', () => {
  assert.equal(parsePeriodMinutes('что происходит за последний час?'), 60);
  assert.equal(parsePeriodMinutes('ошибки за 15 минут'), 15);
  assert.equal(parsePeriodMinutes('расход за 2 часа'), 120);
  assert.equal(parsePeriodMinutes('за сутки'), 1440);
  assert.equal(parsePeriodMinutes('за 2 дня'), 2880);
  assert.equal(parsePeriodMinutes('за неделю'), 10080);
  assert.equal(parsePeriodMinutes('расскажи'), 60);
});

test('buildSummaryReport содержит расход, топ дорогих/медленных, инструменты и ошибки', () => {
  const report = buildSummaryReport(sampleSummary());
  assert.match(report, /Сводка мониторинга fridge-chef/);
  assert.match(report, /Запросы к модели: 10 \(успешно 6, ошибок 4 — 40\.0%\), повторов: 2/);
  assert.match(report, /Расход: \$0\.0049/);
  assert.match(report, /Токены: 12000/);
  assert.match(report, /p95 14\.50 с/);
  assert.match(report, /search_recipes — 2 \(ошибок 1\)/);
  assert.match(report, /Топ дорогих запросов:/);
  assert.match(report, /req_expensive/);
  assert.match(report, /Топ медленных запросов:/);
  assert.match(report, /req_slow/);
  assert.match(report, /Ошибки LLM по типам: unavailable: 3, timeout: 1/);
  assert.match(report, /Prometheus: доступен, target API up/);
});

test('агент диагностирует всплеск ошибок строго по метрикам API', async () => {
  const calls = [];
  const answer = await askQuestion('Что происходит с сервисом за последний час?', {
    apiUrl: 'http://monitoring.test',
    async fetchSummaryFn(baseUrl, minutes) {
      calls.push({ url: baseUrl, minutes });
      return sampleSummary();
    },
    async fetchAlertsFn() {
      return errorAlerts;
    },
  });
  assert.deepEqual(calls, [{ url: 'http://monitoring.test', minutes: 60 }]);
  assert.match(answer, /По данным API мониторинга \(период 60 мин/);
  assert.match(answer, /ошибок 4 \(40\.0%\)/);
  assert.match(answer, /доминирующий тип ошибок — unavailable: ошибки\/недоступность провайдера LLM/);
  assert.match(answer, /p95 задержки 14\.50 с/);
  assert.match(answer, /Сработавшие правила: llm_error_rate, llm_latency_p95/);
  assert.match(answer, /parse_query/);
  assert.match(answer, /HTTP 5xx API: 3/);
});

test('агент на здоровых метриках не выдумывает проблему', async () => {
  const healthy = sampleSummary({
    requests: { total: 10, success: 10, errors: 0, errorRate: 0, retries: 0 },
    errorsByType: {},
    recentErrors: [],
    latency: { avgMs: 800, p50Ms: 700, p95Ms: 2500, p99Ms: 3000, maxMs: 3200 },
    apiErrors: { total: 0, serverErrors: 0, byCode: {}, recent: [] },
  });
  const answer = await askQuestion('что происходит за 15 минут?', {
    apiUrl: 'http://monitoring.test',
    async fetchSummaryFn(_base, minutes) {
      assert.equal(minutes, 15);
      return healthy;
    },
    async fetchAlertsFn() {
      return { evaluatedAt: '2026-12-16T10:00:00.000Z', windowMinutes: 5, firing: [], alerts: [] };
    },
  });
  assert.match(answer, /ошибок 0 из 10/);
  assert.match(answer, /Вывод по метрикам: аномалий не обнаружено/);
  assert.doesNotMatch(answer, /Сработавшие правила/);
});

test('агент отвечает про расход, медленные запросы и инструменты', () => {
  const summary = sampleSummary();
  const cost = answerQuestion('Какой расход и самые дорогие запросы?', summary, { firing: [] });
  assert.match(cost, /Расход: \$0\.0049/);
  assert.match(cost, /Самые дорогие запросы:.*req_expensive/);
  assert.match(cost, /Дневной бюджет: \$0\.0049 из \$5\.0000/);

  const slow = answerQuestion('Какие самые медленные запросы?', summary, { firing: [] });
  assert.match(slow, /p95 14\.50 с/);
  assert.match(slow, /Самые медленные запросы:.*req_slow/);

  const tools = answerQuestion('Какие инструменты вызывались?', summary, { firing: [] });
  assert.match(tools, /search_recipes — 2 \(ошибок 1\)/);
  assert.match(tools, /save_favorite — 1/);

  const budget = answerQuestion(
    'превышен ли бюджет?',
    sampleSummary({ budget: { costExceeded: true, costUsd: 6, dailyBudgetUsd: 5 } }),
    { firing: [] },
  );
  assert.match(budget, /Дневной бюджет:.*ПРЕВЫШЕН/);
});

test('buildAlertMessage и fingerprint формируют уведомление о сработавших алертах', () => {
  const message = buildAlertMessage(errorAlerts);
  assert.match(message, /ALERT fridge-chef/);
  assert.match(message, /\[critical\] llm_error_rate/);
  assert.match(message, /\[warning\] llm_latency_p95/);
  assert.equal(alertFingerprint(errorAlerts), 'llm_error_rate,llm_latency_p95');
  assert.equal(buildAlertMessage({ firing: [], windowMinutes: 5 }), null);
  assert.equal(alertFingerprint({ firing: [] }), '');
});

test('deliverReport пишет файл отчёта и отправляет в Telegram/webhook', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monitor-agent-test-'));
  try {
    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    const result = await deliverReport({
      text: 'тестовая сводка',
      kind: 'summary',
      data: { requests: { total: 1 } },
      reportsDir: dir,
      fetchImpl,
      env: {
        TELEGRAM_BOT_TOKEN: '123:abc',
        TELEGRAM_CHAT_ID: '42',
        REPORT_WEBHOOK_URL: 'https://hooks.example/report',
      },
    });
    const channels = result.results.map((item) => `${item.channel}:${item.ok}`).sort();
    assert.deepEqual(channels, ['file:true', 'telegram:true', 'webhook:true']);
    assert.equal(requests.length, 2);
    assert.match(requests[0].url, /api\.telegram\.org\/bot123:abc\/sendMessage/);
    assert.equal(requests[0].body.chat_id, '42');
    assert.equal(requests[1].url, 'https://hooks.example/report');
    assert.equal(requests[1].body.text, 'тестовая сводка');

    assert.equal(existsSync(join(dir, 'latest-summary.json')), true);
    assert.equal(existsSync(join(dir, 'latest-summary.md')), true);
    const saved = JSON.parse(readFileSync(join(dir, 'latest-summary.json'), 'utf8'));
    assert.equal(saved.text, 'тестовая сводка');
    assert.equal(saved.kind, 'summary');
    assert.equal(readFileSync(join(dir, 'latest-summary.md'), 'utf8').trim(), 'тестовая сводка');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('deliverReport не падает при ошибке канала и возвращает неуспех', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'monitor-agent-test-'));
  try {
    const result = await deliverReport({
      text: 'алерт',
      kind: 'alert',
      data: {},
      reportsDir: dir,
      env: { ALERT_WEBHOOK_URL: 'https://hooks.example/alert' },
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    assert.equal(result.results.find((item) => item.channel === 'file').ok, true);
    assert.equal(result.results.find((item) => item.channel === 'webhook').ok, false);
    assert.equal(result.results.find((item) => item.channel === 'webhook').error, 'HTTP 500');
    assert.equal(existsSync(join(dir, 'latest-alert.json')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nextReportDelayMs считает ежедневное время UTC и интервал', () => {
  const at8 = Date.UTC(2026, 11, 16, 8, 0, 0);
  assert.equal(nextReportDelayMs(at8, { atUtc: '09:00' }), 60 * 60 * 1000);
  const at10 = Date.UTC(2026, 11, 16, 10, 0, 0);
  assert.equal(nextReportDelayMs(at10, { atUtc: '09:00' }), 23 * 60 * 60 * 1000);
  assert.equal(nextReportDelayMs(at8, { intervalMinutes: 15 }), 15 * 60 * 1000);
});

test('агент ходит в реальный HTTP API мониторинга за период', async () => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/api/v1/monitoring/summary')) {
      assert.match(req.url, /minutes=30/);
      res.end(JSON.stringify(sampleSummary({ period: { from: 'a', to: 'b', minutes: 30 } })));
      return;
    }
    if (req.url.startsWith('/api/v1/monitoring/alerts')) {
      res.end(JSON.stringify(errorAlerts));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const apiUrl = `http://127.0.0.1:${address.port}`;
  try {
    const summary = await fetchSummary(apiUrl, 30);
    assert.equal(summary.requests.total, 10);
    const answer = await askQuestion('Что сломалось за 30 минут?', { apiUrl });
    assert.match(answer, /период 30 мин/);
    assert.match(answer, /unavailable/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
