import pg from 'pg';
import { readFileSync } from 'node:fs';
import { cfg } from './config.js';

pg.types.setTypeParser(1082, (v) => v); // keep DATE as 'YYYY-MM-DD'
if (!cfg.databaseUrl) throw new Error('DATABASE_URL is not set');
const external = /\.render\.com/.test(cfg.databaseUrl); // Render needs TLS only on its external hostname
export const pool = new pg.Pool({ connectionString: cfg.databaseUrl, max: 10, ssl: external ? { rejectUnauthorized: false } : undefined });
pool.on('error', (e) => console.error('[db]', e.message));

export const q = async (text, params) => (await pool.query(text, params)).rows;
export const one = async (text, params) => (await q(text, params))[0];
export async function tx(fn) {
  const c = await pool.connect();
  const run = async (t, p) => (await c.query(t, p)).rows;
  try { await c.query('BEGIN'); const r = await fn(run); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
export async function migrate() {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const c = await pool.connect();
  try { await c.query('SELECT pg_advisory_lock(7203)'); await c.query(sql); }
  finally { await c.query('SELECT pg_advisory_unlock(7203)').catch(() => {}); c.release(); }
}

const DEFAULTS = {
  company_name: 'Corverxis Technologies', company_address: '', sender_name: 'The Corverxis team', currency: 'usd',
  qualify_threshold: 50, daily_email_cap: 50, payment_terms_days: 14, bank_instructions: '',
  reminder_days: [-3, 0, 3, 7, 14, 21], escalate_after_days: 30,
  stage_probability: { new: 5, qualified: 10, contacted: 20, engaged: 40, proposal: 60 }, stale_days: 14,
  buyer_roles: ['CEO', 'CFO', 'Director', 'Administrator'],
  ai_training: true, indexnow_key: '', indexnow_last: null,
};
export async function settings() {
  const s = { ...DEFAULTS };
  for (const r of await q('SELECT key, value FROM settings')) if (r.key in DEFAULTS) s[r.key] = r.value;
  return s;
}
export async function saveSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS)) continue;
    await q('INSERT INTO settings VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [k, JSON.stringify(v)]);
  }
  return settings();
}
/** Counts one use of a daily budget. Returns false once the budget is spent. */
export async function spend(name, limit) {
  const r = await one(`INSERT INTO usage_counters VALUES (CURRENT_DATE,$1,1)
    ON CONFLICT (day,name) DO UPDATE SET n=usage_counters.n+1 WHERE usage_counters.n < $2 RETURNING n`, [name, limit]);
  return !!r;
}
export const addTask = (key, title, link = '') =>
  q('INSERT INTO tasks (key,title,link) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING', [key, title, link]);
export const log = (leadId, kind, detail) => q('INSERT INTO activities (lead_id,kind,detail) VALUES ($1,$2,$3)', [leadId, kind, detail]);
