import { cfg, status } from './config.js';
import { migrate, pool } from './db.js';
import { ensureAdmin } from './auth.js';
import { loadSecret } from './messages.js';
import { seed } from './seed.js';
import { indexProducts, refreshTerms } from './search.js';
import { draftNewProducts } from './studio.js';
import { startScheduler } from './agents.js';
import { createApp } from './app.js';

await migrate(); await loadSecret(); await seed(); await ensureAdmin(); await indexProducts(); await refreshTerms();
await draftNewProducts(); // a landing page and a video in Studio for each product, once
const s = status();
console.log(`[setup] AI: ${s.ai || 'off (templates only)'} | web search: ${s.web ? 'on' : 'off'} | email: ${s.email ? 'on' : 'off'} | card payments: ${s.stripe ? (s.stripeWebhook ? 'on' : 'on, webhook missing') : 'off'}`);
if (cfg.runScheduler) { startScheduler(); const { checkFootage } = await import('./studio.js'); setInterval(() => checkFootage().catch((e) => console.warn('[studio]', e.message)), 20_000).unref(); }
if ((await import('./seo.js')).changed(120_000)) console.log('[seo] the site will rebuild in two minutes with the latest products');
const server = createApp().listen(cfg.port, () => console.log(`NexgenAI Search API on :${cfg.port}, public address ${cfg.appUrl}`));
process.on('SIGTERM', () => server.close(() => pool.end().then(() => process.exit(0))));
