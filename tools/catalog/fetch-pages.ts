/**
 * Скачивает вики-текст всех страниц из категории «Рецепты» русского Викиучебника
 * в локальный кэш .cache/catalog/pages.json (в git не попадает).
 *
 * Запуск: npx tsx tools/catalog/fetch-pages.ts
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE_DIR = resolve(ROOT, '.cache', 'catalog');
const PAGES_FILE = resolve(CACHE_DIR, 'pages.json');

const API = 'https://ru.wikibooks.org/w/api.php';
const USER_AGENT =
  'fridge-chef-catalog-builder/1.0 (https://github.com/kazantsevdv/fridge-chef) node-fetch';
const CATEGORY = 'Категория:Рецепты';
const RECIPE_NS = 104;

export interface RawPage {
  pageId: number;
  title: string;
  revision: number;
  url: string;
  wikitext: string;
  fetchedAt: string;
}

interface ApiPage {
  pageid: number;
  ns: number;
  title: string;
  missing?: boolean;
  revisions?: Array<{ revid: number; slots: { main: { content: string } } }>;
}

async function api(params: Record<string, string>): Promise<any> {
  const url = `${API}?${new URLSearchParams({ ...params, format: 'json', formatversion: '2' })}`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': USER_AGENT, 'accept-language': 'ru' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw lastError;
}

function pageUrl(title: string): string {
  return `https://ru.wikibooks.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`;
}

async function fetchTitles(): Promise<Array<{ title: string; pageId: number }>> {
  const result: Array<{ title: string; pageId: number }> = [];
  let cont: Record<string, string> = {};
  for (;;) {
    const data = await api({
      action: 'query',
      list: 'categorymembers',
      cmtitle: CATEGORY,
      cmnamespace: String(RECIPE_NS),
      cmlimit: '500',
      ...cont,
    });
    for (const member of data.query.categorymembers as Array<{ title: string; pageid: number }>) {
      result.push({ title: member.title, pageId: member.pageid });
    }
    if (data.continue) cont = data.continue;
    else break;
  }
  return result;
}

async function main(): Promise<void> {
  mkdirSync(CACHE_DIR, { recursive: true });

  if (existsSync(PAGES_FILE) && !process.argv.includes('--force')) {
    const cached = JSON.parse(readFileSync(PAGES_FILE, 'utf8')) as RawPage[];
    console.log(`pages cache: ${cached.length} pages (use --force to refetch)`);
    return;
  }

  const members = await fetchTitles();
  console.log(`category members (ns ${RECIPE_NS}): ${members.length}`);

  const pages: RawPage[] = [];
  const batchSize = 20;
  for (let i = 0; i < members.length; i += batchSize) {
    const batch = members.slice(i, i + batchSize);
    const data = await api({
      action: 'query',
      prop: 'revisions',
      rvprop: 'content|ids',
      rvslots: 'main',
      titles: batch.map((m) => m.title).join('|'),
      redirects: '1',
    });
    const byTitle = new Map<string, ApiPage>();
    for (const page of data.query.pages as ApiPage[]) byTitle.set(page.title, page);
    const normalized = new Map<string, string>();
    for (const n of data.query.normalized ?? []) normalized.set(n.from, n.to);
    for (const redirect of data.query.redirects ?? []) normalized.set(redirect.from, redirect.to);

    for (const member of batch) {
      const resolvedTitle = normalized.get(member.title) ?? member.title;
      const page = byTitle.get(resolvedTitle) ?? byTitle.get(member.title);
      const content = page?.revisions?.[0]?.slots?.main?.content;
      if (!page || !content) {
        console.warn(`skip (no content): ${member.title}`);
        continue;
      }
      pages.push({
        pageId: page.pageid ?? member.pageId,
        title: page.title,
        revision: page.revisions![0]!.revid,
        url: pageUrl(page.title),
        wikitext: content,
        fetchedAt: new Date().toISOString(),
      });
    }
    if ((i / batchSize) % 5 === 0) {
      console.log(`fetched ${Math.min(i + batchSize, members.length)} / ${members.length}`);
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  pages.sort((a, b) => a.pageId - b.pageId);
  writeFileSync(PAGES_FILE, JSON.stringify(pages), 'utf8');
  console.log(`saved ${pages.length} pages to ${PAGES_FILE}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
