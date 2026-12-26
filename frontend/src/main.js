import { onRoute, hasToken, go, seoRoute } from './lib.js';
import * as P from './public.js';
import { dash, forget } from './dash.js';
async function route() {
  seoRoute(); const p = new URLSearchParams(location.search); const [, a = '', b = ''] = location.pathname.split('/'); const at = location.href;
  try {
    if (!a) return await P.home(); if (a === 'search') return await P.results(p); if (a === 'p' && b) return await P.product(b, p); if (a === 'a' && b) return await P.article(b);
    if (a === 'l' && b) return await P.landing(b); if (a === 'tools') return b === 'app-finder' ? await P.appFinder() : b === 'site-check' ? P.siteCheck() : P.tools(); if (a === 'quote' && b) return await P.quote(b); if (a === 'pay' && b) return await P.pay(b, p); if (a === 'unsubscribe') return P.unsubscribe(p);
    if (a === 'login') { forget(); return hasToken() ? go('/app', true) : P.login(); }
    if (a === 'app') return hasToken() ? await dash(b, p) : go('/login', true);
    P.lost('Not found.');
  } catch (e) { if (location.href === at) P.lost(e.message); }
}
onRoute(route); route();
