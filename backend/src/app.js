import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { timingSafeEqual, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cfg, status } from './config.js';
import { q, one, settings, saveSettings, log } from './db.js';
import { login, logout, bearer, requireUser, requireAdmin, hashPassword } from './auth.js';
import { search, suggest, webSearch, answer, indexProducts, indexArticle, refreshTerms } from './search.js';
import { saveLead, qualify, receiveReply, isEmail } from './leads.js';
import { checkUnsub, suppress } from './messages.js';
import { stripe, createQuote, sendQuote, createInvoice, acceptQuote, startCheckout, settleSession, markPaid } from './billing.js';
import { SKILLS, runNow, planAgent } from './agents.js';
import { pipeline, weighted, dealFor, OPEN } from './pipeline.js';
import * as seo from './seo.js';
import { indexNowKey, notify } from './aisearch.js';
import { findApps, checkSite, GOALS, SIZES } from './tools.js';
import * as studio from './studio.js';
import { inject } from '../../frontend/inject.mjs';
import { readFileSync } from 'node:fs';

const bad = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((v) => { if (v !== undefined && !res.headersSent) res.json(v); }).catch(next);
const id = (req) => { const n = Number(req.params.id); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw bad('Not found.', 404); return n; };
const found = (r) => { if (!r) throw bad('Not found.', 404); return r; };
const str = (v, n) => String(v ?? '').trim().slice(0, n);
/** Sends a stored video, answering range requests, which Safari needs to play video. */
function sendMedia(req, res, f, cache) {
  const total = f.bytes.length; res.set({ 'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'Content-Type': f.mime });
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) return res.set('Content-Length', String(total)).send(f.bytes);
  let a = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2])); let b = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  if (a >= total || a > b) return res.status(416).set('Content-Range', `bytes */${total}`).end();
  res.status(206).set({ 'Content-Range': `bytes ${a}-${b}/${total}`, 'Content-Length': String(b - a + 1) }).end(f.bytes.subarray(a, b + 1));
}
const url = (v) => { const u = str(v, 500); if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw bad('Web addresses must start with https://'); return u; };
const limit = (max, minutes = 1) => rateLimit({ windowMs: minutes * 60_000, limit: max, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please wait a moment.' } });
const sha = (s) => createHash('sha256').update(String(s ?? '')).digest();
const hookOk = (k) => !!cfg.webhookKey && timingSafeEqual(sha(k), sha(cfg.webhookKey));
const productId = async (slug) => slug ? (await one('SELECT id FROM products WHERE slug=$1', [str(slug, 100)]))?.id || null : null;

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'"], formAction: ["'self'"], upgradeInsecureRequests: cfg.appUrl.startsWith('https') ? [] : null } }, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  // Sign-in uses a bearer token, never a cookie, so another site gains nothing by calling this API.
  app.use('/api', (req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,authorization', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE', 'Access-Control-Max-Age': '600', 'Cache-Control': 'no-store' });
    req.method === 'OPTIONS' ? res.sendStatus(204) : next();
  });

  app.post('/api/hooks/stripe', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    if (!stripe || !cfg.stripeWebhookSecret) return res.status(503).json({ error: 'Stripe is not set up' });
    let ev; try { ev = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], cfg.stripeWebhookSecret); } catch { return res.status(400).json({ error: 'Bad signature' }); }
    try { if (/^checkout\.session\.(completed|async_payment_succeeded)$/.test(ev.type)) await settleSession(ev.data.object); res.json({ received: true }); }
    catch (e) { console.error('[stripe]', e); res.status(500).json({ error: 'Will retry' }); }
  });
  app.use(express.json({ limit: '2mb' })); app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Search engines: one main address (APP_URL). Any other address of the same site asks not to be indexed.
  const main = (req) => { try { return !process.env.APP_URL || new URL(cfg.appUrl).host === req.headers.host; } catch { return true; } };
  app.get('/robots.txt', h(async (req, res) => { res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(await seo.robots(main(req))); }));
  app.get('/llms.txt', h(async (req, res) => { res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(await seo.llms()); }));
  app.get(/^\/([a-f0-9]{32})\.txt$/, h(async (req, res) => { const key = await indexNowKey(); if (req.params[0] !== key) return res.status(404).type('text/plain').send('Not found'); res.type('text/plain').send(key); }));
  app.get('/sitemap.xml', h(async (req, res) => { res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(await seo.sitemap()); }));
  app.get('/healthz', h(async () => { await one('SELECT 1'); return { ok: true }; }));

  // ── Public: search ─────────────────────────────────────────────────
  const pub = express.Router(); app.use('/api/public', pub);
  pub.get('/products', h(() => q('SELECT slug,name,tagline,keywords,plans,status FROM products WHERE active ORDER BY sort, id')));
  pub.get('/products/:slug', h(async (req) => found(await one('SELECT slug,name,tagline,description,features,url,plans,status FROM products WHERE slug=$1 AND active', [req.params.slug]))));
  pub.get('/articles/:id', h(async (req) => found(await one("SELECT c.id,c.title,c.body,c.created_at,p.name product,p.slug FROM content c LEFT JOIN products p ON p.id=c.product_id WHERE c.id=$1 AND c.status='published'", [id(req)]))));
  pub.get('/seo', limit(30), h(() => seo.all()));
  pub.get('/media/:id', h(async (req, res) => { const f = await studio.publicMedia(Number(req.params.id) || 0); if (!f) throw bad('Video not found.', 404); sendMedia(req, res, f, 'public, max-age=86400'); }));
  pub.get('/pages/:slug', h(async (req) => { const p = found(await studio.publicPage(req.params.slug)); const { plans, ...rest } = p; return rest; }));
  pub.get('/search', limit(60), h((req) => search(req.query.q, { page: Math.min(20, Math.max(1, parseInt(req.query.page) || 1)) })));
  pub.get('/suggest', limit(240), h((req) => suggest(req.query.q)));
  pub.get('/web', limit(12), h(async (req) => {
    const query = str(req.query.q, 200); if (!query || !cfg.braveKey) return { available: !!cfg.braveKey, results: [] };
    try { return { available: true, results: await webSearch(query, 10) }; } catch (e) { console.warn('[web]', e.message); return { available: false, results: [] }; }
  }));
  pub.get('/answer', limit(10), h(async (req) => { try { return { answer: await answer(str(req.query.q, 200)) }; } catch (e) { console.warn('[answer]', e.message); return { answer: null }; } }));
  pub.post('/click', limit(60), h(async (req) => {
    const doc = Number(req.body.doc) | 0, logId = Number(req.body.log) | 0;
    // One click per search counts, so reloading can't push a result up.
    if (logId && await one('UPDATE search_log SET clicked=true WHERE id=$1 AND NOT clicked RETURNING id', [logId]) && doc) await q('UPDATE documents SET clicks=clicks+1 WHERE id=$1', [doc]);
    return {};
  }));
  pub.post('/ads/:id/click', limit(20), h(async (req) => { await q("UPDATE ads SET clicks=clicks+1 WHERE id=$1 AND status='active' AND clicks<impressions", [id(req)]); return {}; }));
  // ── Public: free tools ─────────────────────────────────────────────
  pub.get('/tools/options', h(() => ({ goals: Object.entries(GOALS).map(([k, v]) => ({ key: k, label: v.label })), sizes: SIZES })));
  pub.post('/tools/app-finder', limit(20), h((req) => findApps({ business: req.body.business, goal: str(req.body.goal, 20), size: str(req.body.size, 40) })));
  pub.post('/tools/site-check', limit(6, 10), h((req) => checkSite(req.body.url)));
  pub.post('/leads', limit(8, 10), h(async (req) => {
    const b = req.body; if (b.website_url) return { ok: true }; // hidden field that only bots fill in
    if (!isEmail(str(b.email, 254))) throw bad('Please enter a valid email address.');
    if (!str(b.name, 200)) throw bad('Please enter your name.');
    const ad = Number(b.ad) | 0; const adRow = ad ? await one('SELECT id FROM ads WHERE id=$1', [ad]) : null;
    const tool = { 'app-finder': 'App finder', 'site-check': 'Website check', landing: 'Landing page' }[str(b.tool, 20)];
    const detail = tool ? `${tool}: ${str(b.tool_result, 300)}` : str(b.query, 200) && `Searched "${str(b.query, 200)}"`;
    const l = await saveLead({ name: b.name, email: b.email, company: b.company, phone: b.phone, website: str(b.website, 300), message: b.message, product_id: await productId(b.product), ad_id: adRow?.id, source: adRow ? 'ad' : tool === 'Landing page' ? 'landing' : tool ? 'tool' : 'form', source_detail: detail, consent: true });
    if (l) qualify(l).catch((e) => console.error('[qualify]', e.message));
    return { ok: true };
  }));

  // ── Public: quotes, invoices, unsubscribe ──────────────────────────
  const token = (req) => str(req.params.token, 64);
  pub.get('/quotes/:token', limit(60), h(async (req) => {
    const x = found(await one(`SELECT q.id,q.items,q.total_cents,q.currency,q.interval,q.note,q.valid_until,q.accepted_at,q.accepted_by,p.name product,l.name,l.company,q.lead_id,q.viewed_at,
      CASE WHEN q.status='sent' AND q.valid_until<CURRENT_DATE THEN 'expired' ELSE q.status END status FROM quotes q JOIN leads l ON l.id=q.lead_id LEFT JOIN products p ON p.id=q.product_id WHERE q.token=$1 AND q.status<>'draft'`, [token(req)]));
    if (!x.viewed_at) { await q('UPDATE quotes SET viewed_at=now() WHERE id=$1', [x.id]); await q('UPDATE leads SET updated_at=now() WHERE id=$1', [x.lead_id]); await log(x.lead_id, 'quote', 'Opened the quote'); }
    const s = await settings(); const inv = await one('SELECT token FROM invoices WHERE quote_id=$1 ORDER BY id LIMIT 1', [x.id]);
    delete x.lead_id; delete x.id; return { ...x, seller: s.company_name, terms: s.payment_terms_days, invoice: inv?.token };
  }));
  pub.post('/quotes/:token/accept', limit(10), h(async (req) => ({ invoice: (await acceptQuote(token(req), req.body.name)).token })));
  pub.post('/quotes/:token/decline', limit(10), h(async (req) => {
    const x = await one("UPDATE quotes SET status='declined' WHERE token=$1 AND status='sent' RETURNING lead_id", [token(req)]);
    if (x) await log(x.lead_id, 'quote', 'Declined the quote'); return {};
  }));
  pub.get('/invoices/:token', limit(60), h(async (req) => {
    const x = found(await one('SELECT number,bill_to_name,items,total_cents,currency,status,issued_on,due_on,paid_at FROM invoices WHERE token=$1', [token(req)]));
    const s = await settings(); return { ...x, seller: s.company_name, seller_address: s.company_address, bank: x.status === 'open' ? s.bank_instructions : '', card: !!stripe };
  }));
  pub.post('/invoices/:token/checkout', limit(10), h(async (req) => ({ url: await startCheckout(token(req)) })));
  pub.post('/unsubscribe', limit(20), h(async (req) => {
    const e = str(req.query.e || req.body.e, 254); if (!checkUnsub(e, req.query.t || req.body.t)) throw bad('This unsubscribe link is not valid.');
    await suppress(e, 'Unsubscribe link'); return { ok: true };
  }));

  // ── Incoming leads and replies from other systems ──────────────────
  app.post('/api/hooks/google-ads', limit(120), h(async (req, res) => {
    const b = req.body; if (!hookOk(b.google_key)) { res.status(401); return { message: 'Wrong key' }; }
    if (b.is_test) return {};
    const f = Object.fromEntries((Array.isArray(b.user_column_data) ? b.user_column_data : []).map((c) => [c.column_id, c.string_value]));
    const known = ['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'WORK_EMAIL', 'PHONE_NUMBER', 'WORK_PHONE', 'COMPANY_NAME', 'JOB_TITLE'];
    const l = await saveLead({ name: f.FULL_NAME || [f.FIRST_NAME, f.LAST_NAME].filter(Boolean).join(' '), email: f.WORK_EMAIL || f.EMAIL, phone: f.WORK_PHONE || f.PHONE_NUMBER, company: f.COMPANY_NAME, title: f.JOB_TITLE,
      message: Object.entries(f).filter(([k, v]) => !known.includes(k) && v).map(([k, v]) => `${k}: ${v}`).join('\n'), product_id: await productId(req.query.product), source: 'google_ads', source_detail: `Campaign ${str(b.campaign_id, 40)}`, consent: true });
    if (l) await qualify(l); return {};
  }));
  const keyed = (req, res, next) => hookOk(req.headers['x-webhook-key'] || req.params.key) ? next() : res.status(401).json({ error: 'Wrong key' });
  app.post('/api/hooks/leads/:key', limit(120), keyed, h(async (req) => {
    const b = req.body; const l = await saveLead({ ...b, fit: 0, ad_id: null, product_id: await productId(b.product), source: 'webhook', source_detail: str(b.source, 200), consent: b.consent === true });
    if (!l) throw bad('Send at least an email, phone or website.'); await qualify(l); return { id: l.id };
  }));
  app.post('/api/hooks/replies/:key', limit(120), keyed, h(async (req) => {
    const from = (str(req.body.from, 300).match(/[^\s<>]+@[^\s<>]+/) || [''])[0].toLowerCase();
    const l = await one('SELECT * FROM leads WHERE lower(email)=$1', [from]); if (!l) return { matched: false };
    await receiveReply(l, { subject: req.body.subject, body: str(req.body.text, 20000) }); return { matched: true };
  }));

  // ── Sign-in ────────────────────────────────────────────────────────
  app.post('/api/auth/login', limit(10, 5), h(async (req) => { const r = await login(req.body.email, req.body.password); if (!r) throw bad('Email or password is incorrect.', 401); return r; }));
  const api = express.Router(); app.use('/api', api); api.use(requireUser);
  api.get('/me', h((req) => ({ user: req.user, setup: status() })));
  api.post('/auth/logout', h(async (req) => { await logout(bearer(req)); return {}; }));
  api.put('/me/password', h(async (req) => {
    if (str(req.body.next, 200).length < 12) throw bad('Use at least 12 characters.');
    const r = await login(req.user.email, req.body.current); if (!r) throw bad('Your current password is incorrect.');
    await q('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, await hashPassword(str(req.body.next, 200))]);
    await q('DELETE FROM sessions WHERE user_id=$1', [req.user.id]); return login(req.user.email, str(req.body.next, 200));
  }));

  // ── Overview ───────────────────────────────────────────────────────
  api.get('/overview', h(async () => {
    const [stages, inv, week, tasks, runs, drafts, sources, daily] = await Promise.all([
      q('SELECT stage, count(*)::int n FROM leads GROUP BY stage'),
      one(`SELECT coalesce(sum(total_cents) FILTER (WHERE status='open'),0)::float open, coalesce(sum(total_cents) FILTER (WHERE status='open' AND due_on<CURRENT_DATE),0)::float overdue,
        count(*) FILTER (WHERE status='open' AND due_on<CURRENT_DATE)::int overdue_n, coalesce(sum(total_cents) FILTER (WHERE status='paid' AND paid_at>now()-interval '30 days'),0)::float paid30 FROM invoices`),
      one("SELECT count(*)::int leads, count(*) FILTER (WHERE score >= (SELECT coalesce((SELECT value::text::int FROM settings WHERE key='qualify_threshold'),50)))::int qualified FROM leads WHERE created_at>now()-interval '7 days'"),
      q('SELECT id,title,link,created_at FROM tasks WHERE NOT done ORDER BY id DESC LIMIT 20'),
      q("SELECT r.id::int, r.started_at, r.status, r.summary, a.name, a.skill FROM agent_runs r JOIN agents a ON a.id=r.agent_id ORDER BY r.id DESC LIMIT 12"),
      one("SELECT count(*)::int n FROM messages WHERE status='draft'"),
      q('SELECT source, count(*)::int n FROM leads GROUP BY source ORDER BY n DESC'),
      q(`SELECT to_char(d,'YYYY-MM-DD') "day", count(l.id)::int n FROM generate_series(CURRENT_DATE-13,CURRENT_DATE,'1 day') d LEFT JOIN leads l ON l.created_at::date=d::date GROUP BY d ORDER BY d`),
    ]);
    const { currency } = await settings();
    return { stages: Object.fromEntries(stages.map((s) => [s.stage, s.n])), inv, week, tasks, runs, drafts: drafts.n, sources, daily, currency, weighted: await weighted() };
  }));
  api.post('/tasks/:id/done', h(async (req) => { await q('UPDATE tasks SET done=true WHERE id=$1', [id(req)]); return {}; }));

  // ── Agents ─────────────────────────────────────────────────────────
  api.get('/agents', h(() => q(`SELECT a.*, p.name product, (SELECT count(*)::int FROM agent_runs r WHERE r.agent_id=a.id) runs FROM agents a LEFT JOIN products p ON p.id=a.product_id ORDER BY a.id`)));
  api.post('/agents/plan', limit(10), h((req) => { const t = str(req.body.text, 1500); if (t.length < 5) throw bad('Describe what the agent should do.'); return planAgent(t); }));
  const agentVals = (b) => {
    if (!SKILLS.includes(b.skill)) throw bad('Choose what the agent does.'); if (!str(b.name, 60)) throw bad('Give the agent a name.');
    const c = b.config && typeof b.config === 'object' && !Array.isArray(b.config) ? b.config : {};
    return [str(b.name, 60), b.skill, Number(b.product_id) || null, str(b.instructions, 4000), JSON.stringify(c).slice(0, 20000), b.autonomy === 'auto' ? 'auto' : 'approve', Math.min(43200, Math.max(5, Math.round(Number(b.interval_minutes)) || 60)), b.enabled !== false];
  };
  api.post('/agents', h((req) => one('INSERT INTO agents (name,skill,product_id,instructions,config,autonomy,interval_minutes,enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', agentVals(req.body))));
  api.put('/agents/:id', h(async (req) => found(await one('UPDATE agents SET name=$2,skill=$3,product_id=$4,instructions=$5,config=$6,autonomy=$7,interval_minutes=$8,enabled=$9,next_run_at=least(next_run_at,now()+make_interval(mins=>$8)) WHERE id=$1 RETURNING *', [id(req), ...agentVals(req.body)]))));
  api.delete('/agents/:id', h(async (req) => { await q('DELETE FROM agents WHERE id=$1', [id(req)]); return {}; }));
  api.post('/agents/:id/run', limit(20), h(async (req) => found(await runNow(id(req)))));
  api.get('/agents/:id/runs', h((req) => q('SELECT id::int,started_at,finished_at,status,summary,log FROM agent_runs WHERE agent_id=$1 ORDER BY id DESC LIMIT 25', [id(req)])));

  // ── Leads ──────────────────────────────────────────────────────────
  const STAGES = ['new', 'qualified', 'contacted', 'engaged', 'proposal', 'won', 'lost'];
  api.get('/leads', h((req) => q(`SELECT l.id,l.name,l.email,l.company,l.title,l.source,l.stage,l.score,l.consent,l.created_at,p.name product FROM leads l LEFT JOIN products p ON p.id=l.product_id
    WHERE ($1='' OR l.stage=$1) AND ($2='' OR concat_ws(' ',l.name,l.email,l.company,l.domain) ILIKE '%'||$2||'%') ORDER BY l.score DESC NULLS LAST, l.id DESC LIMIT 500`, [str(req.query.stage, 20), str(req.query.q, 100).replace(/[\\%_]/g, '\\$&')])));
  api.get('/leads/:id', h(async (req) => {
    const l = found(await one('SELECT l.*, p.name product, EXISTS(SELECT 1 FROM suppressions s WHERE s.email=lower(l.email)) unsubscribed FROM leads l LEFT JOIN products p ON p.id=l.product_id WHERE l.id=$1', [id(req)]));
    const [messages, activity, quotes, invoices] = await Promise.all([q('SELECT * FROM messages WHERE lead_id=$1 ORDER BY id DESC LIMIT 50', [l.id]), q('SELECT kind,detail,created_at FROM activities WHERE lead_id=$1 ORDER BY id DESC LIMIT 50', [l.id]),
      q('SELECT id,token,total_cents,currency,interval,status FROM quotes WHERE lead_id=$1 ORDER BY id DESC', [l.id]), q('SELECT id,number,token,total_cents,currency,status,due_on FROM invoices WHERE lead_id=$1 ORDER BY id DESC', [l.id])]);
    return { ...l, ...(await dealFor(l.id)), messages, activity, quotes, invoices };
  }));
  api.post('/leads', h(async (req) => { const l = await saveLead({ ...req.body, fit: 0, source: 'manual', source_detail: `Added by ${req.user.email}`, consent: req.body.consent === true }); if (!l) throw bad('Enter an email, phone or website.'); return qualify(l); }));
  api.post('/leads/import', h(async (req) => {
    const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 2000) : []; let added = 0, updated = 0, skipped = 0;
    for (const r of rows) { const l = await saveLead({ name: r.name, email: r.email, company: r.company, title: r.title, phone: r.phone, website: r.website, message: r.message, product_id: Number(req.body.product_id) || null, source: 'import', source_detail: `Imported by ${req.user.email}`, consent: false }); !l ? skipped++ : l.existing ? updated++ : added++; }
    return { added, updated, skipped };
  }));
  api.put('/leads/:id', h(async (req) => {
    const b = req.body; if (b.stage && !STAGES.includes(b.stage)) throw bad('Unknown stage.'); if (b.email && !isEmail(b.email)) throw bad('Enter a valid email address.');
    const l = found(await one(`UPDATE leads SET name=coalesce($2,name),company=coalesce($3,company),title=coalesce($4,title),phone=coalesce($5,phone),email=coalesce($6,email),stage=coalesce($7,stage),product_id=CASE WHEN $8 THEN $9 ELSE product_id END,notes=coalesce($10,notes),updated_at=now() WHERE id=$1 RETURNING *`,
      [id(req), ...['name', 'company', 'title', 'phone'].map((k) => b[k] === undefined ? null : str(b[k], 200)), b.email ? b.email.toLowerCase() : null, b.stage || null, 'product_id' in b, Number(b.product_id) || null, b.notes === undefined ? null : str(b.notes, 5000)]));
    const deal = {};
    if ('deal' in b) { const v = String(b.deal ?? '').replace(/[$,\s]/g, ''); if (v === '') deal.deal_cents = null; else { const n = Number(v); if (!(n >= 0 && n < 1e10)) throw bad('Enter the deal value as a number.'); deal.deal_cents = Math.round(n * 100); } }
    if ('close_on' in b) { if (!b.close_on) deal.close_on = null; else if (/^\d{4}-\d{2}-\d{2}$/.test(b.close_on) && !isNaN(Date.parse(b.close_on))) deal.close_on = b.close_on; else throw bad('Enter the expected close date as a date.'); }
    if ('probability' in b) { const v = String(b.probability ?? '').replace('%', '').trim(); if (v === '') deal.probability = null; else { const n = Math.round(Number(v)); if (!(n >= 0 && n <= 100)) throw bad('Probability must be between 0 and 100.'); deal.probability = n; } }
    if ('lost_reason' in b) deal.lost_reason = str(b.lost_reason, 300);
    const keys = Object.keys(deal);
    if (keys.length) await q(`UPDATE leads SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [l.id, ...keys.map((k) => deal[k])]);
    if (b.stage === 'lost') await q("UPDATE messages SET status='cancelled', error='Lead marked lost' WHERE lead_id=$1 AND kind IN ('outreach','followup') AND status IN ('draft','queued')", [l.id]);
    if (b.stage) await log(l.id, 'stage', `Moved to ${b.stage} by ${req.user.email}`); return l;
  }));
  api.delete('/leads/:id', h(async (req) => { await q('DELETE FROM leads WHERE id=$1', [id(req)]); return {}; }));
  // ── Pipeline ───────────────────────────────────────────────────────
  api.get('/pipeline', h((req) => pipeline({ productId: Number(req.query.product) || null })));
  api.put('/pipeline/settings', requireAdmin, h(async (req) => {
    const b = req.body; const p = {};
    for (const k of OPEN) { const n = Math.round(Number(b[k])); if (!(n >= 0 && n <= 100)) throw bad('Each probability must be between 0 and 100.'); p[k] = n; }
    const stale = Math.round(Number(b.stale_days ?? 14)); if (!(stale >= 1 && stale <= 365)) throw bad('Days before a deal counts as stalled must be between 1 and 365.');
    await saveSettings({ stage_probability: p, stale_days: stale }); return pipeline();
  }));
  api.post('/leads/:id/reply', h(async (req) => { const l = found(await one('SELECT * FROM leads WHERE id=$1', [id(req)])); if (!str(req.body.body, 20000)) throw bad('Paste their reply.'); return receiveReply(l, { subject: req.body.subject, body: str(req.body.body, 20000) }); }));

  api.post('/leads/:id/message', h(async (req) => {
    const l = found(await one('SELECT * FROM leads WHERE id=$1', [id(req)])); const [subject, body] = [str(req.body.subject, 200), str(req.body.body, 20000)];
    if (!l.email) throw bad('This lead has no email address.'); if (!subject || !body) throw bad('Write a subject and a message.');
    // A first email to someone who never wrote to us keeps the unsubscribe link and daily limit.
    const m = await one("INSERT INTO messages (lead_id,kind,address,subject,body,status) VALUES ($1,$2,$3,$4,$5,'queued') RETURNING id", [l.id, l.consent ? 'reply' : 'outreach', l.email, subject, body]);
    await q("UPDATE messages SET status='cancelled', error='Replaced by a personal email' WHERE lead_id=$1 AND status='draft' AND kind IN ('reply','outreach','followup')", [l.id]);
    await q('UPDATE tasks SET done=true WHERE key LIKE $1', [`reply-${l.id}-%`]); await log(l.id, 'message', `${req.user.email} wrote "${subject}"`); return m;
  }));

  // ── Outbox ─────────────────────────────────────────────────────────
  api.get('/messages', h((req) => q(`SELECT m.*, l.name, l.company, l.score, l.consent, l.source, a.name agent FROM messages m LEFT JOIN leads l ON l.id=m.lead_id LEFT JOIN agents a ON a.id=m.agent_id
    WHERE m.direction='out' AND ($1='' OR m.status=$1 OR ($1='queued' AND m.status='sending')) ORDER BY m.id DESC LIMIT 200`, [str(req.query.status, 20)])));
  api.put('/messages/:id', h(async (req) => found(await one("UPDATE messages SET subject=$2, body=$3 WHERE id=$1 AND status IN ('draft','failed') RETURNING *", [id(req), str(req.body.subject, 200), str(req.body.body, 20000)]))));
  api.post('/messages/:id/approve', h(async (req) => found(await one("UPDATE messages SET status='queued', error=NULL, attempts=0, claimed_at=NULL WHERE id=$1 AND status IN ('draft','failed') RETURNING *", [id(req)]))));
  api.post('/messages/:id/cancel', h(async (req) => found(await one("UPDATE messages SET status='cancelled', error=$2 WHERE id=$1 AND status IN ('draft','queued','failed') RETURNING *", [id(req), `Discarded by ${req.user.email}`]))));

  // ── Quotes and invoices ────────────────────────────────────────────
  api.get('/quotes', h(() => q("SELECT q.*, l.name, l.company, l.email, p.name product FROM quotes q JOIN leads l ON l.id=q.lead_id LEFT JOIN products p ON p.id=q.product_id ORDER BY q.id DESC LIMIT 200")));
  api.post('/quotes', h((req) => createQuote(req.body)));
  api.post('/quotes/:id/send', h(async (req) => { await sendQuote(id(req)); return {}; }));
  api.post('/quotes/:id/stop', h(async (req) => { found(await one("UPDATE quotes SET next_invoice_on=NULL WHERE id=$1 AND interval='month' RETURNING id", [id(req)])); return {}; }));
  api.delete('/quotes/:id', h(async (req) => { found(await one("DELETE FROM quotes WHERE id=$1 AND status='draft' RETURNING id", [id(req)])); return {}; }));
  api.get('/invoices', h(() => q("SELECT i.*, (CURRENT_DATE-due_on)::int days FROM invoices i ORDER BY (status='open') DESC, due_on, id DESC LIMIT 300")));
  api.post('/invoices', h((req) => createInvoice(req.body)));
  api.post('/invoices/:id/paid', h(async (req) => found(await markPaid(id(req), `${str(req.body.via, 60) || 'manual'}, recorded by ${req.user.email}`))));
  api.post('/invoices/:id/void', h(async (req) => { const i = found(await one("UPDATE invoices SET status='void' WHERE id=$1 AND status='open' RETURNING *", [id(req)])); await q("UPDATE messages SET status='cancelled', error='Invoice voided' WHERE invoice_id=$1 AND status IN ('draft','queued')", [i.id]);
    if (stripe && i.stripe_session_id) await stripe.checkout.sessions.expire(i.stripe_session_id).catch(() => {}); return {}; }));
  api.post('/invoices/:id/reminders', h(async (req) => found(await one('UPDATE invoices SET reminders_paused=$2 WHERE id=$1 RETURNING *', [id(req), !!req.body.paused]))));

  // ── Ads ────────────────────────────────────────────────────────────
  api.get('/ads', h(() => q('SELECT a.*, p.name product, p.slug, (SELECT count(*)::int FROM leads l WHERE l.ad_id=a.id) leads FROM ads a JOIN products p ON p.id=a.product_id ORDER BY (a.status=\'draft\') DESC, a.id DESC')));
  const adVals = (b) => {
    const k = (Array.isArray(b.keywords) ? b.keywords : String(b.keywords || '').split(',')).map((x) => str(x, 60).toLowerCase()).filter(Boolean).slice(0, 30);
    if (!Number(b.product_id) || !str(b.headline, 30) || !str(b.body, 90) || !k.length) throw bad('An ad needs a product, headline, text and at least one keyword.');
    return [Number(b.product_id), str(b.headline, 30), str(b.body, 90), k, ['draft', 'active', 'paused'].includes(b.status) ? b.status : 'draft'];
  };
  api.post('/ads', h((req) => one('INSERT INTO ads (product_id,headline,body,keywords,status) VALUES ($1,$2,$3,$4,$5) RETURNING *', adVals(req.body))));
  api.put('/ads/:id', h(async (req) => found(await one("UPDATE ads SET product_id=$2,headline=$3,body=$4,keywords=$5,status=$6,note='' WHERE id=$1 RETURNING *", [id(req), ...adVals(req.body)]))));
  api.delete('/ads/:id', h(async (req) => { await q('DELETE FROM ads WHERE id=$1', [id(req)]); return {}; }));

  // ── Content ────────────────────────────────────────────────────────
  // ── Studio: landing pages, ad copy and videos ─────────────────────
  const studioRow = async (id) => found(await one(`SELECT c.*, p.name product, p.slug product_slug, a.name agent, EXISTS (SELECT 1 FROM creative_files f WHERE f.creative_id=c.id) has_footage, COALESCE((SELECT json_agg(json_build_object('scene', v.scene, 'narration', v.narration, 'voice', v.voice) ORDER BY v.scene) FROM creative_voice v WHERE v.creative_id=c.id), '[]') voice_lines FROM creatives c LEFT JOIN products p ON p.id=c.product_id LEFT JOIN agents a ON a.id=c.agent_id WHERE c.id=$1`, [id]));
  api.get('/studio/options', h(() => ({ kinds: studio.KINDS, aspects: studio.ASPECTS, limits: studio.LIMITS, ai: !!status().ai, footage: !!status().footage, usd_per_second: studio.FOOTAGE_USD_PER_SECOND, voices: studio.VOICES, voice_usd_per_1k: studio.VOICE_USD_PER_1K })));
  // Videos kept in Studio, for landing pages. Before /studio/:id so "media" is not read as an id.
  api.get('/studio/media', h(() => q('SELECT m.id, m.name, m.mime, m.size, m.creative_id, m.created_at FROM studio_media m ORDER BY m.id DESC LIMIT 200')));
  api.post('/studio/media', express.raw({ type: () => true, limit: studio.MEDIA_MAX_BYTES }), h(async (req) => {
    const bytes = Buffer.isBuffer(req.body) ? req.body : null; const mime = studio.videoType(bytes);
    if (!mime) throw bad('Upload an MP4, MOV or WebM video.');
    const from = Number(req.query.from) || null; const src = from ? await one("SELECT id FROM creatives WHERE id=$1 AND kind='video'", [from]) : null;
    const name = str(req.query.name, 120).replace(/\.[a-z0-9]{2,4}$/i, '') || 'Video';
    return one('INSERT INTO studio_media (name,mime,bytes,size,creative_id,uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, mime, size, creative_id, created_at', [name, mime, bytes, bytes.length, src?.id || null, req.user?.id || null]);
  }));
  api.get('/studio/media/:id', h(async (req, res) => { const f = await one('SELECT mime, bytes FROM studio_media WHERE id=$1', [id(req)]); if (!f) throw bad('Video not found.', 404); sendMedia(req, res, f, 'private, max-age=3600'); }));
  api.delete('/studio/media/:id', h(async (req) => {
    const used = await one("SELECT title FROM creatives WHERE kind='page' AND status='published' AND (data->>'video_id')::int=$1 LIMIT 1", [id(req)]);
    if (used) throw bad(`This video is on the live page "${used.title}". Take it off that page first.`);
    await q('DELETE FROM studio_media WHERE id=$1', [id(req)]); return {};
  }));
  // Background music for videos. Routes come before /studio/:id so "music" is not read as an id.
  api.get('/studio/music', h(() => q('SELECT id, name, mime, size, created_at FROM music_tracks ORDER BY id DESC')));
  api.post('/studio/music', express.raw({ type: () => true, limit: studio.MUSIC_MAX_BYTES }), h(async (req) => {
    if (req.query.licensed !== 'yes') throw bad('Confirm that you own this music or have a licence to use it in ads.');
    const bytes = Buffer.isBuffer(req.body) ? req.body : null; const mime = studio.audioType(bytes);
    if (!mime) throw bad('Upload an MP3, WAV, M4A, OGG, FLAC or WebM audio file.');
    const name = str(req.query.name, 120).replace(/\.[a-z0-9]{2,4}$/i, '') || 'Music';
    return one('INSERT INTO music_tracks (name,mime,bytes,size,uploaded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, mime, size, created_at', [name, mime, bytes, bytes.length, req.user?.id || null]);
  }));
  api.get('/studio/music/:id', h(async (req, res) => { const f = await one('SELECT mime, bytes FROM music_tracks WHERE id=$1', [id(req)]); if (!f) throw bad('Track not found.', 404); res.set('Cache-Control', 'private, max-age=86400').type(f.mime).send(f.bytes); }));
  api.delete('/studio/music/:id', h(async (req) => { await q('DELETE FROM music_tracks WHERE id=$1', [id(req)]); return {}; }));
  api.get('/studio', h((req) => q(`SELECT c.id, c.kind, c.title, c.status, c.slug, c.footage_status, c.created_at, c.updated_at, p.name product, a.name agent
    FROM creatives c LEFT JOIN products p ON p.id=c.product_id LEFT JOIN agents a ON a.id=c.agent_id WHERE ($1::text IS NULL OR c.kind=$1) ORDER BY c.id DESC LIMIT 200`, [studio.KINDS[req.query.kind] ? req.query.kind : null])));
  api.get('/studio/all', h(() => studio.allStatus()));
  api.post('/studio/all', requireAdmin, h((req) => { const k = (Array.isArray(req.body.kinds) ? req.body.kinds : ['page', 'video']).filter((x) => studio.KINDS[x]); return studio.makeForAll(k.length ? k : ['page', 'video']); }));
  api.post('/studio', h(async (req) => { const c = await studio.make({ kind: str(req.body.kind, 10), productId: Number(req.body.product_id) || 0, brief: str(req.body.brief, 600) }); return { ...(await studioRow(c.id)), made_by: c.made_by }; }));
  api.get('/studio/:id', h(async (req) => { await studio.checkFootage({ id: id(req) }); return studioRow(id(req)); }));
  api.put('/studio/:id', h(async (req) => {
    const c = found(await one('SELECT * FROM creatives WHERE id=$1', [id(req)])); const b = req.body;
    const next = b.status === 'published' && c.kind === 'page' ? 'published' : b.status === 'draft' || c.kind !== 'page' ? 'draft' : c.status;
    const d = b.data ? studio.clean(c.kind, b.data) : c.data;
    if (next === 'published' && !(d.headline && d.sections?.length)) throw bad('Add a headline and at least one section before publishing.');
    await q('UPDATE creatives SET title=$2, data=$3, status=$4, updated_at=now() WHERE id=$1', [c.id, str(b.title, 120) || c.title, JSON.stringify(d), next]);
    if (c.kind === 'page' && (next !== c.status || next === 'published')) seo.changed();
    return studioRow(c.id);
  }));
  api.delete('/studio/:id', h(async (req) => { const c = await one('DELETE FROM creatives WHERE id=$1 RETURNING kind,status', [id(req)]); if (c?.kind === 'page' && c.status === 'published') seo.changed(); return {}; }));
  api.post('/studio/:id/footage', requireAdmin, h(async (req) => { await studio.startFootage(id(req)); return studioRow(id(req)); }));
  api.get('/studio/:id/footage', h(async (req, res) => { const f = await one('SELECT mime, bytes FROM creative_files WHERE creative_id=$1', [id(req)]); if (!f) throw bad('No footage yet.', 404); res.set('Cache-Control', 'private, max-age=3600').type(f.mime).send(f.bytes); }));
  api.post('/studio/:id/voice', h(async (req) => { await studio.makeVoice(id(req), str(req.body.voice, 30)); return studioRow(id(req)); }));
  api.delete('/studio/:id/voice', h(async (req) => { await q('DELETE FROM creative_voice WHERE creative_id=$1', [id(req)]); return studioRow(id(req)); }));
  api.get('/studio/:id/voice/:scene', h(async (req, res) => { const f = await one('SELECT mime, bytes FROM creative_voice WHERE creative_id=$1 AND scene=$2', [id(req), Number(req.params.scene) || 0]); if (!f) throw bad('No voice-over for this scene.', 404); res.set('Cache-Control', 'private, max-age=3600').type(f.mime).send(f.bytes); }));
  api.post('/studio/:id/search-ad', h(async (req) => {
    const c = found(await one("SELECT * FROM creatives WHERE id=$1 AND kind='ad'", [id(req)])); if (!c.product_id) throw bad('This ad copy has no product.');
    const g = c.data.google || {}; if (!g.headlines?.length || !g.descriptions?.length) throw bad('Add at least one Google headline and description first.');
    const p = await one('SELECT keywords FROM products WHERE id=$1', [c.product_id]);
    return one("INSERT INTO ads (product_id,headline,body,keywords,status) VALUES ($1,$2,$3,$4,'draft') RETURNING *", [c.product_id, g.headlines[0], g.descriptions[0], String(p?.keywords || '').split(/,\s*/).filter(Boolean).slice(0, 12)]);
  }));
  api.get('/content', h(() => q('SELECT c.*, p.name product, a.name agent FROM content c LEFT JOIN products p ON p.id=c.product_id LEFT JOIN agents a ON a.id=c.agent_id ORDER BY c.id DESC LIMIT 200')));
  api.post('/content', h((req) => { if (!str(req.body.title, 200)) throw bad('Add a title.'); return one('INSERT INTO content (product_id,title,body) VALUES ($1,$2,$3) RETURNING *', [Number(req.body.product_id) || null, str(req.body.title, 200), str(req.body.body, 60000)]); }));
  api.put('/content/:id', h(async (req) => { const c = found(await one('UPDATE content SET title=$2, body=$3, status=$4 WHERE id=$1 RETURNING *', [id(req), str(req.body.title, 200), str(req.body.body, 60000), req.body.status === 'published' ? 'published' : 'draft'])); await indexArticle(c); seo.changed(); return c; }));
  api.delete('/content/:id', h(async (req) => { await q('DELETE FROM documents WHERE url=$1', [`/a/${id(req)}`]); await q('DELETE FROM content WHERE id=$1', [id(req)]); seo.changed(); return {}; }));

  // ── Products and search index ──────────────────────────────────────
  api.get('/products', h(() => q('SELECT * FROM products ORDER BY sort, id')));
  const productVals = (b) => {
    if (!str(b.name, 100)) throw bad('A product needs a name.');
    const plans = (Array.isArray(b.plans) ? b.plans : []).slice(0, 10).map((p) => ({ name: str(p.name, 60), amount_cents: Math.max(0, Math.round(Number(p.amount_cents)) || 0), interval: p.interval === 'once' ? 'once' : 'month', ...(p.popular && { popular: true }) })).filter((p) => p.name);
    return [str(b.name, 100), str(b.tagline, 200), str(b.description, 3000), JSON.stringify((Array.isArray(b.features) ? b.features : []).map((f) => str(f, 200)).filter(Boolean).slice(0, 20)), str(b.keywords, 1000), str(b.ideal_customer, 1000), url(b.url), JSON.stringify(plans), b.active !== false, Number(b.sort) || 100, ['available', 'soon', 'research'].includes(b.status) ? b.status : 'available'];
  };
  const afterProduct = async (p) => { if (p.url) await q('INSERT INTO sources (url,product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.url, p.id]); await indexProducts(); await refreshTerms(); seo.changed(); return p; };
  api.post('/products', requireAdmin, h(async (req) => {
    const v = productVals(req.body); const slug = v[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const p = await one('INSERT INTO products (slug,name,tagline,description,features,keywords,ideal_customer,url,plans,active,sort,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING *', [slug || `product-${Date.now()}`, ...v]);
    if (!p) throw bad('A product with that name already exists.'); return afterProduct(p);
  }));
  api.put('/products/:id', requireAdmin, h(async (req) => afterProduct(found(await one('UPDATE products SET name=$2,tagline=$3,description=$4,features=$5,keywords=$6,ideal_customer=$7,url=$8,plans=$9,active=$10,sort=$11,status=$12 WHERE id=$1 RETURNING *', [id(req), ...productVals(req.body)])))));
  api.delete('/products/:id', requireAdmin, h(async (req) => { await q('DELETE FROM products WHERE id=$1', [id(req)]); await indexProducts(); seo.changed(); return {}; }));
  api.get('/index', h(async () => ({
    sources: await q('SELECT s.*, p.name product FROM sources s LEFT JOIN products p ON p.id=s.product_id ORDER BY s.id'), documents: (await one('SELECT count(*)::int n FROM documents')).n,
    top: await q("SELECT q, count(*)::int n, max(results) results, round(100.0*count(*) FILTER (WHERE clicked)/count(*))::int click_rate FROM search_log WHERE created_at>now()-interval '30 days' GROUP BY q ORDER BY n DESC LIMIT 15"),
    missing: await q("SELECT q, count(*)::int n FROM search_log WHERE results=0 AND created_at>now()-interval '30 days' GROUP BY q ORDER BY n DESC LIMIT 15"),
  })));
  api.post('/sources', requireAdmin, h(async (req) => { const u = url(req.body.url); if (!u) throw bad('Enter a web address.'); const s = await one('INSERT INTO sources (url,product_id,max_pages) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *', [u, Number(req.body.product_id) || null, Math.min(200, Math.max(1, Number(req.body.max_pages) || 25))]); if (!s) throw bad('That site is already in the index.'); return s; }));
  api.delete('/sources/:id', requireAdmin, h(async (req) => { await q('DELETE FROM sources WHERE id=$1', [id(req)]); return {}; }));

  // ── Settings and team ──────────────────────────────────────────────
  api.get('/settings', h(async () => ({ settings: await settings(), setup: status(), appUrl: cfg.appUrl })));
  api.post('/search-engines/notify', requireAdmin, h(async () => notify(await seo.publicUrls())));
  api.put('/settings', requireAdmin, h(async (req) => {
    const b = req.body; const out = {}; const num = (k, lo, hi) => { if (k in b) { const n = Math.round(Number(b[k])); if (!(n >= lo && n <= hi)) throw bad(`${k.replace(/_/g, ' ')} must be between ${lo} and ${hi}.`); out[k] = n; } };
    for (const k of ['company_name', 'company_address', 'sender_name', 'bank_instructions']) if (k in b) out[k] = str(b[k], 1000);
    num('qualify_threshold', 1, 100); num('daily_email_cap', 1, 500); num('payment_terms_days', 0, 120); num('escalate_after_days', 1, 365);
    if (b.currency) { if (!/^(usd|eur|gbp|cad|aud|ghs|ngn|zar)$/.test(b.currency)) throw bad('Unsupported currency.'); out.currency = b.currency; }
    if ('ai_training' in b) { out.ai_training = b.ai_training === true || b.ai_training === 'true' || b.ai_training === 'on'; }
    if ('buyer_roles' in b) { const r = (Array.isArray(b.buyer_roles) ? b.buyer_roles : String(b.buyer_roles).split(',')).map((x) => str(x, 40)).filter(Boolean); if (!r.length) throw bad('Name at least one buyer role, for example CEO.'); out.buyer_roles = [...new Set(r)].slice(0, 12); }
    if (Array.isArray(b.reminder_days)) {
      const d = b.reminder_days.map(Number); if (!d.length || d.some((n) => !Number.isInteger(n) || n < -30 || n > 180)) throw bad('Reminder days must be whole numbers from -30 to 180, separated by commas, for example -3, 0, 3, 7, 14, 21.');
      out.reminder_days = [...new Set(d)].sort((x, y) => x - y).slice(0, 12);
    }
    const saved = await saveSettings(out); if ('ai_training' in out) seo.changed(5_000); return saved;
  }));
  api.get('/hooks-info', requireAdmin, h(() => ({ key: cfg.webhookKey, base: cfg.appUrl })));
  api.get('/users', requireAdmin, h(() => q('SELECT id,email,name,role,created_at FROM users ORDER BY id')));
  api.post('/users', requireAdmin, h(async (req) => {
    const e = str(req.body.email, 254).toLowerCase(); if (!isEmail(e)) throw bad('Enter a valid email address.'); if (str(req.body.password, 200).length < 12) throw bad('Use a password of at least 12 characters.');
    const u = await one('INSERT INTO users (email,name,password_hash,role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,email,name,role', [e, str(req.body.name, 100), await hashPassword(str(req.body.password, 200)), req.body.role === 'admin' ? 'admin' : 'member']);
    if (!u) throw bad('That person already has an account.'); return u;
  }));
  api.delete('/users/:id', requireAdmin, h(async (req) => { if (id(req) === req.user.id) throw bad("You can't remove yourself."); await q('DELETE FROM users WHERE id=$1', [id(req)]); return {}; }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  // The API can also serve the site, so quote and pay links work even before APP_URL is set.
  const dist = fileURLToPath(new URL('../../frontend/dist', import.meta.url));
  if (existsSync(dist)) {
    app.get('/config.js', (req, res) => res.type('js').send('window.API_URL="";'));
    app.use(express.static(dist, { index: false }));
    const template = readFileSync(`${dist}/index.html`, 'utf8');
    app.get('*', h(async (req, res) => {
      const p = await seo.page(req.path);
      if (!main(req) || seo.PRIVATE.test(req.path)) res.set('X-Robots-Tag', 'noindex');
      res.status(p.status).type('html').set('Cache-Control', 'no-cache').send(inject(template, p));
    }));
  }
  app.use((e, req, res, next) => { // eslint-disable-line no-unused-vars
    if (e.expose) return res.status(e.code || e.status || 400).json({ error: e.type ? 'The request could not be read.' : e.message });
    if (e.code === '23505') return res.status(409).json({ error: 'That already exists.' });
    if (e.code === '23503') return res.status(400).json({ error: 'Something this refers to no longer exists.' });
    console.error('[api]', req.method, req.path, e); res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });
  return app;
}
