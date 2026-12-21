// Small view helpers. html`` escapes everything unless it is another html`` result.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(esc).join('') : v === null || v === undefined || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const html = (p, ...v) => new Safe(p.reduce((a, s, i) => a + s + (i < v.length ? esc(v[i]) : ''), ''));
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

export const money = (c, cur = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, ...(c % 100 === 0 && { maximumFractionDigits: 0 }) }).format(c / 100);
export const date = (d) => d ? new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
export const ago = (d) => { if (!d) return 'never'; const s = (Date.now() - new Date(d)) / 1000; const f = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`; return s < 60 ? 'just now' : s < 3600 ? f(Math.floor(s / 60), 'minute') : s < 86400 ? f(Math.floor(s / 3600), 'hour') : f(Math.floor(s / 86400), 'day'); };
export const title = (t) => { document.title = t ? `${t} | NexgenAI Search` : 'NexgenAI Search'; };
