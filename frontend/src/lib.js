// Small view helpers. html`` escapes everything unless it is another html`` result.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(esc).join('') : v === null || v === undefined || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const html = (p, ...v) => new Safe(p.reduce((a, s, i) => a + s + (i < v.length ? (v[i] === false && /aria-[a-z]+="$/.test(s) ? 'false' : esc(v[i])) : ''), ''));
const ICON = {
  overview: 'M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-3H4z', agents: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', leads: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 4.5a3.5 3.5 0 0 1 0 6M18 14.5c1.9.9 3 2.9 3 5.5', pipeline: 'M3 5h18l-6 7v6l-6 2v-8z', studio: 'M4 10h16v9H4zM4 10l1.5-5h13L20 10M9 5l-1.5 5M14.5 5L13 10', outbox: 'M4 6h16v12H4zM4 7l8 6 8-6', revenue: 'M3 7h18v11H3zM3 11h18M7 15h3', ads: 'M4 10v4l10 4V6zM14 9.500h3a2.5 2.5 0 0 1 0 5h-3M7 15v4h3', content: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7', products: 'M12 3l8 4-8 4-8-4zM4 7v10l8 4 8-4V7M12 11v10', index: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.400M17.6 17.600L19 19M19 5l-1.4 1.400M6.4 17.600L5 19', moon: 'M20 14.500A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.500z', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9', more: 'M5 12h.01M12 12h.01M19 12h.01', check: 'M5 12.500l4.5 4.500L19 7.5', x: 'M7 7l10 10M17 7L7 17', pen: 'M4 20h4L19 9l-4-4L4 16z', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
};
export const icon = (n, c = '') => html`<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
export const themeBtn = () => html`<button type="button" class="ico" data-do="theme" aria-label="Switch between light and dark">${icon('sun', 'sun')}${icon('moon', 'moon')}</button>`;
export const $ = (s, r = document) => r.querySelector(s);
export const root = $('#root'); const layer = $('#layer');

let tok = null; try { tok = localStorage.getItem('nx_token'); } catch { /* storage blocked */ }
export const hasToken = () => !!tok;
export function setToken(t) { tok = t; try { t ? localStorage.setItem('nx_token', t) : localStorage.removeItem('nx_token'); } catch { /* storage blocked */ } }
export async function api(method, path, body) {
  let r; try { r = await fetch(`${window.API_URL || ''}/api${path}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(tok && { authorization: `Bearer ${tok}` }) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const d = await r.json().catch(() => null);
  if (r.status === 401 && tok && path !== '/auth/login') { setToken(null); go('/login'); throw new Error('Please sign in again.'); }
  if (!r.ok || d === null) throw new Error(d?.error || 'Something went wrong. Please try again.');
  return d;
}
/** Sends a file's bytes as they are, such as a music track. */
export async function upload(path, file) {
  let r; try { r = await fetch(`${window.API_URL || ''}/api${path}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', ...(tok && { authorization: `Bearer ${tok}` }) }, body: file }); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const d = await r.json().catch(() => null); if (r.status === 413) throw new Error('That file is too large. Upload a track under 20 MB.');
  if (!r.ok || d === null) throw new Error(d?.error || 'Something went wrong. Please try again.'); return d;
}
/** Fetches a signed-in file's bytes. */
export async function bytes(path) { const r = await fetch(`${window.API_URL || ''}/api${path}`, { headers: tok ? { authorization: `Bearer ${tok}` } : {} }); if (!r.ok) throw new Error('Could not load the file.'); return r.arrayBuffer(); }
/** A signed-in download, such as a video file, as a local address the page can play. */
export async function blobUrl(path) { const r = await fetch(`${window.API_URL || ''}/api${path}`, { headers: tok ? { authorization: `Bearer ${tok}` } : {} }); if (!r.ok) throw new Error('Could not load the file.'); return URL.createObjectURL(await r.blob()); }
export const get = (p) => api('GET', p); export const post = (p, b = {}) => api('POST', p, b); export const put = (p, b) => api('PUT', p, b); export const del = (p) => api('DELETE', p);
let tt; export function toast(m, bad) { clearTimeout(tt); const d = document.createElement('div'); d.textContent = m; if (bad) d.className = 'e'; $('#toast').replaceChildren(d); tt = setTimeout(() => $('#toast').replaceChildren(), bad ? 7000 : 3500); }

let route = () => {}; export const onRoute = (f) => { route = f; };
export function go(p, replace) { history[replace ? 'replaceState' : 'pushState']({}, '', p); closeDrawer(); route(); scrollTo(0, 0); }
addEventListener('popstate', () => { closeDrawer(); route(); });

// Clicks and submits: data-do="name" on buttons and forms.
export const acts = {};
async function fire(name, el, e) {
  const btn = el.tagName === 'FORM' ? $('button:not([type=button])', el) : el; if (btn?.disabled) return; if (btn && 'disabled' in btn) btn.disabled = true;
  try { await acts[name](el, e); } catch (x) { toast(x.message, true); } finally { if (btn) btn.disabled = false; }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]'); if (a && !a.target && !e.metaKey && !e.ctrlKey && !e.shiftKey && !a.hasAttribute('download')) { e.preventDefault(); if (a.dataset.do) fire(a.dataset.do, a, e); go(a.getAttribute('href')); return; }
  const b = e.target.closest('[data-do]:not(form)'); if (b) { if (b.tagName !== 'A') e.preventDefault(); fire(b.dataset.do, b, e); }
});
document.addEventListener('submit', (e) => { const f = e.target.closest('form[data-do]'); if (f) { e.preventDefault(); fire(f.dataset.do, f, e); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); if (e.key === 'Enter' && e.target.matches?.('tr[data-do]')) fire(e.target.dataset.do, e.target, e); });
export const values = (f) => { const o = Object.fromEntries(new FormData(f)); for (const c of f.querySelectorAll('input[type=checkbox][name]')) o[c.name] = c.checked; return o; };

let last; export function drawer(title, body) {
  last = document.activeElement;
  layer.innerHTML = html`<div class="back" data-do="close"></div><div class="draw" role="dialog" aria-modal="true" aria-label="${title}" tabindex="-1"><div class="head"><h2>${title}</h2><button class="sm" type="button" data-do="close">Close</button></div>${body}</div>`;
  document.body.style.overflow = 'hidden'; ($('.draw input:not(.hp):not([type=hidden]),.draw textarea') || $('.draw')).focus({ preventScroll: true });
}
export function closeDrawer() { if (layer.firstChild) { layer.innerHTML = ''; document.body.style.overflow = ''; last?.isConnected && last.focus(); } }
acts.close = closeDrawer;
export const flip = () => window.setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true);
acts.theme = flip;
export function overlay(v) { last = document.activeElement; layer.innerHTML = v; document.body.style.overflow = 'hidden'; }

export const money = (c, cur = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, ...(c % 100 === 0 && { maximumFractionDigits: 0 }) }).format(c / 100);
export const date = (d) => d ? new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
export const ago = (d) => { if (!d) return 'never'; const s = (Date.now() - new Date(d)) / 1000; const f = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`; return s < 60 ? 'just now' : s < 3600 ? f(Math.floor(s / 60), 'minute') : s < 86400 ? f(Math.floor(s / 3600), 'hour') : f(Math.floor(s / 86400), 'day'); };
export const title = (t) => { document.title = t ? `${t} | NexgenAI Search` : 'NexgenAI Search: find the Nexgen AI product for the job'; };
// Keeps the description, canonical address and robots rule right as people move between pages.
const tag = (sel, make) => document.head.querySelector(sel) || document.head.appendChild(Object.assign(document.createElement(make[0]), make[1]));
export function describe(d) { tag('meta[name=description]', ['meta', { name: 'description' }]).content = String(d || 'Search every Nexgen and Corverxis product, compare plans and get in touch.').replace(/\s+/g, ' ').slice(0, 158); }
export function seoRoute() {
  const p = location.pathname, open = p === '/' || /^\/(p|a|l)\//.test(p) || /^\/tools(\/(app-finder|site-check))?$/.test(p);
  tag('meta[name=robots]', ['meta', { name: 'robots' }]).content = open ? 'index,follow' : p === '/search' ? 'noindex,follow' : 'noindex,nofollow';
  const c = document.head.querySelector('link[rel=canonical]'); if (open) tag('link[rel=canonical]', ['link', { rel: 'canonical' }]).href = location.origin + p; else c?.remove();
}
export const boot = (() => { const e = document.getElementById('boot'); let v = null; try { v = e && JSON.parse(e.textContent); } catch { /* ignore */ } e?.remove(); return v; })();
