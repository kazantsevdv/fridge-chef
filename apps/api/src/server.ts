import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadCatalog } from './catalog.js';
import { loadConfig, loadDotEnv } from './config.js';
import { RecipeStore } from './db.js';
import { buildApp } from './app.js';
import { BudgetedProvider } from './ai/budget.js';
import { DeepSeekProvider } from './ai/provider.js';

function loadEnvironment(): void {
  const cwd = process.cwd();
  const candidates = [
    resolve(cwd, '.env'),
    resolve(cwd, '../../.env'),
    resolve(cwd, '../.env'),
    resolve(cwd, '../../../.env'),
  ];
  for (const candidate of new Set(candidates)) {
    if (existsSync(candidate)) loadDotEnv(candidate);
  }
}

async function main(): Promise<void> {
  loadEnvironment();
  const config = loadConfig();
  const catalog = loadCatalog(config.catalogDir);
  const store = new RecipeStore(config.dataDir);
  const provider = new BudgetedProvider(
    new DeepSeekProvider(config.deepseek),
    store,
    config.aiDailyLimit,
  );
  const app = buildApp({ config, catalog, store, provider });
  const resetDemoMode = config.authReset?.demoMode ?? true;
  if (!config.smtp?.host && resetDemoMode) {
    app.log.warn(
      'SMTP не настроен, AUTH_RESET_DEMO_MODE=true: код восстановления пароля возвращается в ответе API (демо-режим стенда)',
    );
  }

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      event: 'startup',
      version: config.appVersion,
      catalogSize: catalog.size,
      catalogVersion: catalog.version,
      deepseekConfigured: Boolean(config.deepseek.apiKey),
      aiRateLimit: config.aiRateLimit,
      aiDailyLimit: config.aiDailyLimit,
      catalogDir: config.catalogDir,
      dataDir: config.dataDir,
    },
    'fridge-chef API started',
  );
}

main().catch((error) => {
  console.error('fridge-chef API failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
