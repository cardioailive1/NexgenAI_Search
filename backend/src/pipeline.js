// Pipeline: what each open deal is worth, how likely it is to close, and the weighted forecast.
import { q, settings } from './db.js';

export const STAGES = ['new', 'qualified', 'contacted', 'engaged', 'proposal', 'won', 'lost'];
export const OPEN = STAGES.slice(0, 5);

/** Probability (0–100) for each stage. Won is always 100 and lost always 0. */
export const probabilities = (s) => ({ ...Object.fromEntries(OPEN.map((k) => [k, Number(s.stage_probability?.[k] ?? 0)])), won: 100, lost: 0 });

/**
 * Deal value, in order: the value typed on the lead, else the latest quote that wasn't declined,
 * else the product's most popular plan. Monthly prices count as twelve months.
 */
const DEALS = `
  SELECT l.id, l.name, l.company, l.email, l.stage, l.score, l.close_on, l.probability, l.lost_reason, l.stage_at, l.closed_at, l.created_at,
    l.product_id, p.name product,
    COALESCE(l.deal_cents, qv.v, pv.v, 0)::float value,
    CASE WHEN l.deal_cents IS NOT NULL THEN 'set' WHEN qv.v IS NOT NULL THEN 'quote' WHEN pv.v IS NOT NULL THEN 'plan' ELSE 'none' END value_from,
    COALESCE(qv.v, pv.v)::float estimate, CASE WHEN qv.v IS NOT NULL THEN 'the latest quote' WHEN pv.v IS NOT NULL THEN 'the plan price' END estimate_from,
    floor(extract(epoch FROM now()-l.stage_at)/86400)::int days_in_stage
  FROM leads l LEFT JOIN products p ON p.id=l.product_id
  LEFT JOIN LATERAL (SELECT x.total_cents * CASE WHEN x.interval='month' THEN 12 ELSE 1 END v FROM quotes x WHERE x.lead_id=l.id AND x.status<>'declined' ORDER BY x.id DESC LIMIT 1) qv ON true
  LEFT JOIN LATERAL (SELECT (e->>'amount_cents')::bigint * CASE WHEN e->>'interval'='month' THEN 12 ELSE 1 END v FROM jsonb_array_elements(coalesce(p.plans,'[]'::jsonb)) e
    ORDER BY coalesce((e->>'popular')::boolean,false) DESC LIMIT 1) pv ON true`;

export async function deals({ productId = null } = {}) {
  const s = await settings(); const pr = probabilities(s);
  const rows = await q(`${DEALS} WHERE ($1::int IS NULL OR l.product_id=$1) AND (l.stage NOT IN ('won','lost') OR l.closed_at > now()-interval '365 days') ORDER BY l.id`, [productId]);
  for (const d of rows) {
    d.stage_probability = pr[d.stage];
    d.chance = ['won', 'lost'].includes(d.stage) ? pr[d.stage] : d.probability ?? pr[d.stage];
    d.weighted = Math.round(d.value * d.chance / 10000) * 100; // whole dollars: a forecast is an estimate
  }
  return { rows, pr, s };
}

const month = (d) => d.slice(0, 7);
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };

export async function pipeline({ productId = null } = {}) {
  const { rows, pr, s } = await deals({ productId });
  const open = rows.filter((d) => OPEN.includes(d.stage));
  const now = new Date().toISOString(); const thisMonth = month(now);
  const sum = (a, k) => a.reduce((t, d) => t + d[k], 0);
  const stages = STAGES.map((k) => {
    const g = rows.filter((d) => d.stage === k && (OPEN.includes(k) || (d.closed_at && month(d.closed_at.toISOString()) === thisMonth)));
    return { stage: k, probability: pr[k], deals: g.length, value: sum(g, 'value'), weighted: sum(g, 'weighted') };
  });
  const closed90 = rows.filter((d) => d.closed_at && Date.now() - d.closed_at < 90 * 864e5);
  const won90 = closed90.filter((d) => d.stage === 'won');
  const wonMonth = rows.filter((d) => d.stage === 'won' && d.closed_at && month(d.closed_at.toISOString()) === thisMonth);
  const daysToWin = won90.length ? Math.round(won90.reduce((t, d) => t + (d.closed_at - d.created_at) / 864e5, 0) / won90.length) : null;

  // Forecast: open deals by expected close month, this month and the next five. Past dates count as this month.
  const months = Array.from({ length: 6 }, (_, i) => addMonths(thisMonth, i));
  const forecast = months.map((m) => ({ month: m, weighted: 0, value: 0, deals: 0 }));
  let undated = { weighted: 0, value: 0, deals: 0 }, later = { weighted: 0, value: 0, deals: 0 };
  for (const d of open) {
    const b = !d.close_on ? undated : forecast.find((f) => f.month === (month(d.close_on) < thisMonth ? thisMonth : month(d.close_on))) || later;
    b.weighted += d.weighted; b.value += d.value; b.deals++;
  }

  // Conversion: of the leads created in the last 180 days that reached a stage, the share that went on to the next one.
  const hist = await q(`SELECT c.lead_id, c.to_stage FROM stage_changes c JOIN leads l ON l.id=c.lead_id
    WHERE l.created_at > now()-interval '180 days' AND ($1::int IS NULL OR l.product_id=$1)`, [productId]);
  const order = ['new', 'qualified', 'contacted', 'engaged', 'proposal', 'won'];
  const best = new Map();
  for (const h of hist) { const r = order.indexOf(h.to_stage); if (r >= 0) best.set(h.lead_id, Math.max(best.get(h.lead_id) ?? 0, r)); }
  const reached = order.map((_, i) => [...best.values()].filter((r) => r >= i).length);
  const conversion = order.slice(0, -1).map((k, i) => ({ from: k, to: order[i + 1], reached: reached[i], next: reached[i + 1], rate: reached[i] ? Math.round(100 * reached[i + 1] / reached[i]) : null }));

  const stale = open.filter((d) => d.stage !== 'new' && d.days_in_stage >= s.stale_days).sort((a, b) => b.weighted - a.weighted).slice(0, 10);
  const overdue = open.filter((d) => d.close_on && d.close_on < now.slice(0, 10)).length;
  return {
    currency: s.currency, probabilities: pr, stale_days: s.stale_days,
    totals: { open: sum(open, 'value'), weighted: sum(open, 'weighted'), deals: open.length, won_month: sum(wonMonth, 'value'), won_month_n: wonMonth.length,
      win_rate: closed90.length ? Math.round(100 * won90.length / closed90.length) : null, closed_90: closed90.length, days_to_win: daysToWin, overdue,
      unpriced: open.filter((d) => d.value_from === 'none').length },
    stages, forecast, later, undated, conversion, stale,
    deals: open.sort((a, b) => b.weighted - a.weighted || b.value - a.value).slice(0, 300),
  };
}

/** One lead's deal: its estimated value and its stage's default probability, for the lead drawer. */
export async function dealFor(leadId) {
  const s = await settings(); const [d] = await q(`${DEALS} WHERE l.id=$1`, [leadId]);
  return d ? { estimate: d.estimate, estimate_from: d.estimate_from, stage_probability: probabilities(s)[d.stage] } : {};
}

/** Weighted value of all open deals, for the overview. */
export async function weighted() { const { rows } = await deals(); return rows.filter((d) => OPEN.includes(d.stage)).reduce((t, d) => t + d.weighted, 0); }
