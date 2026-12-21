import { randomBytes, scrypt as _s, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { cfg } from './config.js';
import { q, one } from './db.js';
const scrypt = promisify(_s);
const sha = (t) => createHash('sha256').update(t).digest('hex');

export async function hashPassword(p) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(p, salt, 64)).toString('hex')}`;
}
async function verify(p, stored) {
  const [salt, h] = stored.split(':');
  return timingSafeEqual(await scrypt(p, salt, 64), Buffer.from(h, 'hex'));
}
const DUMMY = await hashPassword(randomBytes(12).toString('hex'));

export async function login(email, password) {
  const u = await one('SELECT * FROM users WHERE email=$1', [String(email || '').trim().toLowerCase()]);
  const ok = await verify(String(password || ''), u ? u.password_hash : DUMMY); // same work either way
  if (!u || !ok) return null;
  const token = randomBytes(32).toString('base64url');
  await q("INSERT INTO sessions VALUES ($1,$2, now() + interval '14 days')", [sha(token), u.id]);
  await q('DELETE FROM sessions WHERE expires_at < now()');
  return { token, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
}
export const logout = (token) => q('DELETE FROM sessions WHERE token_hash=$1', [sha(token)]);
export const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');

export async function requireUser(req, res, next) {
  try {
    const t = bearer(req);
    const u = t && await one(`SELECT u.id,u.email,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha(t)]);
    if (!u) return res.status(401).json({ error: 'Please sign in.' });
    req.user = u; next();
  } catch (e) { next(e); }
}
export const requireAdmin = (req, res, next) => req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Only an admin can do this.' });

/** Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD. An existing account is never changed. */
export async function ensureAdmin() {
  const { n } = await one('SELECT count(*)::int n FROM users');
  if (!cfg.adminEmail || !cfg.adminPassword) {
    if (!n) console.warn('[auth] No users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) to create the first admin.');
    return;
  }
  if (cfg.adminPassword.length < 12) return console.warn('[auth] ADMIN_PASSWORD must be at least 12 characters; admin not created.');
  await q("INSERT INTO users (email,name,password_hash,role) VALUES ($1,'Admin',$2,'admin') ON CONFLICT (email) DO NOTHING",
    [cfg.adminEmail, await hashPassword(cfg.adminPassword)]);
}
