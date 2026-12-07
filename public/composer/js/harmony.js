// Chord choice (Viterbi over diatonic triads) and harmony part building.
import { keyInfo, triadOnDegree, chordPcs, degreeToMidi, midiToDegree, romanFor, chordName, sameChord } from './music.js';
import { beatsPerBar } from './abc.js';

export const totalBeats = song => song.melody.reduce((a, n) => a + n.d, 0);
export function songLengthBeats(song) {
  const bpb = beatsPerBar(song.meter);
  return Math.max(bpb, Math.ceil(totalBeats(song) / bpb - 1e-6) * bpb);
}
function melodyTimeline(song) {
  let t = 0; return song.melody.map((n, i) => { const o = { ...n, t, i }; t += n.d; return o; });
}

function localScore(chord, notes, slotStart, slotLen, bpb) {
  const pcs = chordPcs(chord);
  let s = 0, w = 0;
  for (const n of notes) {
    if (n.p == null) continue;
    const a = Math.max(n.t, slotStart), b = Math.min(n.t + n.d, slotStart + slotLen);
    if (b <= a) continue;
    let wt = b - a;
    if (Math.abs(n.t - slotStart) < 1e-6) wt *= 2;            // note starts with the chord
    else if (Math.abs((n.t % bpb) - Math.round(n.t % bpb)) < 1e-6 && n.t >= slotStart) wt *= 1.3; // on a beat
    s += wt * (pcs.includes(((n.p % 12) + 12) % 12) ? 1 : -0.7);
    w += wt;
  }
  return w ? s / w : 0;
}
function qualityScore(c) { return c.q === 'dim' ? -0.7 : c.q === 'aug' ? -0.9 : c.q === 'sus4' ? -0.5 : c.q === 'b5' ? -0.8 : 0; }
function transScore(a, b) {
  const iv = (b - a + 7) % 7;
  return [ -0.1, 0.1, 0.0, 0.35, 0.15, 0.12, 0.05 ][iv] + (a === 4 && b === 3 ? -0.25 : 0);
}

export function candidateChords(ki) {
  const list = [];
  for (let k = 0; k < 7; k++) list.push({ ...triadOnDegree(k, ki), deg: k });
  return list;
}

// Returns array of chords per slot. Locked chords in song.chords are kept.
export function harmonize(song) {
  const ki = keyInfo(song.tonic, song.mode);
  const bpb = beatsPerBar(song.meter);
  const E = song.chordEvery || bpb;
  const n = Math.max(1, Math.ceil(totalBeats(song) / E - 1e-6));
  const notes = melodyTimeline(song);
  const cands = candidateChords(ki);
  const prevChords = song.chords || [];
  const minorish = ['minor', 'harmonic', 'dorian'].includes(song.mode);
  const slotCands = [];
  for (let s = 0; s < n; s++) {
    const locked = prevChords[s] && prevChords[s].locked ? prevChords[s] : null;
    const list = locked ? [{ root: locked.root, q: locked.q, deg: degOf(locked, ki), locked: true }] : cands;
    slotCands.push(list.map(c => {
      let sc = 2.0 * localScore(c, notes, s * E, E, bpb) + qualityScore(c);
      if (c.deg === 0) sc += 0.12; if (c.deg === 3 || c.deg === 4) sc += 0.06;
      if (s === 0 && c.deg === 0) sc += 0.6;
      if (s === n - 1) sc += c.deg === 0 ? 1.4 : -0.6;
      if (s === n - 2 && n > 2) {
        if (c.deg === 4) sc += 0.45;
        if (c.deg === 6 && !['major', 'harmonic', 'chahargah'].includes(song.mode)) sc += 0.35;
        if (c.deg === 1 && (song.mode === 'shur' || song.mode === 'chahargah')) sc += 0.4;
        if (c.deg === 3) sc += 0.15;
      }
      if (minorish && c.deg === 4 && c.q === 'min' && s === n - 2) sc -= 0.1;
      return { c, sc };
    }));
  }
  // Viterbi
  const dp = slotCands.map(l => l.map(() => ({ v: -1e9, from: -1 })));
  slotCands[0].forEach((x, j) => { dp[0][j].v = x.sc; });
  for (let s = 1; s < n; s++) {
    slotCands[s].forEach((x, j) => {
      slotCands[s - 1].forEach((y, k) => {
        const v = dp[s - 1][k].v + x.sc + (y.c.deg >= 0 && x.c.deg >= 0 ? 0.6 * transScore(y.c.deg, x.c.deg) : 0);
        if (v > dp[s][j].v) dp[s][j] = { v, from: k };
      });
    });
  }
  let j = dp[n - 1].reduce((bi, x, k, arr) => x.v > arr[bi].v ? k : bi, 0);
  const out = new Array(n);
  for (let s = n - 1; s >= 0; s--) {
    const c = slotCands[s][j].c;
    out[s] = { root: c.root, q: c.q, locked: !!c.locked };
    j = dp[s][j].from;
  }
  return out;
}
function degOf(c, ki) { return ki.steps.indexOf((c.root - ki.tonic + 12) % 12); }

// Suggested alternatives for one slot, best first.
export function suggestions(song, slot) {
  const ki = keyInfo(song.tonic, song.mode);
  const bpb = beatsPerBar(song.meter);
  const E = song.chordEvery || bpb;
  const notes = melodyTimeline(song);
  const cur = song.chords[slot];
  const prev = song.chords[slot - 1], next = song.chords[slot + 1];
  const list = candidateChords(ki).map(c => {
    let sc = 2.0 * localScore(c, notes, slot * E, E, bpb) + qualityScore(c);
    const pd = prev ? degOf(prev, ki) : -1, nd = next ? degOf(next, ki) : -1;
    if (pd >= 0) sc += transScore(pd, c.deg); if (nd >= 0) sc += transScore(c.deg, nd);
    return { chord: { root: c.root, q: c.q }, sc };
  });
  // dominant seventh on V as an extra colour
  const V = triadOnDegree(4, ki);
  if (V.q === 'maj') list.push({ chord: { root: V.root, q: '7' }, sc: list[4].sc - 0.05 });
  // borrowed major V in minor modes
  if (V.q === 'min') list.push({ chord: { root: V.root, q: 'maj' }, sc: list[4].sc - 0.1 });
  list.sort((a, b) => b.sc - a.sc);
  return list.filter(x => !sameChord(x.chord, cur)).slice(0, 5).map(x => ({ ...x.chord, name: chordName(x.chord, ki), roman: romanFor(x.chord, ki) }));
}

// ---------- Parts ----------
function chordAt(song, t) {
  const E = song.chordEvery || beatsPerBar(song.meter);
  return song.chords ? song.chords[Math.min(song.chords.length - 1, Math.floor(t / E + 1e-6))] : null;
}
function closestVoicing(pcs, prev, lo, hi) {
  // all closed/open voicings of 3 notes within [lo, hi]
  const opts = [];
  const tri = pcs.slice(0, 3), extra = pcs[3];
  for (let inv = 0; inv < 3; inv++) {
    const order = [tri[inv], tri[(inv + 1) % 3], tri[(inv + 2) % 3]];
    for (let bass = lo; bass < lo + 12; bass++) {
      if (bass % 12 !== order[0]) continue;
      const v = [bass]; let ok = true;
      for (let k = 1; k < 3; k++) { let m = v[k - 1] + 1; while (m % 12 !== order[k]) m++; v.push(m); }
      if (extra != null) { let m = v[2] + 1; while (m % 12 !== extra) m++; v.push(m); }
      if (v[v.length - 1] > hi) ok = false;
      if (ok) opts.push(v);
    }
  }
  if (!opts.length) return [lo + tri[0] % 12, lo + tri[1] % 12, lo + tri[2] % 12].sort((a, b) => a - b);
  const target = prev || [lo + 4, lo + 8, lo + 11];
  const center = target.reduce((a, b) => a + b, 0) / target.length;
  opts.sort((a, b) => dist(a) - dist(b));
  function dist(v) { const c = v.reduce((x, y) => x + y, 0) / v.length; return Math.abs(c - center) + (prev ? 0 : 0); }
  return opts[0];
}

export function buildParts(song) {
  const ki = keyInfo(song.tonic, song.mode);
  const bpb = beatsPerBar(song.meter);
  const E = song.chordEvery || bpb;
  const notes = melodyTimeline(song);
  const parts = { melody: [], chords: [], bass: [], second: [], choir: [] };
  notes.forEach(n => { if (n.p != null) parts.melody.push({ t: n.t, d: n.d, p: n.p, i: n.i }); });
  if (!song.harmony || !song.chords || !song.chords.length) return parts;
  const end = totalBeats(song);
  const style = song.chordStyle || 'held';
  // Block chords
  let prevV = null;
  song.chords.forEach((c, s) => {
    if (!c) return;
    const t0 = s * E, len = Math.min(E, end - t0);
    if (len <= 0) return;
    const v = closestVoicing(chordPcs(c), prevV, 52, 72); prevV = v;
    if (style === 'held') v.forEach(p => parts.chords.push({ t: t0, d: len, p }));
    else if (style === 'pulse') for (let b = 0; b < len - 1e-6; b++) v.forEach(p => parts.chords.push({ t: t0 + b, d: Math.min(1, len - b) * 0.9, p }));
    else { // broken (arpeggio in eighths)
      const seq = [v[0], v[1], v[2], v[1]];
      for (let k = 0; k * 0.5 < len - 1e-6; k++) parts.chords.push({ t: t0 + k * 0.5, d: Math.min(1, len - k * 0.5), p: seq[k % seq.length] });
    }
  });
  // Bass
  song.chords.forEach((c, s) => {
    if (!c) return;
    const t0 = s * E, len = Math.min(E, end - t0);
    if (len <= 0) return;
    let root = 36 + ((c.root - 36) % 12 + 12) % 12; if (root > 45) root -= 12;
    const fifth = root + (c.q === 'dim' ? 6 : c.q === 'aug' ? 8 : 7);
    if (len >= 4) { parts.bass.push({ t: t0, d: 2, p: root }); parts.bass.push({ t: t0 + 2, d: len - 2, p: len >= 4 && (s % 2 === 1) ? fifth : root + 12 > 52 ? fifth : fifth }); }
    else parts.bass.push({ t: t0, d: len, p: root });
  });
  // Second voice: a third or sixth below, in key
  const base = ki.tonic + 48;
  const mode2 = song.secondVoice || 'auto';
  notes.forEach(n => {
    if (n.p == null) return;
    const c = chordAt(song, n.t);
    const pcs = c ? chordPcs(c) : [];
    const deg = midiToDegree(n.p, ki, base);
    const third = degreeToMidi(deg - 2, ki, base), sixth = degreeToMidi(deg - 5, ki, base);
    let p;
    if (mode2 === 'third') p = third;
    else if (mode2 === 'sixth') p = sixth;
    else p = pcs.includes(third % 12) ? third : pcs.includes(sixth % 12) ? sixth : third;
    if (p < 48) p += 12;
    if (p >= n.p) p -= 12;
    parts.second.push({ t: n.t, d: n.d, p });
  });
  // Choir: alto, tenor, bass under the melody (soprano)
  let prev = null, prevSlot = -1;
  const voices = [[], [], []];
  notes.forEach(n => {
    if (n.p == null) { prev = prev; return; }
    const slot = Math.floor(n.t / E + 1e-6);
    const c = song.chords[Math.min(slot, song.chords.length - 1)];
    if (!c) return;
    const pcs = chordPcs(c).slice(0, 3);
    const sPc = n.p % 12;
    if (!pcs.includes(sPc) && prev && slot === prevSlot) {
      voices.forEach((v, k) => { const last = v[v.length - 1]; if (last && Math.abs(last.t + last.d - n.t) < 1e-6) last.d += n.d; else v.push({ t: n.t, d: n.d, p: prev[k] }); });
      return;
    }
    const tones = lo => { const out = []; for (let m = lo; m <= 79; m++) if (pcs.includes(m % 12)) out.push(m); return out; };
    let best = null;
    for (const a of tones(53)) {
      if (a >= n.p || n.p - a > 12 || a > 74) continue;
      for (const t of tones(47)) {
        if (t >= a || a - t > 12 || t > 67) continue;
        for (const b of tones(38)) {
          if (b >= t || b > 55) continue;
          if (t - b > 19) continue;
          let sc = 0;
          const set = new Set([sPc, a % 12, t % 12, b % 12]);
          sc += set.size >= Math.min(3, pcs.length) ? 3 : 0;
          if (b % 12 !== c.root) sc -= 2;
          const third = pcs[1];
          const thirds = [sPc, a % 12, t % 12, b % 12].filter(x => x === third).length;
          if (thirds > 1) sc -= 1;
          if (prev) sc -= 0.15 * (Math.abs(a - prev[0]) + Math.abs(t - prev[1]) + Math.abs(b - prev[2]));
          else sc -= 0.05 * (Math.abs(a - 62) + Math.abs(t - 55) + Math.abs(b - 45));
          if (!best || sc > best.sc) best = { sc, v: [a, t, b] };
        }
      }
    }
    if (!best) return;
    best.v.forEach((p, k) => {
      const v = voices[k], last = v[v.length - 1];
      if (last && last.p === p && Math.abs(last.t + last.d - n.t) < 1e-6 && slot === prevSlot) last.d += n.d;
      else v.push({ t: n.t, d: n.d, p });
    });
    prev = best.v; prevSlot = slot;
  });
  parts.choir = voices.flat().sort((x, y) => x.t - y.t);
  return parts;
}
