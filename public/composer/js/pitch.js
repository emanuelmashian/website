// Hum / sing to notes: microphone capture, autocorrelation pitch detection, quantizing.
import { snapToScale } from './music.js';

export function detectPitch(buf, sampleRate) {
  const SIZE = buf.length;
  let rms = 0;
  for (let i = 0; i < SIZE; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / SIZE);
  if (rms < 0.012) return { f: null, rms };
  // trim to the part above a small threshold
  let r1 = 0, r2 = SIZE - 1;
  const thres = 0.2;
  for (let i = 0; i < SIZE / 2; i++) if (Math.abs(buf[i]) < thres) { r1 = i; break; }
  for (let i = 1; i < SIZE / 2; i++) if (Math.abs(buf[SIZE - i]) < thres) { r2 = SIZE - i; break; }
  const b = buf.slice(r1, r2), n = b.length;
  const minLag = Math.floor(sampleRate / 1000), maxLag = Math.min(n - 1, Math.floor(sampleRate / 70));
  const c = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) { let s = 0; for (let i = 0; i < n - lag; i++) s += b[i] * b[i + lag]; c[lag] = s; }
  let d = minLag; while (d < maxLag && c[d] > c[d + 1]) d++;
  let maxv = -1, maxp = -1;
  for (let i = d; i <= maxLag; i++) if (c[i] > maxv) { maxv = c[i]; maxp = i; }
  if (maxp <= 0 || maxv < c[0] * 0.35) return { f: null, rms };
  // prefer the first strong peak (avoid octave errors)
  for (let i = d; i < maxp; i++) {
    if (c[i] > c[i - 1] && c[i] >= c[i + 1] && c[i] > maxv * 0.88) { maxp = i; maxv = c[i]; break; }
  }
  let T0 = maxp;
  if (T0 > 0 && T0 < maxLag) {
    const x1 = c[T0 - 1], x2 = c[T0], x3 = c[T0 + 1];
    const a = (x1 + x3 - 2 * x2) / 2, bb = (x3 - x1) / 2;
    if (a) T0 = T0 - bb / (2 * a);
  }
  return { f: sampleRate / T0, rms };
}

export class HumRecorder {
  constructor(ctx) { this.ctx = ctx; this.frames = []; }
  async open() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch (e) { /* ignore */ }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 2048;
    this.src.connect(this.an);
    this.buf = new Float32Array(this.an.fftSize);
  }
  start(onFrame) {
    this.frames = []; this.t0 = this.ctx.currentTime;
    this.timer = setInterval(() => {
      this.an.getFloatTimeDomainData(this.buf);
      const r = detectPitch(this.buf, this.ctx.sampleRate);
      const fr = { t: this.ctx.currentTime - this.t0, f: r.f, rms: r.rms };
      this.frames.push(fr);
      if (onFrame) onFrame(fr);
    }, 30);
  }
  stop() {
    clearInterval(this.timer);
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    if (this.src) this.src.disconnect();
    this.stream = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
    return this.frames;
  }
}

const ALLOWED = [0.5, 1, 1.5, 2, 3, 4];
const nearestDur = d => ALLOWED.reduce((b, x) => Math.abs(x - d) < Math.abs(b - d) ? x : b, ALLOWED[0]);

// frames -> melody [{p, d}] in key ki at tempo
export function framesToMelody(frames, ki, tempo, opts = {}) {
  const snap = opts.snap !== false;
  const voiced = frames.map(f => f.f && f.f > 60 && f.f < 1100 ? 69 + 12 * Math.log2(f.f / 440) : null);
  // median filter (5)
  const med = voiced.map((v, i) => {
    if (v == null) return null;
    const w = voiced.slice(Math.max(0, i - 2), i + 3).filter(x => x != null).sort((a, b) => a - b);
    return w[Math.floor(w.length / 2)];
  });
  const vals = med.filter(v => v != null);
  if (vals.length < 4) return [];
  // global tuning: most people hum a little sharp or flat
  let sx = 0, sy = 0;
  vals.forEach(v => { const a = (v - Math.round(v)) * 2 * Math.PI; sx += Math.cos(a); sy += Math.sin(a); });
  const offset = Math.atan2(sy, sx) / (2 * Math.PI);
  const q = med.map(v => v == null ? null : (snap ? snapToScale(v - offset, ki) : Math.round(v - offset)));
  // run-length segments
  const dt = frames.length > 1 ? (frames[frames.length - 1].t - frames[0].t) / (frames.length - 1) : 0.03;
  let segs = [];
  q.forEach((p, i) => {
    const last = segs[segs.length - 1];
    if (last && last.p === p) last.n++;
    else segs.push({ p, n: 1, start: i });
  });
  // remove short blips (< ~90 ms) by merging into the previous segment
  const minN = Math.max(2, Math.round(0.09 / dt));
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    for (const s of segs) {
      const last = out[out.length - 1];
      if (s.n < minN && last) { last.n += s.n; continue; }
      if (last && last.p === s.p) { last.n += s.n; continue; }
      out.push({ ...s });
    }
    if (out.length && out[0].n < minN && out[1]) { out[1].n += out[0].n; out[1].start = out[0].start; out.shift(); }
    segs = out;
  }
  // drop leading/trailing silence
  while (segs.length && segs[0].p == null) segs.shift();
  while (segs.length && segs[segs.length - 1].p == null) segs.pop();
  if (!segs.length) return [];
  // octave: move into a comfortable written range
  const ps = segs.filter(s => s.p != null).map(s => s.p).sort((a, b) => a - b);
  const median = ps[Math.floor(ps.length / 2)];
  let shift = 0; while (median + shift < 60) shift += 12; while (median + shift >= 74) shift -= 12;
  // quantize onsets to half beats
  const beat = 60 / tempo;
  let t = 0;
  const raw = segs.map(s => { const o = { p: s.p == null ? null : s.p + shift, start: t }; t += s.n * dt; o.end = t; return o; });
  const qStart = raw.map(r => Math.round(r.start / beat * 2) / 2);
  const mel = [];
  raw.forEach((r, i) => {
    const next = i + 1 < raw.length ? qStart[i + 1] : Math.round(r.end / beat * 2) / 2;
    let d = next - qStart[i];
    if (d <= 0) return; // swallowed by quantizing
    if (r.p == null && d < 0.5) { if (mel.length) mel[mel.length - 1].d += d; return; }
    const last = mel[mel.length - 1];
    if (last && last.p === r.p && r.p != null) { last.d += d; return; }
    mel.push({ p: r.p, d });
  });
  // tidy durations: long notes split, last note at least 1 beat
  const out = [];
  mel.forEach((n, i) => {
    let d = i === mel.length - 1 ? Math.max(1, nearestDur(n.d)) : n.d;
    while (d > 4) { out.push({ p: n.p, d: 4 }); d -= 4; }
    out.push({ p: n.p, d });
  });
  return out.filter(n => n.d > 0);
}
