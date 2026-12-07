// Sound engine (plain Web Audio) and a look-ahead player.
export const INSTRUMENTS = {
  piano:   { label: 'Piano',          gm: 0 },
  strings: { label: 'Strings',        gm: 48 },
  pad:     { label: 'Soft pad',       gm: 89 },
  bass:    { label: 'Bass',           gm: 33 },
  flute:   { label: 'Flute',          gm: 73 },
  voices:  { label: 'Voices (aah)',   gm: 52 },
  marimba: { label: 'Marimba',        gm: 12 },
};
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

let ctx = null, master = null, reverb = null, partBus = {};
const SILENT_WAV = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
let silentEl = null;

export function getCtx() { return ctx; }
// Must be called inside a tap handler (iOS needs this).
export function unlockAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch (e) { /* ignore */ }
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = 0.8;
    master.connect(comp); comp.connect(ctx.destination);
    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(2.2);
    const wet = ctx.createGain(); wet.gain.value = 0.22;
    reverb.connect(wet); wet.connect(comp);
  }
  if (ctx.state !== 'running') ctx.resume();
  // play a silent buffer (old iOS unlock) and a silent media element (ring/silent switch)
  const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
  s.buffer = b; s.connect(ctx.destination); s.start(0);
  if (!navigator.audioSession && /iPhone|iPad|iPod/.test(navigator.userAgent) && !silentEl) {
    silentEl = document.createElement('audio');
    silentEl.src = SILENT_WAV; silentEl.loop = true; silentEl.setAttribute('playsinline', '');
    silentEl.play().catch(() => {});
  }
  return ctx;
}
function makeImpulse(sec) {
  const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  return buf;
}
export function bus(name, volume = 1) {
  if (!partBus[name]) {
    const g = ctx.createGain(); g.connect(master);
    const send = ctx.createGain(); send.gain.value = 0.6; g.connect(send); send.connect(reverb);
    partBus[name] = g;
  }
  partBus[name].gain.value = volume;
  return partBus[name];
}

const live = new Set();
function track(node, stopAt) { live.add(node); node.onended = () => live.delete(node); node.stop(stopAt); }

// Play one note. t = audio time (s), dur in seconds.
export function playNote(inst, midi, t, dur, vel = 0.8, dest = master) {
  if (!ctx) return;
  const f = mtof(midi);
  const out = ctx.createGain(); out.connect(dest);
  const g = out.gain;
  const end = t + dur;
  const osc = (type, freq, gain, detune = 0) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    const og = ctx.createGain(); og.gain.value = gain; o.connect(og); return { o, og };
  };
  let rel = 0.15, nodes = [], filter = null;
  const connectAll = (list, to) => list.forEach(x => { x.og.connect(to); nodes.push(x.o); });
  switch (inst) {
    case 'piano': {
      filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(9000, f * 8), t); filter.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), t + 1.5);
      filter.connect(out);
      connectAll([osc('triangle', f, 0.7), osc('sine', f * 2, 0.25, 3), osc('sine', f * 3, 0.08), osc('sine', f, 0.3, -4)], filter);
      const peak = vel * 0.45;
      g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + 0.006);
      g.setTargetAtTime(peak * 0.04, t + 0.01, 0.7);
      rel = 0.25; break;
    }
    case 'marimba': {
      connectAll([osc('sine', f, 0.8), osc('sine', f * 4, 0.12)], out);
      const peak = vel * 0.5;
      g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + 0.004);
      g.setTargetAtTime(0, t + 0.01, Math.min(0.3, 0.1 + 60 / f));
      rel = 0.05; break;
    }
    case 'strings': case 'pad': case 'voices': {
      filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
      filter.frequency.value = inst === 'pad' ? 1200 : 2400; filter.Q.value = 0.4;
      let target = filter;
      if (inst === 'voices') {
        const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 750; f1.Q.value = 4;
        const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1150; f2.Q.value = 5;
        const mix = ctx.createGain(); mix.gain.value = 2.2;
        f1.connect(mix); f2.connect(mix); mix.connect(out);
        filter.connect(f1); filter.connect(f2);
      } else filter.connect(out);
      const type = inst === 'pad' ? 'triangle' : 'sawtooth';
      const list = [osc(type, f, 0.35, -7), osc(type, f, 0.35, 7)];
      if (inst === 'pad') list.push(osc('sine', f / 2, 0.3));
      connectAll(list, target);
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5; lg.gain.value = 6; lfo.connect(lg); list.forEach(x => lg.connect(x.o.detune)); nodes.push(lfo);
      const peak = vel * (inst === 'voices' ? 0.3 : 0.22);
      const att = inst === 'pad' ? 0.35 : 0.18;
      g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + Math.min(att, dur * 0.6));
      rel = inst === 'pad' ? 0.6 : 0.35; break;
    }
    case 'bass': {
      filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 700; filter.connect(out);
      connectAll([osc('triangle', f, 0.8), osc('sine', f, 0.6), osc('square', f, 0.06)], filter);
      const peak = vel * 0.6;
      g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + 0.01);
      g.setTargetAtTime(peak * 0.55, t + 0.012, 0.12);
      rel = 0.08; break;
    }
    case 'flute': default: {
      const list = [osc('sine', f, 0.8), osc('triangle', f * 2, 0.06)];
      connectAll(list, out);
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + 0.4);
      lfo.connect(lg); list.forEach(x => lg.connect(x.o.frequency)); nodes.push(lfo);
      const peak = vel * 0.35;
      g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + 0.06);
      rel = 0.12;
    }
  }
  g.setTargetAtTime(0, Math.max(t + 0.02, end), rel / 3);
  nodes.forEach(n => { n.start(t); track(n, end + rel * 2); });
}

export function click(t, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1100; o.connect(g); g.connect(master);
  g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.start(t); o.stop(t + 0.08);
}
export function stopAll() {
  const now = ctx ? ctx.currentTime : 0;
  for (const n of live) { try { n.stop(now + 0.02); } catch (e) { /* already stopped */ } }
  live.clear();
  Object.values(partBus).forEach(b => { b.gain.cancelScheduledValues(now); const v = b.gain.value; b.gain.setValueAtTime(v, now); b.gain.linearRampToValueAtTime(0, now + 0.03); b.gain.setValueAtTime(v, now + 0.05); });
}

// Player: events [{t (beats), d (beats), p, part}], parts config {name: {on, inst, vol}}
export class Player {
  constructor() { this.playing = false; this.onTick = null; this.onEnd = null; }
  start(events, lengthBeats, tempo, parts, loop) {
    this.stop();
    this.events = events.slice().sort((a, b) => a.t - b.t);
    this.length = lengthBeats; this.tempo = tempo; this.parts = parts; this.loop = loop;
    this.t0 = ctx.currentTime + 0.12; this.beatOffset = 0; this.idx = 0; this.lap = 0;
    this.playing = true;
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
    const frame = () => { if (!this.playing) return; if (this.onTick) this.onTick(this.currentBeat()); this.raf = requestAnimationFrame(frame); };
    this.raf = requestAnimationFrame(frame);
  }
  spb() { return 60 / this.tempo; }
  timeOf(beat) { return this.t0 + (beat - this.beatOffset) * this.spb(); }
  currentBeat() { return Math.max(0, (ctx.currentTime - this.t0) / this.spb() + this.beatOffset - this.lap * this.length); }
  setTempo(tempo) {
    if (!this.playing) { this.tempo = tempo; return; }
    const b = (ctx.currentTime - this.t0) / this.spb() + this.beatOffset;
    this.tempo = tempo; this.beatOffset = b; this.t0 = ctx.currentTime;
  }
  schedule() {
    if (!this.playing) return;
    const horizon = ctx.currentTime + 0.25;
    for (;;) {
      if (this.idx >= this.events.length) {
        const endTime = this.timeOf((this.lap + 1) * this.length);
        if (this.loop && endTime < horizon + 0.5) { this.lap++; this.idx = 0; continue; }
        if (!this.loop && ctx.currentTime > endTime + 0.3) { this.stop(); if (this.onEnd) this.onEnd(); }
        return;
      }
      const e = this.events[this.idx];
      const at = this.timeOf(e.t + this.lap * this.length);
      if (at > horizon) return;
      this.idx++;
      const cfg = this.parts[e.part];
      if (!cfg || !cfg.on) continue;
      playNote(cfg.inst, e.p, Math.max(at, ctx.currentTime), e.d * this.spb() * (e.part === 'melody' ? 0.95 : 0.98), e.v || 0.8, bus(e.part, cfg.vol ?? 1));
    }
  }
  stop() {
    if (!this.playing) return;
    this.playing = false; clearInterval(this.timer); cancelAnimationFrame(this.raf);
    stopAll();
  }
}
