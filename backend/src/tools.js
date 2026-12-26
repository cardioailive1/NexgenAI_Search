// Free tools on the public site that are useful on their own and bring in leads when people ask for help:
// "Which app fits my business?" and a website and AI visibility checker.
import * as cheerio from 'cheerio';
import { q } from './db.js';
import { search } from './search.js';
import { status, cfg } from './config.js';
import { askJson, UNTRUSTED, data } from './llm.js';
import { get, allowed, robotsAllows } from './fetchpage.js';

const s = (v, n = 400) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const usd = (c) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'usd', ...(c % 100 === 0 && { maximumFractionDigits: 0 }) }).format(c / 100);
const from = (p) => { const l = (p.plans || []).filter((x) => x.amount_cents).sort((a, b) => a.amount_cents - b.amount_cents)[0]; return l ? `From ${usd(l.amount_cents)}${l.interval === 'month' ? ' a month' : ''}` : 'Ask for a price'; };

/** What people want, in words the product pages use. */
export const GOALS = {
  customers: { label: 'Win more customers', words: 'marketing sales customers social leads crm' },
  admin: { label: 'Save time on documents and admin', words: 'documents drafting accounting legal reports admin' },
  care: { label: 'Look after patients or clients', words: 'medical health clinic patients telehealth care' },
  operations: { label: 'Run operations and equipment', words: 'manufacturing sensors inspection equipment factory quality' },
  build: { label: 'Build with AI models', words: 'api models developers agents build code' },
  learn: { label: 'Study, teach or train', words: 'study students notes essays learning research' },
};
export const SIZES = ['Just me', '2 to 10 people', '11 to 50 people', '51 to 250 people', 'More than 250 people'];

/** Recommends up to three active products for a business, from the search index; the AI only explains, it never invents a product. */
export async function findApps({ business, goal, size }) {
  const about = s(business, 600); const g = GOALS[goal];
  if (about.length < 3 && !g) throw Object.assign(new Error('Tell us a little about your business.'), { status: 400, expose: true });
  const products = await q("SELECT id,slug,name,tagline,description,keywords,plans FROM products WHERE active AND status='available' ORDER BY sort, id");
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const score = new Map();
  for (const [text, weight] of [[about, 2], [g?.words, 1], [`${about} ${g?.words || ''}`, 1]]) {
    if (!s(text)) continue;
    const r = await search(text, { log: false });
    r.results.forEach((x, i) => { if (x.slug && bySlug.has(x.slug)) score.set(x.slug, (score.get(x.slug) || 0) + weight * (10 - i)); });
  }
  // Words in the description that appear in a product's keywords also count, for short or unusual descriptions.
  const words = new Set(`${about} ${g?.words || ''}`.toLowerCase().match(/[a-z]{4,}/g) || []);
  for (const p of products) { const hits = String(p.keywords || '').toLowerCase().split(/[\s,]+/).filter((w) => words.has(w)).length; if (hits) score.set(p.slug, (score.get(p.slug) || 0) + hits * 3); }
  let picks = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([slug]) => bySlug.get(slug));
  const general = !picks.length;
  if (general) picks = products.slice(0, 3);

  let why = {};
  if (status().ai && picks.length) {
    const j = await askJson({ maxTokens: 500,
      system: `You explain in one plain sentence each why a product could suit a business. Use only the product facts given; never promise results, prices or features that are not listed. ${UNTRUSTED}\nReturn {"why": {"<slug>": "<one sentence>"}}.`,
      prompt: `${data('business', `${about}\nGoal: ${g?.label || 'not given'}\nTeam size: ${s(size, 40) || 'not given'}`)}\n${data('products', picks.map((p) => `${p.slug}: ${p.name}. ${p.tagline}. ${s(p.description, 500)}`).join('\n'))}` }).catch(() => null);
    if (j?.why && typeof j.why === 'object') for (const p of picks) if (typeof j.why[p.slug] === 'string') why[p.slug] = s(j.why[p.slug], 240);
  }
  return { general, picks: picks.map((p) => ({ slug: p.slug, name: p.name, tagline: p.tagline, price: from(p), why: why[p.slug] || p.tagline })) };
}

const BOTS = [['OAI-SearchBot', 'ChatGPT search'], ['Claude-SearchBot', 'Claude search'], ['PerplexityBot', 'Perplexity'], ['Googlebot', 'Google'], ['Bingbot', 'Bing and Copilot']];

/** Fetches a public text file, or null. Small and quick. */
async function fetchText(url) { try { const r = await get(url, { maxBytes: 300_000, timeout: 8_000, hops: 3 }); return r.status === 200 ? r : null; } catch { return null; } }

/**
 * Checks one public website for AI search and search engine readiness. Reads only the home page, robots.txt, llms.txt and the sitemap.
 * Each check says what was found and how to fix it.
 */
export async function checkSite(raw) {
  let u; try { u = new URL(/^https?:\/\//i.test(s(raw, 300)) ? s(raw, 300) : `https://${s(raw, 290)}`); } catch { u = null; }
  if (!u || !(/\./.test(u.hostname) || cfg.allowPrivateFetch) || !/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Enter a website address, for example example.com.'), { status: 400, expose: true });
  const origin = u.origin; const started = Date.now();
  const robots = await fetchText(`${origin}/robots.txt`);
  const robotsTxt = robots && !/html/.test(robots.type) ? robots.text : '';
  if (!await allowed(`${origin}/`)) throw Object.assign(new Error("That site's robots.txt asks tools like ours not to read its home page, so we can't check it."), { status: 400, expose: true });
  let home; try { home = await get(`${origin}/`, { maxBytes: 2_000_000, timeout: 12_000 }); } catch (e) { throw Object.assign(new Error(`We couldn't open that site (${e.message}).`), { status: 400, expose: true }); }
  if (home.status !== 200 || !/html/.test(home.type)) throw Object.assign(new Error(`That address answered with ${home.status !== 200 ? `status ${home.status}` : 'something that is not a web page'}.`), { status: 400, expose: true });
  const ms = Date.now() - started; const finalUrl = new URL(home.url);
  const $ = cheerio.load(home.text);
  const attr = (sel, a) => ($(sel).first().attr(a) || '').trim();
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const desc = attr('meta[name="description"]', 'content');
  const ld = $('script[type="application/ld+json"]').map((_, e) => $(e).text()).get();
  const types = ld.flatMap((t) => { try { const j = JSON.parse(t); return JSON.stringify(j).match(/"@type":"([A-Za-z]+)"/g) || []; } catch { return []; } }).map((m) => m.slice(9, -1));
  const h1s = $('h1').length; const imgs = $('img'); const noAlt = imgs.filter((_, i) => $(i).attr('alt') === undefined).length; // alt="" is right for decorative images
  const clone = cheerio.load(home.text); clone('script,style,noscript,template,svg').remove(); const textLen = clone('body').text().replace(/\s+/g, ' ').trim().length;
  const llms = await fetchText(`${origin}/llms.txt`);
  const sitemapLine = (robotsTxt.match(/^\s*sitemap:\s*(\S+)/im) || [])[1];
  const sitemap = sitemapLine ? true : !!(await fetchText(`${origin}/sitemap.xml`))?.text?.includes('<urlset');
  const noindex = /noindex/i.test(attr('meta[name="robots"]', 'content'));

  const checks = [];
  const add = (group, id, ok, label, found, fix) => checks.push({ group, id, ok: !!ok, label, found, fix: ok ? '' : fix });
  for (const [bot, name] of BOTS) {
    const ok = robotsAllows(robotsTxt, '/', bot);
    add('ai', `bot-${bot}`, ok, `${name} may read your site`, ok ? `robots.txt lets ${bot} in.` : `robots.txt blocks ${bot}.`, `Allow ${bot} in robots.txt (User-agent: ${bot} / Allow: /), or remove the rule that blocks it.`);
  }
  add('ai', 'noindex', !noindex, 'The home page may appear in search', noindex ? 'The page asks search engines not to index it (noindex).' : 'No noindex tag.', 'Remove the noindex robots tag from pages you want found.');
  add('ai', 'readable', textLen >= 300, 'Content is readable without running scripts', `${textLen.toLocaleString('en-US')} characters of text in the page as delivered.`, 'Render the main text on the server, so AI crawlers that do not run JavaScript can read it.');
  add('ai', 'llms', llms && !/html/.test(llms.type) && llms.text.trim().startsWith('#'), 'Has an llms.txt summary', llms && !/html/.test(llms.type) ? 'Found /llms.txt.' : 'No /llms.txt.', 'Add /llms.txt: a short plain-text summary of who you are, what you offer and links to your key pages.');
  add('ai', 'jsonld', ld.length > 0, 'Has structured data', ld.length ? `Found ${[...new Set(types)].slice(0, 6).join(', ') || 'JSON-LD'}.` : 'No JSON-LD structured data.', 'Add JSON-LD (Organization, Product or LocalBusiness, FAQPage) so AI tools can read facts reliably.');
  add('ai', 'org', types.some((t) => /Organization|LocalBusiness|Corporation/.test(t)), 'Says who the business is', types.some((t) => /Organization|LocalBusiness|Corporation/.test(t)) ? 'Organization details found.' : 'No Organization or LocalBusiness details.', 'Add Organization or LocalBusiness structured data with your name, logo, address and contact details.');
  add('ai', 'sitemap', sitemap, 'Has a sitemap', sitemap ? 'Sitemap found.' : 'No sitemap found.', 'Publish /sitemap.xml and list it in robots.txt (Sitemap: https://yoursite/sitemap.xml).');

  add('site', 'https', finalUrl.protocol === 'https:', 'Uses a secure https address', finalUrl.protocol === 'https:' ? 'Served over https.' : 'Served over plain http.', 'Serve the site over https and redirect http to it.');
  add('site', 'title', title.length >= 10 && title.length <= 70, 'Clear page title', title ? `"${s(title, 90)}" (${title.length} characters).` : 'No title.', 'Give the home page a title of 10 to 70 characters that names the business and what it does.');
  add('site', 'description', desc.length >= 50 && desc.length <= 170, 'Search description', desc ? `${desc.length} characters.` : 'No meta description.', 'Add a meta description of 50 to 160 characters that says what you offer and for whom.');
  add('site', 'h1', h1s === 1, 'One main heading', `${h1s} main heading${h1s === 1 ? '' : 's'} (h1).`, 'Use exactly one h1 that states what the page is about.');
  add('site', 'viewport', !!attr('meta[name="viewport"]', 'content'), 'Set up for phones', attr('meta[name="viewport"]', 'content') ? 'Has a viewport tag.' : 'No viewport tag.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
  add('site', 'canonical', !!attr('link[rel="canonical"]', 'href'), 'Names its main address', attr('link[rel="canonical"]', 'href') ? 'Has a canonical link.' : 'No canonical link.', 'Add a canonical link so search engines know the main address of each page.');
  add('site', 'og', !!attr('meta[property="og:image"]', 'content'), 'Has a share image', attr('meta[property="og:image"]', 'content') ? 'Has an Open Graph image.' : 'No Open Graph image.', 'Add og:title, og:description and og:image so shared links show a preview.');
  add('site', 'lang', !!$('html').attr('lang'), 'States its language', $('html').attr('lang') ? `Language: ${s($('html').attr('lang'), 20)}.` : 'No lang attribute.', 'Add lang to the html tag, for example <html lang="en">.');
  add('site', 'alt', imgs.length === 0 || noAlt / imgs.length <= 0.2, 'Images are described', imgs.length ? `${imgs.length - noAlt} of ${imgs.length} images have alt text (empty alt counts, for decorative images).` : 'No images on the home page.', 'Give every meaningful image short alt text, and decorative images an empty alt="".');
  add('site', 'speed', ms <= 2500, 'Answers quickly', `The home page arrived in ${(ms / 1000).toFixed(1)} seconds.`, 'Speed up the server or add caching; under 2.5 seconds is a good target.');

  const pct = (g) => { const c = checks.filter((x) => x.group === g); return Math.round(100 * c.filter((x) => x.ok).length / c.length); };
  return { site: finalUrl.host, checked_at: new Date().toISOString(), scores: { ai: pct('ai'), site: pct('site') }, checks };
}
