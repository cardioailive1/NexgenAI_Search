// Studio: landing pages, ad copy and videos for Corverxis's own products.
// Everything is written from the product facts only. Without an AI key, plain templates are made from the same facts.
import { randomBytes } from 'node:crypto';
import { cfg, status } from './config.js';
import { q, one, spend } from './db.js';
import { askJson, UNTRUSTED, data } from './llm.js';

const s = (v, n = 400) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const block = (v, n = 1200) => String(v ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
/** Shortens to a limit at a word boundary, without an ellipsis: ad platforms count every character. */
export const fit = (v, n) => { const t = s(v, 1000); if (t.length <= n) return t; const cut = t.slice(0, n + 1).replace(/\s+\S*$/, ''); return (cut.length >= n * 0.6 ? cut : t.slice(0, n)).replace(/[\s,;:.-]+$/, ''); };
const usd = (c) => `$${(c / 100).toLocaleString('en-US', { maximumFractionDigits: c % 100 ? 2 : 0 })}`;
const priceLine = (p) => { const l = (p.plans || []).filter((x) => x.amount_cents).sort((a, b) => a.amount_cents - b.amount_cents)[0]; return l ? `From ${usd(l.amount_cents)}${l.interval === 'month' ? ' a month' : ''}` : ''; };
const facts = (p) => `${p.name}: ${p.tagline}. ${p.description}\nFeatures: ${(p.features || []).join('; ')}\nPlans: ${(p.plans || []).map((x) => `${x.name} ${x.amount_cents ? usd(x.amount_cents) : 'free'}${x.interval === 'month' ? ' a month' : ''}`).join(', ') || 'price on request'}\nIdeal customer: ${p.ideal_customer || ''}${NOT_YET[p.status] ? `\nStatus: ${NOT_YET[p.status]}` : ''}`;
/** How to talk about products that are not on sale yet. */
const NOT_YET = { soon: 'It is not available yet: hosting is coming soon and no price has been set.', research: 'It is in research and not released, so nobody can use or buy it yet.' };
const RULES = `If the product facts give a status saying it is not available, say so plainly and invite people to get updates; never offer a demo, a trial, a price or a purchase. Write like a helpful person: short, plain, specific, no hype, no exclamation marks. Use only the product facts given. Never invent customers, numbers, results, reviews, awards, discounts or deadlines. ${UNTRUSTED}`;

export const PAGE_SECTIONS = 6;
/** Words for the screen: a line that fits stays whole; a long one shows its first clause, and the narration says it all. */
export function onScreen(t) {
  t = String(t || '').trim(); if (t.length <= 66) return t;
  const head = t.split(/[:,;]| - /)[0].trim(); return head.length >= 8 && head.length <= 66 ? head : fit(t, 66);
}
export const KINDS = { page: 'Landing page', ad: 'Ad copy', video: 'Video' };
export const ASPECTS = ['16:9', '9:16', '1:1'];
/** Runway's preset voices offered for voice-overs (all of them work with the Eleven voice models). */
export const VOICES = ['Maya', 'James', 'Rachel', 'Noah', 'Ella', 'Benjamin', 'Katie', 'Tom', 'Claudia', 'Vincent', 'Leslie', 'Frank'];
/** Ad text limits, as the platforms set them. */
export const LIMITS = { google_headline: 30, google_description: 90, meta_primary: 125, meta_headline: 40, meta_description: 30, linkedin_intro: 150, linkedin_headline: 70 };

/** Keeps only well-formed content, within limits, whatever the AI or a person sent. */
export function clean(kind, d = {}) {
  if (kind === 'page') {
    const sections = (Array.isArray(d.sections) ? d.sections : []).map((x) => ({ heading: s(x?.heading, 80), body: block(x?.body, 700) })).filter((x) => x.heading || x.body).slice(0, PAGE_SECTIONS);
    const vid = Number(d.video_id);
    return { headline: s(d.headline, 90), subhead: s(d.subhead, 220), video_id: Number.isInteger(vid) && vid > 0 ? vid : null, sections, cta_label: s(d.cta_label, 30) || 'Ask for a demo' };
  }
  if (kind === 'ad') {
    const g = d.google || {}, m = d.meta || {}, l = d.linkedin || {};
    const list = (a, n, max) => [...new Set((Array.isArray(a) ? a : String(a || '').split('\n')).map((x) => fit(x, n)).filter(Boolean))].slice(0, max);
    return { google: { headlines: list(g.headlines, LIMITS.google_headline, 15), descriptions: list(g.descriptions, LIMITS.google_description, 4) },
      meta: { primary_text: fit(m.primary_text, LIMITS.meta_primary), headline: fit(m.headline, LIMITS.meta_headline), description: fit(m.description, LIMITS.meta_description) },
      linkedin: { intro: fit(l.intro, LIMITS.linkedin_intro), headline: fit(l.headline, LIMITS.linkedin_headline) } };
  }
  const scenes = (Array.isArray(d.scenes) ? d.scenes : []).map((x) => ({ seconds: Math.min(8, Math.max(2, Math.round(Number(x?.seconds) || 4))), on_screen: s(x?.on_screen, 70), narration: s(x?.narration, 240), visual: s(x?.visual, 240) }))
    .filter((x) => x.on_screen || x.narration).slice(0, 10);
  const vol = Number(d.music_volume);
  return { aspect: ASPECTS.includes(d.aspect) ? d.aspect : '16:9', scenes, voice: VOICES.includes(d.voice) ? d.voice : VOICES[0],
    music_id: Number.isInteger(Number(d.music_id)) && Number(d.music_id) > 0 ? Number(d.music_id) : null, music_volume: vol >= 0.05 && vol <= 1 ? Math.round(vol * 100) / 100 : 0.3, footage_prompt: s(d.footage_prompt, 900), footage_seconds: [4, 6, 8, 10].includes(Number(d.footage_seconds)) ? Number(d.footage_seconds) : 8 };
}

/** Made from the facts alone, when no AI key is set. Honest and plain. */
function template(kind, p, brief) {
  const feats = (p.features || []).slice(0, 4); const price = priceLine(p);
  if (kind === 'page') {
    const plans = (p.plans || []).filter((x) => x.amount_cents); const cap = (t) => String(t || '').replace(/^./, (c) => c.toUpperCase());
    const priceBody = plans.length ? `${plans.map((x) => `${x.name} is ${usd(x.amount_cents)}${x.interval === 'month' ? ' a month' : ''}`).join(' and ')}. Ask us for a quote for your team.` : 'Ask us for a price for your team.';
    const later = NOT_YET[p.status];
    const tail = [...(p.ideal_customer ? [{ heading: 'Who it is for', body: `${cap(p.ideal_customer)}.` }] : []), later ? { heading: 'Availability', body: `${later} Leave your details and we will tell you when that changes.` } : { heading: 'Price', body: priceBody }];
    // NexgenAI's agents, in the words of the NexgenAI site.
    if (p.slug === 'nexgen-ai') return { headline: `${p.name}: ${p.tagline}`, subhead: s(p.description, 220), cta_label: 'Try NexgenAI',
      sections: [{ heading: 'Research Agent: gathers and structures what matters', body: 'Breaks down your task and pulls out the facts, constraints and context from your prompt and attachments.' },
        { heading: 'Analysis Agent: finds patterns, risks and priorities', body: 'Weighs the findings and ranks what matters most.' },
        { heading: 'Action Agent: writes the deliverable you asked for', body: 'Turns the analysis into the finished output, such as a brief, plan, draft, checklist or review.' },
        { heading: 'Quality Agent: checks it before you see it', body: 'Reviews the result for gaps, errors and clarity, and flags anything you should verify.' }, ...tail] };
    return { headline: `${p.name}: ${p.tagline}`, subhead: s(p.description, 220), cta_label: later ? 'Get updates' : 'Ask for a demo',
      sections: [{ heading: 'What it does', body: s(p.description, 700) }, ...(feats.length ? [{ heading: 'What you get', body: (p.features || []).slice(0, 8).map((f) => `• ${f}`).join('\n') }] : []), ...tail] };
  }
  if (kind === 'ad') { const whole = (a, n) => a.filter((x) => x && x.length <= n); const sentences = String(p.description || '').split(/(?<=\.)\s+/);
    return { google: { headlines: whole([p.name, p.tagline, `${p.name} by Corverxis`, ...feats, price, 'Ask for a demo'], LIMITS.google_headline), descriptions: whole([`${p.tagline}. ${price || 'Ask for a price'}.`, p.tagline, ...sentences], LIMITS.google_description).slice(0, 3) },
    meta: { primary_text: whole([`${p.tagline}. ${feats.slice(0, 2).join('. ')}.`, `${p.tagline}.`], LIMITS.meta_primary)[0] || '', headline: p.name, description: whole([price, 'Ask for a demo'], LIMITS.meta_description)[0] }, linkedin: { intro: whole([`${p.tagline}. ${sentences[0] || ''}`.trim(), `${p.tagline}.`], LIMITS.linkedin_intro)[0] || '', headline: whole([`${p.name}: ${p.tagline}`, p.name], LIMITS.linkedin_headline)[0] } }; }
  if (p.slug === 'nexgen-ai') return { aspect: '16:9', footage_seconds: 8, footage_prompt: 'A small team in a bright, modern office hands a task to a laptop; on screen, four soft panels light up one after another as the work moves along. Calm daylight, slow push-in, no readable text, no logos.',
    // The agents' jobs, as the NexgenAI site describes them.
    scenes: [{ seconds: 4, on_screen: 'Meet NexgenAI', narration: `Meet ${p.name}: ${s(p.tagline, 120).replace(/^./, (c) => c.toLowerCase())}.`, visual: 'The four agents around the core' },
      { seconds: 3, on_screen: 'Multi-agent system', narration: 'The Research Agent gathers and structures what matters.', visual: 'Research Agent lights up' },
      { seconds: 3, on_screen: 'Multi-agent system', narration: 'The Analysis Agent finds patterns, risks and priorities.', visual: 'Analysis Agent lights up' },
      { seconds: 3, on_screen: 'Multi-agent system', narration: 'The Action Agent writes the deliverable you asked for.', visual: 'Action Agent lights up' },
      { seconds: 3, on_screen: 'Multi-agent system', narration: 'The Quality Agent checks it before you see it.', visual: 'Quality Agent lights up' },
      { seconds: 4, on_screen: 'Four AI agents. One finished result.', narration: 'Together, they give you a reviewed deliverable instead of a first draft.', visual: 'Work passes round all four agents' },
      { seconds: 4, on_screen: price || 'Try NexgenAI', narration: `${price ? `${price.replace('From', 'Plans start at')}. ` : ''}Try ${p.name} today.`, visual: 'Call to action' }] };
  return { aspect: '16:9', footage_seconds: 8, footage_prompt: `A calm, modern workplace where ${p.ideal_customer || 'a small team'} works with ${s(p.tagline, 120).toLowerCase()}. Soft daylight, slow camera movement, no text, no logos.`,
    scenes: [{ seconds: 3, on_screen: p.name, narration: `Meet ${p.name}.`, visual: 'Logo and product name' }, { seconds: 4, on_screen: onScreen(p.tagline), narration: `${p.tagline}.`, visual: 'Tagline' },
      ...(p.features || []).slice(0, 4).map((f) => ({ seconds: f.length > 60 ? 4 : 3, on_screen: onScreen(f), narration: s(f, 240).replace(/([^.])$/, '$1.'), visual: 'Feature' })), /* the short part on screen, the whole line spoken */ NOT_YET[p.status] ? { seconds: 4, on_screen: p.status === 'soon' ? 'Coming soon' : 'In research', narration: `${NOT_YET[p.status].replace(/^It/, p.name)} Follow along for updates.`, visual: 'Status' } : { seconds: 4, on_screen: price || 'Ask for a demo', narration: `${price ? `${price}. ` : ''}${brief ? '' : 'Ask us for a demo.'}`.trim() || 'Ask us for a demo.', visual: 'Call to action' }] };
}

const PROMPTS = {
  page: `Write a landing page. Return {"headline": "under 70 characters", "subhead": "one or two sentences", "sections": [{"heading": "...", "body": "two to four sentences"}] (3 to 4 sections: the problem it solves, what it does, who it is for, how to start), "cta_label": "2 to 4 words"}.`,
  ad: `Write ad copy. Return {"google": {"headlines": [8 to 12 headlines, each at most ${LIMITS.google_headline} characters], "descriptions": [3 or 4, each at most ${LIMITS.google_description} characters]}, "meta": {"primary_text": "at most ${LIMITS.meta_primary} characters", "headline": "at most ${LIMITS.meta_headline}", "description": "at most ${LIMITS.meta_description}"}, "linkedin": {"intro": "at most ${LIMITS.linkedin_intro}", "headline": "at most ${LIMITS.linkedin_headline}"}}. Count characters; stay under every limit.`,
  video: `Write a short marketing video, 20 to 45 seconds. Return {"aspect": "16:9" or "9:16" or "1:1", "scenes": [4 to 8 scenes: {"seconds": 2 to 6, "on_screen": "a few words shown on screen, under 60 characters", "narration": "what a narrator says, one sentence", "visual": "what the scene shows"}], "footage_prompt": "one paragraph describing an 8-second filmed shot for an AI video model: setting, people as generic roles, action, camera and light. No text, logos, brand names or real people."}. End with a call to action.`,
};

const slugify = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'page';

/** Makes one draft for a product: a landing page, ad copy or a video plan. */
export async function make({ kind, productId, brief = '', agentId = null }) {
  if (!KINDS[kind]) throw Object.assign(new Error('Choose a landing page, ad copy or a video.'), { expose: true, code: 400 });
  const p = await one('SELECT * FROM products WHERE id=$1', [productId]);
  if (!p) throw Object.assign(new Error('Choose a product.'), { expose: true, code: 400 });
  let d = null, by = 'template';
  if (status().ai) {
    d = await askJson({ maxTokens: 1600, system: `You write marketing for Corverxis Technologies. ${RULES}\n${PROMPTS[kind]}`,
      prompt: `${data('product', facts(p))}\n${data('brief', s(brief, 600) || 'none: choose the clearest angle for the ideal customer')}` }).catch(() => null);
    if (d) by = 'ai';
  }
  const content = clean(kind, d && typeof d === 'object' ? d : template(kind, p, brief));
  if (kind === 'page' && !content.sections.length) Object.assign(content, clean('page', template('page', p, brief)));
  if (kind === 'video' && !content.scenes.length) Object.assign(content, clean('video', template('video', p, brief)));
  const title = `${p.name}: ${{ page: 'landing page', ad: 'ad copy', video: 'video' }[kind]}${brief ? `, ${s(brief, 50)}` : ''}`.slice(0, 120);
  const slug = kind === 'page' ? `${slugify(p.slug)}-${randomBytes(3).toString('hex')}` : null;
  const c = await one('INSERT INTO creatives (kind,product_id,agent_id,title,brief,slug,data) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [kind, p.id, agentId, title, s(brief, 600), slug, JSON.stringify(content)]);
  return { ...c, made_by: by };
}

/** A published landing page with its product, for the public site. */
export const publicPage = (slug) => one(`SELECT c.slug, c.title, c.data, c.updated_at, p.slug product_slug, p.name product, p.tagline, p.plans
  FROM creatives c JOIN products p ON p.id=c.product_id WHERE c.kind='page' AND c.status='published' AND c.slug=$1`, [String(slug).slice(0, 80)]);

// ── AI footage through Runway ──────────────────────────────────────
const RUNWAY = 'https://api.dev.runwayml.com/v1';
const runwayHeaders = () => ({ Authorization: `Bearer ${cfg.runwayKey}`, 'X-Runway-Version': '2024-11-06', 'Content-Type': 'application/json' });
const RATIO = { '16:9': '1280:720', '9:16': '720:1280', '1:1': '1280:720' };
/** Price per second at 720p, from Runway's published rate, for the estimate shown before starting. */
export const FOOTAGE_USD_PER_SECOND = 0.10;

export async function startFootage(id) {
  if (!cfg.runwayKey) throw Object.assign(new Error('Add RUNWAY_API_KEY on Render to make AI footage.'), { expose: true, code: 400 });
  const c = await one("SELECT * FROM creatives WHERE id=$1 AND kind='video'", [id]);
  if (!c) throw Object.assign(new Error('Video not found.'), { expose: true, code: 404 });
  if (c.footage_status === 'running') return c;
  const prompt = s(c.data.footage_prompt, 900); if (prompt.length < 20) throw Object.assign(new Error('Write a footage description first: the setting, action, camera and light.'), { expose: true, code: 400 });
  if (!await spend('video', cfg.dailyVideoClips)) throw Object.assign(new Error(`Today's limit of ${cfg.dailyVideoClips} AI clips is reached. Change DAILY_VIDEO_CLIPS on Render to allow more.`), { expose: true, code: 429 });
  const r = await fetch(`${RUNWAY}/text_to_video`, { method: 'POST', headers: runwayHeaders(), signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model: cfg.runwayModel, promptText: prompt, ratio: RATIO[c.data.aspect] || '1280:720', duration: c.data.footage_seconds || 8 }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw Object.assign(new Error(`The video service refused the request: ${s(j.error || j.message || r.status, 200)}`), { expose: true, code: 502 });
  return one("UPDATE creatives SET footage_job=$2, footage_status='running', footage_error='', footage_checked_at=now(), updated_at=now() WHERE id=$1 RETURNING *", [id, String(j.id).slice(0, 100)]);
}

/** Checks running clips; downloads finished ones at once, because the service's links expire. */
export async function checkFootage({ id = null } = {}) {
  if (!cfg.runwayKey) return 0;
  const rows = await q(`SELECT id, footage_job FROM creatives WHERE footage_status='running' AND ($1::int IS NULL OR id=$1)
    AND (footage_checked_at IS NULL OR footage_checked_at < now()-interval '8 seconds') ORDER BY id LIMIT 5`, [id]);
  for (const c of rows) {
    await q('UPDATE creatives SET footage_checked_at=now() WHERE id=$1', [c.id]);
    let r, t;
    try { r = await fetch(`${RUNWAY}/tasks/${encodeURIComponent(c.footage_job)}`, { headers: runwayHeaders(), signal: AbortSignal.timeout(20_000) }); t = await r.json().catch(() => ({})); }
    catch (e) { console.warn('[studio] could not check a clip, trying again later:', e.message); continue; }
    try {
      if (t.status === 'SUCCEEDED') {
        const url = Array.isArray(t.output) ? t.output[0] : null; if (!url) throw new Error('the finished clip had no file');
        const v = await fetch(url, { signal: AbortSignal.timeout(120_000) }); if (!v.ok) throw new Error(`download failed (${v.status})`);
        const bytes = Buffer.from(await v.arrayBuffer()); if (bytes.length > 60_000_000) throw new Error('the clip is larger than 60 MB');
        await q('INSERT INTO creative_files (creative_id,mime,bytes) VALUES ($1,$2,$3) ON CONFLICT (creative_id) DO UPDATE SET mime=EXCLUDED.mime, bytes=EXCLUDED.bytes, created_at=now()', [c.id, v.headers.get('content-type')?.startsWith('video/') ? v.headers.get('content-type') : 'video/mp4', bytes]);
        await q("UPDATE creatives SET footage_status='done', updated_at=now() WHERE id=$1", [c.id]);
      } else if (['FAILED', 'CANCELLED'].includes(t.status) || r.status === 404) {
        await q("UPDATE creatives SET footage_status='failed', footage_error=$2, updated_at=now() WHERE id=$1", [c.id, s(t.failure || t.failureCode || t.status || 'not found', 300)]);
      }
    } catch (e) { await q("UPDATE creatives SET footage_status='failed', footage_error=$2, updated_at=now() WHERE id=$1", [c.id, s(e.message, 300)]); }
  }
  return rows.length;
}

// ── Voice-over through Runway's text-to-speech ─────────────────────
/** Price per 1,000 characters for Eleven v4 Turbo on Runway, for the estimate shown first. */
export const VOICE_USD_PER_1K = 0.03;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });

async function speak(text, voice, prev, next) {
  const r = await fetch(`${RUNWAY}/text_to_speech`, { method: 'POST', headers: runwayHeaders(), signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model: cfg.runwayVoiceModel, promptText: text, voice: { type: 'runway-preset', presetId: voice }, languageCode: 'en', ...(prev && { previousText: prev }), ...(next && { nextText: next }) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw fail(`The voice service refused the request: ${s(j.error || j.message || r.status, 200)}`, 502);
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    await sleep(cfg.allowPrivateFetch ? 5 : 1500);
    const t = await fetch(`${RUNWAY}/tasks/${encodeURIComponent(j.id)}`, { headers: runwayHeaders(), signal: AbortSignal.timeout(20_000) }).then((x) => x.json()).catch(() => ({}));
    if (t.status === 'SUCCEEDED') {
      const url = Array.isArray(t.output) ? t.output[0] : null; if (!url) throw fail('The voice service returned no audio.', 502);
      const a = await fetch(url, { signal: AbortSignal.timeout(60_000) }); if (!a.ok) throw fail(`Could not download the voice-over (${a.status}).`, 502);
      const bytes = Buffer.from(await a.arrayBuffer()); if (bytes.length > 10_000_000) throw fail('A voice-over line came back larger than 10 MB.', 502);
      const type = a.headers.get('content-type') || ''; return { bytes, mime: type.startsWith('audio/') ? type.split(';')[0] : audioType(bytes) || 'audio/mpeg' };
    }
    if (['FAILED', 'CANCELLED'].includes(t.status)) throw fail(`The voice-over failed: ${s(t.failure || t.failureCode || t.status, 200)}`, 502);
  }
  throw fail('The voice service took too long. Try again in a minute.', 504);
}

/** Makes a spoken line for every scene that has narration, in one voice, and keeps the audio. */
export async function makeVoice(id, voice) {
  if (!cfg.runwayKey) throw fail('Add RUNWAY_API_KEY on Render to make voice-overs.');
  const c = await one("SELECT * FROM creatives WHERE id=$1 AND kind='video'", [id]); if (!c) throw fail('Video not found.', 404);
  const v = VOICES.includes(voice) ? voice : c.data.voice || VOICES[0];
  const lines = (c.data.scenes || []).map((x, i) => ({ i, text: s(x.narration, 240) })).filter((x) => x.text);
  if (!lines.length) throw fail('Write narration for at least one scene first.');
  if (!await spend('voice', cfg.dailyVoiceovers)) throw fail(`Today's limit of ${cfg.dailyVoiceovers} voice-overs is reached. Change DAILY_VOICEOVERS on Render to allow more.`, 429);
  const made = await Promise.all(lines.map((x, k) => speak(x.text, v, lines[k - 1]?.text, lines[k + 1]?.text)));
  await q('DELETE FROM creative_voice WHERE creative_id=$1', [id]);
  for (const [k, x] of lines.entries()) await q('INSERT INTO creative_voice (creative_id,scene,narration,voice,mime,bytes) VALUES ($1,$2,$3,$4,$5,$6)', [id, x.i, x.text, v, made[k].mime, made[k].bytes]);
  await q("UPDATE creatives SET data = jsonb_set(data, '{voice}', to_jsonb($2::text)), updated_at=now() WHERE id=$1", [id, v]);
  return lines.length;
}

/** What kind of audio a file holds, from its first bytes; null if it is not audio we can play. */
export function audioType(b) {
  if (!b || b.length < 12) return null;
  const a = (i, t) => b.subarray(i, i + t.length).toString('latin1') === t;
  if (a(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (a(0, 'RIFF') && a(8, 'WAVE')) return 'audio/wav';
  if (a(0, 'OggS')) return 'audio/ogg';
  if (a(0, 'fLaC')) return 'audio/flac';
  if (a(4, 'ftyp')) return 'audio/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  return null;
}
export const MUSIC_MAX_BYTES = 20_000_000;

// ── Videos kept in Studio ──────────────────────────────────────────
export const MEDIA_MAX_BYTES = 80_000_000;
/** MP4, MOV or WebM, from the file's first bytes; null if it is not a video we can show. */
export function videoType(b) {
  if (!b || b.length < 12) return null;
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return b.subarray(8, 12).toString('latin1') === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  return null;
}
/** A video that a published landing page shows, for the public site. */
export const publicMedia = (id) => one(`SELECT m.mime, m.bytes FROM studio_media m WHERE m.id=$1 AND EXISTS (SELECT 1 FROM creatives c WHERE c.kind='page' AND c.status='published' AND (c.data->>'video_id')::int = m.id)`, [id]);

// ── Drafts for every product at once ───────────────────────────────
let allJob = null;
/** Starts drafting the given kinds for every active product that has none of that kind yet. Runs in the background. */
export function makeForAll(kinds = ['page', 'video'], only = null) {
  if (allJob?.running) return allJob;
  allJob = { running: true, made: 0, skipped: 0, failed: 0, kinds };
  (async () => {
    try {
      for (const p of await q('SELECT id FROM products WHERE active AND ($1::int[] IS NULL OR id = ANY($1)) ORDER BY sort, id', [only])) for (const kind of kinds) {
        if (await one('SELECT 1 FROM creatives WHERE product_id=$1 AND kind=$2', [p.id, kind])) { allJob.skipped++; continue; }
        try { await make({ kind, productId: p.id }); allJob.made++; } catch (e) { allJob.failed++; console.warn('[studio] draft failed:', e.message); }
      }
    } finally { allJob.running = false; allJob.done_at = new Date().toISOString(); }
  })();
  return allJob;
}
export const allStatus = () => allJob || { running: false };

/**
 * Gives every product a landing page and a video in Studio once: all of them on a new site, and each product added later
 * on the next start. A product that already has drafts is only marked, so drafts someone deleted are not made again.
 */
export async function draftNewProducts() {
  const todo = [];
  for (const p of await q("SELECT p.id, EXISTS (SELECT 1 FROM creatives c WHERE c.product_id=p.id) has FROM products p WHERE p.active AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = 'studio_drafted_p' || p.id)")) {
    await q("INSERT INTO settings VALUES ($1,'true') ON CONFLICT DO NOTHING", [`studio_drafted_p${p.id}`]); if (!p.has) todo.push(p.id);
  }
  return todo.length ? makeForAll(['page', 'video'], todo) : null;
}
