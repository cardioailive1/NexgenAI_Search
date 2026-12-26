// Animated videos made from a Studio video plan: each scene's words on the brand's navy, with captions,
// drawn on a canvas and recorded in the browser, with the voice-over and background music mixed in when there are any.
const SIZE = { '16:9': [1280, 720], '9:16': [720, 1280], '1:1': [1080, 1080] };
const NAVY = '#021830', CYAN = '#02D3FC', TEAL = '#068FAF', STEEL = '#598DA3', WHITE = '#FFFFFF', SOFT = '#B9D3E0';
const END = 3; // seconds for the closing card
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

/** Scene start times and the total length. */
export function timeline(scenes) {
  let t = 0; const at = scenes.map((s) => { const r = { ...s, start: t }; t += s.seconds; return r; });
  return { at, total: t + END };
}

function wrap(cx, text, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean); const lines = []; let line = '';
  for (const w of words) { const t = line ? `${line} ${w}` : w; if (cx.measureText(t).width > max && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line); return lines;
}

function hexagon(cx, x, y, r, stroke, width) {
  cx.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; cx[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a)); }
  cx.closePath(); cx.strokeStyle = stroke; cx.lineWidth = width; cx.stroke();
}
function logo(cx, x, y, r) {
  hexagon(cx, x, y, r, CYAN, r * 0.08); hexagon(cx, x, y, r * 0.62, TEAL, r * 0.05);
  for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; cx.beginPath(); cx.arc(x + r * Math.cos(a), y + r * Math.sin(a), r * 0.09, 0, Math.PI * 2); cx.fillStyle = CYAN; cx.fill(); }
  cx.beginPath(); cx.arc(x, y, r * 0.22, 0, Math.PI * 2); cx.fillStyle = CYAN; cx.fill(); cx.beginPath(); cx.arc(x, y, r * 0.12, 0, Math.PI * 2); cx.fillStyle = NAVY; cx.fill();
}

/**
 * The turning orb from the NexGen page's hero: a soft glow, two hexagons joined by spokes with cyan dots on the corners,
 * turning once a minute, a still inner hexagon and the cyan eye in the middle, floating gently up and down.
 * Drawn to the page's own 400-unit artwork, scaled to radius R.
 */
function orb(cx, x, y0, R, t) {
  const k = R / 200; const y = y0 - Math.sin(t * Math.PI * 2 / 7) * 12 * k; // the page floats 12 units every 7 seconds
  const g = cx.createRadialGradient(x, y, 0, x, y, 190 * k); g.addColorStop(0, 'rgba(2,211,252,.35)'); g.addColorStop(1, 'rgba(2,211,252,0)');
  cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, 190 * k, 0, Math.PI * 2); cx.fill();
  const pts = (r) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 3 * i - Math.PI / 2; return [r * Math.cos(a), r * Math.sin(a)]; });
  const poly = (p, stroke, w, fill) => { cx.beginPath(); p.forEach(([a, b], i) => cx[i ? 'lineTo' : 'moveTo'](a, b)); cx.closePath(); if (fill) { cx.fillStyle = fill; cx.fill(); } cx.strokeStyle = stroke; cx.lineWidth = w; cx.stroke(); };
  cx.save(); cx.translate(x, y); cx.lineJoin = 'round';
  cx.save(); cx.rotate(t * Math.PI * 2 / 60);
  const outer = pts(172 * k), inner = pts(108 * k);
  cx.shadowColor = 'rgba(2,211,252,.45)'; cx.shadowBlur = 30 * k; poly(outer, CYAN, 3.5 * k, 'rgba(2,211,252,.05)'); cx.shadowBlur = 0;
  poly(inner, TEAL, 2.5 * k, 'rgba(2,211,252,.06)');
  cx.globalAlpha = 0.8; cx.strokeStyle = STEEL; cx.lineWidth = 1.3 * k; cx.beginPath(); outer.forEach(([a, b], i) => { cx.moveTo(a, b); cx.lineTo(inner[i][0], inner[i][1]); }); cx.stroke(); cx.globalAlpha = 1;
  cx.fillStyle = CYAN; outer.forEach(([a, b]) => { cx.beginPath(); cx.arc(a, b, 7 * k, 0, Math.PI * 2); cx.fill(); });
  cx.restore();
  poly(pts(50 * k), STEEL, 2.5 * k);
  cx.shadowColor = 'rgba(2,211,252,.5)'; cx.shadowBlur = 24 * k; cx.fillStyle = CYAN; cx.beginPath(); cx.arc(0, 0, 34 * k, 0, Math.PI * 2); cx.fill(); cx.shadowBlur = 0;
  cx.fillStyle = NAVY; cx.beginPath(); cx.arc(0, 0, 14 * k, 0, Math.PI * 2); cx.fill();
  cx.restore();
}

/** Where the orb sits for each shape, and how much room that leaves the words. */
function layout(W, H) {
  if (W > H) return { ox: W * 0.79, oy: H * 0.47, R: H * 0.33, textW: W * 0.58, mid: 0.5 };
  if (H > W) return { ox: W * 0.5, oy: H * 0.25, R: W * 0.3, textW: W, mid: 0.62 };
  return { ox: W * 0.76, oy: H * 0.3, R: W * 0.19, textW: W, mid: 0.6 };
}

/** Draws the frame at time t (seconds). */
export function drawFrame(cx, plan, t) {
  const [W, H] = SIZE[plan.aspect] || SIZE['16:9']; const u = Math.min(W, H) / 100; const { at, total } = timeline(plan.scenes);
  cx.fillStyle = NAVY; cx.fillRect(0, 0, W, H);
  const L = layout(W, H); orb(cx, L.ox, L.oy, L.R, t);
  logo(cx, u * 9, u * 9, u * 4.2);
  cx.font = `800 ${u * 3.2}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE; cx.textBaseline = 'middle'; cx.fillText('CORVERXIS', u * 15, u * 8.4);
  cx.font = `500 ${u * 1.8}px Archivo, Verdana, sans-serif`; cx.fillStyle = STEEL; cx.fillText('NexGen', u * 15, u * 11.6);

  const end = t >= total - END; const s = end ? null : [...at].reverse().find((x) => t >= x.start) || at[0];
  const local = end ? t - (total - END) : t - s.start; const dur = end ? END : s.seconds;
  const alpha = Math.min(ease(local / 0.45), ease((dur - local) / 0.35)); const rise = (1 - ease(local / 0.6)) * u * 4;
  cx.save(); cx.globalAlpha = Math.max(0, alpha);
  const maxW = L.textW - u * 18; const left = u * 9;
  if (end) {
    cx.font = `850 ${u * 8}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE; const lines = wrap(cx, plan.product, maxW);
    lines.forEach((l, i) => cx.fillText(l, left, H * (L.mid - 0.08) + i * u * 9 + rise));
    cx.font = `700 ${u * 3.6}px Archivo, Verdana, sans-serif`; cx.fillStyle = CYAN; cx.fillText(plan.url, left, H * (L.mid - 0.08) + lines.length * u * 9 + u * 4 + rise);
  } else {
    const big = W > H ? 7 : 8.5; cx.font = `850 ${u * big}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE;
    const lines = wrap(cx, s.on_screen, maxW).slice(0, 4); const lh = u * big * 1.08; const top = H * L.mid - (lines.length * lh) / 2 + rise;
    lines.forEach((l, i) => cx.fillText(l, left, top + i * lh + lh / 2));
    cx.fillStyle = CYAN; cx.fillRect(left, top - u * 3.2, u * 8, u * 0.7);
  }
  cx.restore();
  // Captions: what the narrator says, so the video works with the sound off.
  const cap = end ? '' : s.narration;
  if (cap) {
    cx.font = `500 ${u * 2.6}px Archivo, Verdana, sans-serif`; const lines = wrap(cx, cap, W - u * 18).slice(0, 3); const lh = u * 3.6; const h = lines.length * lh + u * 3;
    cx.globalAlpha = Math.max(0, alpha) * 0.92; cx.fillStyle = '#01111F'; cx.fillRect(0, H - h - u * 3, W, h); cx.globalAlpha = Math.max(0, alpha);
    cx.fillStyle = SOFT; lines.forEach((l, i) => cx.fillText(l, left, H - h - u * 3 + u * 1.5 + lh / 2 + i * lh)); cx.globalAlpha = 1;
  }
  cx.fillStyle = 'rgba(255,255,255,0.12)'; cx.fillRect(0, H - u * 0.8, W, u * 0.8); cx.fillStyle = CYAN; cx.fillRect(0, H - u * 0.8, W * Math.min(1, t / total), u * 0.8);
}

/** Decodes audio bytes for the video. Returns null for anything that will not decode. */
let decoder;
export async function decode(buf) {
  try { decoder ||= new (window.AudioContext || window.webkitAudioContext)(); return await decoder.decodeAudioData(buf); } catch { return null; }
}

const VOICE_LEAD = 0.25; // seconds into a scene before its line starts
/**
 * Sets up a canvas for a plan; returns controls to play a preview or record a file.
 * sound: { voices: [AudioBuffer|null per scene], music: AudioBuffer|null, volume: 0..1 }. A scene grows to fit its spoken line.
 */
export function mount(canvas, plan0, sound = {}) {
  const voices = sound.voices || []; const music = sound.music || null; const vol = Math.min(1, Math.max(0, sound.volume ?? 0.3));
  const plan = { ...plan0, scenes: plan0.scenes.map((x, i) => ({ ...x, seconds: Math.max(x.seconds, voices[i] ? Math.ceil((voices[i].duration + VOICE_LEAD + 0.35) * 10) / 10 : 0) })) };
  const hasSound = !!(music || voices.some(Boolean));
  const [W, H] = SIZE[plan.aspect] || SIZE['16:9']; canvas.width = W; canvas.height = H; const cx = canvas.getContext('2d'); const { at, total } = timeline(plan.scenes);
  let raf = 0, ctx = null;
  const stop = () => { cancelAnimationFrame(raf); raf = 0; if (ctx) { ctx.close().catch(() => {}); ctx = null; } };
  /** Builds the sound for one run; returns the start time on the audio clock. */
  const sound0 = (dest) => {
    ctx = new (window.AudioContext || window.webkitAudioContext)(); const out = ctx.createGain(); out.connect(ctx.destination); if (dest) out.connect(dest(ctx));
    const t0 = ctx.currentTime + 0.15;
    if (music) {
      const src = ctx.createBufferSource(); src.buffer = music; src.loop = true; const g = ctx.createGain(); src.connect(g).connect(out);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.8);
      // Music dips under each spoken line so the words stay clear.
      at.forEach((x, i) => { const v = voices[i]; if (!v) return; const a = t0 + x.start + VOICE_LEAD, b = a + v.duration;
        g.gain.setValueAtTime(vol, Math.max(t0 + 0.8, a - 0.3)); g.gain.linearRampToValueAtTime(vol * 0.35, a); g.gain.setValueAtTime(vol * 0.35, b); g.gain.linearRampToValueAtTime(vol, b + 0.4); });
      g.gain.setValueAtTime(vol, t0 + total - 1.6); g.gain.linearRampToValueAtTime(0, t0 + total); src.start(t0); src.stop(t0 + total + 0.05);
    }
    at.forEach((x, i) => { const v = voices[i]; if (!v) return; const src = ctx.createBufferSource(); src.buffer = v; src.connect(out); src.start(t0 + x.start + VOICE_LEAD); });
    return t0;
  };
  const run = (onEnd, dest) => {
    stop(); let clock;
    if (hasSound) { const t0 = sound0(dest); const c = ctx; clock = () => c.currentTime - t0; } else { const t0 = performance.now(); clock = () => (performance.now() - t0) / 1000; }
    const tick = () => { const t = Math.max(0, clock()); drawFrame(cx, plan, Math.min(t, total)); if (t < total) raf = requestAnimationFrame(tick); else { const c = ctx; raf = 0; ctx = null; drawFrame(cx, plan, Math.min(1.2, total)); onEnd?.(); setTimeout(() => c?.close().catch(() => {}), 400); } };
    tick();
  };
  drawFrame(cx, plan, Math.min(1.2, total));
  return {
    total, hasSound, stop, play: (onEnd) => run(onEnd),
    /** Records the whole video in real time. Resolves to { url, type, ext }. MP4 where the browser can, otherwise WebM. */
    record: () => new Promise((resolve, reject) => {
      if (!canvas.captureStream || !window.MediaRecorder) return reject(new Error('This browser cannot record video. Try Chrome, Edge or Safari.'));
      const types = hasSound ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
      const type = types.find((t) => MediaRecorder.isTypeSupported(t));
      if (!type) return reject(new Error('This browser cannot record video. Try Chrome, Edge or Safari.'));
      const stream = canvas.captureStream(30); let rec; const parts = [];
      const start = (audioDest) => {
        rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000, ...(hasSound && { audioBitsPerSecond: 160_000 }) });
        rec.ondataavailable = (e) => e.data.size && parts.push(e.data); rec.onerror = (e) => reject(e.error || new Error('Recording failed.'));
        rec.onstop = () => { const blob = new Blob(parts, { type: type.split(';')[0] }); resolve({ url: URL.createObjectURL(blob), type: blob.type, ext: blob.type.includes('mp4') ? 'mp4' : 'webm' }); };
        rec.start(250);
      };
      if (!hasSound) { start(); return run(() => setTimeout(() => rec.stop(), 150)); }
      // The audio track joins the canvas stream before recording starts, so the file has both from the first frame.
      run(() => setTimeout(() => rec.stop(), 150), (c) => { const d = c.createMediaStreamDestination(); d.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); start(); return d; });
    }),
  };
}
