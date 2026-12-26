import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import * as cheerio from 'cheerio';
import { cfg } from './config.js';

const UA = 'NexgenAISearchBot/1.0';
const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
export function isPrivate(ip) {
  if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
  return !/^[23]/i.test(ip) || /^2002:/i.test(ip) || /^64:ff9b/i.test(ip); // only global unicast IPv6
}
// Checks the address actually connected to, so a public name can't point at the private network.
function lookup(host, opts, cb) {
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!cfg.allowPrivateFetch && list.some((a) => isPrivate(a.address))) return cb(new Error('address not allowed'));
    opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}
export function get(url, { hops = 4, maxBytes = 1_500_000, timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('only http and https'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!cfg.allowPrivateFetch && (net.isIP(host) ? isPrivate(host) : false)) return reject(new Error('address not allowed'));
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup, headers: { 'user-agent': UA, accept: 'text/html,text/plain;q=0.8', 'accept-encoding': 'identity' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!hops) return reject(new Error('too many redirects'));
        return get(new URL(res.headers.location, u).href, { hops: hops - 1, maxBytes, timeout }).then(resolve, reject);
      }
      let size = 0; const parts = [];
      res.on('data', (d) => { size += d.length; if (size > maxBytes) { req.destroy(); reject(new Error('page too large')); } else parts.push(d); });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', url: u.href, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('timed out')), timeout);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
  });
}

const robotsCache = new Map();
/** Follows robots.txt: longest matching rule wins, our own group before "*". */
export function robotsAllows(txt, path, ua = 'nexgenaisearchbot') {
  const groups = {}; let agents = []; let inRules = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') { if (inRules) { agents = []; inRules = false; } agents.push(m[2].toLowerCase()); }
    else if (k === 'allow' || k === 'disallow') { inRules = true; for (const a of agents) (groups[a] ||= []).push([k === 'allow', m[2]]); }
  }
  const mine = Object.keys(groups).find((a) => a !== '*' && ua.toLowerCase().includes(a));
  let best = [true, ''];
  for (const [ok, p] of groups[mine] || groups['*'] || []) {
    if (!p) continue;
    const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(path) && (p.length > best[1].length || (p.length === best[1].length && ok))) best = [ok, p];
  }
  return best[0];
}
export async function allowed(url) {
  const u = new URL(url);
  let hit = robotsCache.get(u.origin);
  if (!hit || hit.at < Date.now() - 3600_000) {
    let txt = '';
    try { const r = await get(`${u.origin}/robots.txt`, { maxBytes: 200_000 }); if (r.status === 200 && !/html/.test(r.type)) txt = r.text; else if (r.status >= 500) txt = 'User-agent: *\nDisallow: /'; }
    catch { txt = 'User-agent: *\nDisallow: /'; }
    if (robotsCache.size > 2000) robotsCache.clear();
    robotsCache.set(u.origin, hit = { at: Date.now(), txt });
  }
  return robotsAllows(hit.txt, u.pathname + u.search);
}

export function parse(html, base) {
  const $ = cheerio.load(html);
  const meta = (n) => ($(`meta[name="${n}"]`).attr('content') || $(`meta[property="og:${n}"]`).attr('content') || '').trim();
  const links = $('a[href]').map((_, a) => { try { return new URL($(a).attr('href'), base).href; } catch { return null; } }).get();
  const mailtos = $('a[href^="mailto:"]').map((_, a) => $(a).attr('href').slice(7).split('?')[0]).get();
  const noindex = /noindex/i.test($('meta[name="robots"]').attr('content') || '');
  const title = ($('title').first().text() || $('h1').first().text()).replace(/\s+/g, ' ').trim();
  const siteName = $('meta[property="og:site_name"]').attr('content')?.trim() || '';
  $('script,style,noscript,svg,template,iframe').remove();
  $('p,li,h1,h2,h3,h4,h5,td,div,br,section').append(' ');
  $('br').replaceWith('\n'); $('p,div,li,h1,h2,h3,h4,h5,h6,td,th,dd,dt,figcaption,section,article,span,strong,b,a').append('\n'); // keep blocks apart
  const lines = $('body').text().split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 4000);
  const body = $('body').text().replace(/\s+/g, ' ').trim();
  return { title: title.slice(0, 200), siteName: siteName.slice(0, 120), description: meta('description').slice(0, 400), body: body.slice(0, 60_000), lines, links, mailtos, noindex };
}
export async function readPage(url) {
  if (!await allowed(url)) throw new Error('blocked by the site\'s robots.txt');
  const r = await get(url);
  if (r.status !== 200) throw new Error(`status ${r.status}`);
  if (!/html/.test(r.type)) throw new Error('not a web page');
  return { url: r.url, ...parse(r.text, r.url) };
}
