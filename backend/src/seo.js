// What search engines and link previews see: real content, titles, descriptions and structured data for every public page.
import { cfg } from './config.js';
import { q, one } from './db.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const abs = (p) => `${cfg.appUrl}${p}`;
const clip = (s, n = 158) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`; };
const usd = (c, cur = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, ...(c % 100 === 0 && { maximumFractionDigits: 0 }) }).format(c / 100);
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
export const PRIVATE = /^\/(app|login|quote|pay|unsubscribe)(\/|$)/;
const ORG = { '@type': 'Organization', '@id': 'https://www.corverxis.com/#org', name: 'Corverxis Technologies', url: 'https://www.corverxis.com', logo: abs('/logo.svg'), description: 'AI engineering and consulting' };
const top = `<header class="top"><a class="brand" href="/"><img src="/logo.svg" alt="">NexgenAI Search</a></header>`;
const foot = `<footer class="foot"><a href="https://www.corverxis.com">Corverxis Technologies</a>, AI Engineering &amp; Consulting</footer>`;
const from = (p) => { const l = (p.plans || []).filter((x) => x.amount_cents).sort((a, b) => a.amount_cents - b.amount_cents)[0]; return l ? `From ${usd(l.amount_cents)}${l.interval === 'month' ? ' a month' : ''}` : 'Ask for a price'; };

function head({ title, description, path, robots = 'index,follow', type = 'website', data = [] }) {
  const t = esc(title), d = esc(description), u = esc(abs(path));
  return [`<title>${t}</title>`, `<meta name="description" content="${d}">`, `<meta name="robots" content="${robots}">`, robots.startsWith('index') && `<link rel="canonical" href="${u}">`,
    `<meta property="og:site_name" content="NexgenAI Search">`, `<meta property="og:type" content="${type}">`, `<meta property="og:title" content="${t}">`, `<meta property="og:description" content="${d}">`, `<meta property="og:url" content="${u}">`,
    `<meta property="og:image" content="${esc(abs('/og.png'))}">`, `<meta property="og:image:width" content="1200">`, `<meta property="og:image:height" content="630">`, `<meta property="og:image:alt" content="NexgenAI Search by Corverxis Technologies">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    process.env.GOOGLE_SITE_VERIFICATION && `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">`,
    process.env.BING_SITE_VERIFICATION && `<meta name="msvalidate.01" content="${esc(process.env.BING_SITE_VERIFICATION)}">`,
    ...data.map(ld)].filter(Boolean).join('\n');
}

/** Everything a page needs before any script runs. status is 404 for pages that don't exist. */
export async function page(rawPath) {
  const path = (rawPath.replace(/\/+$/, '') || '/').slice(0, 300);
  if (PRIVATE.test(path)) return { status: 200, head: head({ title: 'NexgenAI Search', description: 'Corverxis Technologies', path, robots: 'noindex,nofollow' }) };
  if (path === '/search') return { status: 200, head: head({ title: 'Search results | NexgenAI Search', description: 'Search Nexgen and Corverxis products.', path, robots: 'noindex,follow' }) };
  if (path === '/') {
    const ps = await q('SELECT slug,name,tagline,keywords,plans FROM products WHERE active ORDER BY sort, id');
    const description = `Find the right Nexgen AI product for the job: ${ps.slice(0, 5).map((p) => p.name).join(', ')} and more from Corverxis Technologies. Compare plans and prices.`;
    return { status: 200, boot: { products: ps },
      head: head({ title: 'NexgenAI Search: find the Nexgen AI product for the job', description: clip(description), path, data: [
        { '@context': 'https://schema.org', '@graph': [ORG, { '@type': 'WebSite', '@id': abs('/#site'), name: 'NexgenAI Search', url: abs('/'), publisher: { '@id': ORG['@id'] } },
          { '@type': 'ItemList', name: 'Nexgen and Corverxis products', itemListElement: ps.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(`/p/${p.slug}`), name: p.name })) }] }] }),
      body: `${top}<main><section class="hero"><div><h1>Find the Nexgen product for the job</h1><p class="lead">Say what you need done. We'll show you which product does it and what it costs.</p></div></section>
        <section class="dir" id="dir"><h2>All products</h2><ul>${ps.map((p) => `<li><a href="/p/${esc(p.slug)}"><span class="wide">${esc(p.name)}</span><span>${esc(p.tagline)}</span><span class="pr num">${esc(from(p))}</span></a></li>`).join('')}</ul></section></main>${foot}` };
  }
  let m = path.match(/^\/p\/([a-z0-9-]{1,100})$/);
  if (m) {
    const p = await one('SELECT * FROM products WHERE slug=$1 AND active', [m[1]]);
    if (p) {
      const paid = p.plans.filter((x) => x.amount_cents >= 0);
      const app = { '@type': 'SoftwareApplication', name: p.name, description: p.description || p.tagline, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url: abs(path), publisher: { '@id': ORG['@id'] },
        ...(p.url && { sameAs: p.url }), ...(p.features.length && { featureList: p.features }),
        ...(paid.length && { offers: paid.map((x) => ({ '@type': 'Offer', name: `${x.name} plan`, price: (x.amount_cents / 100).toFixed(2), priceCurrency: 'USD', url: abs(path), ...(x.interval === 'month' && { priceSpecification: { '@type': 'UnitPriceSpecification', price: (x.amount_cents / 100).toFixed(2), priceCurrency: 'USD', unitCode: 'MON', referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' } } }) })) }) };
      return { status: 200, head: head({ title: `${p.name}: ${p.tagline}`.length <= 68 ? `${p.name}: ${p.tagline}` : `${p.name} by Corverxis | NexgenAI Search`, description: clip(`${p.tagline}. ${p.description} ${from(p)}.`), path, type: 'product', data: [
          { '@context': 'https://schema.org', '@graph': [ORG, app, { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'NexgenAI Search', item: abs('/') }, { '@type': 'ListItem', position: 2, name: p.name, item: abs(path) }] }] }] }),
        body: `${top}<main class="wrap"><nav class="small mute"><a href="/">All products</a></nav><h1 class="big">${esc(p.name)}</h1><p style="font-size:21px;margin:18px 0">${esc(p.tagline)}</p><p>${esc(p.description)}</p><ul class="feat">${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          ${paid.length ? `<h2>Plans</h2><ul>${paid.map((x) => `<li>${esc(x.name)}: ${x.amount_cents ? esc(usd(x.amount_cents)) + (x.interval === 'month' ? ' a month' : '') : 'Free'}</li>`).join('')}</ul>` : ''}${p.url ? `<p><a href="${esc(p.url)}">Open ${esc(p.name)}</a></p>` : ''}</main>${foot}` };
    }
  }
  m = path.match(/^\/a\/(\d{1,9})$/);
  if (m) {
    const a = await one("SELECT c.*, p.name product, p.slug FROM content c LEFT JOIN products p ON p.id=c.product_id WHERE c.id=$1 AND c.status='published'", [Number(m[1])]);
    if (a) return { status: 200, head: head({ title: a.title.slice(0, 70), description: clip(a.body), path, type: 'article', data: [{ '@context': 'https://schema.org', '@type': 'Article', headline: a.title.slice(0, 110), datePublished: new Date(a.created_at).toISOString(), author: { '@id': ORG['@id'], ...ORG }, publisher: ORG, mainEntityOfPage: abs(path), image: abs('/og.png'), ...(a.product && { about: { '@type': 'SoftwareApplication', name: a.product, url: abs(`/p/${a.slug}`) } }) }] }),
      body: `${top}<main class="article"><h1>${esc(a.title)}</h1><div class="pre">${esc(a.body)}</div>${a.slug ? `<p><a href="/p/${esc(a.slug)}">See ${esc(a.product)}</a></p>` : ''}</main>${foot}` };
  }
  return { status: 404, head: head({ title: 'Page not found | NexgenAI Search', description: 'This page does not exist.', path, robots: 'noindex,follow' }) };
}

export async function sitemap() {
  const rows = await q(`SELECT d.url, d.updated_at FROM documents d LEFT JOIN products p ON p.id=d.product_id WHERE d.kind='article' OR (d.kind='product' AND p.active) ORDER BY d.kind DESC, d.id`);
  const newest = rows.reduce((a, r) => (r.updated_at > a ? r.updated_at : a), new Date(0));
  const url = (loc, mod) => `<url><loc>${esc(abs(loc))}</loc><lastmod>${new Date(mod).toISOString().slice(0, 10)}</lastmod></url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[url('/', newest.getTime() ? newest : new Date()), ...rows.map((r) => url(r.url, r.updated_at))].join('\n')}\n</urlset>\n`;
}
export const robots = (sameSite = true) => sameSite
  ? `User-agent: *\nDisallow: /app\nDisallow: /login\nDisallow: /quote/\nDisallow: /pay/\nDisallow: /unsubscribe\nDisallow: /search\nDisallow: /api/\n\nSitemap: ${abs('/sitemap.xml')}\n`
  : 'User-agent: *\nDisallow: /\n'; // a second address for the same site; the main one is APP_URL

export async function all() {
  const paths = ['/', ...(await q("SELECT '/p/'||slug p FROM products WHERE active UNION ALL SELECT '/a/'||id FROM content WHERE status='published'")).map((r) => r.p)];
  const pages = []; for (const p of paths) pages.push({ path: p, ...(await page(p)) });
  return { pages, sitemap: await sitemap(), robots: robots(), notFound: await page('/__missing') };
}

// The static site is built once, so it is rebuilt a little after products or articles change.
let timer;
export function changed(delay = 90_000) {
  const hook = (process.env.SITE_DEPLOY_HOOK || '').trim();
  if (!/^https:\/\/api\.render\.com\/deploy\/[\w-]+\?key=[\w-]+$/.test(hook)) return false;
  clearTimeout(timer); timer = setTimeout(() => fetch(hook, { method: 'POST', signal: AbortSignal.timeout(20_000) }).then((r) => console.log(`[seo] asked the site to rebuild (${r.status})`)).catch((e) => console.warn('[seo] rebuild request failed:', e.message)), delay);
  timer.unref?.(); return true;
}
