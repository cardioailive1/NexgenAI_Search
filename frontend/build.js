// Copies src/ to dist/ and records where the API lives. No dependencies.
import { cpSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { inject } from './inject.mjs';
let api = (process.env.API_URL || (process.env.API_HOST ? `https://${process.env.API_HOST}` : '')).trim().replace(/\/+$/, '');
if (process.env.REQUIRE_API === 'true' && !/^https:\/\//.test(api)) { console.error('Set API_URL to the address of the API service, for example https://nexgenai-search-api.onrender.com'); process.exit(1); }
const at = (p) => new URL(p, import.meta.url);
rmSync(at('dist'), { recursive: true, force: true }); cpSync(at('src'), at('dist'), { recursive: true });
writeFileSync(at('dist/config.js'), `window.API_URL=${JSON.stringify(api)};\n`);
// Ready-made pages for search engines and link previews. Needs the API to be running.
if (api) {
  try {
    const r = await fetch(`${api}/api/public/seo`, { signal: AbortSignal.timeout(90_000) }); if (!r.ok) throw new Error(`the API replied ${r.status}`);
    const s = await r.json(); const tpl = readFileSync(at('dist/index.html'), 'utf8');
    for (const p of s.pages) { const f = p.path === '/' ? 'dist/index.html' : `dist${p.path}/index.html`; mkdirSync(at(f.replace(/[^/]+$/, '')), { recursive: true }); writeFileSync(at(f), inject(tpl, p)); }
writeFileSync(at('dist/sitemap.xml'), s.sitemap); writeFileSync(at('dist/robots.txt'), s.robots);
    if (s.llms) writeFileSync(at('dist/llms.txt'), s.llms);
    if (/^[a-f0-9]{32}$/.test(s.indexnow_key || '')) writeFileSync(at(`dist/${s.indexnow_key}.txt`), s.indexnow_key);
    console.log(`Search pages: ${s.pages.length} written`);
  } catch (e) { console.warn(`Search pages skipped (${e.message}). They are added on the next build once the API is live.`); }
}
console.log(`Built. API: ${api || 'same address as the site'}`);
