// What search engines and link previews see: real content, titles, descriptions and structured data for every public page.
import { cfg } from './config.js';
import { q, one, settings } from './db.js';
import { robotsTxt, indexNowKey, notify } from './aisearch.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const abs = (p) => `${cfg.appUrl}${p}`;
const clip = (s, n = 158) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`; };
const usd = (c, cur = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, ...(c % 100 === 0 && { maximumFractionDigits: 0 }) }).format(c / 100);
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
/** Plain words for products that are not on sale yet, used wherever a price would go. */
export const STATUS_NOTE = { soon: 'Not available yet: hosting soon. No price has been set.', research: 'In research and not released, so it cannot be used or bought yet.' };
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
  const lm = path.match(/^\/l\/([a-z0-9-]{1,80})$/);
  if (lm) {
    const lp = await one(`SELECT c.slug, c.data, p.slug pslug, p.name product FROM creatives c JOIN products p ON p.id=c.product_id WHERE c.kind='page' AND c.status='published' AND c.slug=$1`, [lm[1]]);
    if (lp) { const d = lp.data;
      return { status: 200, head: head({ title: d.headline.slice(0, 70), description: clip(d.subhead || d.headline), path, data: [{ '@context': 'https://schema.org', '@graph': [ORG, { '@type': 'WebPage', name: d.headline, description: d.subhead, url: abs(path), about: { '@type': 'SoftwareApplication', name: lp.product, url: abs(`/p/${lp.pslug}`) }, publisher: { '@id': ORG['@id'] } }] }] }),
        body: `${top}<main class="wrap"><p><a href="/p/${esc(lp.pslug)}">${esc(lp.product)}</a></p><h1 class="big">${esc(d.headline)}</h1><p>${esc(d.subhead)}</p>${(d.sections || []).map((x) => `<h2>${esc(x.heading)}</h2><p>${esc(x.body)}</p>`).join('')}</main>${foot}` }; }
  }
  const tool = TOOL_PAGES[path];
  if (tool) {
    const app = path === '/tools' ? null : { '@type': 'WebApplication', name: tool.h1, description: tool.description, url: abs(path), applicationCategory: 'BusinessApplication', operatingSystem: 'Web', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher: { '@id': ORG['@id'] } };
    return { status: 200, head: head({ title: tool.title, description: tool.description, path, data: [{ '@context': 'https://schema.org', '@graph': [ORG, ...(app ? [app] : []), { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'NexgenAI Search', item: abs('/') }, { '@type': 'ListItem', position: 2, name: 'Free tools', item: abs('/tools') }, ...(app ? [{ '@type': 'ListItem', position: 3, name: tool.h1, item: abs(path) }] : [])] }] }] }),
      body: `${top}<main class="wrap"><h1 class="big">${esc(tool.h1)}</h1><p>${esc(tool.description)}</p>${path === '/tools' ? `<ul>${Object.entries(TOOL_PAGES).filter(([k]) => k !== '/tools').map(([k, t]) => `<li><a href="${k}">${esc(t.h1)}</a>: ${esc(t.description)}</li>`).join('')}</ul>` : '<p><a href="/tools">All free tools</a></p>'}</main>${foot}` };
  }
  let m = path.match(/^\/p\/([a-z0-9-]{1,100})$/);
  if (m) {
    const p = await one('SELECT * FROM products WHERE slug=$1 AND active', [m[1]]);
    if (p) {
      const paid = p.plans.filter((x) => x.amount_cents >= 0);
      const app = { '@type': 'SoftwareApplication', name: p.name, description: p.description || p.tagline, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url: abs(path), publisher: { '@id': ORG['@id'] },
        ...(p.url && { sameAs: p.url }), ...(p.features.length && { featureList: p.features }),
        ...(paid.length && p.status === 'available' && { offers: paid.map((x) => ({ '@type': 'Offer', name: `${x.name} plan`, price: (x.amount_cents / 100).toFixed(2), priceCurrency: 'USD', url: abs(path), ...(x.interval === 'month' && { priceSpecification: { '@type': 'UnitPriceSpecification', price: (x.amount_cents / 100).toFixed(2), priceCurrency: 'USD', unitCode: 'MON', referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' } } }) })) }) };
      const faq = [[`What is ${p.name}?`, `${p.name} is ${p.tagline.charAt(0).toLowerCase()}${p.tagline.slice(1).replace(/\.$/, '')}, from Corverxis Technologies. ${p.description}`.trim()],
        [`How much does ${p.name} cost?`, STATUS_NOTE[p.status] ? STATUS_NOTE[p.status] : paid.length ? paid.map((x) => `${x.name}: ${x.amount_cents ? usd(x.amount_cents) + (x.interval === 'month' ? ' a month' : '') : 'free'}`).join('; ') + '.' : 'Ask Corverxis for a price.'],
        ...(p.features.length ? [[`What can ${p.name} do?`, p.features.join('. ').replace(/\.?$/, '.')]] : [])];
      return { status: 200, head: head({ title: `${p.name}: ${p.tagline}`.length <= 68 ? `${p.name}: ${p.tagline}` : `${p.name} by Corverxis | NexgenAI Search`, description: clip(`${p.tagline}. ${p.description} ${from(p)}.`), path, type: 'product', data: [
          { '@context': 'https://schema.org', '@graph': [ORG, app, { '@type': 'FAQPage', mainEntity: faq.map(([q1, a1]) => ({ '@type': 'Question', name: q1, acceptedAnswer: { '@type': 'Answer', text: a1 } })) }, { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'NexgenAI Search', item: abs('/') }, { '@type': 'ListItem', position: 2, name: p.name, item: abs(path) }] }] }] }),
        body: `${top}<main class="wrap"><nav class="small mute"><a href="/">All products</a></nav><h1 class="big">${esc(p.name)}</h1><p style="font-size:21px;margin:18px 0">${esc(p.tagline)}</p>${STATUS_NOTE[p.status] ? `<p><strong>${esc(STATUS_NOTE[p.status])}</strong></p>` : ''}<p>${esc(p.description)}</p><ul class="feat">${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          ${paid.length ? `<h2>Plans</h2><ul>${paid.map((x) => `<li>${esc(x.name)}: ${x.amount_cents ? esc(usd(x.amount_cents)) + (x.interval === 'month' ? ' a month' : '') : 'Free'}</li>`).join('')}</ul>` : ''}${p.url ? `<p><a href="${esc(p.url)}">Open ${esc(p.name)}</a></p>` : ''}<h2>Questions</h2>${faq.map(([q1, a1]) => `<h3>${esc(q1)}</h3><p>${esc(a1)}</p>`).join('')}</main>${foot}` };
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
  const rows = [...await q(`SELECT d.url, d.updated_at FROM documents d LEFT JOIN products p ON p.id=d.product_id WHERE d.kind='article' OR (d.kind='product' AND p.active) ORDER BY d.kind DESC, d.id`), ...await q("SELECT '/l/'||slug url, updated_at FROM creatives WHERE kind='page' AND status='published' ORDER BY id")];
  const newest = rows.reduce((a, r) => (r.updated_at > a ? r.updated_at : a), new Date(0));
  const url = (loc, mod) => `<url><loc>${esc(abs(loc))}</loc><lastmod>${new Date(mod).toISOString().slice(0, 10)}</lastmod></url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[url('/', newest.getTime() ? newest : new Date()), ...Object.keys(TOOL_PAGES).map((k) => url(k, TOOLS_UPDATED)), ...rows.map((r) => url(r.url, r.updated_at))].join('\n')}\n</urlset>\n`;
}
const TOOLS_UPDATED = '2026-12-26';
export const TOOL_PAGES = {
  '/tools': { title: 'Free tools for your business | NexgenAI Search', h1: 'Free tools', description: 'Free tools from Corverxis: find the Nexgen app that fits your business, and check how ready your website is for AI search and search engines.' },
  '/tools/app-finder': { title: 'Which app fits my business? Free app finder | NexgenAI', h1: 'Which app fits my business?', description: 'Describe your business and what you want to get done, and see which Nexgen AI apps fit, with prices. Free, no sign-up.' },
  '/tools/site-check': { title: 'Free website and AI visibility check | NexgenAI Search', h1: 'Can AI search find your website?', description: 'Check whether ChatGPT, Claude, Perplexity, Google and Bing can find and read your website. Free score with a fix for every gap.' },
};
const PRIVATE_PATHS = ['/app', '/login', '/quote/', '/pay/', '/unsubscribe', '/search', '/api/'];
export async function robots(sameSite = true) {
  if (!sameSite) return 'User-agent: *\nDisallow: /\n'; // a second address for the same site; the main one is APP_URL
  return robotsTxt(PRIVATE_PATHS, abs('/sitemap.xml'), { training: (await settings()).ai_training !== false });
}

/** Every public page, as full addresses: the home page, active products and published articles. */
export async function publicUrls() {
  return [abs('/'), ...Object.keys(TOOL_PAGES).map(abs), ...(await q("SELECT '/p/'||slug p FROM products WHERE active UNION ALL SELECT '/a/'||id FROM content WHERE status='published' UNION ALL SELECT '/l/'||slug FROM creatives WHERE kind='page' AND status='published'")).map((r) => abs(r.p))];
}

/** llms.txt: a plain summary of who we are and what we offer, with links, for AI tools that read it. */
export async function llms() {
  const ps = await q('SELECT slug,name,tagline,description,plans,status FROM products WHERE active ORDER BY sort, id');
  const arts = await q("SELECT id,title FROM content WHERE status='published' ORDER BY created_at DESC LIMIT 50");
  const one1 = (t) => String(t || '').replace(/[<>]/g, '').replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim(); // plain Markdown, never markup
  return [`# NexgenAI by Corverxis Technologies`, '',
    `> Corverxis Technologies is an AI engineering and consulting company. It builds the Nexgen family of enterprise AI applications on its own NexGen models, and NexgenAI Search helps people find the right one for the job and see what it costs.`, '',
    `## Products`, '', ...ps.map((p) => `- [${one1(p.name)}](${abs(`/p/${p.slug}`)}): ${one1(p.tagline)}. ${STATUS_NOTE[p.status] || one1(from(p)) + '.'}`), '',
    ...(arts.length ? ['## Articles', '', ...arts.map((a) => `- [${one1(a.title)}](${abs(`/a/${a.id}`)})`), ''] : []),
    '## Free tools', '', ...Object.entries(TOOL_PAGES).filter(([k]) => k !== '/tools').map(([k, t]) => `- [${t.h1}](${abs(k)}): ${t.description}`), '', `## Company`, '', `- [Corverxis Technologies](https://www.corverxis.com): AI engineering and consulting`, `- [NexGen Console](https://www.nexgenaiconsole.com): use the NexGen models and build agents`, `- [Search every product](${abs('/')})`, ''].join('\n');
}

export async function all() {
  const paths = ['/', ...Object.keys(TOOL_PAGES), ...(await q("SELECT '/p/'||slug p FROM products WHERE active UNION ALL SELECT '/a/'||id FROM content WHERE status='published' UNION ALL SELECT '/l/'||slug FROM creatives WHERE kind='page' AND status='published'")).map((r) => r.p)];
  const pages = []; for (const p of paths) pages.push({ path: p, ...(await page(p)) });
  return { pages, sitemap: await sitemap(), robots: await robots(), llms: await llms(), indexnow_key: await indexNowKey(), notFound: await page('/__missing') };
}

// The static site is built once, so it is rebuilt a little after products or articles change.
let timer, pingTimer;
export function changed(delay = 90_000) {
  const hook = (process.env.SITE_DEPLOY_HOOK || '').trim();
  const rebuilds = /^https:\/\/api\.render\.com\/deploy\/[\w-]+\?key=[\w-]+$/.test(hook);
  if (rebuilds) { clearTimeout(timer); timer = setTimeout(() => fetch(hook, { method: 'POST', signal: AbortSignal.timeout(20_000) }).then((r) => console.log(`[seo] asked the site to rebuild (${r.status})`)).catch((e) => console.warn('[seo] rebuild request failed:', e.message)), delay); timer.unref?.(); }
  // Tell IndexNow once the new pages are live: after the rebuild when there is one.
  clearTimeout(pingTimer); pingTimer = setTimeout(async () => { try { const r = await notify(await publicUrls()); console.log(`[seo] IndexNow: ${r.why}${r.pages ? `, ${r.pages} pages` : ''}`); } catch (e) { console.warn('[seo] IndexNow failed:', e.message); } }, rebuilds ? delay + 8 * 60_000 : 60_000);
  pingTimer.unref?.(); return rebuilds;
}
