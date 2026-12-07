// Playwright driver: opens the bench page per model and saves window.__bench to JSON.
//   node bench/run.mjs <outDir> "<query string>" [model ...]
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'fs';

const [outDir, query = '', ...models] = process.argv.slice(2);
const base = process.env.BENCH_URL || 'http://localhost:5199/';
fs.mkdirSync(outDir, { recursive: true });
const args = ['--enable-unsafe-webgpu', '--js-flags=--max-old-space-size=8192'];
for (const model of models.length ? models : ['cohere-nano', 'parakeet-v2', 'parakeet-v3']) {
    const browser = await chromium.launch({ args });
    const page = await browser.newPage();
    page.on('console', (m) => { const t = m.text(); if (!t.startsWith('[Parakeet') && !t.includes('ORT structure')) console.log(`[${model}] ${t}`); });
    page.on('pageerror', (e) => console.log(`[${model}] pageerror ${e}`));
    await page.goto(`${base}?model=${model}&${query}`);
    await page.waitForFunction(() => window.__bench, null, { timeout: 0, polling: 1000 });
    const r = await page.evaluate(() => window.__bench);
    fs.writeFileSync(`${outDir}/${model}.json`, JSON.stringify(r, null, 1));
    console.log(`[${model}] saved`, r.error ? 'ERROR ' + r.error : `${r.results.length} results`);
    await browser.close();
}
