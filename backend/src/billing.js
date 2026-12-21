import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { cfg } from './config.js';
import { q, one, tx, settings, log, addTask } from './db.js';
import { queue } from './messages.js';

export const stripe = cfg.stripeKey ? new Stripe(cfg.stripeKey) : null;
const token = () => randomBytes(24).toString('base64url');
export const money = (cents, cur = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(cents / 100);
const bad = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function checkItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw bad('Add at least one line item.');
  const clean = items.map((i) => ({ description: String(i.description || '').trim().slice(0, 300), qty: Number(i.qty), unit_cents: Number(i.unit_cents) }));
  for (const i of clean) if (!i.description || !Number.isInteger(i.qty) || i.qty < 1 || !Number.isInteger(i.unit_cents) || i.unit_cents < 0) throw bad('Each line needs a description, a whole quantity and a price.');
  const total = clean.reduce((a, i) => a + i.qty * i.unit_cents, 0);
  if (total < 50 || total > 99_999_999) throw bad('The total must be between $0.50 and $999,999.99.');
  return { items: clean, total };
}

export async function createQuote({ lead_id, product_id, items, interval = 'once', note = '', valid_days = 30 }) {
  const c = checkItems(items); const s = await settings();
  if (!await one('SELECT 1 FROM leads WHERE id=$1', [lead_id])) throw bad('Choose a lead.');
  return one(`INSERT INTO quotes (token,lead_id,product_id,items,total_cents,currency,interval,note,valid_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE+$9::int) RETURNING *`,
    [token(), lead_id, product_id || null, JSON.stringify(c.items), c.total, s.currency, interval === 'month' ? 'month' : 'once', String(note).slice(0, 2000), Math.min(180, Math.max(1, Number(valid_days) || 30))]);
}
export async function sendQuote(id) {
  const x = await one(`SELECT q.*, l.name, l.email, p.name product FROM quotes q JOIN leads l ON l.id=q.lead_id LEFT JOIN products p ON p.id=q.product_id WHERE q.id=$1`, [id]);
  if (!x) throw bad('Quote not found.', 404);
  if (!x.email) throw bad('This lead has no email address.');
  const claimed = await one("UPDATE quotes SET status='sent', sent_at=now() WHERE id=$1 AND status='draft' RETURNING id", [id]);
  if (!claimed) throw bad('This quote was already sent.');
  const s = await settings();
  await queue({ leadId: x.lead_id, quoteId: id, kind: 'quote', address: x.email, subject: `Your quote for ${x.product || s.company_name}`,
    body: `Hi ${x.name.split(' ')[0] || 'there'},\n\nHere is your quote${x.product ? ` for ${x.product}` : ''}: ${money(x.total_cents, x.currency)}${x.interval === 'month' ? ' per month' : ''}. You can read it and accept it online:\n${cfg.appUrl}/quote/${x.token}\n\nIt is valid until ${day(x.valid_until)}. If anything needs changing, just reply to this email.\n\n${s.sender_name}` });
  await q("UPDATE tasks SET done=true WHERE key=$1 OR key LIKE $2", [`quote-${x.lead_id}`, `reply-${x.lead_id}-%`]);
  await q("UPDATE leads SET stage='proposal', updated_at=now() WHERE id=$1 AND stage NOT IN ('won')", [x.lead_id]);
  await log(x.lead_id, 'quote', `Quote for ${money(x.total_cents, x.currency)} sent`);
}

async function newInvoice(run, { lead_id = null, quote_id = null, name, email, items, total, currency, terms, period = null }) {
  const [n] = await run("SELECT 'INV-'||nextval('invoice_seq') number");
  const [inv] = await run(`INSERT INTO invoices (number,token,lead_id,quote_id,bill_to_name,bill_to_email,items,total_cents,currency,due_on,period_start)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_DATE+$10::int,$11) ON CONFLICT DO NOTHING RETURNING *`,
    [n.number, token(), lead_id, quote_id, name, email, JSON.stringify(items), total, currency, terms, period]);
  return inv;
}
async function emailInvoice(inv, agentId) {
  const s = await settings();
  await queue({ leadId: inv.lead_id, invoiceId: inv.id, agentId, kind: 'invoice', address: inv.bill_to_email, subject: `Invoice ${inv.number} from ${s.company_name}`,
    body: `Hi ${inv.bill_to_name.split(' ')[0] || 'there'},\n\nInvoice ${inv.number} for ${money(inv.total_cents, inv.currency)} is ready. It is due on ${day(inv.due_on)}.\n\nView and pay it here:\n${cfg.appUrl}/pay/${inv.token}\n\nThank you,\n${s.sender_name}` });
  if (inv.lead_id) await log(inv.lead_id, 'invoice', `Invoice ${inv.number} for ${money(inv.total_cents, inv.currency)} issued`);
}
export async function createInvoice({ lead_id, bill_to_name, bill_to_email, items, due_days }) {
  const c = checkItems(items); const s = await settings();
  const l = lead_id ? await one('SELECT name, company, email FROM leads WHERE id=$1', [lead_id]) : null;
  const email = bill_to_email || l?.email; const name = bill_to_name || l?.name || l?.company;
  if (!email || !name) throw bad('An invoice needs a name and an email address.');
  const inv = await tx((run) => newInvoice(run, { lead_id, name, email, items: c.items, total: c.total, currency: s.currency, terms: Math.max(0, Math.min(120, Number(due_days ?? s.payment_terms_days))) }));
  await emailInvoice(inv); return inv;
}

export async function acceptQuote(tok, name) {
  name = String(name || '').trim().slice(0, 120);
  if (name.length < 2) throw bad('Please type your full name to accept.');
  const s = await settings();
  const inv = await tx(async (run) => {
    const [x] = await run(`UPDATE quotes SET status='accepted', accepted_at=now(), accepted_by=$2, next_invoice_on=CASE WHEN interval='month' THEN (CURRENT_DATE+interval '1 month')::date END
      WHERE token=$1 AND status='sent' AND valid_until >= CURRENT_DATE RETURNING *`, [tok, name]);
    if (!x) throw bad('This quote can no longer be accepted. Please contact us for a new one.', 409);
    const [l] = await run("UPDATE leads SET stage='won', updated_at=now() WHERE id=$1 RETURNING *", [x.lead_id]);
    const [d] = await run('SELECT CURRENT_DATE d');
    return newInvoice(run, { lead_id: l.id, quote_id: x.id, name: l.name || l.company || name, email: l.email, items: x.items, total: x.total_cents, currency: x.currency, terms: s.payment_terms_days, period: d.d });
  });
  await log(inv.lead_id, 'quote', `Quote accepted by ${name}`);
  await emailInvoice(inv);
  return inv;
}

/** Records a payment exactly once. */
export async function markPaid(id, via, sessionId = null) {
  const inv = await one("UPDATE invoices SET status='paid', paid_at=now(), paid_via=$2, stripe_session_id=coalesce($3,stripe_session_id) WHERE id=$1 AND status='open' RETURNING *", [id, via, sessionId]);
  if (!inv) return null;
  await q("UPDATE messages SET status='cancelled', error='Invoice paid' WHERE invoice_id=$1 AND status IN ('draft','queued')", [id]);
  await q("UPDATE tasks SET done=true WHERE key=$1", [`overdue-${id}`]);
  if (inv.lead_id) await log(inv.lead_id, 'payment', `Paid ${inv.number}: ${money(inv.total_cents, inv.currency)}`);
  return inv;
}
export async function settleSession(sess) {
  const id = Number(sess.metadata?.invoice_id);
  if (!id || sess.payment_status !== 'paid') return false;
  const inv = await one('SELECT * FROM invoices WHERE id=$1', [id]);
  if (!inv) return false;
  if (sess.amount_total !== inv.total_cents || sess.currency !== inv.currency) {
    await addTask(`mismatch-${sess.id}`, `Payment for ${inv.number} does not match the invoice amount. Check it in Stripe.`, '/app/revenue'); return false;
  }
  if (inv.status !== 'open') {
    if (inv.stripe_session_id !== sess.id) await addTask(`double-${sess.id}`, `${inv.number} was ${inv.status} but a Stripe payment also arrived. You may need to refund it.`, '/app/revenue');
    return false;
  }
  return !!await markPaid(id, 'stripe', sess.id);
}
export async function startCheckout(tok) {
  if (!stripe) throw bad('Card payment is not set up yet. Please use the other payment details or contact us.', 503);
  const inv = await one("SELECT * FROM invoices WHERE token=$1", [tok]);
  if (!inv) throw bad('Invoice not found.', 404);
  if (inv.status !== 'open') throw bad('This invoice is no longer open.', 409);
  if (inv.stripe_session_id) { // never leave two live payment pages for one invoice
    const old = await stripe.checkout.sessions.retrieve(inv.stripe_session_id).catch(() => null);
    if (old?.payment_status === 'paid') { await settleSession(old); throw bad('This invoice is already paid. Thank you!', 409); }
    if (old?.status === 'complete') throw bad('Your payment is being processed.', 409); // slow bank payment
    if (old?.status === 'open') return old.url;
  }
  const sess = await stripe.checkout.sessions.create({
    mode: 'payment', customer_email: inv.bill_to_email, client_reference_id: inv.number, metadata: { invoice_id: String(inv.id) },
    payment_intent_data: { description: `Invoice ${inv.number}`, metadata: { invoice_id: String(inv.id) } },
    line_items: [{ quantity: 1, price_data: { currency: inv.currency, unit_amount: inv.total_cents, product_data: { name: `Invoice ${inv.number}` } } }],
    success_url: `${cfg.appUrl}/pay/${inv.token}?paid=1`, cancel_url: `${cfg.appUrl}/pay/${inv.token}`,
  });
  await q('UPDATE invoices SET stripe_session_id=$2 WHERE id=$1', [inv.id, sess.id]);
  return sess.url;
}

// ── Collections (run by the billing agent) ───────────────────────────
function reminderText(inv, days, s) {
  const amt = money(inv.total_cents, inv.currency); const first = inv.bill_to_name.split(' ')[0] || 'there';
  const line = days < 0 ? `A quick reminder that invoice ${inv.number} for ${amt} is due on ${day(inv.due_on)}.`
    : days === 0 ? `Invoice ${inv.number} for ${amt} is due today.`
    : days < 14 ? `Invoice ${inv.number} for ${amt} was due on ${day(inv.due_on)} and we haven't received payment yet. It may have slipped through, so here is the link again.`
    : `Invoice ${inv.number} for ${amt} is now ${days} days overdue. Please pay it this week, or reply and tell us if something is holding it up so we can sort it out.`;
  return { subject: days <= 0 ? `Invoice ${inv.number} is due ${days ? 'soon' : 'today'}` : `Invoice ${inv.number} is overdue`,
    body: `Hi ${first},\n\n${line}\n\nView and pay it here:\n${cfg.appUrl}/pay/${inv.token}\n\nIf you have already paid, thank you, and please ignore this message.\n\n${s.sender_name}` };
}
export async function collect(agentId, note) {
  const s = await settings(); const out = { settled: 0, recurring: 0, reminded: 0, escalated: 0 };
  if (stripe) for (const inv of await q("SELECT * FROM invoices WHERE status='open' AND stripe_session_id IS NOT NULL")) { // catches a missed webhook
    try { if (await settleSession(await stripe.checkout.sessions.retrieve(inv.stripe_session_id))) out.settled++; } catch (e) { note(`Stripe check for ${inv.number}: ${e.message}`); }
  }
  for (const x of await q("SELECT q.*, l.name, l.company, l.email FROM quotes q JOIN leads l ON l.id=q.lead_id WHERE q.status='accepted' AND q.interval='month' AND q.next_invoice_on <= CURRENT_DATE")) {
    const inv = await tx(async (run) => {
      const i = await newInvoice(run, { lead_id: x.lead_id, quote_id: x.id, name: x.name || x.company || x.accepted_by, email: x.email, items: x.items, total: x.total_cents, currency: x.currency, terms: s.payment_terms_days, period: x.next_invoice_on });
      // Counted from the acceptance date, so the 31st doesn't drift to the 28th for good.
      await run(`UPDATE quotes SET next_invoice_on=(accepted_at::date + make_interval(months => (SELECT count(*)::int FROM invoices WHERE quote_id=$1)))::date WHERE id=$1`, [x.id]);
      return i;
    });
    if (inv) { await emailInvoice(inv, agentId); out.recurring++; note(`Issued ${inv.number} for the monthly plan of ${inv.bill_to_name}`); }
  }
  const steps = [...s.reminder_days].map(Number).sort((a, b) => a - b);
  for (const inv of await q("SELECT *, (CURRENT_DATE-due_on)::int days FROM invoices WHERE status='open' AND issued_on < CURRENT_DATE")) {
    const step = steps.filter((d) => d <= inv.days).pop();
    if (!inv.reminders_paused && step !== undefined && (inv.last_reminder === null || inv.last_reminder < step)) {
      await q('UPDATE invoices SET last_reminder=$2 WHERE id=$1', [inv.id, step]);
      await queue({ leadId: inv.lead_id, invoiceId: inv.id, agentId, kind: 'reminder', address: inv.bill_to_email, ...reminderText(inv, inv.days, s) });
      out.reminded++; note(`Reminder for ${inv.number} (${inv.days < 0 ? `due in ${-inv.days} days` : inv.days ? `${inv.days} days overdue` : 'due today'})`);
    }
    if (inv.days >= s.escalate_after_days) {
      const [t] = await q('INSERT INTO tasks (key,title,link) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING RETURNING id', [`overdue-${inv.id}`, `Call ${inv.bill_to_name}: ${inv.number} is ${inv.days} days overdue`, '/app/revenue']);
      if (t) out.escalated++;
    }
  }
  return out;
}
