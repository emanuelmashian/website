// Algorithmic melody writer: phrase forms, stepwise motion, cadences.
import { keyInfo, degreeToMidi } from './music.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
function weighted(r, items) { // [[value, weight]]
  const tot = items.reduce((a, x) => a + x[1], 0);
  let x = r() * tot;
  for (const [v, w] of items) { if ((x -= w) <= 0) return v; }
  return items[items.length - 1][0];
}

export const MOODS = {
  calm:   { label: 'Calm',   tempo: 66 },
  gentle: { label: 'Gentle', tempo: 84 },
  happy:  { label: 'Happy',  tempo: 104 },
  lively: { label: 'Lively', tempo: 126 },
};
const RHYTHMS = {
  4: {
    calm:   [[2,2],[3,1],[2,1,1],[1,1,2],[4]],
    gentle: [[1,1,2],[2,1,1],[1,1,1,1],[1.5,0.5,2],[2,2],[3,1]],
    happy:  [[1,1,1,1],[1,0.5,0.5,1,1],[1.5,0.5,1,1],[0.5,0.5,1,1,1],[1,1,2]],
    lively: [[0.5,0.5,1,0.5,0.5,1],[1,0.5,0.5,1,1],[0.5,0.5,0.5,0.5,1,1],[1.5,0.5,1,1],[1,0.5,0.5,0.5,0.5,1]],
  },
  3: {
    calm:   [[2,1],[3],[1,1,1],[1,2]],
    gentle: [[1,1,1],[2,1],[1.5,0.5,1],[1,2]],
    happy:  [[1,0.5,0.5,1],[1,1,1],[0.5,0.5,1,1],[1.5,0.5,1]],
    lively: [[0.5,0.5,0.5,0.5,1],[1,0.5,0.5,1],[0.5,0.5,1,1],[1,1,0.5,0.5]],
  },
};
const CADENCE = { 4: [[1,1,2],[2,2],[1.5,0.5,2],[1,1,2]], 3: [[1,2],[2,1],[1,2]] };
const FINAL = { 4: [[2,2],[1,1,2],[4]], 3: [[1,2],[3]] };

// Degrees of the implied chord (I=0, IV=3, V=4, vi=5, ii=1)
const chordDegs = k => [k, k + 2, k + 4];

export function generateMelody(opts) {
  const { tonic, mode, meter = [4, 4], bars = 8, mood = 'gentle', form = 'aaba', seed = Date.now() } = opts;
  const r = rng(seed);
  const ki = keyInfo(tonic, mode);
  const bpb = meter[0] * 4 / meter[1];
  const rkey = bpb === 3 ? 3 : 4;
  const base = tonic + (tonic <= 8 ? 60 : 48);
  const LO = -3, HI = 9;

  function rhythmFor(nBars, ending) {
    const rs = [];
    const motif = pick(r, RHYTHMS[rkey][mood]);
    for (let b = 0; b < nBars; b++) {
      if (b === nBars - 1) rs.push(pick(r, ending === 'final' ? FINAL[rkey] : CADENCE[rkey]));
      else if (b % 2 === 0) rs.push(b === 0 ? motif : (r() < 0.7 ? motif : pick(r, RHYTHMS[rkey][mood])));
      else rs.push(pick(r, RHYTHMS[rkey][mood]));
    }
    return rs;
  }
  function impliedChords(nBars, closed, startDeg) {
    const out = [];
    for (let b = 0; b < nBars; b++) {
      if (b === 0) out.push(startDeg);
      else if (b === nBars - 1) out.push(closed ? 0 : 4);
      else if (b === nBars - 2 && closed) out.push(4);
      else out.push(pick(r, [3, 5, 1, 0, 3]));
    }
    return out;
  }
  // Fill pitches for a list of bars with rhythms.
  function fill(rs, chords, startDeg, endDeg, lift = 0) {
    const notes = [];
    let cur = startDeg, lastMove = 0;
    rs.forEach((rb, b) => {
      let pos = 0;
      rb.forEach(d => { notes.push({ d, bar: b, pos }); pos += d; });
    });
    notes.forEach((n, idx) => {
      const strong = n.pos === 0 || (bpb === 4 && n.pos === 2);
      let next;
      if (idx === 0) next = startDeg;
      else if (strong) {
        const cands = [];
        for (const cd of chordDegs(chords[n.bar])) for (const o of [-7, 0, 7]) {
          const d = cd + o;
          if (d < LO + lift || d > HI) continue;
          const dist = Math.abs(d - cur);
          if (dist > 4) continue;
          cands.push([d, dist === 0 ? 0.8 : dist <= 2 ? 3 : dist === 3 ? 0.5 : 0.15]);
        }
        next = cands.length ? weighted(r, cands) : cur + (cur > 3 ? -1 : 1);
      } else {
        let moves = [[1, 4], [-1, 4], [0, 0.8], [2, 1.5], [-2, 1.5], [3, 0.5], [-3, 0.5], [4, 0.3], [-4, 0.3]];
        if (Math.abs(lastMove) >= 3) moves = [[-Math.sign(lastMove), 1]];
        moves = moves.filter(([m]) => cur + m >= LO + lift && cur + m <= HI);
        next = cur + weighted(r, moves.length ? moves : [[0, 1]]);
      }
      lastMove = next - cur; cur = next; n.deg = next;
    });
    // Cadence: approach the target by step.
    const L = notes.length;
    const nearest = t => { let b = t, bd = 99; for (const o of [-7, 0, 7]) { const d = t + o; if (d >= LO && d <= HI && Math.abs(d - (notes[L - 3] ? notes[L - 3].deg : cur)) < bd) { bd = Math.abs(d - (notes[L - 3] ? notes[L - 3].deg : cur)); b = d; } } return b; };
    const target = nearest(endDeg);
    notes[L - 1].deg = target;
    if (L >= 2) {
      const prev = notes[L - 3] ? notes[L - 3].deg : target;
      notes[L - 2].deg = endDeg === 0 && r() < 0.35 && mode !== 'shur' ? target - 1 : (prev > target ? target + 1 : (r() < 0.5 ? target - 1 : target + 1));
      if (mode === 'shur' && endDeg === 0 && r() < 0.6) notes[L - 2].deg = target - 1; // Persian-style forud from below
    }
    if (L >= 3) {
      const a = notes[L - 2].deg;
      if (Math.abs(notes[L - 3].deg - a) > 3) notes[L - 3].deg = a + (a > target ? 1 : -1);
    }
    return notes;
  }
  const toMel = notes => notes.map(n => ({ p: degreeToMidi(n.deg, ki, base), d: n.d }));
  function regenLastBar(notes, nBars, endDeg, ending) {
    const keep = notes.filter(n => n.bar < nBars - 1);
    const lastDeg = keep.length ? keep[keep.length - 1].deg : 0;
    const rb = pick(r, ending === 'final' ? FINAL[rkey] : CADENCE[rkey]);
    const tail = fill([rb], [endDeg === 0 ? 0 : 4], lastDeg + (lastDeg > 2 ? -1 : 1), endDeg).map(n => ({ ...n, bar: nBars - 1 }));
    return keep.concat(tail);
  }

  let melody = [];
  if (form === 'aaba' && bars >= 4) {
    const S = bars / 4;
    const rsA = rhythmFor(S, 'half');
    const A1 = fill(rsA, impliedChords(S, false, 0), pick(r, [0, 2, 4]), pick(r, [4, 1]));
    const A2 = regenLastBar(A1, S, 0, 'half');
    const rsB = rhythmFor(S, 'half');
    const B = fill(rsB, impliedChords(S, false, pick(r, [3, 5])), pick(r, [5, 7, 4]), 4, 2);
    const A3 = regenLastBar(A1, S, 0, 'final');
    melody = [...toMel(A1), ...toMel(A2), ...toMel(B), ...toMel(A3)];
  } else {
    const S = Math.max(1, bars / 2);
    const rs = rhythmFor(S, 'half');
    const Q = fill(rs, impliedChords(S, false, 0), pick(r, [0, 2, 4]), pick(r, [4, 1]));
    const keepBars = Math.ceil(S / 2);
    const head = Q.filter(n => n.bar < keepBars);
    let ans;
    if (S === 1) ans = regenLastBar(Q, 1, 0, 'final');
    else {
      const lastDeg = head[head.length - 1].deg;
      const tail = fill(rhythmFor(S - keepBars, 'final'), impliedChords(S - keepBars, true, 3), lastDeg + (lastDeg > 3 ? -1 : 1), 0);
      ans = head.concat(tail);
    }
    melody = [...toMel(Q), ...toMel(ans)];
  }
  return { melody, tempo: MOODS[mood].tempo };
}
