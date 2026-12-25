// Finds the people who decide on a purchase (for example CEO, CFO, directors, administrators)
// on a company's own website, and matches their titles against the roles you target.
// Only people the company lists publicly with a title are used; an email is used only when the
// company publishes it on its own site. Addresses are never guessed.

export const DEFAULT_ROLES = ['CEO', 'CFO', 'Director', 'Administrator'];

const ALIASES = {
  ceo: 'ceo|chief executive(?: officer)?|managing director|president|founder|co-founder|owner|executive director|managing partner',
  cfo: 'cfo|chief financial officer|finance director|director of finance|head of finance|financial controller|controller|treasurer',
  coo: 'coo|chief operating officer|director of operations|operations director|head of operations',
  cto: 'cto|chief technology officer|chief information officer|cio|it director|director of it|head of it|head of technology',
  cmo: 'cmo|chief marketing officer|marketing director|director of marketing|head of marketing',
  director: '[a-z& ]{0,30}director(?: of [a-z& ]{2,30})?',
  administrator: '[a-z ]{0,30}administrator',
  owner: 'owner|founder|co-founder|proprietor',
  partner: '[a-z ]{0,20}partner',
  principal: 'principal|head teacher|headteacher|head of school',
  dean: 'dean',
  manager: '[a-z ]{0,30}manager',
  vp: 'vp|vice president(?: of [a-z ]{2,30})?',
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One pattern per role, in your order of priority. */
export const rolePatterns = (roles) => (roles?.length ? roles : DEFAULT_ROLES).map((r) => {
  const k = String(r).trim().toLowerCase(); return { role: String(r).trim(), re: new RegExp(`\\b(?:${ALIASES[k] || esc(k)})\\b`, 'i') };
});
/** Index of the first targeted role the title matches, or -1. */
export const roleOf = (title, pats) => { const i = pats.findIndex((p) => p.re.test(title || '')); return i; };

// Titles worth reading off a page; whether they count is decided by your roles.
const TITLE = String.raw`((?:(?:[A-Z][a-z]+|&)\s){0,3}(?:Officer|Director|Administrator|President|Founder|Co-Founder|Owner|Partner|Manager|Principal|Dean|Superintendent|Controller|Treasurer|Proprietor|CEO|CFO|COO|CTO|CIO|CMO|VP|Vice President|Head of [A-Z][a-z]+)(?:\s(?:of|for)\s[A-Z][a-z]+(?:\s(?:and|&)\s[A-Z][a-z]+)?)?)`;
const NAME = String.raw`([A-Z][a-zA-Z'’-]+(?:\s[A-Z]\.)?(?:\s[A-Z][a-zA-Z'’-]+){1,3})`;
const PAIR = new RegExp(`${NAME}\\s*[,–—|:-]?\\s*${TITLE}`, 'g');
const STOP = new Set('our the meet team board leadership management about us staff people executive executives chief medical managing senior practice office finance financial head vice deputy associate assistant regional general clinical nursing hospital school program operations director officer administrator president founder owner partner manager and of for contact home welcome directors staff our'.split(' '));

const NAME_LINE = new RegExp(`^(?:(?:Dr|Mr|Mrs|Ms|Prof)\\.?\\s)?${NAME}$`);
const TITLE_LINE = new RegExp(`^${TITLE}(?:\\s?[,&/]\\s?.{0,40})?$`);
const tidy = (rawName, rawTitle) => {
  const words = rawName.split(/\s+/); let title = rawTitle.trim();
  while (words.length && STOP.has(words[0].toLowerCase())) words.shift();
  while (words.length && STOP.has(words.at(-1).toLowerCase().replace(/\.$/, ''))) title = `${words.pop()} ${title}`;
  if (words.length < 2 || words.some((w) => w.length > 20)) return null;
  return { name: words.join(' '), title: title.replace(/\s+$/, '').slice(0, 80) };
};

/**
 * People with a name and a title. Given the page's blocks (lines), a name on its own line followed by
 * a title on the next is read as one person, and "Name, Title" within one block too. Plain text works as one block.
 */
export function peopleIn(input) {
  const lines = Array.isArray(input) ? input : [String(input || '')];
  const out = []; const seen = new Set(); const push = (p) => { if (p && !seen.has(p.name)) { seen.add(p.name); out.push(p); } };
  for (let i = 0; i < lines.length; i++) {
    const n = lines[i].match(NAME_LINE), t = lines[i + 1]?.match(TITLE_LINE);
    if (n && t) { push(tidy(n[1], lines[i + 1])); i++; continue; }
    for (const m of lines[i].matchAll(PAIR)) push(tidy(m[1], m[2]));
  }
  return out.slice(0, 40);
}

/** The email the company publishes for this person, if any. Never a guess. */
export function emailFor(person, emails, domain) {
  const parts = person.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s'’-]+/).filter((p) => p.length >= 3 && !/^[a-z]\.$/.test(p));
  const scored = [...new Set(emails.map((e) => e.toLowerCase().replace(/\.$/, '')))].filter((e) => e.split('@')[1]?.endsWith(domain))
    .map((e) => ({ e, n: parts.filter((p) => e.split('@')[0].includes(p)).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  return scored[0]?.e || null;
}

/** Links on the company's own site that are likely to list its leadership. */
export function teamLinks(page, domainOf, domain) {
  const rank = (u) => { const p = new URL(u).pathname.toLowerCase(); return /leadership|our-team|team|management|executive|board|administration/.test(p) ? 2 : /people|staff|who-we-are|about/.test(p) ? 1 : 0; };
  return [...new Set(page.links.filter((l) => { try { return domainOf(l) === domain && rank(l) > 0; } catch { return false; } }))].sort((a, b) => rank(b) - rank(a)).slice(0, 2);
}

/** Picks the best buyer by your roles' order; the rest are kept as notes. */
export function chooseBuyer(people, pats) {
  const ranked = people.map((p, i) => ({ ...p, i, r: roleOf(p.title, pats) })).filter((p) => p.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i);
  return { buyer: ranked[0] || null, others: ranked.slice(1, 6) };
}
