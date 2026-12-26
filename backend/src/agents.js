import { cfg, status } from './config.js';
import { q, one, addTask, settings } from './db.js';
import { rolePatterns, peopleIn, emailFor, teamLinks, chooseBuyer } from './buyers.js';
import { ask, askJson, UNTRUSTED, data } from './llm.js';
import { webSearch, crawl, indexProducts, refreshTerms, search } from './search.js';
import { readPage } from './fetchpage.js';
import { saveLead, qualify, domainOf } from './leads.js';
import { propose, dispatch } from './messages.js';
import * as studio from './studio.js';
import { createQuote, collect } from './billing.js';

class NeedsSetup extends Error {}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const facts = (p) => p ? `${p.name}: ${p.tagline}. ${p.description}\nFeatures: ${p.features.join('; ')}\nPlans: ${p.plans.map((x) => `${x.name} $${x.amount_cents / 100}${x.interval === 'month' ? '/month' : ''}`).join(', ') || 'price on request'}\nIdeal customer: ${p.ideal_customer}` : '';
const RULES = `Write like a helpful person: short, plain, specific, no hype, no exclamation marks. Use only the product facts given. Never invent customers, results, discounts, certifications or deadlines. ${UNTRUSTED}`;
const productOf = (id) => id ? one('SELECT * FROM products WHERE id=$1', [id]) : null;
const sender = async () => (await one("SELECT value FROM settings WHERE key='sender_name'"))?.value || 'The Corverxis team';
const fallbackProduct = async (lead, agent) => (await productOf(lead.product_id)) || (await productOf(agent.product_id));

const NOT_COMPANIES = /(^|\.)(facebook|linkedin|instagram|twitter|x|youtube|tiktok|reddit|quora|pinterest|wikipedia|yelp|yellowpages|glassdoor|indeed|crunchbase|g2|capterra|clutch|medium|amazon|google|apple|microsoft|github|forbes|bloomberg|nytimes)\.(com|org|co|net)$|\.gov$/i;
const ROLE = /^(info|contact|contactus|hello|sales|office|admin|enquiries|inquiries|enquiry|inquiry|business|team|support|partnerships|procurement|marketing|mail|reception|general)$/i;

const aiReady = () => status().ai;
/** When a team page isn't laid out as name-then-title, ask the AI to read it. Only names written on the page are kept. */
async function aiPeople(text) {
  const j = await askJson({ maxTokens: 600, system: `List the people this company names on its own team or leadership page, with each person's job title exactly as written. ${UNTRUSTED}\nReturn {"people": [{"name": "...", "title": "..."}]}. Leave out anyone without a title. Never add people who are not in the text.`, prompt: data('page', text) }).catch(() => null);
  return (Array.isArray(j?.people) ? j.people : []).map((x) => ({ name: String(x.name || '').trim().slice(0, 80), title: String(x.title || '').trim().slice(0, 80) })).filter((x) => x.name.split(' ').length >= 2 && x.title && text.includes(x.name));
}

// ── Skills ───────────────────────────────────────────────────────────
const run = {
  /** Finds companies on the open web and reads their public contact page. */
  async scout(agent, note) {
    if (!cfg.braveKey) throw new NeedsSetup('Add BRAVE_SEARCH_API_KEY so this agent can search the web.');
    const products = agent.product_id ? [await productOf(agent.product_id)] : await q("SELECT * FROM products WHERE active AND status='available' ORDER BY sort");
    const { n: runs } = await one('SELECT count(*)::int n FROM agent_runs WHERE agent_id=$1', [agent.id]);
    const p = products[runs % products.length]; if (!p) throw new NeedsSetup('Add a product first.');
    let queries = (agent.config.queries || []).filter(Boolean); const place = agent.config.location || '';
    if (!queries.length) {
      const j = await askJson({ maxTokens: 400, system: `You plan web searches that surface the websites of companies likely to buy a product. ${RULES}\nReturn {"queries": [6 short search queries]}. Each should find company homepages, not articles or lists.`,
        prompt: `${facts(p)}\nLocation: ${place || 'any'}\nExtra guidance: ${agent.instructions}` });
      queries = Array.isArray(j?.queries) && j.queries.length ? j.queries.map(String) : p.ideal_customer.split(/[,;.]/).map((x) => x.trim()).filter((x) => x.length > 3).map((x) => `${x} company contact`);
    }
    if (!queries.length) throw new NeedsSetup(`Describe the ideal customer for ${p.name} first.`);
    const keys = [...new Set(`${(agent.config.icp_keywords || []).join(' ')} ${p.ideal_customer}`.toLowerCase().match(/[a-z]{4,}/g) || [])].filter((w) => !['that', 'with', 'their', 'need', 'teams', 'companies', 'company', 'small', 'large', 'from', 'they', 'such', 'other', 'people'].includes(w));
    const query = `${queries[Math.floor(runs / products.length) % queries.length]} ${place}`.trim(); note(`Searched the web for "${query}" (${p.name})`);
    const max = Math.min(20, Number(agent.config.max_per_run) || 8); let added = 0;
    const pats = rolePatterns(agent.config.roles?.length ? agent.config.roles : (await settings()).buyer_roles);
    for (const r of await webSearch(query, 20)) {
      if (added >= max) break;
      const domain = domainOf(r.url);
      if (!domain || NOT_COMPANIES.test(domain) || await one('SELECT 1 FROM leads WHERE domain=$1', [domain])) continue;
      try {
        const home = await readPage(new URL('/', r.url).href);
        const more = home.links.find((l) => domainOf(l) === domain && /contact/i.test(new URL(l).pathname));
        const contact = more ? await readPage(more).catch(() => null) : null;
        const text = `${home.title} ${home.description} ${home.body}`.toLowerCase();
        const hits = keys.filter((k) => text.includes(k.replace(/s$/, '')));
        const fit = Math.round(25 * Math.min(1, hits.length / Math.min(5, keys.length || 1)));
        if (fit < 8) { note(`Skipped ${domain}: not a match`); continue; }
        // The buyer: a person the company lists on its own site with a title you target.
        const team = []; for (const u of teamLinks(home, domainOf, domain)) { const pg = await readPage(u).catch(() => null); if (pg) team.push(pg); }
        const pages = [home, contact, ...team].filter(Boolean);
        const emails = pages.flatMap((pg) => [...pg.mailtos, ...(pg.body.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || [])]);
        let people = pages.flatMap((pg) => peopleIn(pg.lines || pg.body));
        if (!people.length && team.length && aiReady()) people = await aiPeople(team.map((t) => t.body).join('\n').slice(0, 9000));
        const { buyer, others } = chooseBuyer(people, pats);
        const own = buyer && emailFor(buyer, emails, domain);
        // Otherwise a shared company inbox. Addresses are never guessed.
        const shared = emails.map((e) => e.toLowerCase().replace(/\.$/, '')).find((e) => ROLE.test(e.split('@')[0]) && e.split('@')[1].endsWith(domain));
        const found = own || shared || null;
        const notes = others.length ? `Other decision makers on their website: ${others.map((o) => `${o.name} (${o.title})`).join('; ')}.` : '';
        const l = await saveLead({ company: home.siteName || home.title.split(/\s[|–—-]\s/)[0].slice(0, 80) || domain, name: buyer?.name, title: buyer?.title, email: found, website: `https://${domain}`, source: 'scout', source_detail: (buyer && team[0]?.url) || contact?.url || home.url, product_id: p.id, consent: false, fit });
        if (l && notes) await q("UPDATE leads SET notes=CASE WHEN notes='' THEN $2 ELSE notes END WHERE id=$1", [l.id, notes]);
        if (l) { added++; note(`Added ${l.company} (${domain})${buyer ? `: ${buyer.name}, ${buyer.title}${own ? '' : found ? ', using the shared inbox' : ''}` : ''}${found ? '' : ', no public email'}`); }
      } catch (e) { note(`Skipped ${domain}: ${e.message}`); }
    }
    return `Found ${plural(added, 'new company').replace('companys', 'companies')} for ${p.name}`;
  },

  async qualify(agent, note) {
    const rows = await q("SELECT * FROM leads WHERE (scored_at IS NULL OR updated_at > scored_at) AND stage NOT IN ('won','lost') AND ($1::int IS NULL OR product_id=$1) ORDER BY consent DESC, id LIMIT 40", [agent.product_id]);
    let up = 0;
    for (const l of rows) { const r = await qualify(l); if (l.stage === 'new' && r.stage === 'qualified') up++; note(`${l.company || l.name || l.email}: ${r.score}`); }
    return rows.length ? `Scored ${plural(rows.length, 'lead')}, ${up} qualified` : 'No new leads to score';
  },

  /** First email plus up to two follow-ups. */
  async outreach(agent, note) {
    const from = await sender(); const gap = Math.max(2, Number(agent.config.followup_days) || 4); const maxF = Math.min(2, Number(agent.config.max_followups ?? 2));
    const rows = await q(`SELECT l.*, (SELECT count(*)::int FROM messages m WHERE m.lead_id=l.id AND m.kind='followup' AND m.status<>'cancelled') followups,
        (SELECT max(sent_at) FROM messages m WHERE m.lead_id=l.id AND m.direction='out') last_out FROM leads l
      WHERE l.email IS NOT NULL AND ($1::int IS NULL OR l.product_id=$1) AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=lower(l.email))
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.lead_id=l.id AND m.status IN ('draft','queued','sending'))
        AND (((l.stage='qualified' OR (l.stage='new' AND l.consent AND l.score>=20)) AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.lead_id=l.id AND m.kind='outreach')) OR l.stage='contacted')
      ORDER BY l.score DESC NULLS LAST LIMIT 60`, [agent.product_id]);
    let firsts = 0, follow = 0;
    for (const l of rows) {
      const p = await fallbackProduct(l, agent); const isFirst = l.stage !== 'contacted';
      if (!isFirst && (l.followups >= maxF || !l.last_out || Date.now() - new Date(l.last_out) < gap * 864e5)) continue;
      if (firsts + follow >= 15) break;
      const hi = l.name.split(' ')[0] || (l.company ? `${l.company} team` : 'there'); const link = p ? `${cfg.appUrl}/p/${p.slug}` : cfg.appUrl;
      const j = await askJson({ maxTokens: 500, system: `You write one sales email for Corverxis Technologies. ${RULES}\nUnder 110 words, one clear question or next step, sign off as "${from}". Do not add an unsubscribe line. Return {"subject": "...", "body": "..."}.`,
        prompt: `Purpose: ${isFirst ? (l.consent ? 'answer their enquiry and offer a next step' : 'introduce ourselves to a company that has not heard of us; say honestly that we found their website') : 'a brief, polite follow-up to our earlier email'}\nProduct facts:\n${facts(p) || 'NexGen AI products by Corverxis Technologies'}\nLink to include: ${link}\nGuidance from the owner: ${agent.instructions || 'none'}\n${data('lead', `Greeting name: ${hi}\nCompany: ${l.company}\nTitle: ${l.title}\nTheir message: ${l.message}`)}` });
      const name = p?.name || 'NexGen'; const what = p ? p.tagline.replace(/\.$/, '') : 'AI products for work, study and industry';
      const draft = j?.subject && j?.body ? { subject: String(j.subject), body: String(j.body) } : isFirst
        ? l.consent ? { subject: `Your question about ${name}`, body: `Hi ${hi},\n\nThank you for getting in touch about ${name}. In one line: ${what}.\n\nYou can see the features and prices here:\n${link}\n\nWhat would you most like it to help with? If you reply with a sentence or two, I can point you to the right plan or set up a demo.\n\n${from}` }
          : { subject: `${name} for ${l.company || 'your team'}`, body: `Hi ${hi},\n\nI came across your website and thought ${name} might be useful to you. In one line: ${what}.\n\nThere is a short overview here:\n${link}\n\nWould it be worth a quick look, or is there someone else on your team I should ask?\n\n${from}` }
        : { subject: `Following up on ${name}`, body: `Hi ${hi},\n\nI'm following up on my earlier note about ${name}. If it's useful, the overview is here:\n${link}\n\nIf now isn't the right time, that's fine, and I won't keep writing.\n\n${from}` };
      const m = await propose({ lead: l, agent, kind: isFirst ? 'outreach' : 'followup', ...draft });
      isFirst ? firsts++ : follow++; note(`${m.status === 'queued' ? 'Queued' : 'Drafted'} "${m.subject}" for ${l.company || l.email}`);
    }
    return firsts + follow ? `Wrote ${plural(firsts, 'first email')} and ${plural(follow, 'follow-up')}` : 'No emails to write';
  },

  /** Answers replies, drafts quotes for interested leads and nudges open quotes. */
  async closer(agent, note) {
    const from = await sender(); let replies = 0, quotes = 0, nudges = 0;
    await q("UPDATE quotes SET status='expired' WHERE status='sent' AND valid_until < CURRENT_DATE");
    const waiting = await q(`SELECT l.*, m.body inbound, m.subject insubject FROM leads l JOIN LATERAL (SELECT * FROM messages WHERE lead_id=l.id AND status NOT IN ('cancelled','failed') AND kind NOT IN ('invoice','reminder') ORDER BY id DESC LIMIT 1) m ON m.direction='in'
      WHERE l.email IS NOT NULL AND l.stage<>'lost' AND ($1::int IS NULL OR l.product_id=$1) LIMIT 15`, [agent.product_id]);
    for (const l of waiting) {
      const p = await fallbackProduct(l, agent);
      const text = await ask({ maxTokens: 500, system: `You answer a prospect's email for Corverxis Technologies. ${RULES}\nUnder 130 words. Answer their question from the facts; if the facts don't cover it, say a colleague will confirm. Never promise a discount or custom terms. Sign off as "${from}". Return only the email body.`,
        prompt: `Product facts:\n${facts(p) || (await q("SELECT name, tagline FROM products WHERE active AND status='available'")).map((x) => `${x.name}: ${x.tagline}`).join('\n')}\nGuidance from the owner: ${agent.instructions || 'none'}\n${data('their email', l.inbound)}` }).catch((e) => { note(e.message); return null; });
      if (!text) { await addTask(`reply-${l.id}-${new Date().toISOString().slice(0, 10)}`, `Reply to ${l.name || l.company || l.email}`, `/app/leads?id=${l.id}`); continue; }
      await propose({ lead: l, agent, kind: 'reply', subject: /^re:/i.test(l.insubject) ? l.insubject : `Re: ${l.insubject || p?.name || 'your message'}`, body: text });
      replies++; note(`Wrote a reply to ${l.name || l.email}`);
    }
    for (const l of await q("SELECT l.* FROM leads l WHERE stage='engaged' AND email IS NOT NULL AND product_id IS NOT NULL AND ($1::int IS NULL OR product_id=$1) AND NOT EXISTS (SELECT 1 FROM quotes WHERE lead_id=l.id) LIMIT 10", [agent.product_id])) {
      const p = await productOf(l.product_id); const plan = p.plans.find((x) => x.popular && x.amount_cents) || p.plans.find((x) => x.amount_cents);
      if (!plan) continue;
      await createQuote({ lead_id: l.id, product_id: p.id, interval: plan.interval, items: [{ description: `${p.name}, ${plan.name} plan`, qty: 1, unit_cents: plan.amount_cents }] });
      quotes++; note(`Drafted a ${p.name} ${plan.name} quote for ${l.name || l.email}`);
      await addTask(`quote-${l.id}`, `Check and send the quote for ${l.name || l.company || l.email}`, '/app/revenue');
    }
    for (const x of await q(`SELECT q.*, l.id lid FROM quotes q JOIN leads l ON l.id=q.lead_id WHERE q.status='sent' AND q.sent_at < now()-interval '3 days' AND l.email IS NOT NULL AND ($1::int IS NULL OR q.product_id=$1)
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.quote_id=q.id AND m.kind='followup') AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=lower(l.email)) LIMIT 15`, [agent.product_id])) {
      const l = await one('SELECT * FROM leads WHERE id=$1', [x.lid]);
      await propose({ lead: l, agent, kind: 'followup', quoteId: x.id, subject: 'Any questions about your quote?', body: `Hi ${l.name.split(' ')[0] || 'there'},\n\nI wanted to check whether you had any questions about the quote I sent. It is still open here:\n${cfg.appUrl}/quote/${x.token}\n\nIf something should be different, such as the plan or number of seats, tell me and I'll update it.\n\n${from}` });
      nudges++; note(`Nudged ${l.name || l.email} about an open quote`);
    }
    return replies + quotes + nudges ? `${plural(replies, 'reply').replace('replys', 'replies')}, ${plural(quotes, 'quote')}, ${plural(nudges, 'nudge')}` : 'Nothing waiting';
  },

  async collect(agent, note) {
    const r = await collect(agent.id, note);
    const parts = [r.settled && `${plural(r.settled, 'payment')} confirmed`, r.recurring && `${plural(r.recurring, 'monthly invoice')} issued`, r.reminded && `${plural(r.reminded, 'reminder')} queued`, r.escalated && `${r.escalated} passed to you`].filter(Boolean);
    return parts.join(', ') || 'All invoices are on track';
  },

  async ads(agent, note) {
    let made = 0, paused = 0; const live = agent.autonomy === 'auto';
    for (const p of await q("SELECT * FROM products WHERE active AND ($1::int IS NOT NULL AND id=$1 OR $1::int IS NULL AND status='available') ORDER BY sort", [agent.product_id])) {
      const mine = await q("SELECT * FROM ads WHERE product_id=$1 AND status<>'paused'", [p.id]);
      for (const a of mine.filter((x) => x.status === 'active' && x.impressions >= 300 && x.clicks / x.impressions < 0.005)) {
        if (live) { await q("UPDATE ads SET status='paused', note='Paused by agent: under 0.5% click rate' WHERE id=$1", [a.id]); paused++; } else await addTask(`ad-${a.id}`, `Ad "${a.headline}" gets few clicks. Pause it?`, '/app/ads');
      }
      if (mine.length >= 2) continue;
      const j = await askJson({ maxTokens: 600, system: `You write search ads. ${RULES}\nReturn {"ads":[{"headline":"max 30 characters","body":"max 90 characters","keywords":["8 lowercase search phrases of 1 to 3 words"]}]} with ${2 - mine.length} different ads.`, prompt: `${facts(p)}\nGuidance from the owner: ${agent.instructions || 'none'}` });
      const kws = p.keywords.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
      const ads = (Array.isArray(j?.ads) ? j.ads : []).filter((a) => a?.headline && a?.body).slice(0, 2 - mine.length);
      if (!ads.length && !mine.length) ads.push({ headline: p.name, body: p.tagline, keywords: kws });
      for (const a of ads) {
        const kw = [...new Set([...(Array.isArray(a.keywords) ? a.keywords : []), ...kws].map((x) => String(x).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').trim()).filter(Boolean))].slice(0, 15);
        const cut = (t, n) => (t = String(t).trim()).length <= n ? t : t.slice(0, n + 1).replace(/\s+\S*$/, '').replace(/[,;:]$/, '');
        await q('INSERT INTO ads (product_id,headline,body,keywords,status) VALUES ($1,$2,$3,$4,$5)', [p.id, cut(a.headline, 30), cut(a.body, 90), kw, live ? 'active' : 'draft']);
        made++; note(`New ad for ${p.name}: ${a.headline}`);
      }
    }
    return made + paused ? `${plural(made, 'ad')} ${live ? 'published' : 'drafted'}, ${paused} paused` : 'Ads are up to date';
  },

  async index(agent, note) {
    await indexProducts(); let pages = 0;
    const hours = Number(agent.config.refresh_hours) || 24;
    for (const s of await q(`SELECT * FROM sources WHERE last_crawled_at IS NULL OR last_crawled_at < now() - make_interval(hours => CASE WHEN last_status='ok' THEN $1::int ELSE 1 END) ORDER BY last_crawled_at NULLS FIRST LIMIT 10`, [hours])) {
      const n = await crawl(s, note); pages += n; note(`${s.url}: ${plural(n, 'page')}`);
    }
    await refreshTerms();
    const miss = await q("SELECT q, count(*)::int n FROM search_log WHERE results=0 AND created_at > now()-interval '7 days' GROUP BY q ORDER BY n DESC LIMIT 5");
    if (miss.length) note(`Searches with no results this week: ${miss.map((m) => m.q).join(', ')}`);
    return `Indexed ${plural(pages, 'page')}`;
  },

  async content(agent, note) {
    if (!status().ai) throw new NeedsSetup('Add a NexGen or Claude key so this agent can write.');
    const p = (await productOf(agent.product_id)) || await one("SELECT p.* FROM products p WHERE active AND status='available' ORDER BY (SELECT count(*) FROM content c WHERE c.product_id=p.id), sort LIMIT 1");
    if (!p) throw new NeedsSetup('Add a product first.');
    const asked = await q("SELECT q FROM search_log WHERE created_at > now()-interval '30 days' GROUP BY q ORDER BY count(*) DESC LIMIT 15");
    const had = await q('SELECT title FROM content WHERE product_id=$1 ORDER BY id DESC LIMIT 15', [p.id]);
    const text = await ask({ maxTokens: 1800, system: `You write useful marketing articles for Corverxis Technologies. ${RULES}\nFirst line: the title. Then a blank line, then the article in plain text with short paragraphs, 350 to 600 words.`,
      prompt: `${facts(p)}\nWhat to write: ${agent.instructions || 'an article that answers a question the ideal customer would search for'}\nDon't repeat these titles: ${had.map((h) => h.title).join('; ') || 'none'}\n${data('recent searches', asked.map((a) => a.q).join('\n'))}` });
    if (!text) return 'Nothing written';
    const [title, ...rest] = text.split('\n'); const t = title.replace(/^[#\s*]+|\*+$/g, '').replace(/^Title:\s*/i, '').slice(0, 200);
    await q('INSERT INTO content (agent_id,product_id,title,body) VALUES ($1,$2,$3,$4)', [agent.id, p.id, t, rest.join('\n').trim()]); note(`Drafted "${t}"`);
    return `Drafted "${t}"`;
  },

  async studio(agent, note) {
    const kinds = (Array.isArray(agent.config.kinds) && agent.config.kinds.length ? agent.config.kinds : ['page', 'ad', 'video']).filter((k) => studio.KINDS[k]);
    const p = (await productOf(agent.product_id)) || await one("SELECT p.* FROM products p WHERE active AND status='available' ORDER BY (SELECT count(*) FROM creatives c WHERE c.product_id=p.id), sort LIMIT 1");
    if (!p) throw new NeedsSetup('Add a product first.');
    for (const kind of kinds) { const c = await studio.make({ kind, productId: p.id, brief: agent.instructions, agentId: agent.id }); note(`Drafted ${studio.KINDS[kind].toLowerCase()} for ${p.name}${c.made_by === 'template' ? ' (from a template; add an AI key for better copy)' : ''}`); }
    await addTask(`studio-${new Date().toISOString().slice(0, 10)}`, `Review new drafts in Studio for ${p.name}`, '/app/studio');
    return `Drafted ${kinds.length} for ${p.name}`;
  },

  async research(agent, note) {
    if (!status().ai) throw new NeedsSetup('Add a NexGen or Claude key so this agent can write.');
    if (!agent.instructions) throw new NeedsSetup('Tell this agent what to research.');
    const own = await search(agent.instructions.slice(0, 120), { log: false }); let web = [];
    if (cfg.braveKey) web = await webSearch(agent.instructions.slice(0, 200), 8);
    const pages = [];
    for (const r of web.slice(0, 5)) { try { const p = await readPage(r.url); pages.push({ url: p.url, title: p.title, body: p.body.slice(0, 5000) }); note(`Read ${p.url}`); } catch (e) { note(`Skipped ${r.url}: ${e.message}`); } }
    const text = await ask({ maxTokens: 1800, system: `You are a careful researcher. ${UNTRUSTED}\nWrite a short report in plain text. Cite sources by number like [1]. Say clearly what the sources do not show.`,
      prompt: `Task: ${agent.instructions}\n${[...pages, ...own.results.slice(0, 4).map((r) => ({ url: r.url, title: r.title, body: r.description }))].map((s, i) => data(`source ${i + 1}: ${s.title} ${s.url}`, s.body)).join('\n')}` });
    if (!text) return 'Nothing written';
    await q('INSERT INTO content (agent_id,product_id,title,body) VALUES ($1,$2,$3,$4)', [agent.id, agent.product_id, `${agent.name}: ${new Date().toISOString().slice(0, 10)}`, `${text}\n\nSources\n${pages.map((p, i) => `[${i + 1}] ${p.url}`).join('\n')}`]);
    return `Report ready from ${plural(pages.length, 'web page')}`;
  },
};
export const SKILLS = Object.keys(run);

export async function runAgent(agent) {
  const r = await one('INSERT INTO agent_runs (agent_id) VALUES ($1) RETURNING id::int', [agent.id]); const lines = [];
  let state = 'ok', summary;
  try { summary = await run[agent.skill](agent, (t) => { if (lines.length < 200) lines.push(String(t).slice(0, 400)); }); }
  catch (e) { state = e instanceof NeedsSetup ? 'needs setup' : 'failed'; summary = e.message; if (state === 'failed') console.error(`[agent ${agent.name}]`, e); }
  await q('UPDATE agent_runs SET finished_at=now(), status=$2, summary=$3, log=$4 WHERE id=$1', [r.id, state, summary, JSON.stringify(lines)]);
  await q('UPDATE agents SET last_run_at=now(), last_status=$2, last_summary=$3 WHERE id=$1', [agent.id, state, summary]);
  return { status: state, summary, log: lines };
}

const active = new Set();
/** Claims due agents one at a time. SKIP LOCKED keeps two servers from running the same one. */
export async function tick() {
  while (active.size < 3) {
    const a = await one(`UPDATE agents SET next_run_at=now()+make_interval(mins => interval_minutes) WHERE id=(
      SELECT id FROM agents WHERE enabled AND next_run_at<=now() AND NOT (id = ANY($1)) ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`, [[...active]]);
    if (!a) break;
    active.add(a.id); runAgent(a).catch((e) => console.error('[agents]', e.message)).finally(() => active.delete(a.id));
  }
}
export async function runNow(id) {
  if (active.has(id)) return { status: 'running', summary: 'Already running' };
  const a = await one('SELECT * FROM agents WHERE id=$1', [id]); if (!a) return null;
  active.add(id); try { return await runAgent(a); } finally { active.delete(id); }
}
let busy = false;
export function startScheduler() {
  const beat = async () => {
    if (busy) return; busy = true;
    try { await tick(); await dispatch(); } catch (e) { console.error('[scheduler]', e.message); } finally { busy = false; }
  };
  q("UPDATE agent_runs SET status='failed', summary='Interrupted by a restart', finished_at=now() WHERE status='running' AND started_at < now()-interval '30 minutes'").catch(() => {});
  beat(); const t = setInterval(beat, 20_000); t.unref(); return t;
}

const GUESS = [['collect', /invoice|payment|overdue|collect|paid/i, 180], ['ads', /\bads?\b|advert|sponsor/i, 1440], ['closer', /\bclose|quote|proposal|repl(y|ies)|negotiat/i, 30],
  ['outreach', /email|outreach|follow.?up|contact|nurture/i, 60], ['qualify', /qualif|score|rank/i, 15], ['content', /blog|article|post|write|content|newsletter/i, 1440], ['scout', /find|lead|prospect|search for|compan/i, 360], ['research', /research|report|monitor|competitor|track/i, 1440], ['index', /index|crawl/i, 1440]];
/** Turns "find dental clinics in Ohio for NexGen Life" into a ready-to-review agent. */
export async function planAgent(text) {
  const products = await q("SELECT id, slug, name FROM products WHERE active AND status='available'");
  const j = await askJson({ maxTokens: 500, system: `You configure a sales agent from a description. Skills: scout (find companies on the web), qualify (score leads), outreach (first email and follow-ups), closer (answer replies, quotes), collect (invoices and reminders), ads (write search ads), content (write articles), research (write reports), index (refresh the search index).
Return {"name": "2-3 words", "skill": "...", "product": "slug or null", "instructions": "guidance in plain words", "interval_minutes": integer, "config": {}}. For scout, config is {"queries": [up to 6 web searches that find company websites], "location": "", "icp_keywords": [words found on matching sites], "roles": [job titles of the buyers to find, most important first, only if the description names them]}.`,
    prompt: `Products: ${products.map((p) => `${p.slug} (${p.name})`).join(', ')}\n${data('description', text)}` });
  const g = GUESS.find(([, re]) => re.test(text)) || GUESS[7];
  const skill = SKILLS.includes(j?.skill) ? j.skill : g[0];
  const flat = text.toLowerCase().replace(/\s/g, '');
  const p = products.find((x) => x.slug === j?.product) || products.find((x) => flat.includes(x.name.toLowerCase().replace(/\s/g, '')));
  return { name: String(j?.name || `${skill[0].toUpperCase()}${skill.slice(1)} agent`).slice(0, 60), skill, product_id: p?.id || null, instructions: String(j?.instructions || text).slice(0, 4000),
    interval_minutes: Math.max(5, Math.round(Number(j?.interval_minutes)) || GUESS.find((x) => x[0] === skill)[2]), config: j?.config && typeof j.config === 'object' ? j.config : skill === 'scout' ? { queries: [text.replace(/^\s*(please\s+)?(find|search for|look for|get)( me)?\s+/i, '').replace(/\s+for (nexgen|corverxis).*$/i, '').slice(0, 150)] } : {}, autonomy: 'approve' };
}
