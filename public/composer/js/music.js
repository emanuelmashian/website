// Music theory helpers: scales, spelling, chords.
export const MODES = {
  major:     { label: 'Major (happy)',            steps: [0,2,4,5,7,9,11], sig: 'maj' },
  minor:     { label: 'Minor (sad)',              steps: [0,2,3,5,7,8,10], sig: 'min' },
  harmonic:  { label: 'Harmonic minor (Eastern)', steps: [0,2,3,5,7,8,11], sig: 'min' },
  dorian:    { label: 'Dorian (folk)',            steps: [0,2,3,5,7,9,10], sig: 'dor' },
  mixolydian:{ label: 'Mixolydian (bright folk)', steps: [0,2,4,5,7,9,10], sig: 'mix' },
  shur:      { label: 'Shur (Persian, close)',    steps: [0,1,3,5,7,8,10], sig: 'phr' },
  chahargah: { label: 'Chahargah (Persian, close)', steps: [0,1,4,5,7,8,11], sig: 'phr' },
};
export const SIG_STEPS = {
  maj:[0,2,4,5,7,9,11], min:[0,2,3,5,7,8,10], dor:[0,2,3,5,7,9,10],
  phr:[0,1,3,5,7,8,10], lyd:[0,2,4,6,7,9,11], mix:[0,2,4,5,7,9,10], loc:[0,1,3,5,6,8,10],
};
const LETTERS = ['C','D','E','F','G','A','B'];
const LETTER_PC = [0,2,4,5,7,9,11];
// Candidate tonic spellings for each pitch class: [letterIndex, accidental]
const TONIC_SPELL = {
  0:[[0,0]], 1:[[0,1],[1,-1]], 2:[[1,0]], 3:[[1,1],[2,-1]], 4:[[2,0]], 5:[[3,0]],
  6:[[3,1],[4,-1]], 7:[[4,0]], 8:[[4,1],[5,-1]], 9:[[5,0]], 10:[[5,1],[6,-1]], 11:[[6,0]],
};
export const KEY_NAMES = ['C','C#/Db','D','Eb','E','F','F#/Gb','G','Ab','A','Bb','B'];
const accStr = a => a > 0 ? '#'.repeat(a) : 'b'.repeat(-a);

export function spellWith(letter, acc, steps) {
  const tonicPc = (LETTER_PC[letter] + acc + 12) % 12;
  return steps.map((s, i) => {
    const L = (letter + i) % 7;
    let a = ((tonicPc + s) - LETTER_PC[L]) % 12;
    if (a > 6) a -= 12; if (a < -6) a += 12;
    return { letter: L, acc: a };
  });
}
const cost = sp => sp.reduce((n, x) => n + Math.abs(x.acc) * (Math.abs(x.acc) > 1 ? 3 : 1), 0);

// Choose the tonic spelling that gives the simplest key signature.
export function tonicSpelling(tonic, mode) {
  const sig = SIG_STEPS[MODES[mode].sig];
  let best = null;
  for (const [l, a] of TONIC_SPELL[tonic]) {
    const c = cost(spellWith(l, a, sig));
    if (!best || c < best.c) best = { l, a, c };
  }
  return { letter: best.l, acc: best.a };
}
export function keyInfo(tonic, mode) {
  const t = tonicSpelling(tonic, mode);
  const scale = spellWith(t.letter, t.acc, MODES[mode].steps);
  const sigScale = spellWith(t.letter, t.acc, SIG_STEPS[MODES[mode].sig]);
  const sigAcc = [0,0,0,0,0,0,0];
  sigScale.forEach(x => { sigAcc[x.letter] = x.acc; });
  const sharps = sigAcc.reduce((n, a) => n + a, 0);
  return {
    tonic, mode, steps: MODES[mode].steps, scale, sigAcc, preferSharps: sharps >= 0,
    tonicName: LETTERS[t.letter] + accStr(t.acc),
    abcKey: LETTERS[t.letter] + accStr(t.acc) + ' ' + MODES[mode].sig,
  };
}
// Spell a midi note -> {letter, acc, octave} (octave in scientific pitch, letter-based)
export function spell(midi, ki) {
  const pc = ((midi % 12) + 12) % 12;
  const rel = (pc - ki.tonic + 12) % 12;
  const deg = ki.steps.indexOf(rel);
  let letter, acc;
  if (deg >= 0) ({ letter, acc } = ki.scale[deg]);
  else {
    // chromatic: choose sharp or flat spelling
    const cands = [];
    for (let L = 0; L < 7; L++) for (const a of [-1, 1, 0]) if ((LETTER_PC[L] + a + 12) % 12 === pc) cands.push({ letter: L, acc: a });
    cands.sort((x, y) => (x.acc === 0 ? -1 : 0) - (y.acc === 0 ? -1 : 0) || (ki.preferSharps ? y.acc - x.acc : x.acc - y.acc));
    ({ letter, acc } = cands[0]);
  }
  const octave = Math.floor((midi - acc - LETTER_PC[letter]) / 12) - 1;
  return { letter, acc, octave };
}
export function noteName(midi, ki) {
  const s = spell(midi, ki);
  return LETTERS[s.letter] + accStr(s.acc).replace('#', '♯').replace(/b/g, '♭') + s.octave;
}
export function pcName(pc, ki) { const s = spell(60 + pc, ki); return LETTERS[s.letter] + accStr(s.acc); }

// Scale-degree math. degree 0 = tonic in the octave starting at baseMidi.
export function degreeToMidi(deg, ki, base) {
  const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7;
  return base + o * 12 + ki.steps[d];
}
// Nearest scale degree for a midi note (relative to base).
export function midiToDegree(midi, ki, base) {
  let best = 0, bd = 1e9;
  const approx = Math.round((midi - base) / 12 * 7);
  for (let d = approx - 3; d <= approx + 3; d++) {
    const m = degreeToMidi(d, ki, base), diff = Math.abs(m - midi);
    if (diff < bd) { bd = diff; best = d; }
  }
  return best;
}
export function snapToScale(midiFloat, ki) {
  let best = null, bd = 1e9;
  const r = Math.round(midiFloat);
  for (let m = r - 2; m <= r + 2; m++) {
    if (ki.steps.includes(((m - ki.tonic) % 12 + 12) % 12)) {
      const d = Math.abs(m - midiFloat); if (d < bd) { bd = d; best = m; }
    }
  }
  return best;
}

// Chords: {root: pc, q: 'maj'|'min'|'dim'|'aug'|'7'|'m7'|'maj7'|'sus4'}
export const QUAL = {
  maj:[0,4,7], min:[0,3,7], dim:[0,3,6], aug:[0,4,8], '7':[0,4,7,10], m7:[0,3,7,10], maj7:[0,4,7,11], sus4:[0,5,7], b5:[0,4,6],
};
const QSUFFIX = { maj:'', min:'m', dim:'dim', aug:'aug', '7':'7', m7:'m7', maj7:'maj7', sus4:'sus4', b5:'(b5)' };
export const chordPcs = c => QUAL[c.q].map(i => (c.root + i) % 12);
export function chordName(c, ki) { return pcName(c.root, ki) + QSUFFIX[c.q]; }
export function triadOnDegree(k, ki) {
  const pcs = [0, 2, 4].map(o => (ki.tonic + ki.steps[(k + o) % 7]) % 12);
  const i1 = (pcs[1] - pcs[0] + 12) % 12, i2 = (pcs[2] - pcs[0] + 12) % 12;
  let q = 'maj';
  if (i1 === 4 && i2 === 7) q = 'maj'; else if (i1 === 3 && i2 === 7) q = 'min';
  else if (i1 === 3 && i2 === 6) q = 'dim'; else if (i1 === 4 && i2 === 8) q = 'aug';
  else if (i1 === 4 && i2 === 6) q = 'b5';
  else if (i1 === 5 && i2 === 7) q = 'sus4';
  else q = 'dim';
  return { root: pcs[0], q };
}
const ROMAN = ['I','II','III','IV','V','VI','VII'];
export function romanFor(c, ki) {
  const rel = (c.root - ki.tonic + 12) % 12;
  const deg = ki.steps.indexOf(rel);
  if (deg < 0) return '';
  let r = ROMAN[deg];
  if (c.q === 'min' || c.q === 'm7' || c.q === 'dim') r = r.toLowerCase();
  if (c.q === 'dim') r += '°'; if (c.q === 'aug') r += '+'; if (c.q === '7') r += '7';
  return r;
}
// Parse a chord name like "Dm", "F#7", "Bbmaj7" -> chord or null
export function parseChord(name) {
  const m = /^([A-G])(##|bb|[#b]?)(maj7|m7|min|m|dim|aug|\+|7|sus4|sus|\(b5\))?/.exec(name.trim());
  if (!m) return null;
  let pc = LETTER_PC[LETTERS.indexOf(m[1])] + ({ '#': 1, '##': 2, b: -1, bb: -2 }[m[2]] || 0);
  pc = (pc + 12) % 12;
  const map = { m:'min', min:'min', dim:'dim', aug:'aug', '+':'aug', '7':'7', maj7:'maj7', m7:'m7', sus4:'sus4', sus:'sus4', '(b5)':'b5' };
  return { root: pc, q: m[3] ? map[m[3]] : 'maj' };
}
export const sameChord = (a, b) => a && b && a.root === b.root && a.q === b.q;
export const LETTER_NAMES = LETTERS, LETTER_PCS = LETTER_PC;
