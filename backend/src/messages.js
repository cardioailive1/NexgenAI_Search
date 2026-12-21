import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { cfg } from './config.js';
import { q, one, settings, log } from './db.js';

const MARKETING = ['outreach', 'followup'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Unsubscribe links are signed, so nobody can opt out someone else by guessing.
let key = '';
export async function loadSecret() {
  await q("INSERT INTO settings VALUES ('link_secret', $1) ON CONFLICT DO NOTHING", [JSON.stringify(randomBytes(32).toString('hex'))]);
  key = (await one("SELECT value FROM settings WHERE key='link_secret'")).value;
  cfg.webhookKey ||= createHmac('sha256', key).update('webhooks').digest('hex').slice(0, 32); // short and safe inside a URL
}
export const unsubToken = (email) => createHmac('sha256', key).update(email.toLowerCase()).digest('base64url').slice(0, 24);
export const unsubUrl = (email) => `${cfg.appUrl}/unsubscribe?e=${encodeURIComponent(email)}&t=${unsubToken(email)}`;
export const checkUnsub = (email, t) => { const a = Buffer.from(unsubToken(email)); const b = Buffer.from(String(t || '')); return a.length === b.length && timingSafeEqual(a, b); };
export async function suppress(email, reason) {
  await q('INSERT INTO suppressions (email,reason) VALUES (lower($1),$2) ON CONFLICT DO NOTHING', [email, reason]);
  await q("UPDATE messages SET status='cancelled', error='Unsubscribed' WHERE lower(address)=lower($1) AND kind = ANY($2) AND status IN ('draft','queued')", [email, MARKETING]);
}

/**
 * Agent-written messages. They go out unattended only when the agent is set to automatic AND the
 * person contacted us first. Anyone we found ourselves always waits for a person to approve.
 */
export async function propose({ lead, agent, kind, subject, body, quoteId }) {
  const auto = agent?.autonomy === 'auto' && lead.consent;
  const m = await one(`INSERT INTO messages (lead_id,agent_id,quote_id,kind,address,subject,body,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [lead.id, agent?.id ?? null, quoteId ?? null, kind, lead.email, subject.slice(0, 200), body, auto ? 'queued' : 'draft']);
  await log(lead.id, 'message', `${agent?.name || 'Someone'} ${auto ? 'queued' : 'drafted'} "${m.subject}"`);
  return m;
}
/** Business messages the person already agreed to (invoice, reminder, quote they are waiting for). */
export const queue = ({ leadId, invoiceId, quoteId, agentId, kind, address, subject, body }) => one(
  `INSERT INTO messages (lead_id,invoice_id,quote_id,agent_id,kind,address,subject,body,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'queued') RETURNING *`,
  [leadId ?? null, invoiceId ?? null, quoteId ?? null, agentId ?? null, kind, address, subject, body]);

async function blockedReason(m, s) {
  if (m.kind === 'reminder' || m.kind === 'invoice') {
    const inv = await one('SELECT status FROM invoices WHERE id=$1', [m.invoice_id]);
    if (inv?.status !== 'open') return { cancel: 'Invoice is no longer open' };
  }
  if (MARKETING.includes(m.kind)) {
    if (await one('SELECT 1 FROM suppressions WHERE email=lower($1)', [m.address])) return { cancel: 'Unsubscribed' };
    if (!s.company_address) return { wait: 'Add your postal address in Settings first; marketing email must include one' };
    const { n } = await one("SELECT count(*)::int n FROM messages WHERE kind=ANY($1) AND direction='out' AND sent_at >= CURRENT_DATE", [MARKETING]);
    if (n >= s.daily_email_cap) return { wait: 'Daily email limit reached; will send tomorrow' };
  }
  return null;
}

export async function dispatch(max = 5) {
  if (!cfg.resendKey || !cfg.emailFrom) return 0;
  const s = await settings(); let sent = 0;
  for (let i = 0; i < max; i++) {
    const m = await one(`UPDATE messages SET status='sending', claimed_at=now(), attempts=attempts+1 WHERE id=(
        SELECT id FROM messages WHERE (status='queued' AND (claimed_at IS NULL OR claimed_at < now()-interval '5 minutes'))
          OR (status='sending' AND claimed_at < now()-interval '10 minutes')
        ORDER BY (kind IN ('outreach','followup')), id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
    if (!m) break;
    const block = await blockedReason(m, s);
    if (block) {
      await q("UPDATE messages SET status=$2, error=$3, attempts=attempts-1 WHERE id=$1", [m.id, block.cancel ? 'cancelled' : 'queued', block.cancel || block.wait]);
      continue;
    }
    const marketing = MARKETING.includes(m.kind);
    const foot = marketing ? `\n\n--\n${s.company_name}, ${s.company_address}\nDon't want these emails? ${unsubUrl(m.address)}` : `\n\n--\n${s.company_name}`;
    const text = m.body + foot;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${cfg.resendKey}`, 'content-type': 'application/json', 'idempotency-key': `nexgen-msg-${m.id}` },
        body: JSON.stringify({ from: cfg.emailFrom, to: [m.address], subject: m.subject, text, ...(cfg.replyTo && { reply_to: cfg.replyTo }),
          html: `<div style="font:15px/1.55 Arial,sans-serif;color:#021830;max-width:600px">${esc(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#00708f">${u}</a>`).replace(/\n/g, '<br>')}</div>`,
          ...(marketing && { headers: { 'List-Unsubscribe': `<${unsubUrl(m.address).replace('/unsubscribe?', '/api/public/unsubscribe?')}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(d.message || `Email service replied ${res.status}`), { final: res.status < 500 && res.status !== 429 });
      await q("UPDATE messages SET status='sent', sent_at=now(), error=NULL WHERE id=$1", [m.id]);
      if (m.lead_id) {
        await log(m.lead_id, 'email', `Sent "${m.subject}"`);
        if (marketing || m.kind === 'reply') await q("UPDATE leads SET stage='contacted' WHERE id=$1 AND stage IN ('new','qualified')", [m.lead_id]);
      }
      sent++;
    } catch (e) {
      await q('UPDATE messages SET status=$2, error=$3 WHERE id=$1', [m.id, e.final || m.attempts >= 5 ? 'failed' : 'queued', e.message]);
    }
  }
  return sent;
}
