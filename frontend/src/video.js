// Animated videos made from a Studio video plan: each scene's words on the brand's navy, with captions,
// drawn on a canvas and recorded in the browser. No server or extra service is needed.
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

/** Draws the frame at time t (seconds). */
export function drawFrame(cx, plan, t) {
  const [W, H] = SIZE[plan.aspect] || SIZE['16:9']; const u = Math.min(W, H) / 100; const { at, total } = timeline(plan.scenes);
  cx.fillStyle = NAVY; cx.fillRect(0, 0, W, H);
  // A large faint hexagon behind everything, turning slowly.
  cx.save(); cx.translate(W * 0.82, H * 0.5); cx.rotate(t * 0.05); cx.globalAlpha = 0.16; hexagon(cx, 0, 0, Math.max(W, H) * 0.42, CYAN, u * 0.5); hexagon(cx, 0, 0, Math.max(W, H) * 0.28, TEAL, u * 0.4); cx.restore();
  logo(cx, u * 9, u * 9, u * 4.2);
  cx.font = `800 ${u * 3.2}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE; cx.textBaseline = 'middle'; cx.fillText('CORVERXIS', u * 15, u * 8.4);
  cx.font = `500 ${u * 1.8}px Archivo, Verdana, sans-serif`; cx.fillStyle = STEEL; cx.fillText('NexGen', u * 15, u * 11.6);

  const end = t >= total - END; const s = end ? null : [...at].reverse().find((x) => t >= x.start) || at[0];
  const local = end ? t - (total - END) : t - s.start; const dur = end ? END : s.seconds;
  const alpha = Math.min(ease(local / 0.45), ease((dur - local) / 0.35)); const rise = (1 - ease(local / 0.6)) * u * 4;
  cx.save(); cx.globalAlpha = Math.max(0, alpha);
  const maxW = W - u * 18; const left = u * 9;
  if (end) {
    cx.font = `850 ${u * 8}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE; const lines = wrap(cx, plan.product, maxW);
    lines.forEach((l, i) => cx.fillText(l, left, H * 0.42 + i * u * 9 + rise));
    cx.font = `700 ${u * 3.6}px Archivo, Verdana, sans-serif`; cx.fillStyle = CYAN; cx.fillText(plan.url, left, H * 0.42 + lines.length * u * 9 + u * 4 + rise);
  } else {
    const big = W > H ? 7 : 8.5; cx.font = `850 ${u * big}px Archivo, Verdana, sans-serif`; cx.fillStyle = WHITE;
    const lines = wrap(cx, s.on_screen, maxW).slice(0, 4); const lh = u * big * 1.08; const top = H * 0.5 - (lines.length * lh) / 2 + rise;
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

/** Sets up a canvas for a plan; returns controls to play a preview or record a file. */
export function mount(canvas, plan) {
  const [W, H] = SIZE[plan.aspect] || SIZE['16:9']; canvas.width = W; canvas.height = H; const cx = canvas.getContext('2d'); const { total } = timeline(plan.scenes);
  let raf = 0; const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const run = (onEnd) => { stop(); const t0 = performance.now(); const tick = () => { const t = (performance.now() - t0) / 1000; drawFrame(cx, plan, Math.min(t, total)); if (t < total) raf = requestAnimationFrame(tick); else { raf = 0; drawFrame(cx, plan, Math.min(1.2, total)); onEnd?.(); } }; tick(); };
  drawFrame(cx, plan, Math.min(1.2, total));
  return {
    total, stop, play: (onEnd) => run(onEnd),
    /** Records the whole video in real time. Resolves to { url, type, ext }. MP4 where the browser can, otherwise WebM. */
    record: () => new Promise((resolve, reject) => {
      if (!canvas.captureStream || !window.MediaRecorder) return reject(new Error('This browser cannot record video. Try Chrome, Edge or Safari.'));
      const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      if (!type) return reject(new Error('This browser cannot record video. Try Chrome, Edge or Safari.'));
      const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6_000_000 }); const parts = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data); rec.onerror = (e) => reject(e.error || new Error('Recording failed.'));
      rec.onstop = () => { const blob = new Blob(parts, { type: type.split(';')[0] }); resolve({ url: URL.createObjectURL(blob), type: blob.type, ext: blob.type.includes('mp4') ? 'mp4' : 'webm' }); };
      rec.start(250); run(() => setTimeout(() => rec.stop(), 150));
    }),
  };
}
