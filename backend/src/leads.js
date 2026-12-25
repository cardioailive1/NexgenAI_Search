import { q, one, log, settings } from './db.js';
import { askJson, UNTRUSTED, data } from './llm.js';
import { suppress } from './messages.js';
import { rolePatterns, roleOf, DEFAULT_ROLES } from './buyers.js';

const FREE = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|icloud|me|aol|proton|protonmail|gmx|mail|zoho)\./i;
const DISPOSABLE = /@(mailinator|guerrillamail|10minutemail|tempmail|temp-mail|yopmail|trashmail|sharklasers|dispostable)\./i;
export const isEmail = (e) => typeof e === 'string' && e.length < 255 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(e);
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
export const domainOf = (v) => { try { return new URL(/^https?:/.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };

export async function saveLead(x) {
  const email = isEmail(s(x.email, 254)) ? s(x.email, 254).toLowerCase() : null;
  const website = /^https?:\/\//i.test(s(x.website, 300)) ? s(x.website, 300) : s(x.website) ? `https://${s(x.website, 290)}` : '';
  const domain = (website && domainOf(website)) || (email && !FREE.test(email) ? email.split('@')[1] : null);
  if (!email && !domain && !s(x.phone)) return null;
  const old = email ? await one('SELECT id FROM leads WHERE lower(email)=$1', [email]) : domain ? await one('SELECT id FROM leads WHERE domain=$1 AND email IS NULL', [domain]) : null;
  const vals = [s(x.name), email, s(x.company), s(x.title), s(x.phone, 50), website, domain, s(x.source, 40) || 'manual', s(x.source_detail, 400), x.ad_id || null, x.product_id || null, s(x.message, 4000), !!x.consent, Math.max(0, Math.min(25, Number(x.fit) || 0))];
  if (old) {
    const l = await one(`UPDATE leads SET name=coalesce(nullif(name,''),$2), company=coalesce(nullif(company,''),$3), title=coalesce(nullif(title,''),$4), phone=coalesce(nullif(phone,''),$5),
        website=coalesce(nullif(website,''),$6), product_id=coalesce($7,product_id), ad_id=coalesce(ad_id,$8),
        message=CASE WHEN $9='' THEN message WHEN message='' THEN $9 ELSE left(message||E'\n\n'||$9, 8000) END,
        consent=consent OR $10, stage=CASE WHEN stage='lost' AND $10 THEN 'new' ELSE stage END, updated_at=now() WHERE id=$1 RETURNING *`,
      [old.id, vals[0], vals[2], vals[3], vals[4], vals[5], vals[10], vals[9], vals[11], vals[12]]);
    await log(l.id, 'lead', `Came in again from ${vals[7]}`);
    return { ...l, existing: true };
  }
  const l = await one(`INSERT INTO leads (name,email,company,title,phone,website,domain,source,source_detail,ad_id,product_id,message,consent,fit)
    VALUES (${vals.map((_, i) => `$${i + 1}`)}) ON CONFLICT DO NOTHING RETURNING *`, vals);
  if (l) await log(l.id, 'lead', `Added from ${l.source}${l.source_detail ? `: ${l.source_detail}` : ''}`);
  return l || null;
}

export function baseScore(l, { inbound = 0, quoteViewed = false, roles = DEFAULT_ROLES } = {}) {
  const r = []; const add = (pts, why) => { if (pts) r.push({ pts, why }); };
  if (l.email && DISPOSABLE.test(l.email)) return { score: 0, reasons: [{ pts: 0, why: 'Throwaway email address' }] };
  add({ form: 25, ad: 25, google_ads: 25, webhook: 20 }[l.source] || (l.consent ? 20 : 0), 'Contacted us first');
  if (!l.consent) add(l.fit, 'Website matches the customer profile');
  if (/\b(pric\w*|quot\w*|demo|trial|buy\w*|purchas\w*|budget|team|seats?|licen[cs]\w*|timeline|this (week|month|quarter)|asap|urgent)\b/i.test(l.message)) add(15, 'Message shows buying intent');
  else if (l.message.length > 40) add(5, 'Wrote a real message');
  if (l.email && !FREE.test(l.email)) add(15, 'Business email');
  if (l.company) add(10, 'Company known');
  if (l.phone) add(5, 'Phone known');
  const pats = rolePatterns(roles); const ri = roleOf(l.title, pats);
  if (ri >= 0) add(20, `A buyer you target: ${pats[ri].role}`);
  else if (/\b(ceo|cto|cfo|coo|founder|owner|partner|president|director|head|vp|chief|dean|principal|manager|administrator)\b/i.test(l.title)) add(10, 'Decision maker');
  if (ri >= 0 && l.email && l.name && !/^(info|contact|hello|sales|office|admin|enquiries|inquiries|team|support|mail|reception|general)@/i.test(l.email)) add(5, 'Their own published email');
  if (l.product_id) add(10, 'Interested in a specific product');
  if (inbound) add(20, 'Replied to us');
  if (quoteViewed) add(10, 'Opened a quote');
  return { score: Math.min(100, r.reduce((a, x) => a + x.pts, 0)), reasons: r };
}

export async function qualify(l) {
  const st = await settings(); const threshold = st.qualify_threshold;
  const e = await one(`SELECT (SELECT count(*)::int FROM messages WHERE lead_id=$1 AND direction='in') inbound,
    EXISTS (SELECT 1 FROM quotes WHERE lead_id=$1 AND viewed_at IS NOT NULL) viewed`, [l.id]);
  let { score, reasons } = baseScore(l, { inbound: e.inbound, quoteViewed: e.viewed, roles: st.buyer_roles });
  if (score > 0 && l.message) {
    const p = l.product_id && await one('SELECT name, ideal_customer FROM products WHERE id=$1', [l.product_id]);
    const j = await askJson({ maxTokens: 200, system: `You review sales leads. ${UNTRUSTED}\nReturn {"adjust": integer from -25 to 15, "reason": "under 12 words"}. Use negative numbers for spam, job seekers, vendors selling to us, or a poor match.`,
      prompt: `Product: ${p ? `${p.name}. Ideal customer: ${p.ideal_customer}` : 'not chosen'}\n${data('lead', `Company: ${l.company}\nTitle: ${l.title}\nMessage: ${l.message}`)}` });
    const adj = Math.max(-25, Math.min(15, Math.round(Number(j?.adjust)) || 0));
    if (adj) { reasons.push({ pts: adj, why: `AI review: ${s(j.reason, 120)}` }); score = Math.max(0, Math.min(100, score + adj)); }
  }
  const up = await one(`UPDATE leads SET score=$2::int, score_reasons=$3, scored_at=now(), stage=CASE WHEN stage='new' AND $2::int>=$4::int THEN 'qualified' ELSE stage END WHERE id=$1 RETURNING *`,
    [l.id, score, JSON.stringify(reasons), threshold]);
  if (up.stage !== l.stage) await log(l.id, 'score', `Qualified with a score of ${score}`);
  return up;
}

export async function receiveReply(lead, { subject = '', body }) {
  await q("INSERT INTO messages (lead_id,direction,kind,address,subject,body,status) VALUES ($1,'in','inbound',$2,$3,$4,'received')", [lead.id, lead.email || '', s(subject), s(body, 20000)]);
  await log(lead.id, 'reply', 'Replied');
  // A pending cold email or nudge makes no sense once they have answered.
  await q("UPDATE messages SET status='cancelled', error='They replied' WHERE lead_id=$1 AND kind IN ('outreach','followup') AND status IN ('draft','queued')", [lead.id]);
  const first = body.split('\n').find((x) => x.trim()) || '';
  if (lead.email && /^\W*(unsubscribe|stop|remove me|take me off|opt.?out|no more emails)\b/i.test(first)) {
    await suppress(lead.email, 'Asked by reply');
    await q("UPDATE leads SET stage='lost', updated_at=now() WHERE id=$1 AND stage NOT IN ('won')", [lead.id]);
    return { unsubscribed: true };
  }
  await q("UPDATE leads SET consent=true, stage=CASE WHEN stage IN ('new','qualified','contacted') THEN 'engaged' ELSE stage END, updated_at=now() WHERE id=$1", [lead.id]);
  return {};
}
