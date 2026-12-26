import { html, $, root, get, post, acts, go, values, toast, money, date, title, describe, boot, icon, themeBtn, hasToken, setToken, api } from './lib.js';

const top = () => html`<header class="top"><a class="brand" href="/"><img src="/logo.svg" alt="">NexgenAI Search</a><div class="acts"><a class="btn sm tl" href="/tools">Free tools</a>${themeBtn()}<a class="btn sm" href="${hasToken() ? '/app' : '/login'}">${hasToken() ? 'Dashboard' : 'Sign in'}</a></div></header>`;
const foot = html`<footer class="foot"><a href="https://www.corverxis.com" target="_blank" rel="noopener">Corverxis Technologies</a>, AI Engineering &amp; Consulting · <a href="/tools">Free tools</a></footer>`;
const show = (v) => { root.innerHTML = html`${top()}${v}${foot}`; };
const sbox = (q = '') => html`<div class="sbox"><form data-do="search" role="search">${icon('index')}<input id="q" name="q" value="${q}" aria-label="Search" placeholder="Draft a contract, study for an exam, balance the books" autocomplete="off" maxlength="200" role="combobox" aria-expanded="false" aria-controls="sug"><button class="go">Search</button></form><div class="sug" id="sug" role="listbox" hidden></div></div>`;

// The logo's six corners each hold a product. A line runs out to every one that can help with what you type.
const PTS = [[260, 60], [390, 135], [390, 285], [260, 360], [130, 285], [130, 135]];
function mesh(ps) {
  const at = (k) => PTS.map(([x, y]) => [260 + (x - 260) * k, 210 + (y - 210) * k]); const poly = (p) => p.map((c) => c.join(',')).join(' '); const mid = at(0.7), core = at(0.42);
  return html`<svg class="mesh" viewBox="0 0 520 420" role="navigation" aria-label="Main products"><polygon class="l o p1" points="${poly(PTS)}"/><polygon class="l p2" points="${poly(mid)}"/><polygon class="l p3" points="${poly(core)}"/>${PTS.map((p, i) => html`<line class="l" x1="${p[0]}" y1="${p[1]}" x2="${mid[i][0]}" y2="${mid[i][1]}"/>`)}
    ${ps.slice(0, 6).map((p, i) => { const [x, y] = PTS[i]; const side = i === 1 || i === 2 ? 1 : i > 3 ? -1 : 0; const nm = p.name.split(' '); const two = side && p.name.length > 9 && nm.length > 1; return html`<a href="/p/${p.slug}" data-k="${`${p.name} ${p.keywords}`.toLowerCase()}"><line class="ray" pathLength="1" x1="260" y1="210" x2="${x}" y2="${y}"/><circle class="h" cx="${x}" cy="${y}" r="30"/><circle class="d" cx="${x}" cy="${y}" r="9"/><text x="${x + side * 24}" y="${side ? y + (two ? -3 : 5) : i ? y + 38 : y - 22}" text-anchor="${side > 0 ? 'start' : side < 0 ? 'end' : 'middle'}">${two ? html`<tspan>${nm[0]}</tspan><tspan x="${x + side * 24}" dy="18">${nm.slice(1).join(' ')}</tspan>` : p.name}</text></a>`; })}<circle class="hub" cx="260" cy="210" r="23"/><circle class="pupil" cx="260" cy="210" r="11"/><circle class="hub" cx="260" cy="210" r="5"/></svg>`;
}
const price = (p) => { const l = (p.plans || []).filter((x) => x.amount_cents).sort((a, b) => a.amount_cents - b.amount_cents)[0]; return l ? `From ${money(l.amount_cents)}${l.interval === 'month' ? ' a month' : ''}` : 'Ask for a price'; };
export async function home() {
  title(''); const draw = (ps) => show(html`<main><section class="hero"><div><h1>Find the Nexgen product for the job</h1><p class="lead">Say what you need done. We'll show you which product does it and what it costs.</p>${sbox()}<p class="small" style="margin-top:14px">Not sure where to start? Try the free <a href="/tools/app-finder">app finder</a> or <a href="/tools/site-check">check your website for AI search</a>.</p></div><div class="net">${mesh(ps)}</div></section>
    ${ps.length > 0 && html`<section class="dir" id="dir"><h2>All products</h2><ul>${ps.map((p) => html`<li data-k="${`${p.name} ${p.keywords}`.toLowerCase()}"><a href="/p/${p.slug}"><span class="wide">${p.name}</span><span>${p.tagline}</span><span class="pr num">${p.status === 'soon' ? 'Coming soon' : p.status === 'research' ? 'In research' : price(p)}</span></a></li>`)}</ul></section>`}</main>`);
  const say = (ps) => ps.length && describe(`Find the right Nexgen AI product for the job: ${ps.slice(0, 5).map((p) => p.name).join(', ')} and more from Corverxis Technologies. Compare plans and prices.`);
  draw(boot?.products || []); say(boot?.products || []); try { const ps = await get('/public/products'); say(ps); const v = $('#q')?.value; if (location.pathname !== '/') return; draw(ps); $('#q').value = v || ''; light(v || ''); } catch (e) { toast(e.message, true); }
  if (matchMedia('(min-width:861px)').matches) $('#q')?.focus({ preventScroll: true });
}
function light(v) {
  const ws = v.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 2).map((w) => ` ${w.replace(/(s|ing)$/, '')}`); let any = false;
  document.querySelectorAll('.mesh a, .dir li').forEach((a) => { const on = ws.some((w) => ` ${a.dataset.k}`.includes(w)); any ||= on; a.classList.toggle(a.tagName === 'LI' ? 'hit' : 'lit', on); }); $('#dir')?.classList.toggle('f', any);
}
let st, sel = -1, seq = 0;
document.addEventListener('input', (e) => {
  if (e.target.id !== 'q') return; const v = e.target.value.trim().toLowerCase(); light(v);
  clearTimeout(st); st = setTimeout(async () => { const n = ++seq; const r = v.length > 1 ? await get(`/public/suggest?q=${encodeURIComponent(v)}`).catch(() => []) : []; const box = $('#sug'); if (n !== seq || !box || document.activeElement?.id !== 'q') return; sel = -1; box.hidden = !r.length; $('#q').setAttribute('aria-expanded', !!r.length); box.innerHTML = html`${r.map((s, i) => html`<button type="button" role="option" id="s${i}" data-do="pick">${s}</button>`)}`; }, 140);
});
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'q') return; const o = [...document.querySelectorAll('#sug button')]; if (e.key === 'Escape') return hide(); if (!o.length || !/^Arrow(Up|Down)$/.test(e.key)) return;
  e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + o.length) % o.length; o.forEach((b, i) => b.setAttribute('aria-selected', i === sel)); e.target.value = o[sel].textContent; e.target.setAttribute('aria-activedescendant', o[sel].id);
});
const hide = () => { seq++; clearTimeout(st); const b = $('#sug'); if (b) { b.hidden = true; $('#q')?.setAttribute('aria-expanded', false); } };
document.addEventListener('click', (e) => { if (!e.target.closest('.sbox')) hide(); });
const goSearch = (q) => { hide(); if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`); };
acts.search = (f) => goSearch(f.q.value); acts.pick = (b) => goSearch(b.textContent);

const leadForm = (o = {}) => html`<form class="form" data-do="lead"><input type="hidden" name="product" value="${o.product}"><input type="hidden" name="ad" value="${o.ad}"><input type="hidden" name="query" value="${o.query}"><input type="hidden" name="tool" value="${o.tool}"><input type="hidden" name="tool_result" value="${o.result}"><input type="hidden" name="website" value="${o.website}"><input class="hp" name="website_url" tabindex="-1" autocomplete="off" aria-hidden="true">
  <label>Name<input name="name" required maxlength="200" autocomplete="name"></label><label>Work email<input name="email" type="email" required autocomplete="email"></label><label>Company<input name="company" maxlength="200" autocomplete="organization"></label><label>What do you need?<textarea name="message" maxlength="4000">${o.message || ''}</textarea></label><button class="go">${o.button || 'Send'}</button><p class="small mute">We'll email you about this request. You can opt out at any time.</p></form>`;
acts.lead = async (f) => { await post('/public/leads', values(f)); f.outerHTML = html`<p role="status"><b>Thank you. We have your request</b> and will reply by email.</p>`; };

const hl = (s) => html`${s.split(/(⟦.*?⟧)/).map((x) => x.startsWith('⟦') ? html`<mark>${x.slice(1, -1)}</mark>` : x)}`;
const host = (u) => { try { return new URL(u, location.origin).host + new URL(u, location.origin).pathname.replace(/\/$/, ''); } catch { return u; } };
let cur;
const item = (r, web) => html`<article class="res"><h2><a href="${r.url}" ${!web || r.id ? html`data-do="hit" data-id="${r.id}"` : ''} ${r.url.startsWith('/') ? '' : html`target="_blank" rel="noopener nofollow"`}>${r.title}</a></h2><div class="u">${r.kind === 'product' ? 'Product' : r.kind === 'article' ? 'Article' : host(r.url)}</div><p>${web ? r.description : hl(r.snippet || r.description)}</p></article>`;
export async function results(p) {
  const q = p.get('q') || '', page = Number(p.get('page')) || 1, web = p.get('in') === 'web'; title(q); const me = cur = {};
  const u = (o) => `/search?${new URLSearchParams({ q, ...o })}`;
  const frame = (body) => show(html`<main class="wrap">${sbox(q)}<div class="tabs" role="tablist"><button role="tab" aria-selected="${!web}" data-do="tab" data-u="${u({})}">Nexgen</button><button role="tab" aria-selected="${web}" data-do="tab" data-u="${u({ in: 'web' })}">Web</button></div><div class="cols"><div>${body}</div><aside class="box"><h2>Not sure which one fits?</h2><p class="mute small">Tell us what you need and we'll point you to it.</p>${leadForm({ query: q })}</aside></div></main>`);
  frame(html`<p class="empty" role="status">Searching…</p>`);
  try {
    if (web) { const r = await get(`/public/web?q=${encodeURIComponent(q)}`); if (cur !== me) return; return frame(r.results.length ? r.results.map((x) => item(x, true)) : html`<p class="empty">${r.available ? 'No web results. Try different words.' : 'Web results are not available right now.'}</p>`); }
    const r = await get(`/public/search?q=${encodeURIComponent(q)}&page=${page}`); if (cur !== me) return; me.log = r.logId;
    frame(html`${r.corrected && html`<p style="margin-top:14px">Showing results for <b>${r.corrected}</b></p>`}<div id="ans"></div>${r.ads.map((a) => html`<div class="spon"><span class="tag">Sponsored</span><h2><a href="/p/${a.slug}?ad=${a.id}" data-do="adhit" data-id="${a.id}">${a.headline}</a></h2><p>${a.body}</p></div>`)}
      ${r.results.length ? r.results.map((x) => item(x)) : html`<p class="empty">Nothing here matches "${q}". Try fewer or simpler words, look on the <a href="${u({ in: 'web' })}">web</a>, or send us your question.</p>`}
      <div class="acts" style="margin-top:18px">${page > 1 && html`<a class="btn sm" href="${u({ page: page - 1 })}">Previous</a>`}${r.total > page * 10 && html`<a class="btn sm" href="${u({ page: page + 1 })}">Next</a>`}</div>`);
    if (page === 1 && r.results.length) get(`/public/answer?q=${encodeURIComponent(q)}`).then(({ answer: a }) => { if (a && cur === me && $('#ans')) $('#ans').innerHTML = html`<section class="ans"><p>${a.text}</p><div class="small">${a.sources.map((s, i) => a.text.includes(`[${i + 1}]`) && html`<a href="${s.url}" ${s.url.startsWith('/') ? '' : html`target="_blank" rel="noopener"`}>[${i + 1}] ${s.title}</a> `)}</div><span class="tag">Written by AI from the pages listed. Check anything important.</span></section>`; }).catch(() => {});
  } catch (e) { if (cur === me) frame(html`<p class="empty err">${e.message}</p>`); }
}
acts.tab = (b) => go(b.dataset.u); acts.hit = (a) => { post('/public/click', { doc: Number(a.dataset.id), log: cur?.log }).catch(() => {}); }; acts.adhit = (a) => { post(`/public/ads/${a.dataset.id}/click`).catch(() => {}); };

export async function product(slug, p) {
  const x = await get(`/public/products/${encodeURIComponent(slug)}`); document.title = `${x.name}: ${x.tagline}`.length <= 68 ? `${x.name}: ${x.tagline}` : `${x.name} by Corverxis | NexgenAI Search`; describe(`${x.tagline}. ${x.description}`);
  show(html`<main class="wrap" style="padding-top:28px"><div class="cols"><div><h1 class="big">${x.name}</h1><p style="font-size:21px;color:var(--ink);margin:18px 0 18px;max-width:40ch">${x.tagline}</p>${x.status === 'soon' ? html`<p class="st warn" role="note">Coming soon: not available to use yet</p>` : x.status === 'research' ? html`<p class="st" role="note">In research: not released yet</p>` : ''}<p style="max-width:62ch">${x.description}</p><ul class="feat">${x.features.map((f) => html`<li>${f}</li>`)}</ul>
    ${x.url && html`<a class="btn go" href="${x.url}" target="_blank" rel="noopener">${x.status === 'available' || !x.status ? `Open ${x.name}` : 'Read more on the NexGen site'}</a>`}${x.plans.length ? html`<section style="margin-top:44px"><h2 style="margin-bottom:14px">Plans</h2><div class="plans">${x.plans.map((l) => html`<div class="plan ${l.popular ? 'pop' : ''}">${l.name}<span class="wide num">${l.amount_cents ? money(l.amount_cents) : 'Free'}</span><span class="mute small">${l.amount_cents ? l.interval === 'month' ? 'a month' : 'one time' : ''}${l.popular ? '. Most popular' : ''}</span></div>`)}</div></section>` : ''}</div>
    <aside class="box"><h2>Ask about ${x.name}</h2><p class="mute small">${x.status === 'soon' ? 'Tell us what you would use it for and we\'ll let you know when it opens.' : x.status === 'research' ? 'Tell us about your work and we\'ll keep you posted.' : x.plans.length ? 'Questions, a demo, or a quote for your team.' : 'Tell us about your setup and we\'ll send a quote.'}</p>${leadForm({ product: slug, ad: p.get('ad') })}</aside></div></main>`);
}
export async function article(id) { const a = await get(`/public/articles/${id}`); title(a.title); describe(a.body); show(html`<main class="article"><h1>${a.title}</h1><p class="mute small" style="margin:10px 0 24px">${date(a.created_at)}</p><div class="pre">${a.body}</div>${a.slug && html`<p style="margin-top:32px"><a class="btn go" href="/p/${a.slug}">See ${a.product}</a></p>`}</main>`); }

const lines = (x) => html`<div class="tw"><table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead><tbody>${x.items.map((i) => html`<tr><td>${i.description}</td><td class="r num">${i.qty}</td><td class="r num">${money(i.qty * i.unit_cents, x.currency)}</td></tr>`)}</tbody></table></div>`;
export async function quote(tok) {
  const x = await get(`/public/quotes/${tok}`); title('Your quote');
  show(html`<main class="paper"><div class="box"><p class="mute">Quote from ${x.seller} for ${x.name || x.company}</p><div class="sum num">${money(x.total_cents, x.currency)}${x.interval === 'month' && html`<span class="mute" style="font-size:18px;font-weight:500;letter-spacing:0"> a month</span>`}</div><div style="margin:20px 0">${lines(x)}</div>${x.note && html`<p class="pre">${x.note}</p>`}
    ${x.status === 'sent' ? html`<p class="mute">Valid until ${date(x.valid_until)}. ${x.interval === 'month' ? `Accepting starts a monthly plan. We'll email an invoice today and each month, due in ${x.terms} days, until you cancel.` : `We'll email the invoice when you accept. It is due in ${x.terms} days.`}</p><form class="form" data-do="accept" data-t="${tok}"><label>Type your full name to accept<input name="name" required minlength="2" autocomplete="name"></label><div class="acts"><button class="go">Accept quote</button><button type="button" data-do="decline" data-t="${tok}">Decline</button></div></form>`
      : x.status === 'accepted' ? html`<p>Accepted by ${x.accepted_by} on ${date(x.accepted_at)}.</p>${x.invoice && html`<a class="btn go" href="/pay/${x.invoice}">View invoice</a>`}` : html`<p>This quote has ${x.status === 'declined' ? 'been declined' : 'expired'}. Reply to our email if you'd like a new one.</p>`}</div></main>`);
}
acts.accept = async (f) => { const r = await post(`/public/quotes/${f.dataset.t}/accept`, values(f)); go(`/pay/${r.invoice}`); };
acts.decline = async (b) => { if (!confirm('Decline this quote?')) return; await post(`/public/quotes/${b.dataset.t}/decline`); quote(b.dataset.t); };
export async function pay(tok, p, tries = 0) {
  const x = await get(`/public/invoices/${tok}`); title(`Invoice ${x.number}`); const waiting = p.get('paid') && x.status === 'open';
  show(html`<main class="paper"><div class="box"><p class="mute">Invoice ${x.number} from ${x.seller}</p><div class="sum num">${money(x.total_cents, x.currency)}</div><p class="${x.status === 'paid' ? 'st ok' : ''}" style="font-size:16px">${x.status === 'paid' ? `Paid on ${date(x.paid_at)}. Thank you.` : x.status === 'void' ? 'This invoice was cancelled. Nothing is due.' : `Due ${date(x.due_on)}`}</p><div style="margin:20px 0">${lines(x)}</div><p class="mute small">Billed to ${x.bill_to_name}, ${date(x.issued_on)}. ${x.seller_address}</p>
    ${waiting ? html`<p role="status">${tries < 8 ? 'Confirming your payment…' : 'Your payment is still being confirmed. There is no need to pay again; this page will update once it clears.'}</p>` : x.status === 'open' ? html`${x.card && html`<button class="go" data-do="checkout" data-t="${tok}">Pay by card</button>`}${x.bank && html`<h3 style="margin:24px 0 6px">Pay by bank transfer</h3><p class="pre">${x.bank}</p><p class="mute small">Use ${x.number} as the reference.</p>`}${!x.card && !x.bank && html`<p>Reply to the invoice email and we'll send payment details.</p>`}` : ''}</div></main>`);
  if (waiting && tries < 8) setTimeout(() => { if (location.pathname === `/pay/${tok}`) pay(tok, p, tries + 1).catch(() => {}); }, 2500);
}
acts.checkout = async (b) => { location.href = (await post(`/public/invoices/${b.dataset.t}/checkout`)).url; };
export function unsubscribe(p) { title('Unsubscribe'); show(html`<main class="paper"><div class="box"><h1>Stop these emails?</h1><p style="margin-top:12px">We won't send sales emails to ${p.get('e')} again. You will still get invoices you owe and answers to questions you ask us.</p><form data-do="unsub" data-e="${p.get('e')}" data-t="${p.get('t')}"><button class="go">Unsubscribe</button></form></div></main>`); }
acts.unsub = async (f) => { await post(`/public/unsubscribe?e=${encodeURIComponent(f.dataset.e)}&t=${encodeURIComponent(f.dataset.t)}`); f.outerHTML = html`<p role="status"><b>Done.</b> You're unsubscribed.</p>`; };
export function login() { title('Sign in'); show(html`<main class="paper" style="max-width:420px"><div class="box"><h1 style="margin-bottom:18px">Sign in</h1><form class="form" data-do="login"><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Password<input name="password" type="password" required autocomplete="current-password"></label><button class="go">Sign in</button></form></div></main>`); }
acts.login = async (f) => { const r = await api('POST', '/auth/login', values(f)); setToken(r.token); go('/app'); };
export function lost(m) { title('Not found'); document.head.querySelector('meta[name=robots]')?.setAttribute('content', 'noindex,follow'); document.head.querySelector('link[rel=canonical]')?.remove(); show(html`<main class="paper"><div class="box"><h1>${m === 'Not found.' ? 'This page does not exist' : 'This page could not load'}</h1><p style="margin:12px 0 18px">${m === 'Not found.' ? 'The link may be old or incomplete.' : m}</p><a class="btn" href="/">Go to search</a></div></main>`); }

// ── Free tools ─────────────────────────────────────────────────────
const TOOLS = [['/tools/app-finder', 'Which app fits my business?', 'Describe your business and what you want to get done. We match you with the Nexgen apps that fit, with prices.'], ['/tools/site-check', 'Website and AI visibility check', 'See whether ChatGPT, Claude, Perplexity, Google and Bing can find and read your site, with a score and a fix for every gap.']];
const crumbs = (here) => html`<nav class="small mute" style="margin-bottom:14px"><a href="/tools">Free tools</a>${here && html` / ${here}`}</nav>`;
export function tools() {
  title('Free tools for your business'); describe('Free tools from Corverxis: find the Nexgen app that fits your business, and check how ready your website is for AI search and search engines.');
  show(html`<main class="wrap" style="padding-top:28px"><h1 class="big">Free tools</h1><p class="lead" style="max-width:56ch">Useful on their own. No sign-up needed.</p><div class="tools">${TOOLS.map(([u, t, d]) => html`<a class="box tool" href="${u}"><h2>${t}</h2><p class="mute">${d}</p><span class="btn sm">Open</span></a>`)}</div></main>`);
}
let opts;
export async function appFinder() {
  title('Which app fits my business?'); describe('Describe your business and what you want to get done, and see which Nexgen apps fit, with prices. Free, no sign-up.');
  opts ||= await get('/public/tools/options');
  show(html`<main class="wrap" style="padding-top:28px">${crumbs('App finder')}<div class="cols"><div><h1 class="big">Which app fits my business?</h1><p class="lead" style="max-width:52ch">Tell us what you do and what you want to get done. We'll match you with the Nexgen apps that fit.</p>
    <form class="form" data-do="find_apps" style="max-width:560px;margin-top:22px"><label>About your business<textarea name="business" required maxlength="600" placeholder="A dental practice with two locations. We spend hours on appointment reminders and patient notes."></textarea></label>
    <div class="two"><label>Main goal<select name="goal">${opts.goals.map((g) => html`<option value="${g.key}">${g.label}</option>`)}</select></label><label>Team size<select name="size">${opts.sizes.map((x) => html`<option>${x}</option>`)}</select></label></div><button class="go">Find my apps</button></form>
    <div id="apps" aria-live="polite"></div></div><aside></aside></div></main>`);
}
acts.find_apps = async (f) => {
  const v = values(f); const r = await post('/public/tools/app-finder', v); const box = $('#apps');
  box.innerHTML = html`<section style="margin-top:32px"><h2 style="margin-bottom:12px">${r.general ? 'Good places to start' : 'Apps that fit'}</h2>${r.general ? html`<p class="mute small">We couldn't match that description closely, so here are our most popular apps.</p>` : ''}
    <div class="picks">${r.picks.map((p) => html`<a class="box pick" href="/p/${p.slug}"><span class="wide">${p.name}</span><span>${p.why}</span><span class="pr num">${p.price}</span></a>`)}</div>
    <div class="box" style="margin-top:22px;max-width:560px"><h2>Want help choosing?</h2><p class="mute small">We'll reply with advice for your business, a demo or a quote.</p>${leadForm({ tool: 'app-finder', product: r.picks[0]?.slug, result: r.picks.map((p) => p.name).join(', '), message: v.business, button: 'Ask for advice' })}</div></section>`;
  box.querySelector('h2')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
};
export function siteCheck() {
  title('Website and AI visibility check'); describe('Check whether ChatGPT, Claude, Perplexity, Google and Bing can find and read your website. Free score with a fix for every gap.');
  show(html`<main class="wrap" style="padding-top:28px">${crumbs('Website check')}<h1 class="big">Can AI search find your website?</h1><p class="lead" style="max-width:58ch">We check whether ChatGPT, Claude, Perplexity, Google and Bing can read your site, and the basics search engines look for. You get a score and a fix for every gap.</p>
    <form class="form row-form" data-do="check_site" style="max-width:640px;margin-top:22px"><label class="hp" for="cs">Website address</label><input id="cs" name="url" required maxlength="300" placeholder="yourbusiness.com" aria-label="Website address" inputmode="url" autocomplete="url"><button class="go">Check my site</button></form>
    <p class="small mute" style="margin-top:8px">We read only your home page, robots.txt, llms.txt and sitemap, and we follow your robots.txt.</p><div id="report" aria-live="polite"></div></main>`);
}
const meter = (n, label) => html`<div class="score"><span class="wide num">${n}</span><span class="small mute">out of 100</span><b>${label}</b><span class="bar"><i style="width:${n}%"></i></span></div>`;
acts.check_site = async (f) => {
  const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Checking…';
  try {
    const url = f.url.value.trim(); const r = await post('/public/tools/site-check', { url }); const box = $('#report');
    const group = (g, h) => { const c = r.checks.filter((x) => x.group === g); return html`<section style="margin-top:26px"><h2 style="margin-bottom:10px">${h}</h2><ul class="chk">${c.map((x) => html`<li class="${x.ok ? 'ok' : 'no'}">${icon(x.ok ? 'check' : 'x')}<div><b>${x.label}</b><span class="mute small">${x.found}</span>${x.fix && html`<span class="fix small">Fix: ${x.fix}</span>`}</div></li>`)}</ul></section>`; };
    const gaps = r.checks.filter((x) => !x.ok).length;
    box.innerHTML = html`<section style="margin-top:30px"><p class="small mute">${r.site}, checked ${new Date(r.checked_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p><div class="scores">${meter(r.scores.ai, 'AI search readiness')}${meter(r.scores.site, 'Search engine basics')}</div></section>
      ${group('ai', 'AI search: ChatGPT, Claude, Perplexity, Google and Bing')}${group('site', 'Search engine basics')}
      <div class="box" style="margin-top:28px;max-width:560px"><h2>${gaps ? `Want help fixing ${gaps === 1 ? 'this' : `these ${gaps} gaps`}?` : 'Want to go further?'}</h2><p class="mute small">We'll reply with what to fix first for ${r.site}.</p>${leadForm({ tool: 'site-check', website: `https://${r.site}`, result: `${r.site}: AI ${r.scores.ai}/100, basics ${r.scores.site}/100`, message: `Please help me improve ${r.site}.`, button: 'Ask for help' })}</div>`;
    box.querySelector('.scores')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } finally { btn.disabled = false; btn.textContent = 'Check my site'; }
};

// ── Landing pages made in Studio ───────────────────────────────────
export async function landing(slug) {
  const x = await get(`/public/pages/${encodeURIComponent(slug)}`); const d = x.data; document.title = d.headline.slice(0, 68); describe(d.subhead || x.tagline);
  show(html`<main class="wrap lp" style="padding-top:28px"><section class="lp-hero"><p class="small mute"><a href="/p/${x.product_slug}">${x.product}</a></p><h1 class="big">${d.headline}</h1>${d.subhead && html`<p class="lead" style="max-width:56ch;margin-top:14px">${d.subhead}</p>`}<p style="margin-top:22px"><a class="btn go" href="#ask">${d.cta_label}</a></p>${d.video_id ? html`<video class="lp-video" controls playsinline preload="metadata" src="${window.API_URL || ''}/api/public/media/${d.video_id}" aria-label="${x.product} video"></video>` : ''}</section>
    <div class="cols" style="margin-top:44px"><div class="lp-secs">${d.sections.map((x2) => html`<section>${x2.heading && html`<h2>${x2.heading}</h2>`}${x2.body && html`<p>${x2.body}</p>`}</section>`)}</div>
    <aside class="box" id="ask"><h2>${d.cta_label}</h2><p class="mute small">Tell us about your team and we'll reply by email.</p>${leadForm({ product: x.product_slug, tool: 'landing', result: `/l/${slug}`, button: d.cta_label })}</aside></div></main>`);
}
