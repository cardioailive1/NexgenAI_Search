// Being found by AI search (ChatGPT, Claude, Perplexity, Copilot) as well as Google and Bing:
// named crawler rules in robots.txt, and IndexNow, which tells Bing and others about changed pages at once.
import { randomBytes } from 'node:crypto';
import { cfg } from './config.js';
import { settings, saveSettings } from './db.js';

/** Crawlers that read pages to answer people's questions and cite them. Always welcome on public pages. */
export const SEARCH_BOTS = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'DuckAssistBot', 'MistralAI-User', 'Bingbot', 'Googlebot', 'Applebot'];
/** Crawlers that collect pages to train AI models. Allowed unless switched off in Settings. */
export const TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'meta-externalagent'];

/**
 * robots.txt. Each named group repeats the private paths, because a crawler that finds its own group ignores the general one.
 * Training crawlers are shut out entirely when training is off; search crawlers are unaffected.
 */
export function robotsTxt(privatePaths, sitemapUrl, { training = true } = {}) {
  const block = privatePaths.map((p) => `Disallow: ${p}`).join('\n');
  return [
    `# Search engines\nUser-agent: *\n${block}`,
    `# AI search and answer engines: welcome to read and cite our public pages\n${SEARCH_BOTS.map((b) => `User-agent: ${b}`).join('\n')}\nAllow: /\n${block}`,
    `# AI model training: ${training ? 'allowed on public pages' : 'not allowed'}\n${TRAINING_BOTS.map((b) => `User-agent: ${b}`).join('\n')}\n${training ? `Allow: /\n${block}` : 'Disallow: /'}`,
    `Sitemap: ${sitemapUrl}`,
  ].join('\n\n') + '\n';
}

/** The IndexNow key, made once. The site serves it at /<key>.txt so search engines know the notices are ours. */
export async function indexNowKey() {
  const s = await settings();
  if (/^[a-f0-9]{32}$/.test(s.indexnow_key || '')) return s.indexnow_key;
  const key = randomBytes(16).toString('hex'); await saveSettings({ indexnow_key: key }); return key;
}

const publicHost = () => { try { const u = new URL(cfg.appUrl); return u.protocol === 'https:' && !/^(localhost|127\.|\[::1\])/.test(u.hostname) ? u.host : null; } catch { return null; } };

/** Tells IndexNow (Bing, Yandex, Naver, Seznam, Yep) which pages exist or changed. Only for a public https site. */
export async function notify(urls) {
  const host = publicHost(); if (!host) return { ok: false, why: 'The site address is not a public https address yet. Set APP_URL.' };
  const list = [...new Set(urls)].filter((u) => { try { return new URL(u).host === host; } catch { return false; } }).slice(0, 10_000);
  if (!list.length) return { ok: false, why: 'No public pages to send.' };
  const key = await indexNowKey();
  let status = 0, why = '';
  try {
    const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList: list }), signal: AbortSignal.timeout(20_000) });
    status = r.status; why = { 200: 'Accepted', 202: 'Received; the key is being checked', 400: 'Rejected as malformed', 403: 'Key not found on the site yet', 422: 'Pages did not match the site', 429: 'Too many notices; try later' }[status] || `Answered ${status}`;
  } catch (e) { why = `Could not reach IndexNow (${e.message})`; }
  const result = { ok: status === 200 || status === 202, status, why, pages: list.length, at: new Date().toISOString() };
  await saveSettings({ indexnow_last: result }); return result;
}
