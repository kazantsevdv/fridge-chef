/**
 * Нагрузочная проверка дня 34: последовательные уникальные запросы, повторы (кэш),
 * 20 параллельных запросов и отключение модели через инъекцию сбоя.
 *
 * Запуск (API должен быть запущен, FAULT_INJECTION_TOKEN совпадает с сервером):
 *   BASE_URL=http://127.0.0.1:8080 FAULT_TOKEN=load-fault OUT=docs/day34-after.json \
 *     node tools/load/load-test.mjs
 */
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const FAULT_TOKEN = process.env.FAULT_TOKEN || 'load-fault';
const OUT = process.env.OUT || '';

const QUERIES = [
  { id: 'q01', ingredients: ['яйца', 'помидоры', 'сыр'], timeMinutes: 30, servings: 2 },
  { id: 'q02', ingredients: ['картофель', 'капуста', 'морковь', 'лук'], timeMinutes: 60, servings: 4 },
  { id: 'q03', ingredients: ['курица', 'рис', 'морковь', 'лук'], timeMinutes: 60, servings: 4 },
  { id: 'q04', ingredients: ['макароны', 'сыр', 'яйца'], timeMinutes: 30, servings: 2 },
  { id: 'q05', ingredients: ['творог', 'яйца', 'мука', 'сахар'], timeMinutes: 30, servings: 2 },
  { id: 'q06', ingredients: ['кабачок', 'помидоры', 'лук', 'чеснок'], timeMinutes: 45, servings: 3 },
  { id: 'q07', ingredients: ['грибы', 'картофель', 'лук', 'сметана'], timeMinutes: 45, servings: 3 },
  { id: 'q08', ingredients: ['фарш', 'картофель', 'лук', 'морковь'], timeMinutes: 60, servings: 4 },
  { id: 'q09', ingredients: ['рыба', 'картофель', 'лук', 'морковь'], timeMinutes: 60, servings: 3 },
  { id: 'q10', ingredients: ['капуста', 'морковь', 'лук', 'болгарский перец'], timeMinutes: 60, servings: 4 },
  { id: 'q11', ingredients: ['баклажан', 'помидоры', 'болгарский перец', 'чеснок'], timeMinutes: 60, servings: 3 },
  { id: 'q12', ingredients: ['хлеб', 'сыр', 'помидоры', 'чеснок'], timeMinutes: 15, servings: 2 },
  { id: 'q13', ingredients: ['овсянка', 'молоко', 'банан', 'мёд'], timeMinutes: 15, servings: 2 },
  { id: 'q14', ingredients: ['мука', 'молоко', 'яйца', 'сахар'], timeMinutes: 45, servings: 4, note: 'блины' },
  { id: 'q15', ingredients: ['яйца', 'молоко', 'мука', 'сыр'], timeMinutes: 30, servings: 2, note: 'без духовки' },
  { id: 'q16', ingredients: ['курица', 'рис', 'морковь', 'лук'], timeMinutes: 60, servings: 4, note: 'хочу суп' },
  { id: 'q17', ingredients: ['арбуз', 'гречка', 'плавленый сыр'], timeMinutes: 20, servings: 2 },
  { id: 'q18', ingredients: ['сельдь', 'сгущёнка', 'огурец'], timeMinutes: 15, servings: 2 },
  { id: 'q19', ingredients: ['тофу', 'киноа', 'авокадо', 'семена чиа'], timeMinutes: 30, servings: 2 },
  { id: 'q20', ingredients: ['креветки', 'сливки', 'чеснок', 'лимон'], timeMinutes: 30, servings: 2 },
];

async function api(path, options = {}, timeoutMs = 90000) {
  const started = Date.now();
  try {
    const response = await fetch(`${BASE}${path}`, {
      ...options,
      headers: { 'content-type': 'application/json', 'x-client': 'api', ...(options.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = text.slice(0, 300);
    }
    return { status: response.status, body, latencyMs: Date.now() - started };
  } catch (error) {
    return { status: 0, error: error instanceof Error ? error.message : String(error), latencyMs: Date.now() - started };
  }
}

const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
};
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function stats(results) {
  const latencies = results.map((r) => r.latencyMs);
  const ok = results.filter((r) => r.status >= 200 && r.status < 300).length;
  return {
    total: results.length,
    ok,
    failed: results.length - ok,
    statuses: results.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {}),
    latencyMs: {
      avg: round(latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length), 1),
      p50: round(percentile(latencies, 0.5), 1),
      p95: round(percentile(latencies, 0.95), 1),
      max: round(Math.max(...latencies), 1),
    },
  };
}

async function summary(minutes = 60) {
  return (await api(`/api/v1/monitoring/summary?minutes=${minutes}`)).body;
}

function pickSummary(s) {
  if (!s) return null;
  return {
    requests: s.requests,
    tokens: s.tokens,
    cost: s.cost,
    latency: s.latency,
    errorsByType: s.errorsByType,
    byOperation: s.byOperation,
    byModel: s.byModel,
    budget: s.budget,
    cache: s.cache ?? null,
    apiErrors: { total: s.apiErrors?.total, serverErrors: s.apiErrors?.serverErrors, byCode: s.apiErrors?.byCode },
    prometheus: s.prometheus,
  };
}

async function scenario(name, fn) {
  const before = await summary();
  const t0 = Date.now();
  const value = await fn();
  const elapsedMs = Date.now() - t0;
  const after = await summary();
  const delta = (key) => {
    if (!after || !before) return null;
    if (key === 'cost') return round(after.cost.totalUsd - before.cost.totalUsd, 8);
    if (key === 'requests') return after.requests.total - before.requests.total;
    if (key === 'tokens') return after.tokens.total - before.tokens.total;
    if (key === 'prompt') return after.tokens.prompt - before.tokens.prompt;
    if (key === 'completion') return after.tokens.completion - before.tokens.completion;
    if (key === 'errors') return after.requests.errors - before.requests.errors;
    if (key === 'apiErrors') return after.apiErrors.total - before.apiErrors.total;
    if (key === 'cacheHits') return (after.cache?.hits ?? 0) - (before.cache?.hits ?? 0);
    if (key === 'cacheMisses') return (after.cache?.misses ?? 0) - (before.cache?.misses ?? 0);
    if (key === 'cacheCoalesced') return (after.cache?.coalesced ?? 0) - (before.cache?.coalesced ?? 0);
    return null;
  };
  console.log(
    `[${name}] ${elapsedMs}ms requests=${delta('requests')} tokens=${delta('tokens')} cost=$${delta('cost')} errors=${delta('errors')} cacheHits=${delta('cacheHits')} coalesced=${delta('cacheCoalesced')}`,
  );
  return {
    name,
    elapsedMs,
    metricsDelta: {
      llmRequests: delta('requests'),
      llmErrors: delta('errors'),
      promptTokens: delta('prompt'),
      completionTokens: delta('completion'),
      totalTokens: delta('tokens'),
      costUsd: delta('cost'),
      apiErrors: delta('apiErrors'),
      cacheHits: delta('cacheHits'),
      cacheMisses: delta('cacheMisses'),
      cacheCoalesced: delta('cacheCoalesced'),
    },
    ...value,
  };
}

async function main() {
  const health = await api('/api/v1/health');
  if (health.status !== 200) throw new Error(`API недоступен: ${JSON.stringify(health)}`);
  const scenarios = [];

  scenarios.push(
    await scenario('sequential_20_unique', async () => {
      const results = [];
      for (const q of QUERIES) results.push(await api('/api/v1/recipes', { method: 'POST', body: JSON.stringify(q) }));
      return {
        ...stats(results),
        sample: results.slice(0, 3).map((r) => ({
          status: r.status,
          title: r.body?.title,
          source: r.body?.source,
          reason: r.body?.error?.code,
        })),
      };
    }),
  );

  scenarios.push(
    await scenario('sequential_20_repeat', async () => {
      const results = [];
      for (const q of QUERIES) results.push(await api('/api/v1/recipes', { method: 'POST', body: JSON.stringify(q) }));
      return stats(results);
    }),
  );

  scenarios.push(
    await scenario('parallel_20_mixed', async () => {
      const jobs = [];
      for (let round = 0; round < 2; round += 1) {
        for (const q of QUERIES.slice(0, 10)) {
          jobs.push(
            api('/api/v1/recipes', {
              method: 'POST',
              body: JSON.stringify({ ...q, note: 'параллельный тест' }),
            }),
          );
        }
      }
      const results = await Promise.all(jobs);
      return stats(results);
    }),
  );

  scenarios.push(
    await scenario('offline_model_fault', async () => {
      const fault = await api('/api/v1/monitoring/fault', {
        method: 'POST',
        headers: { 'x-fault-token': FAULT_TOKEN },
        body: JSON.stringify({ mode: 'fail_llm', durationSeconds: 120 }),
      });
      if (fault.status !== 200) return { faultSetup: fault, checks: [] };
      const checks = [];
      const recipe = await api('/api/v1/recipes', {
        method: 'POST',
        body: JSON.stringify({ ...QUERIES[0], note: 'оффлайн проверка' }),
      });
      checks.push({
        kind: 'recipe_with_candidates',
        status: recipe.status,
        source: recipe.body?.source,
        aiUsed: recipe.body?.meta?.aiUsed,
        title: recipe.body?.title,
        error: recipe.body?.error,
      });
      const query = await api('/api/v1/recipes/query', {
        method: 'POST',
        body: JSON.stringify({ query: 'Хочу суп без духовки, есть курица, картофель и лук' }),
      });
      checks.push({
        kind: 'phrase_query',
        status: query.status,
        source: query.body?.recipe?.source,
        aiUsed: query.body?.recipe?.meta?.aiUsed,
        title: query.body?.recipe?.title,
        parsed: query.body?.parsed,
        error: query.body?.error,
      });
      const odd = await api('/api/v1/recipes', {
        method: 'POST',
        body: JSON.stringify({ ...QUERIES[16], note: 'оффлайн проверка' }),
      });
      checks.push({
        kind: 'recipe_without_candidates',
        status: odd.status,
        source: odd.body?.source,
        error: odd.body?.error,
      });
      const assistant = await api('/api/v1/assistant/chat', {
        method: 'POST',
        body: JSON.stringify({ message: 'Найди рецепт омлета' }),
      });
      checks.push({ kind: 'assistant_chat', status: assistant.status, reply: assistant.body?.reply, error: assistant.body?.error });
      await api('/api/v1/monitoring/fault', {
        method: 'POST',
        headers: { 'x-fault-token': FAULT_TOKEN },
        body: JSON.stringify({ mode: 'off' }),
      });
      return { checks };
    }),
  );

  const finalSummary = await summary(60);
  const result = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    health: health.body,
    scenarios,
    finalSummary: pickSummary(finalSummary),
  };
  if (OUT) {
    const fs = await import('node:fs');
    fs.writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Saved ${OUT}`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
