import { cfg } from './config.js';
import { q, one, spend } from './db.js';
import { ask, UNTRUSTED, data } from './llm.js';
import { get, readPage } from './fetchpage.js';

// Words buyers use → words our pages use. Extends recall without an embedding service.
const SYNONYMS = {
  lawyer: ['legal', 'attorney', 'litigation'], attorney: ['legal', 'lawyer'], law: ['legal'], contract: ['agreement', 'legal'], nda: ['contract', 'legal'],
  accounting: ['finance', 'ledger', 'audit'], bookkeeping: ['accounting', 'ledger'], accountant: ['accounting', 'finance'], stocks: ['market', 'trading'], cfo: ['finance'],
  student: ['study', 'academic'], homework: ['study', 'essay'], school: ['study', 'student'], university: ['study', 'academic'], exam: ['study', 'flashcards'], nurse: ['nursing'],
  pharma: ['drug', 'clinical'], fda: ['regulatory', '510(k)', 'submission'], biotech: ['clinical', 'drug'], medtech: ['device', 'medical'],
  automation: ['agents', 'workflow'], bot: ['agent'], chatbot: ['chat', 'agent'], assistant: ['agent'], llm: ['model', 'api'], gpt: ['model', 'api'], developer: ['api'],
  factory: ['manufacturing', 'production'], manufacturing: ['production', 'quality'], camera: ['vision', 'inspection'], defect: ['inspection', 'vision'], mes: ['manufacturing'],
  price: ['pricing', 'plan'], cost: ['pricing', 'plan'], cheap: ['pricing', 'free'], community: ['social'], friends: ['social'],
};
export const words = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).slice(0, 12);

export async function correct(query) {
  const ws = words(query).filter((w) => w.length > 3 && !/\d/.test(w) && !SYNONYMS[w]);
  let out = query;
  for (const w of ws) {
    const known = await one(`SELECT 1 FROM search_terms WHERE word=$1
      UNION ALL SELECT 1 FROM documents WHERE tsv @@ plainto_tsquery('english',$1) AND numnode(plainto_tsquery('english',$1))>0 LIMIT 1`, [w]);
    if (known) continue;
    const fix = await one(`SELECT word FROM search_terms WHERE word % $1 AND similarity(word,$1) >= 0.4
      ORDER BY similarity(word,$1) DESC, ndoc DESC LIMIT 1`, [w]);
    if (fix) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'giu'), fix.word);
  }
  return out;
}

async function run(query, limit, offset) {
  const ws = words(query);
  const any = [...new Set(ws.flatMap((w) => [w, ...(SYNONYMS[w] || [])]))];
  return q(`WITH qs AS (
      SELECT websearch_to_tsquery('english',$1) a,
             (SELECT coalesce(string_agg(plainto_tsquery('english',w)::text,' | ') FILTER (WHERE numnode(plainto_tsquery('english',w))>0),'')::tsquery FROM unnest($2::text[]) w) o)
    , hits AS (SELECT d.id, d.url, d.kind, d.title, d.description, d.clicks, p.name product, p.slug,
      ts_headline('english', CASE WHEN d.kind='product' OR length(d.body)<80 THEN d.description ELSE d.body END, o,
        'MaxWords=34,MinWords=16,MaxFragments=1,StartSel=⟦,StopSel=⟧') snippet,
      ( CASE WHEN tsv @@ a THEN 2 + 4*ts_rank_cd(tsv,a,32) ELSE 0 END + 2*ts_rank(tsv,o,1)
        + 1.5*word_similarity($1, d.title) + 0.8*word_similarity($1, d.keywords)
        + CASE WHEN lower(d.title) LIKE lower($1)||'%' THEN 1 ELSE 0 END
        ) rel
    FROM documents d CROSS JOIN qs LEFT JOIN products p ON p.id=d.product_id
    WHERE (tsv @@ a OR tsv @@ o OR word_similarity($1, d.title) > 0.55) AND coalesce(p.active,true)
      AND NOT EXISTS (SELECT 1 FROM regexp_matches($1, '(?:^|\\s)-(\\w+)', 'g') m WHERE tsv @@ plainto_tsquery('english', m[1]))
    ), top AS (SELECT max(rel) m FROM hits)
    -- anything far weaker than the best match is noise, not a result
    SELECT hits.*, count(*) OVER()::int total, rel + 0.08*ln(1+clicks) + CASE WHEN kind='product' THEN 0.6 ELSE 0 END score
    FROM hits, top WHERE rel >= 0.3*m ORDER BY score DESC, id LIMIT $3 OFFSET $4`, [query, any, limit, offset]);
}

export async function matchAds(query, limit = 2) {
  const ws = words(query); if (!ws.length) return [];
  const all = [...new Set(ws.flatMap((w) => [w, ...(SYNONYMS[w] || [])]))];
  // Relevance × smoothed click rate, so new ads get a fair start and weak ones sink.
  return q(`UPDATE ads SET impressions=impressions+1 FROM (
      SELECT a.id, m.hits * (a.clicks+1.0)/(a.impressions+20.0) rank FROM ads a JOIN products p ON p.id=a.product_id AND p.active,
        LATERAL (SELECT count(*) hits FROM unnest(a.keywords) k WHERE string_to_array(lower(k),' ') <@ $1::text[]) m
      WHERE a.status='active' AND m.hits>0 ORDER BY rank DESC LIMIT $2) t, products p
    WHERE ads.id=t.id AND p.id=ads.product_id
    RETURNING ads.id, headline, body, p.slug, p.name product`, [all, limit]);
}

export async function search(raw, { page = 1, log = true } = {}) {
  const query = String(raw || '').trim().slice(0, 200);
  if (!words(query).length) return { query, results: [], ads: [], total: 0 };
  const fixed = await correct(query);
  const rows = await run(fixed, 10, (page - 1) * 10);
  const ads = page === 1 ? await matchAds(fixed) : [];
  let logId;
  if (log && page === 1) logId = (await one('INSERT INTO search_log (q,results) VALUES ($1,$2) RETURNING id::int', [query.toLowerCase(), rows[0]?.total || 0])).id;
  return { query, corrected: fixed !== query ? fixed : undefined, total: rows[0]?.total || 0, page, ads, logId,
    results: rows.map(({ total, score, rel, clicks, ...r }) => r) };
}

export async function suggest(prefix) {
  const p = String(prefix || '').trim().toLowerCase().slice(0, 60);
  if (p.length < 2) return [];
  const like = p.replace(/[\\%_]/g, '\\$&');
  const rows = await q(`SELECT s FROM (
      SELECT name s, 0 r, 1000 n FROM products WHERE active AND (name ILIKE '%'||$1||'%')
      UNION ALL SELECT q, 1, count(*)::int FROM search_log WHERE q LIKE $1||'%' AND results>0 GROUP BY q HAVING count(*)>=3
      UNION ALL SELECT word, 2, ndoc FROM search_terms WHERE word LIKE $1||'%' AND length(word)>3) t
    GROUP BY s ORDER BY min(r), max(n) DESC LIMIT 7`, [like]);
  return rows.map((r) => r.s);
}

const cache = new Map();
/** Live web results. Kept in memory for five minutes only. */
export async function webSearch(query, count = 10) {
  if (!cfg.braveKey) return null;
  const key = `${count}:${query}`; const hit = cache.get(key);
  if (hit && hit.at > Date.now() - 300_000) return hit.rows;
  if (!await spend('web', cfg.dailyWebSearches)) throw new Error('daily web search budget reached');
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: String(count) })}`,
    { headers: { 'X-Subscription-Token': cfg.braveKey, Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`web search replied ${res.status}`);
  const strip = (s) => String(s || '').replace(/<[^>]+>/g, '');
  const rows = ((await res.json()).web?.results || []).filter((r) => /^https?:/.test(r.url)).map((r) => ({ title: strip(r.title), url: r.url, description: strip(r.description) }));
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

export async function answer(query) {
  const own = (await run(await correct(query), 5, 0)).map((r) => ({ title: r.title, url: r.url, id: r.id }));
  if (!own.length) return null;
  const docs = await q(`SELECT d.id, d.title, d.url, d.description, left(d.body,2500) body, p.plans FROM documents d LEFT JOIN products p ON p.id=d.product_id AND d.kind='product' WHERE d.id=ANY($1)`, [own.map((o) => o.id)]);
  const src = own.map((o) => docs.find((d) => d.id === o.id));
  const plans = (d) => (d.plans || []).map((p) => `${p.name} $${p.amount_cents / 100}${p.interval === 'month' ? '/month' : ''}`).join(', ');
  const text = await ask({ maxTokens: 350,
    system: `You answer questions on NexgenAI Search, the search engine for Corverxis Technologies products. Use only the numbered sources. Write 2 to 4 plain sentences and mark each claim with its source like [1]. If the sources don't answer the question, reply exactly NONE. ${UNTRUSTED}`,
    prompt: `Question: ${data('question', query)}\n\n${src.map((d, i) => data(`source ${i + 1}: ${d.title}`, `${d.description}\n${d.body}\nPrices: ${plans(d) || 'not listed'}`)).join('\n')}` });
  if (!text || /^NONE/.test(text)) return null;
  return { text, sources: src.map((d) => ({ title: d.title, url: d.url })) };
}

// ── Indexing ─────────────────────────────────────────────────────────
export async function indexProducts() {
  await q(`INSERT INTO documents (url,product_id,kind,title,keywords,description,body)
    SELECT '/p/'||slug, id, 'product', name, keywords, tagline||'. '||description,
      (SELECT coalesce(string_agg(f,'. '),'') FROM jsonb_array_elements_text(features) f)||'. '||ideal_customer FROM products
    ON CONFLICT (url) DO UPDATE SET title=excluded.title, keywords=excluded.keywords, description=excluded.description, body=excluded.body, updated_at=now()`);
  await q(`DELETE FROM documents d WHERE kind='product' AND NOT EXISTS (SELECT 1 FROM products p WHERE '/p/'||p.slug=d.url)`);
}
export async function indexArticle(c) {
  if (c.status !== 'published') return q('DELETE FROM documents WHERE url=$1', [`/a/${c.id}`]);
  await q(`INSERT INTO documents (url,product_id,kind,title,description,body) VALUES ($1,$2,'article',$3,$4,$5)
    ON CONFLICT (url) DO UPDATE SET title=$3, description=$4, body=$5, updated_at=now()`, [`/a/${c.id}`, c.product_id, c.title, c.body.slice(0, 280), c.body]);
}
export async function refreshTerms() {
  await q(`INSERT INTO search_terms SELECT word, ndoc FROM ts_stat($$SELECT to_tsvector('simple', title||' '||keywords||' '||description||' '||left(body,20000)) FROM documents$$)
    WHERE word ~ '^[a-z]{4,24}$' ON CONFLICT (word) DO UPDATE SET ndoc=excluded.ndoc`);
}
export async function crawl(source, note = () => {}) {
  const start = new URL(source.url); let host = start.host;
  const queue = [start.href]; const seen = new Set(queue); const kept = [];
  let err = '';
  await get(start.href, { timeout: 75_000 }).catch(() => {}); // sites on Render's free plan need up to a minute to wake
  for (let i = 0; i < queue.length && kept.length < source.max_pages && i < source.max_pages * 3; i++) {
    try {
      const p = await readPage(queue[i]);
      const at = new URL(p.url).host;
      if (i === 0) host = at; else if (at !== host) continue; // the first page may redirect, e.g. to www
      for (const l of p.links) {
        const u = new URL(l); u.hash = '';
        if (u.host === host && /^https?:$/.test(u.protocol) && !u.search && !/\.(png|jpe?g|gif|svg|pdf|zip|css|js|ico|mp4|webp)$/i.test(u.pathname) && !/\/(login|logout|signin|admin|app|console|api)(\/|$)/i.test(u.pathname) && !seen.has(u.href)) { seen.add(u.href); queue.push(u.href); }
      }
      if (p.noindex || p.body.length < 40) continue;
      await q(`INSERT INTO documents (url,product_id,source_id,kind,title,description,body) VALUES ($1,$2,$3,'page',$4,$5,$6)
        ON CONFLICT (url) DO UPDATE SET title=$4, description=$5, body=$6, source_id=$3, product_id=$2, updated_at=now()`,
        [p.url, source.product_id, source.id, p.title || p.url, p.description || p.body.slice(0, 280), p.body]);
      if (!kept.includes(p.url)) kept.push(p.url);
    } catch (e) { err = e.message; note(`${queue[i]}: ${e.message}`); }
    await new Promise((r) => setTimeout(r, cfg.allowPrivateFetch ? 0 : 400));
  }
  if (kept.length) await q('DELETE FROM documents WHERE source_id=$1 AND NOT (url = ANY($2))', [source.id, kept]);
  await q('UPDATE sources SET last_crawled_at=now(), pages=$2, last_status=$3 WHERE id=$1', [source.id, kept.length, kept.length ? 'ok' : `failed: ${err || 'no readable pages'}`]);
  return kept.length;
}
