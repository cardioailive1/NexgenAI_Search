// Needs an empty database: TEST_DATABASE_URL=postgres://... npm test   (its tables are wiped)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns';
const realLookup = dns.lookup; dns.lookup = (h, o, cb) => h === 'harborlaw.test' ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : realLookup(h, o, cb);
Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://pgt@localhost:5544/t', NODE_ENV: 'test', ADMIN_EMAIL: 'boss@corverxis.test', ADMIN_PASSWORD: 'correct-horse-battery', APP_URL: 'https://search.test',
  ALLOW_PRIVATE_FETCH: 'true', BRAVE_SEARCH_API_KEY: 'k', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@corverxis.test', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', WEBHOOK_KEY: 'hook', NEXGEN_API_KEY: '', ANTHROPIC_API_KEY: '', RUNWAY_API_KEY: 'rk', DAILY_VIDEO_CLIPS: '2', DAILY_VOICEOVERS: '2' });

const { q, one, migrate, saveSettings, pool } = await import('../src/db.js');
await q('DROP SCHEMA public CASCADE'); await q('CREATE SCHEMA public');
await migrate(); await migrate(); // twice: it must be repeatable
const { loadSecret, dispatch, propose, unsubToken } = await import('../src/messages.js'); await loadSecret();
await (await import('../src/seed.js')).seed(); await (await import('../src/auth.js')).ensureAdmin();
const S = await import('../src/search.js'); await S.indexProducts(); await S.refreshTerms();
const { runNow, planAgent, tick } = await import('../src/agents.js');
const { stripe } = await import('../src/billing.js');
const { isPrivate, robotsAllows } = await import('../src/fetchpage.js');
const { createApp } = await import('../src/app.js');

const runway = { started: [], checks: 0, speech: [] }; const realFetch = fetch; const mails = []; let web = []; let mailFail = null;
globalThis.fetch = async (u, o) => {
  if (String(u).startsWith('https://api.resend.com')) { if (mailFail) return new Response(JSON.stringify({ message: 'x' }), { status: mailFail }); mails.push(JSON.parse(o.body)); return new Response('{"id":"1"}'); }
  if (String(u).startsWith('https://api.search.brave.com')) return new Response(JSON.stringify({ web: { results: web } }));
  if (String(u) === 'https://api.dev.runwayml.com/v1/text_to_video') { runway.started.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: `task${runway.started.length}` })); }
  if (String(u) === 'https://api.dev.runwayml.com/v1/text_to_speech') { runway.speech.push(JSON.parse(o.body)); return new Response(JSON.stringify({ id: `tts${runway.speech.length}` })); }
  if (String(u).startsWith('https://api.dev.runwayml.com/v1/tasks/tts')) { const t = String(u).split('/').pop(); return new Response(JSON.stringify({ status: 'SUCCEEDED', output: [`https://cdn.runway.test/${t}.mp3`] })); }
  if (/^https:\/\/cdn\.runway\.test\/tts\d+\.mp3$/.test(String(u))) return new Response(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20, 1)]), { headers: { 'content-type': 'audio/mpeg' } });
  if (String(u).startsWith('https://api.dev.runwayml.com/v1/tasks/')) { runway.checks++; return new Response(JSON.stringify(runway.checks < 2 ? { status: 'RUNNING' } : { status: 'SUCCEEDED', output: ['https://cdn.runway.test/clip.mp4'] })); }
  if (String(u) === 'https://cdn.runway.test/clip.mp4') return new Response(Buffer.from('fake-mp4-bytes'), { headers: { 'content-type': 'video/mp4' } });
  return realFetch(u, o);
};
let base, srv, site, token;
const call = async (method, path, body, auth = true) => { const r = await realFetch(base + path, { method, headers: { 'content-type': 'application/json', ...(auth && token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null) }; };
const skill = async (s) => runNow((await one('SELECT id FROM agents WHERE skill=$1 ORDER BY id LIMIT 1', [s])).id);
before(async () => {
  srv = createApp().listen(0); base = `http://127.0.0.1:${srv.address().port}`;
  site = http.createServer((req, res) => {
    if (req.url === '/robots.txt') { res.setHeader('content-type', 'text/plain'); return res.end('User-agent: *\nDisallow: /private'); }
    res.setHeader('content-type', 'text/html');
    if (req.url === '/our-team') return res.end('<title>Our team</title><h2>Leadership</h2><div><h3>Jane Doe</h3><p>Chief Financial Officer</p><a href="mailto:jane.doe@harborlaw.test">Email Jane</a></div><div><h3>Sam Okafor</h3><p>Managing Partner</p></div><div><h3>Lee Wong</h3><p>Paralegal</p></div>');
    if (req.url === '/contact') return res.end('<title>Contact</title><p>Write to jane.doe@harborlaw.test or <a href="mailto:info@harborlaw.test">info</a></p>');
    res.end('<title>Harbor Law | Attorneys</title><meta name="description" content="A law firm"><p>We are a law firm of solo attorneys and corporate legal departments, serving government agencies in the region.</p><a href="/contact">Contact</a><a href="/our-team">Our team</a><a href="/private/x">x</a>');
  }).listen(0);
  token = (await call('POST', '/api/auth/login', { email: 'BOSS@corverxis.test', password: 'correct-horse-battery' })).data.token;
});
after(async () => { srv.close(); site.close(); await pool.end(); });

test('search: relevance, synonyms, typos, exclusion, junk', async () => {
  const top = async (x) => (await S.search(x)).results[0]?.title;
  assert.equal(await top('contract drafting'), 'NexGen Legal'); assert.equal(await top('lawyer'), 'NexGen Legal'); assert.equal(await top('flashcards'), 'NexGen Study');
  assert.equal(await top('nexgenai'), 'NexgenAI'); assert.equal(await top('nexgen ai'), 'NexgenAI'); assert.equal(await top('ai agents'), 'NexgenAI'); assert.equal(await top('api key'), 'NexGen Console'); assert.equal(await top('powerpoint slides'), 'NexGen Chat'); assert.equal(await top('telehealth clinic'), 'MedCRM'); assert.equal(await top('predictive maintenance sensors'), 'NexGen Sense'); assert.equal(await top('fda submission'), 'NexGen Life'); assert.equal(await top('nexgen finance'), 'NexGen Finance'); assert.equal(await top('camera inspection'), 'Corverxis Vision'); assert.equal(await top('software for bookkeeping'), 'NexGen Finance');
  assert.deepEqual((await S.search('contract drafting for my law firm')).results.map((r) => r.title), ['NexGen Legal']); assert.ok((await S.search('nexgen')).total >= 6);
  const typo = await S.search('acounting sofware'); assert.equal(typo.results[0].title, 'NexGen Finance'); assert.match(typo.corrected, /accounting/);
  assert.ok(!(await S.search('nexgen -legal')).results.some((r) => r.title === 'NexGen Legal'));
  assert.equal((await S.search('zzqxv wvvkq')).total, 0);
  for (const x of ["'; drop table leads;--", '(((', '"', '& | !', '-', ':*', '日本', 'a'.repeat(5000)]) await S.search(x);
  assert.ok((await S.suggest('nexgen f')).includes('NexGen Finance')); assert.deepEqual(await S.suggest('%%'), []);
});
test('routes need a sign-in; members cannot change settings', async () => {
  for (const p of ['/api/leads', '/api/overview', '/api/invoices', '/api/settings', '/api/users']) assert.equal((await call('GET', p, null, false)).status, 401, p);
  assert.equal((await call('POST', '/api/auth/login', { email: 'boss@corverxis.test', password: 'nope' })).status, 401);
  await call('POST', '/api/users', { email: 'm@x.co', password: 'member-password-1', role: 'member' });
  const admin = token; token = (await call('POST', '/api/auth/login', { email: 'm@x.co', password: 'member-password-1' })).data.token;
  assert.equal((await call('PUT', '/api/settings', { company_name: 'x' })).status, 403); assert.equal((await call('GET', '/api/hooks-info')).status, 403); assert.equal((await call('GET', '/api/leads')).status, 200); token = admin;
  assert.equal((await call('GET', '/api/leads/99999999999')).status, 404);
});
test('private addresses and robots rules', () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', '100.64.0.1']) assert.ok(isPrivate(ip), ip);
  assert.ok(!isPrivate('8.8.8.8')); assert.ok(!isPrivate('2606:4700::1111'));
  const r = 'User-agent: *\nDisallow: /a\nAllow: /a/b\n\nUser-agent: other\nDisallow: /'; assert.ok(!robotsAllows(r, '/a/x')); assert.ok(robotsAllows(r, '/a/b')); assert.ok(robotsAllows(r, '/z'));
});
let quoteTok, invTok;
test('enquiry → qualified → approved email → reply → quote → invoice → paid', async () => {
  assert.equal((await call('POST', '/api/public/leads', { name: 'A', email: 'bad' }, false)).status, 400);
  assert.equal((await call('POST', '/api/public/leads', { name: 'Ada Osei', email: 'ada@oseilaw.com', company: 'Osei Law', product: 'nexgen-legal', message: 'We need pricing for a team of 5 this month' }, false)).status, 200);
  await skill('qualify');
  const l = await one("SELECT * FROM leads WHERE email='ada@oseilaw.com'"); assert.equal(l.stage, 'qualified'); assert.ok(l.score >= 70); assert.ok(l.consent);
  await skill('outreach'); await skill('outreach');
  const ms = await q('SELECT * FROM messages WHERE lead_id=$1', [l.id]); assert.equal(ms.length, 1); assert.equal(ms[0].status, 'draft');
  await call('POST', `/api/messages/${ms[0].id}/approve`); await dispatch(); assert.equal(mails.length, 0, 'marketing waits for a postal address');
  await saveSettings({ company_address: '1 Main St, Accra' }); await q('UPDATE messages SET claimed_at=NULL'); await dispatch(); await dispatch();
  assert.equal(mails.length, 1); assert.match(mails[0].text, /1 Main St[\s\S]*unsubscribe/); assert.ok(mails[0].headers['List-Unsubscribe']);
  assert.equal((await one('SELECT stage FROM leads WHERE id=$1', [l.id])).stage, 'contacted');
  await skill('outreach'); assert.equal((await q("SELECT 1 FROM messages WHERE kind='followup'")).length, 0, 'too soon');
  await q("UPDATE messages SET sent_at=now()-interval '5 days'"); await skill('outreach'); assert.equal((await q("SELECT 1 FROM messages WHERE kind='followup' AND status='draft'")).length, 1);
  assert.deepEqual((await call('POST', '/api/hooks/replies/hook', { from: 'Ada <ADA@oseilaw.com>', subject: 'Re', text: 'Yes please, send a quote' }, false)).data, { matched: true });
  assert.equal((await one("SELECT status FROM messages WHERE kind='followup'")).status, 'cancelled');
  await skill('closer');
  const quote = await one('SELECT * FROM quotes WHERE lead_id=$1', [l.id]); assert.equal(quote.total_cents, 14900); assert.equal(quote.status, 'draft'); quoteTok = quote.token;
  assert.equal((await call('GET', `/api/public/quotes/${quoteTok}`, null, false)).status, 404, 'drafts are not public');
  assert.equal((await call('POST', `/api/quotes/${quote.id}/send`)).status, 200); assert.equal((await call('POST', `/api/quotes/${quote.id}/send`)).status, 400);
  assert.equal((await call('GET', `/api/public/quotes/${quoteTok}`, null, false)).data.total_cents, 14900);
  const both = await Promise.all([1, 2].map(() => call('POST', `/api/public/quotes/${quoteTok}/accept`, { name: 'Ada Osei' }, false))); assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const inv = await one('SELECT * FROM invoices WHERE quote_id=$1', [quote.id]); invTok = inv.token; assert.equal((await one('SELECT stage FROM leads WHERE id=$1', [l.id])).stage, 'won');
  await dispatch(); assert.ok(mails.some((m) => m.subject.includes(inv.number) && m.text.includes(`https://search.test/pay/${invTok}`)));
  // Stripe webhook: forged, wrong amount, right, repeated
  const hook = (o, good = true) => { const p = JSON.stringify({ id: 'evt', object: 'event', type: 'checkout.session.completed', data: { object: o } }); return realFetch(`${base}/api/hooks/stripe`, { method: 'POST', body: p, headers: { 'stripe-signature': good ? stripe.webhooks.generateTestHeaderString({ payload: p, secret: 'whsec_x' }) : 't=1,v1=00' } }).then((r) => r.status); };
  const sess = { id: 'cs_1', payment_status: 'paid', amount_total: 14900, currency: 'usd', metadata: { invoice_id: String(inv.id) } }; const st = async () => (await one('SELECT status FROM invoices WHERE id=$1', [inv.id])).status;
  assert.equal(await hook(sess, false), 400); assert.equal(await hook({ ...sess, amount_total: 1 }), 200); assert.equal(await hook({ ...sess, payment_status: 'unpaid' }), 200); assert.equal(await st(), 'open');
  assert.equal(await hook(sess), 200); assert.equal(await st(), 'paid'); assert.equal(await hook(sess), 200); assert.equal((await q("SELECT 1 FROM tasks WHERE key LIKE 'double%'")).length, 0);
  await hook({ ...sess, id: 'cs_2' }); assert.equal((await q("SELECT 1 FROM tasks WHERE key LIKE 'double%'")).length, 1);
});
test('monthly plans invoice once per month', async () => {
  await q('UPDATE quotes SET next_invoice_on=CURRENT_DATE'); await skill('collect'); await skill('collect');
  // the first invoice already covers today's period, so nothing is billed twice
  assert.equal((await q('SELECT 1 FROM invoices WHERE quote_id IS NOT NULL')).length, 1);
  await q("UPDATE quotes SET accepted_at=now()-interval '1 month', next_invoice_on=CURRENT_DATE-1"); await skill('collect'); await skill('collect');
  assert.equal((await q('SELECT 1 FROM invoices WHERE quote_id IS NOT NULL')).length, 2); assert.ok((await one('SELECT next_invoice_on>CURRENT_DATE ok FROM quotes')).ok);
});
test('collections: each reminder once, stops when paid, escalates', async () => {
  const mk = async (days) => { const { data } = await call('POST', '/api/invoices', { bill_to_name: `Buyer ${days}`, bill_to_email: `b${days}@x.co`, items: [{ description: 'Work', qty: 1, unit_cents: 5000 }] }); await q('UPDATE invoices SET issued_on=CURRENT_DATE-60, due_on=CURRENT_DATE-$2::int WHERE id=$1', [data.id, days]); return data.id; };
  const a = await mk(4), b = await mk(35), c = await mk(-10);
  stripe.checkout.sessions.retrieve = async () => ({ payment_status: 'unpaid' });
  await skill('collect'); await skill('collect'); const n = async (i) => (await q("SELECT 1 FROM messages WHERE kind='reminder' AND invoice_id=$1", [i])).length;
  assert.deepEqual([await n(a), await n(b), await n(c)], [1, 1, 0]); assert.equal((await q("SELECT 1 FROM tasks WHERE key=$1 AND NOT done", [`overdue-${b}`])).length, 1);
  await q('UPDATE invoices SET due_on=due_on-4 WHERE id=$1', [a]); await skill('collect'); assert.equal(await n(a), 2);
  const before = mails.length; await call('POST', `/api/invoices/${a}/paid`, {}); await call('POST', `/api/invoices/${b}/paid`, {});
  await dispatch(20); assert.equal(mails.slice(before).filter((m) => /overdue/.test(m.subject)).length, 0, 'no reminder after payment');
  assert.equal((await one('SELECT done FROM tasks WHERE key=$1', [`overdue-${b}`])).done, true); assert.equal((await call('POST', `/api/invoices/${a}/paid`, {})).status, 404);
  assert.equal((await call('POST', '/api/invoices', { bill_to_name: 'x', bill_to_email: 'x@x.co', items: [{ description: 'x', qty: 1.5, unit_cents: 100 }] })).status, 400);
});
test('scout finds the buyer on the company\'s own team page, never guesses addresses, and cold email always waits for approval', async () => {
  const legal = await one("SELECT id FROM products WHERE slug='nexgen-legal'"); const port = site.address().port;
  web = [{ title: 'Harbor', url: `http://harborlaw.test:${port}/`, description: '' }, { title: 'FB', url: 'https://www.facebook.com/x', description: '' }];
  await q("UPDATE agents SET product_id=$1, autonomy='auto', config='{\"queries\":[\"law firms\"]}' WHERE skill='scout'", [legal.id]); await q("UPDATE agents SET autonomy='auto' WHERE skill='outreach'");
  const r = await skill('scout'); const l = await one("SELECT * FROM leads WHERE source='scout'"); assert.ok(l, JSON.stringify(r)); assert.equal(l.consent, false);
  assert.equal(l.name, 'Sam Okafor', 'the top role on your list wins: a managing partner counts as CEO'); assert.equal(l.title, 'Managing Partner');
  assert.equal(l.email, 'info@harborlaw.test', 'no published address of his own, so the shared inbox; never a guess'); assert.match(l.notes, /Jane Doe \(Chief Financial Officer\)/); assert.doesNotMatch(l.notes, /Lee Wong/);
  const scored = await (await import('../src/leads.js')).qualify(l); assert.ok(scored.score_reasons.some((x) => x.why === 'A buyer you target: CEO'));
  await skill('scout'); assert.equal((await q("SELECT 1 FROM leads WHERE source='scout'")).length, 1);
  await q("UPDATE leads SET stage='qualified' WHERE id=$1", [l.id]); await skill('outreach'); assert.equal((await one("SELECT status FROM messages WHERE lead_id=$1", [l.id])).status, 'draft');
});
test('automatic agents may email people who wrote first; unsubscribe is final', async () => {
  await call('POST', '/api/hooks/google-ads?product=nexgen-ai', { google_key: 'hook', campaign_id: 7, user_column_data: [{ column_id: 'FULL_NAME', string_value: 'Kofi B' }, { column_id: 'WORK_EMAIL', string_value: 'kofi@acme.io' }, { column_id: 'COMPANY_NAME', string_value: 'Acme' }] }, false);
  assert.equal((await call('POST', '/api/hooks/google-ads', { google_key: 'no' }, false)).status, 401);
  const l = await one("SELECT * FROM leads WHERE email='kofi@acme.io'"); assert.equal(l.source, 'google_ads'); assert.equal(l.stage, 'qualified');
  await skill('outreach'); assert.equal((await one('SELECT status FROM messages WHERE lead_id=$1', [l.id])).status, 'queued');
  assert.equal((await call('POST', `/api/public/unsubscribe?e=kofi@acme.io&t=bad`, null, false)).status, 400);
  assert.equal((await call('POST', `/api/public/unsubscribe?e=kofi@acme.io&t=${unsubToken('kofi@acme.io')}`, null, false)).status, 200);
  assert.equal((await one('SELECT status FROM messages WHERE lead_id=$1', [l.id])).status, 'cancelled');
  const n = mails.length; await propose({ lead: l, agent: { id: null, autonomy: 'auto' }, kind: 'outreach', subject: 's', body: 'b' }); await dispatch(20); assert.ok(!mails.slice(n).some((m) => m.to[0] === 'kofi@acme.io'));
});
test('email failures: temporary ones retry, permanent ones stop', async () => {
  const l = await one("SELECT * FROM leads WHERE email='ada@oseilaw.com'"); const m = await propose({ lead: l, agent: { id: null, autonomy: 'auto' }, kind: 'reply', subject: 'x', body: 'b' }); const st = async () => (await one('SELECT status FROM messages WHERE id=$1', [m.id])).status;
  mailFail = 500; await dispatch(1); assert.equal(await st(), 'queued'); await q('UPDATE messages SET claimed_at=NULL'); mailFail = 422; await dispatch(1); assert.equal(await st(), 'failed'); mailFail = null;
  assert.equal((await call('POST', `/api/leads/${l.id}/message`, { subject: 'Hello', body: 'By hand' })).status, 200); await dispatch(1); assert.equal(mails.at(-1).subject, 'Hello'); assert.ok(!mails.at(-1).headers);
});
test('ads: drafted by the agent, shown when active, clicks counted, leads attributed', async () => {
  await skill('ads'); const ad = (await q("SELECT a.* FROM ads a JOIN products p ON p.id=a.product_id WHERE p.slug='nexgen-legal'"))[0]; assert.equal(ad.status, 'draft'); assert.equal((await S.search('nda contract')).ads.length, 0);
  assert.equal((await call('PUT', `/api/ads/${ad.id}`, { ...ad, status: 'active' })).status, 200);
  const r = await S.search('nda contract'); assert.equal(r.ads[0].id, ad.id); assert.equal((await S.search('flashcards')).ads.length, 0);
  await call('POST', `/api/public/ads/${ad.id}/click`, {}, false); assert.equal((await one('SELECT clicks FROM ads WHERE id=$1', [ad.id])).clicks, 1);
  await call('POST', '/api/public/leads', { name: 'Z', email: 'z@zlaw.com', ad: ad.id, product: 'nexgen-legal' }, false); assert.equal((await one("SELECT source FROM leads WHERE email='z@zlaw.com'")).source, 'ad');
});
test('indexer crawls a site within robots rules; articles become searchable', async () => {
  await q('DELETE FROM sources'); await call('POST', '/api/sources', { url: `http://localhost:${site.address().port}/`, max_pages: 5 }); const r = await skill('index'); assert.match(r.summary, /3 pages/); assert.ok(!(await q("SELECT url FROM documents WHERE url LIKE '%private%'")).length);
  assert.ok((await S.search('harbor attorneys')).results.some((x) => /Harbor/.test(x.title)));
  const c = (await call('POST', '/api/content', { title: 'Choosing a quilting platform', body: 'Quilting needs patience and thread.' })).data; assert.equal((await S.search('quilting')).total, 0);
  await call('PUT', `/api/content/${c.id}`, { ...c, status: 'published' }); assert.equal((await S.search('quilting')).total, 1); assert.equal((await call('GET', `/api/public/articles/${c.id}`, null, false)).status, 200);
});
test('agent builder and scheduler', async () => {
  const p = await planAgent('Find dental clinics in Ohio for NexGen Finance'); assert.equal(p.skill, 'scout'); assert.ok(p.product_id); assert.equal((await planAgent('Chase overdue invoices')).skill, 'collect');
  assert.equal((await call('POST', '/api/agents', { ...p, enabled: false })).status, 200); assert.equal((await call('POST', '/api/agents', { ...p, skill: 'constructor' })).status, 400);
  await q("UPDATE agents SET next_run_at=now()+interval '1 day'"); const c = await one("UPDATE agents SET next_run_at=now() WHERE skill='qualify' RETURNING id"); const n = (await q('SELECT 1 FROM agent_runs WHERE agent_id=$1', [c.id])).length;
  await Promise.all([tick(), tick()]); await new Promise((r) => setTimeout(r, 400)); assert.equal((await q('SELECT 1 FROM agent_runs WHERE agent_id=$1', [c.id])).length, n + 1);
  for (const p of ['/api/overview', '/api/agents', '/api/messages', '/api/quotes', '/api/invoices', '/api/ads', '/api/content', '/api/products', '/api/index', '/api/settings', '/api/users', '/api/public/products']) assert.equal((await call('GET', p)).status, 200, p);
  assert.equal((await skill('content')).status, 'needs setup');
});
test('search engines get real pages, a sitemap and robots rules', async () => {
  const seo = await import('../src/seo.js'); const { inject } = await import('../../frontend/inject.mjs');
  const pr = await seo.page('/p/nexgen-legal'); assert.equal(pr.status, 200);
  assert.match(pr.head, /<title>NexGen Legal: /); assert.match(pr.head, /rel="canonical" href="https:\/\/search\.test\/p\/nexgen-legal"/); assert.match(pr.head, /og:image" content="https:\/\/search\.test\/og\.png"/); assert.match(pr.body, /<h1[^>]*>NexGen Legal<\/h1>/);
  const data = JSON.parse(pr.head.match(/ld\+json">(.*?)<\/script>/)[1]); const app = data['@graph'].find((x) => x['@type'] === 'SoftwareApplication'); assert.equal(app.offers[0].price, '49.00');
  assert.equal((await seo.page('/p/nope')).status, 404); assert.match((await seo.page('/pay/abc')).head, /noindex/); assert.match((await seo.page('/search')).head, /noindex,follow/);
  const home = await seo.page('/'); assert.ok(home.boot.products.length > 5); assert.match(home.body, /href="\/p\/nexgen-study"/);
  await q("UPDATE products SET tagline='</script><script>alert(1)</script>' WHERE slug='nexgen-chat'"); const bad = await seo.page('/p/nexgen-chat'); assert.ok(!bad.head.includes('<script>alert') && !bad.body.includes('<script>alert'));
  const page = inject('<head><title>x</title><meta name="description" content="y"></head><div id="root"></div><script src="/config.js"></script>', bad); assert.equal((page.match(/<title>/g) || []).length, 1); assert.ok(!page.includes('<script>alert'));
  const art = (await call('POST', '/api/content', { title: 'Reading a balance sheet', body: 'Assets on the left.' })).data; await call('PUT', `/api/content/${art.id}`, { ...art, status: 'published' });
  const sm = await (await realFetch(`${base}/sitemap.xml`)).text(); assert.match(sm, /<loc>https:\/\/search\.test\/p\/nexgen-legal<\/loc>/); assert.match(sm, new RegExp(`/a/${art.id}<`));
  assert.match(await (await realFetch(`${base}/robots.txt`)).text(), /Disallow: \/$/m, 'a second address is not indexed');
  const all = (await call('GET', '/api/public/seo', null, false)).data; assert.ok(all.pages.some((x) => x.path === `/a/${art.id}`)); assert.match(all.robots, /Sitemap: https:\/\/search\.test\/sitemap\.xml/);
});

test('pipeline: deal values, stage probabilities, weighted forecast, history and conversion', async () => {
  const p = (await call('POST', '/api/products', { name: 'Pipeline Test', tagline: 'x', plans: [{ name: 'Team', amount_cents: 10000, interval: 'month', popular: true }], features: [], active: false })).data;
  const add = async (email, stage, extra = {}) => { const l = (await call('POST', '/api/leads', { name: email.split('@')[0], email, company: email, product_id: p.id, consent: true })).data; const r = await call('PUT', `/api/leads/${l.id}`, { stage, ...extra }); assert.equal(r.status, 200, JSON.stringify(r.data)); return l.id; };
  const next = new Date(); next.setUTCDate(1); next.setUTCMonth(next.getUTCMonth() + 1); const nextDay = next.toISOString().slice(0, 10);
  const a = await add('a@pipe.test', 'engaged');
  const b = await add('b@pipe.test', 'proposal', { deal: '5,000', close_on: nextDay, probability: '75' });
  await add('c@pipe.test', 'lost', { lost_reason: 'Chose a cheaper tool' }); await add('d@pipe.test', 'won', { deal: '2000' });
  assert.equal((await call('PUT', `/api/leads/${a}`, { deal: 'lots' })).status, 400); assert.equal((await call('PUT', `/api/leads/${a}`, { probability: 120 })).status, 400); assert.equal((await call('PUT', `/api/leads/${a}`, { close_on: '2027-13-40' })).status, 400);

  let x = (await call('GET', `/api/pipeline?product=${p.id}`)).data;
  const da = x.deals.find((d) => d.id === a), db = x.deals.find((d) => d.id === b);
  assert.equal(da.value, 120000, 'a monthly plan counts as twelve months'); assert.equal(da.value_from, 'plan'); assert.equal(da.chance, 40); assert.equal(da.weighted, 48000);
  assert.equal(db.value, 500000); assert.equal(db.value_from, 'set'); assert.equal(db.chance, 75, 'a chance set on the deal overrides its stage'); assert.equal(db.weighted, 375000);
  assert.equal(x.totals.open, 620000); assert.equal(x.totals.weighted, 423000); assert.equal(x.totals.deals, 2); assert.equal(x.totals.won_month, 200000); assert.equal(x.totals.win_rate, 50);
  assert.equal(x.forecast[1].weighted, 375000, 'counted in the month it is expected to close'); assert.equal(x.undated.deals, 1);
  assert.deepEqual(x.conversion.find((c) => c.from === 'engaged'), { from: 'engaged', to: 'proposal', reached: 3, next: 2, rate: 67 }, 'a won deal counts as having passed every earlier stage');
  assert.equal(x.stages.find((s) => s.stage === 'lost').deals, 1); assert.ok(!x.deals.some((d) => ['won', 'lost'].includes(d.stage)));
  const h = await q('SELECT from_stage, to_stage FROM stage_changes WHERE lead_id=$1 ORDER BY id', [b]); assert.equal(h[0].from_stage, null); assert.equal(h.at(-1).to_stage, 'proposal');
  assert.ok((await one('SELECT closed_at FROM leads WHERE email=$1', ['d@pipe.test'])).closed_at, 'closing a deal records when');

  const lead = (await call('GET', `/api/leads/${a}`)).data; assert.equal(lead.stage_probability, 40); assert.equal(lead.estimate, 120000);
  assert.equal((await call('PUT', '/api/pipeline/settings', { new: 5, qualified: 10, contacted: 20, engaged: 150, proposal: 60 })).status, 400);
  assert.equal((await call('PUT', '/api/pipeline/settings', { new: 5, qualified: 10, contacted: 20, engaged: 50, proposal: 60, stale_days: 1 })).status, 200);
  await q("UPDATE leads SET stage_at=now()-interval '3 days' WHERE id=$1", [a]);
  x = (await call('GET', `/api/pipeline?product=${p.id}`)).data;
  assert.equal(x.deals.find((d) => d.id === a).weighted, 60000, 'new stage probabilities apply at once'); assert.equal(x.stale[0].id, a);
  assert.ok((await call('GET', '/api/overview')).data.weighted >= 435000);
});

test('buyer roles: titles, priorities and published emails', async () => {
  const B = await import('../src/buyers.js');
  const people = B.peopleIn('Meet our team Jane Doe Chief Financial Officer Tom K. Brown Director of Operations Mary Ann Smith, Practice Administrator Kwame Asante | CEO Lee Wong Paralegal');
  assert.deepEqual(people.map((p) => p.name), ['Jane Doe', 'Tom K. Brown', 'Mary Ann Smith', 'Kwame Asante']);
  assert.equal(B.chooseBuyer(people, B.rolePatterns(['CFO', 'CEO'])).buyer.name, 'Jane Doe');
  assert.equal(B.chooseBuyer(people, B.rolePatterns(['Administrator'])).buyer.name, 'Mary Ann Smith');
  assert.equal(B.chooseBuyer(people, B.rolePatterns(['Dean'])).buyer, null);
  assert.equal(B.emailFor({ name: 'Jane Doe' }, ['info@x.com', 'jdoe@x.com', 'jane.doe@x.com', 'jane@other.com'], 'x.com'), 'jane.doe@x.com');
  assert.equal(B.emailFor({ name: 'Kwame Asante' }, ['info@x.com'], 'x.com'), null, 'never guessed');
  assert.equal((await call('PUT', '/api/settings', { buyer_roles: '' })).status, 400);
  assert.deepEqual((await call('PUT', '/api/settings', { buyer_roles: 'CFO, Director, CFO' })).data.buyer_roles, ['CFO', 'Director']);
  await call('PUT', '/api/settings', { buyer_roles: ['CEO', 'CFO', 'Director', 'Administrator'] });
  assert.equal((await call('PUT', '/api/settings', { reminder_days: [] })).status, 400, 'saving settings never empties the reminder schedule');
  assert.equal((await call('PUT', '/api/settings', { reminder_days: [-30371421] })).status, 400);
  assert.deepEqual((await call('PUT', '/api/settings', { reminder_days: [7, -3, 0, 3, 14, 21] })).data.reminder_days, [-3, 0, 3, 7, 14, 21]);
});

test('AI search: named crawler rules, llms.txt, IndexNow key and product questions', async () => {
  const seo = await import('../src/seo.js'); const { notify } = await import('../src/aisearch.js');
  let r = await seo.robots(true);
  for (const bot of ['OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'GPTBot']) assert.match(r, new RegExp(`^User-agent: ${bot}$`, 'm'));
  for (const ua of ['OAI-SearchBot/1.4', 'Claude-SearchBot/1.0', 'PerplexityBot', 'GPTBot/1.2', 'SomeOtherBot']) {
    assert.ok(robotsAllows(r, '/p/nexgen-legal', ua), `${ua} may read product pages`); assert.ok(!robotsAllows(r, '/app/leads', ua), `${ua} stays out of the dashboard`); assert.ok(!robotsAllows(r, '/pay/x', ua));
  }
  assert.equal((await call('PUT', '/api/settings', { ai_training: false })).status, 200); r = await seo.robots(true);
  assert.ok(!robotsAllows(r, '/p/nexgen-legal', 'GPTBot/1.2'), 'training crawlers shut out'); assert.ok(!robotsAllows(r, '/', 'ClaudeBot'));
  assert.ok(robotsAllows(r, '/p/nexgen-legal', 'OAI-SearchBot/1.4'), 'AI search still allowed'); assert.ok(robotsAllows(r, '/p/nexgen-legal', 'Claude-User'));
  await call('PUT', '/api/settings', { ai_training: true });
  const l = await (await realFetch(`${base}/llms.txt`)).text(); assert.match(l, /^# NexgenAI by Corverxis Technologies/); assert.match(l, /- \[NexGen Legal\]\(https:\/\/search\.test\/p\/nexgen-legal\): /); assert.ok(!/<script>alert/.test(l));
  const all = (await call('GET', '/api/public/seo', null, false)).data; assert.match(all.indexnow_key, /^[a-f0-9]{32}$/); assert.match(all.llms, /## Products/);
  assert.equal(await (await realFetch(`${base}/${all.indexnow_key}.txt`)).text(), all.indexnow_key); assert.equal((await realFetch(`${base}/${'0'.repeat(32)}.txt`)).status, 404);
  const pr = await seo.page('/p/nexgen-legal'); const g = JSON.parse(pr.head.match(/ld\+json">(.*?)<\/script>/)[1])['@graph'];
  const faq = g.find((x) => x['@type'] === 'FAQPage'); assert.equal(faq.mainEntity[0].name, 'What is NexGen Legal?'); assert.match(faq.mainEntity[1].acceptedAnswer.text, /\$49 a month/); assert.match(pr.body, /<h3>How much does NexGen Legal cost\?<\/h3>/);
  assert.match((await call('POST', '/api/search-engines/notify', {})).data.why || '', /not a public https address|Accepted|Received|Could not reach|Answered|Key not found|Rejected|matched|Too many/);
  assert.equal((await notify(['http://elsewhere.test/'])).ok, false);
});

test('free tools: app finder, website check, leads from tools and search engine pages', async () => {
  const opts = (await call('GET', '/api/public/tools/options', null, false)).data; assert.ok(opts.goals.some((g) => g.key === 'care'));
  const f = (await call('POST', '/api/public/tools/app-finder', { business: 'A dental practice with two clinics. We want online booking, patient reminders and telehealth.', goal: 'care', size: '11 to 50 people' }, false)).data;
  assert.equal(f.general, false); assert.ok(f.picks.length >= 1 && f.picks.length <= 3); assert.ok(f.picks.some((p) => p.slug === 'medcrm'), JSON.stringify(f.picks.map((p) => p.slug)));
  assert.ok(f.picks.every((p) => p.name && p.price && p.why));
  assert.equal((await call('POST', '/api/public/tools/app-finder', { business: '' }, false)).status, 400);
  const fin = (await call('POST', '/api/public/tools/app-finder', { business: 'Accounting firm, month-end close and audit work', goal: 'admin' }, false)).data; assert.equal(fin.picks[0].slug, 'nexgen-finance');

  const url = `localhost:${site.address().port}`;
  const rr = await call('POST', '/api/public/tools/site-check', { url: `http://${url}` }, false); const r = rr.data; assert.equal(rr.status, 200, JSON.stringify(r));
  assert.ok(r.scores.ai >= 0 && r.scores.ai <= 100 && r.scores.site >= 0, JSON.stringify(r).slice(0, 300));
  const c = Object.fromEntries(r.checks.map((x) => [x.id, x]));
  assert.equal(c['bot-OAI-SearchBot'].ok, true, 'robots.txt there only blocks /private'); assert.equal(c.llms.ok, false); assert.match(c.llms.fix, /llms\.txt/); assert.equal(c.https.ok, false); assert.equal(c.https.fix.length > 0, true);
  assert.ok(r.checks.filter((x) => x.ok).every((x) => x.fix === ''));
  assert.equal((await call('POST', '/api/public/tools/site-check', { url: 'not a site' }, false)).status, 400);

  assert.equal((await call('POST', '/api/public/leads', { name: 'Dana', email: 'dana@clinic-tool.test', tool: 'site-check', website: 'https://clinic-tool.test', tool_result: 'clinic-tool.test: AI 50/100, basics 70/100', message: 'Help please' }, false)).status, 200);
  const l = await one("SELECT * FROM leads WHERE email='dana@clinic-tool.test'"); assert.equal(l.source, 'tool'); assert.match(l.source_detail, /^Website check: clinic-tool\.test: AI 50\/100/); assert.equal(l.consent, true); assert.equal(l.website, 'https://clinic-tool.test');

  const seo = await import('../src/seo.js');
  const pg = await seo.page('/tools/site-check'); assert.equal(pg.status, 200); assert.match(pg.head, /"@type":"WebApplication"/); assert.match(pg.head, /index,follow/);
  assert.match(await seo.sitemap(), /\/tools\/app-finder<\/loc>/); assert.match(await seo.llms(), /## Free tools/); assert.ok((await seo.publicUrls()).some((u) => u.endsWith('/tools/site-check')));
});

test('studio: landing pages, ad copy, video plans, publishing, search ads and AI footage', async () => {
  const o = (await call('GET', '/api/studio/options')).data; assert.equal(o.footage, true); assert.equal(o.ai, false);
  const legal = await one("SELECT id, slug FROM products WHERE slug='nexgen-legal'");
  const pg = (await call('POST', '/api/studio', { kind: 'page', product_id: legal.id, brief: 'for small law firms' })).data;
  assert.equal(pg.made_by, 'template'); assert.match(pg.slug, /^nexgen-legal-[a-f0-9]{6}$/); assert.match(pg.data.headline, /^NexGen Legal: /); assert.ok(pg.data.sections.length >= 1);
  assert.equal((await call('GET', `/api/public/pages/${pg.slug}`, null, false)).status, 404, 'drafts are not public');
  const edited = { title: 'Legal for small firms', data: { ...pg.data, headline: 'Draft contracts in minutes', sections: [{ heading: 'What it does', body: 'Drafts and checks documents.' }] }, status: 'published' };
  assert.equal((await call('PUT', `/api/studio/${pg.id}`, edited)).data.status, 'published');
  const pub = (await call('GET', `/api/public/pages/${pg.slug}`, null, false)).data; assert.equal(pub.data.headline, 'Draft contracts in minutes'); assert.equal(pub.product_slug, 'nexgen-legal'); assert.equal(pub.plans, undefined);
  const seo = await import('../src/seo.js'); const sp = await seo.page(`/l/${pg.slug}`); assert.equal(sp.status, 200); assert.match(sp.body, /Draft contracts in minutes/); assert.match(await seo.sitemap(), new RegExp(`/l/${pg.slug}<`));
  assert.equal((await call('PUT', `/api/studio/${pg.id}`, { data: { headline: '', sections: [] }, status: 'published' })).status, 400, 'an empty page cannot go live');
  assert.equal((await call('POST', '/api/public/leads', { name: 'Lee', email: 'lee@firm-lp.test', tool: 'landing', tool_result: `/l/${pg.slug}`, product: 'nexgen-legal' }, false)).status, 200);
  const ll = await one("SELECT source, source_detail, product_id FROM leads WHERE email='lee@firm-lp.test'"); assert.equal(ll.source, 'landing'); assert.equal(ll.product_id, legal.id);

  const ad = (await call('POST', '/api/studio', { kind: 'ad', product_id: legal.id })).data;
  assert.ok(ad.data.google.headlines.length >= 3); assert.ok(ad.data.google.headlines.every((h) => h.length <= 30)); assert.ok(ad.data.meta.primary_text.length <= 125);
  const long = (await call('PUT', `/api/studio/${ad.id}`, { data: { ...ad.data, google: { headlines: 'A headline that is far too long for Google search ads\nShort one', descriptions: ad.data.google.descriptions } } })).data;
  assert.ok(long.data.google.headlines.every((h) => h.length <= 30)); assert.equal(long.data.google.headlines[1], 'Short one');
  const sa = (await call('POST', `/api/studio/${ad.id}/search-ad`)).data; assert.equal(sa.status, 'draft'); assert.equal(sa.headline, long.data.google.headlines[0]);

  const vid = (await call('POST', '/api/studio', { kind: 'video', product_id: legal.id })).data;
  assert.equal(vid.data.aspect, '16:9'); assert.ok(vid.data.scenes.length >= 3); assert.ok(vid.data.footage_prompt.length > 20);
  const v2 = (await call('PUT', `/api/studio/${vid.id}`, { data: { ...vid.data, aspect: '9:16', scenes: [{ seconds: 99, on_screen: 'Hello', narration: 'Hi', visual: '' }, { on_screen: '', narration: '' }] } })).data;
  assert.equal(v2.data.aspect, '9:16'); assert.equal(v2.data.scenes.length, 1); assert.equal(v2.data.scenes[0].seconds, 8, 'scene length is capped');
  const st = (await call('POST', `/api/studio/${vid.id}/footage`)).data; assert.equal(st.footage_status, 'running'); assert.equal(runway.started[0].model, 'gemini_omni_flash_1.1'); assert.equal(runway.started[0].ratio, '720:1280'); assert.equal(runway.started[0].promptText, vid.data.footage_prompt);
  const { checkFootage } = await import('../src/studio.js');
  await checkFootage(); assert.equal(runway.checks, 0, 'checks are spaced out'); await q('UPDATE creatives SET footage_checked_at=NULL WHERE id=$1', [vid.id]);
  await checkFootage(); assert.equal((await one('SELECT footage_status FROM creatives WHERE id=$1', [vid.id])).footage_status, 'running');
  await q('UPDATE creatives SET footage_checked_at=NULL WHERE id=$1', [vid.id]); await checkFootage();
  const done = (await call('GET', `/api/studio/${vid.id}`)).data; assert.equal(done.footage_status, 'done'); assert.equal(done.has_footage, true);
  const file = await realFetch(`${base}/api/studio/${vid.id}/footage`, { headers: { authorization: `Bearer ${token}` } }); assert.equal(file.headers.get('content-type'), 'video/mp4'); assert.equal(await file.text(), 'fake-mp4-bytes');
  assert.equal((await realFetch(`${base}/api/studio/${vid.id}/footage`)).status, 401, 'footage needs sign-in');
  await call('POST', `/api/studio/${vid.id}/footage`); assert.equal((await call('POST', `/api/studio/${vid.id}/footage`)).status, 200, 'already running: no second charge');
  await q("UPDATE creatives SET footage_status='' WHERE id=$1", [vid.id]); assert.equal((await call('POST', `/api/studio/${vid.id}/footage`)).status, 429, 'daily clip limit');

  const r = await skill('studio'); assert.match(r.summary, /Drafted 3/); assert.equal((await one('SELECT count(*)::int n FROM creatives WHERE agent_id IS NOT NULL')).n, 3);
  assert.equal((await call('DELETE', `/api/studio/${pg.id}`)).status, 200); assert.equal((await call('GET', `/api/public/pages/${pg.slug}`, null, false)).status, 404);
});

test('studio sound: voice-over through Runway, music uploads and the daily limit', async () => {
  const p = await one('SELECT id FROM products ORDER BY id LIMIT 1');
  const vid = (await call('POST', '/api/studio', { kind: 'video', product_id: p.id })).data; const lines = vid.data.scenes.filter((x) => x.narration).length;
  assert.ok(lines >= 2); assert.equal(vid.data.voice, 'Maya'); assert.equal(vid.data.music_volume, 0.3); assert.deepEqual(vid.voice_lines, []);

  const made = (await call('POST', `/api/studio/${vid.id}/voice`, { voice: 'James' })).data;
  assert.equal(made.voice_lines.length, lines); assert.equal(made.data.voice, 'James'); assert.equal(runway.speech.length, lines);
  assert.equal(runway.speech[0].model, 'eleven_v4_turbo'); assert.deepEqual(runway.speech[0].voice, { type: 'runway-preset', presetId: 'James' });
  assert.equal(runway.speech[0].promptText, vid.data.scenes[0].narration); assert.equal(runway.speech[1].previousText, vid.data.scenes[0].narration, 'lines flow into each other');
  const a = await realFetch(`${base}/api/studio/${vid.id}/voice/0`, { headers: { authorization: `Bearer ${token}` } }); assert.equal(a.status, 200); assert.equal(a.headers.get('content-type'), 'audio/mpeg');
  assert.equal((await realFetch(`${base}/api/studio/${vid.id}/voice/0`)).status, 401, 'voice files are private');
  assert.equal((await call('POST', `/api/studio/${vid.id}/voice`, { voice: 'Nobody' })).data.data.voice, 'James', 'unknown voices fall back');
  assert.equal((await call('POST', `/api/studio/${vid.id}/voice`)).status, 429, 'daily voice-over limit');
  assert.equal((await call('DELETE', `/api/studio/${vid.id}/voice`)).data.voice_lines.length, 0);

  const up = (body, q = 'licensed=yes&name=Calm%20piano.mp3') => realFetch(`${base}/api/studio/music?${q}`, { method: 'POST', headers: { 'content-type': 'audio/mpeg', authorization: `Bearer ${token}` }, body }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(40, 2)]);
  assert.equal((await up(mp3, 'name=x.mp3')).status, 400, 'licence must be confirmed');
  assert.equal((await up(Buffer.from('<html>not audio</html>'))).status, 400, 'only audio');
  const t = await up(mp3); assert.equal(t.status, 200); assert.equal(t.data.name, 'Calm piano'); assert.equal(t.data.mime, 'audio/mpeg');
  assert.equal((await call('GET', '/api/studio/music')).data[0].id, t.data.id, 'the music list is not read as a video id');
  const saved = (await call('PUT', `/api/studio/${vid.id}`, { data: { ...vid.data, music_id: t.data.id, music_volume: '0.5' } })).data; assert.equal(saved.data.music_id, t.data.id); assert.equal(saved.data.music_volume, 0.5);
  assert.equal((await call('PUT', `/api/studio/${vid.id}`, { data: { ...vid.data, music_volume: 9 } })).data.data.music_volume, 0.3, 'volume stays in range');
  const f = await realFetch(`${base}/api/studio/music/${t.data.id}`, { headers: { authorization: `Bearer ${token}` } }); assert.equal(Buffer.from(await f.arrayBuffer()).length, mp3.length);
  assert.equal((await call('DELETE', `/api/studio/music/${t.data.id}`)).status, 200); assert.equal((await call('GET', '/api/studio/music')).data.length, 0);
});

test('studio: a NexgenAI video walks through its four agents, using only the site facts', async () => {
  const p = await one("SELECT id FROM products WHERE slug='nexgen-ai'"); assert.ok(p, 'NexgenAI is a product');
  const v = (await call('POST', '/api/studio', { kind: 'video', product_id: p.id })).data;
  assert.deepEqual(v.data.scenes.map((x) => x.on_screen).slice(1, 6), ['Multi-agent system', 'Multi-agent system', 'Multi-agent system', 'Multi-agent system', 'Four AI agents. One finished result.']);
  assert.deepEqual(v.data.scenes.slice(1, 5).map((x) => x.narration.match(/The (\w+) Agent/)[1]), ['Research', 'Analysis', 'Action', 'Quality']);
  assert.match(v.data.scenes[0].narration, /^Meet NexgenAI: four AI agents/); assert.match(v.data.scenes.at(-1).on_screen, /From \$99 a month/);
  assert.equal(v.product_slug, 'nexgen-ai');
});

test('studio: landing pages get full text and a video that shows once the page is live', async () => {
  const p = await one("SELECT id FROM products WHERE slug='nexgen-ai'");
  const pg = (await call('POST', '/api/studio', { kind: 'page', product_id: p.id })).data;
  assert.ok(pg.data.sections.every((x) => x.heading && x.body), 'every section has text'); assert.match(pg.data.sections[0].heading, /^Research Agent/);
  assert.match(pg.data.sections.at(-1).body, /Starter is \$99 a month and Professional is \$299 a month/); assert.equal(pg.data.video_id, null);
  const other = (await call('POST', '/api/studio', { kind: 'page', product_id: (await one("SELECT id FROM products WHERE slug<>'nexgen-ai' ORDER BY id LIMIT 1")).id })).data;
  assert.ok(other.data.sections.every((x) => x.heading && x.body)); assert.equal(other.data.sections[0].heading, 'What it does');

  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]);
  const up = (body, q) => realFetch(`${base}/api/studio/media?${q}`, { method: 'POST', headers: { 'content-type': 'video/mp4', authorization: `Bearer ${token}` }, body }).then(async (r) => ({ status: r.status, data: await r.json() }));
  assert.equal((await up(Buffer.from('not a video at all'), 'name=x.mp4')).status, 400, 'only video');
  const m = (await up(mp4, 'name=NexgenAI%20demo.mp4')).data; assert.equal(m.name, 'NexgenAI demo'); assert.equal(m.mime, 'video/mp4');
  assert.equal((await call('GET', '/api/studio/media')).data[0].id, m.id);
  await call('PUT', `/api/studio/${pg.id}`, { data: { ...pg.data, video_id: m.id } });
  assert.equal((await realFetch(`${base}/api/public/media/${m.id}`)).status, 404, 'not public while the page is a draft');
  await call('PUT', `/api/studio/${pg.id}`, { data: { ...pg.data, video_id: m.id }, status: 'published' });
  assert.equal((await call('GET', `/api/public/pages/${pg.slug}`, null, false)).data.data.video_id, m.id);
  const full = await realFetch(`${base}/api/public/media/${m.id}`); assert.equal(full.status, 200); assert.equal(full.headers.get('content-type'), 'video/mp4'); assert.equal(Buffer.from(await full.arrayBuffer()).length, mp4.length);
  const part = await realFetch(`${base}/api/public/media/${m.id}`, { headers: { range: 'bytes=0-9' } }); assert.equal(part.status, 206, 'range requests for Safari'); assert.equal(part.headers.get('content-range'), `bytes 0-9/${mp4.length}`); assert.equal(Buffer.from(await part.arrayBuffer()).length, 10);
  assert.equal((await call('DELETE', `/api/studio/media/${m.id}`)).status, 400, 'a video on a live page is kept');
  await call('PUT', `/api/studio/${pg.id}`, { data: { ...pg.data, video_id: null } }); assert.equal((await call('DELETE', `/api/studio/media/${m.id}`)).status, 200);
});

test('products: the NexGen models are listed with honest status, and only available ones are offered', async () => {
  const list = (await call('GET', '/api/public/products', null, false)).data; const by = Object.fromEntries(list.map((p) => [p.slug, p]));
  assert.equal(by['nexgen-models']?.status, 'available'); assert.equal((await one("SELECT url FROM products WHERE slug='nexgen-flash'")).url, 'https://corverxis.com/product');
  for (const [slug, status] of [['nexgen-flash', 'available'], ['nexgen-pro', 'available'], ['nexgen-ultra', 'soon'], ['axiom-series', 'research']]) assert.equal(by[slug]?.status, status, slug);
  const all = JSON.stringify(await q("SELECT * FROM products WHERE slug IN ('nexgen-flash','nexgen-pro','nexgen-ultra','axiom-series')"));
  assert.doesNotMatch(all, /qwen/i, 'no base model names in public copy'); assert.match(all, /The 1\.8T design target: .*A design only, with no compute committed to it/, 'the 1.8T design is shown as a design'); assert.doesNotMatch(all, /\btrained\b/i, 'Axiom is described by its status');
  const page = await realFetch(`${base}/p/axiom-series`).then((r) => r.text()); assert.match(page, /In research and not released/); assert.doesNotMatch(page, /Ask Corverxis for a price/);
  const llms = await realFetch(`${base}/llms.txt`).then((r) => r.text()); assert.match(llms, /NexGen Ultra.*Not available yet: hosting soon/);
  const f = (await call('POST', '/api/public/tools/app-finder', { business: 'We want a multimodal voice model with mixture of experts built from scratch', goal: 'build', size: 'small' }, false)).data;
  assert.ok(!(f.picks || f.apps || []).some((x) => ['nexgen-ultra', 'axiom-series'].includes(x.slug)), 'the app finder only suggests products on sale');
  await q("DELETE FROM products WHERE slug='axiom-series'"); const { seed } = await import('../src/seed.js'); await seed();
  assert.equal((await one("SELECT count(*)::int n FROM products WHERE slug='axiom-series'")).n, 0, 'a deleted product stays deleted');
});

test('studio: drafts a landing page and a video for every product, saying plainly when one is not on sale', async () => {
  await q("UPDATE products SET status='research' WHERE slug='nexgen-sense'");
  const n = (await one('SELECT count(*)::int n FROM products WHERE active')).n;
  const before = (await one("SELECT count(DISTINCT product_id)::int n FROM creatives WHERE kind='page'")).n;
  let j = (await call('POST', '/api/studio/all', { kinds: ['page', 'video'] })).data; assert.equal(j.running, true);
  for (let i = 0; i < 200 && j.running; i++) { await new Promise((r) => setTimeout(r, 25)); j = (await call('GET', '/api/studio/all')).data; }
  assert.equal(j.running, false); assert.equal(j.failed, 0);
  for (const kind of ['page', 'video']) assert.equal((await one('SELECT count(DISTINCT product_id)::int n FROM creatives WHERE kind=$1', [kind])).n, n, `every product has a ${kind}`);
  assert.ok(j.skipped >= before, 'products that already had a draft are skipped');
  const ax = await one("SELECT c.data FROM creatives c JOIN products p ON p.id=c.product_id WHERE p.slug='nexgen-sense' AND c.kind='page'");
  assert.equal(ax.data.cta_label, 'Get updates'); assert.match(JSON.stringify(ax.data), /in research and not released/i); assert.doesNotMatch(JSON.stringify(ax.data), /Ask us for a price|Ask for a demo/);
  const ul = await one("SELECT c.data FROM creatives c JOIN products p ON p.id=c.product_id WHERE p.slug='nexgen-ultra' AND c.kind='video'");
  assert.equal(ul.data.scenes.at(-1).on_screen, 'Coming soon');
  const vids = await q("SELECT data FROM creatives WHERE kind='video'"); assert.ok(vids.every((v) => v.data.scenes.every((x) => x.on_screen.length < 70)), 'words on screen are never cut off');
  assert.equal((await call('POST', '/api/studio/all', {})).data.made, 0, 'running it again makes no duplicates');
  const { draftNewProducts } = await import('../src/studio.js');
  assert.equal(await draftNewProducts(), null, 'products with drafts are only marked');
  const np = (await call('POST', '/api/products', { slug: 'later-app', name: 'Later App', tagline: 'Added after setup', description: 'A product added later.', features: ['One thing'], keywords: 'later', ideal_customer: 'teams', url: 'https://example.com', plans: [] })).data;
  assert.ok(await draftNewProducts(), 'a product added later gets drafts on the next start'); await new Promise((r) => setTimeout(r, 400));
  assert.equal((await one('SELECT count(*)::int n FROM creatives WHERE product_id=$1', [np.id])).n, 2);
  await q('DELETE FROM creatives WHERE product_id=$1', [np.id]); assert.equal(await draftNewProducts(), null, 'deleted drafts are not made again');
  await new Promise((r) => setTimeout(r, 200));
});
