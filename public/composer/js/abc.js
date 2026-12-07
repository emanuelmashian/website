// ABC notation: writer (song -> text) and parser (text -> song).
import { keyInfo, spell, spellWith, chordName, parseChord, MODES, LETTER_NAMES, LETTER_PCS } from './music.js';

export const beatsPerBar = m => m[0] * 4 / m[1];
const NICE_UNITS = [16, 12, 8, 6, 4, 3, 2, 1.5, 1, 0.75, 0.5];
const EPS = 1e-6;

function durStr(u) {
  if (Math.abs(u - 1) < EPS) return '';
  if (Math.abs(u - Math.round(u)) < EPS) return String(Math.round(u));
  for (const den of [2, 4, 8, 3, 6]) {
    const num = u * den;
    if (Math.abs(num - Math.round(num)) < EPS) return (Math.round(num) === 1 ? '' : Math.round(num)) + '/' + den;
  }
  return String(Math.round(u * 100) / 100);
}
function splitUnits(u) {
  const out = [];
  let r = u;
  while (r > EPS) {
    const n = NICE_UNITS.find(x => x <= r + EPS);
    if (!n) { out.push(r); break; }
    out.push(n); r -= n;
  }
  return out;
}
function pitchToken(midi, ki, cur) {
  const s = spell(midi, ki);
  const key = s.letter + ':' + s.octave;
  const have = key in cur ? cur[key] : ki.sigAcc[s.letter];
  let acc = '';
  if (have !== s.acc) {
    acc = s.acc === 0 ? '=' : s.acc > 0 ? '^'.repeat(s.acc) : '_'.repeat(-s.acc);
    cur[key] = s.acc;
  }
  let L = LETTER_NAMES[s.letter], oct = '';
  if (s.octave >= 5) { L = L.toLowerCase(); oct = "'".repeat(s.octave - 5); }
  else oct = ','.repeat(Math.max(0, 4 - s.octave));
  return acc + L + oct;
}

// Returns { text, map: [{start, end, note}] } where start/end are char offsets of note tokens.
export function writeAbc(song, opts = {}) {
  const barsPerLine = opts.barsPerLine || 4;
  const withChords = opts.chords !== false && song.harmony && song.chords && song.chords.length;
  const ki = keyInfo(song.tonic, song.mode);
  const bpb = beatsPerBar(song.meter);
  const E = song.chordEvery || bpb;
  const beatGroup = song.meter[1] === 8 && song.meter[0] % 3 === 0 ? 1.5 : 1;
  let head = 'X:1\n';
  if (!opts.display) head += 'T:' + (song.title || 'My song').replace(/\n/g, ' ') + '\n';
  head += 'M:' + song.meter[0] + '/' + song.meter[1] + '\n';
  head += 'L:1/8\n';
  if (!opts.display) head += 'Q:1/4=' + Math.round(song.tempo) + '\n';
  if (!opts.display) {
    head += '%%composer-mode ' + song.mode + '\n';
    if (withChords) head += '%%composer-chords ' + E + '\n';
  }
  head += 'K:' + ki.abcKey + '\n';
  let body = '';
  const map = [];
  let pos = 0, cur = {}, bars = 0, lastChord = null;
  const emit = s => { body += s; };
  const mel = song.melody;
  if (!mel.length) {
    emit('x8 |]');
    return { text: head + body, map };
  }
  const isNice = u => NICE_UNITS.some(x => Math.abs(x - u) < EPS);
  for (let i = 0; i < mel.length; i++) {
    const n = mel[i];
    // triplets: three equal notes whose length is 2/3 of a normal value
    const u3 = n.d * 2 * 1.5;
    if (!isNice(n.d * 2) && isNice(u3) && i + 2 < mel.length && Math.abs(mel[i + 1].d - n.d) < EPS && Math.abs(mel[i + 2].d - n.d) < EPS) {
      if (pos > EPS && Math.abs(pos / bpb - Math.round(pos / bpb)) < EPS) { bars++; cur = {}; emit(bars % barsPerLine === 0 ? ' |\n' : ' | '); }
      else if (body.length && !/\s$/.test(body)) emit(' ');
      emit('(3');
      for (let k = 0; k < 3; k++) {
        const nn = mel[i + k], start = body.length;
        emit((nn.p == null ? 'z' : pitchToken(nn.p, ki, cur)) + durStr(u3));
        map.push({ start: head.length + start, end: head.length + body.length, note: i + k, first: true });
      }
      pos += n.d * 3; i += 2;
      continue;
    }
    let remaining = n.d;
    let first = true;
    while (remaining > EPS) {
      // bar line?
      if (pos > EPS && Math.abs(pos / bpb - Math.round(pos / bpb)) < EPS && !body.endsWith('| ') && !body.endsWith('|\n')) {
        bars++;
        cur = {};
        emit(bars % barsPerLine === 0 ? ' |\n' : ' | ');
      }
      // next split point: bar end or chord start
      let next = (Math.floor(pos / bpb + EPS) + 1) * bpb;
      if (withChords) next = Math.min(next, (Math.floor(pos / E + EPS) + 1) * E);
      const segLen = Math.min(remaining, next - pos);
      // beaming space at beat boundaries
      if (Math.abs(pos / beatGroup - Math.round(pos / beatGroup)) < EPS && body.length && !/[\s]$/.test(body)) emit(' ');
      if (withChords && Math.abs(pos / E - Math.round(pos / E)) < EPS) {
        const c = song.chords[Math.round(pos / E)];
        if (c && (!lastChord || c.root !== lastChord.root || c.q !== lastChord.q || Math.abs(pos / bpb - Math.round(pos / bpb)) < EPS && bars % barsPerLine === 0)) {
          emit('"' + chordName(c, ki) + '"'); lastChord = c;
        }
      }
      const parts = splitUnits(segLen * 2);
      parts.forEach((u, k) => {
        const start = body.length;
        const tok = n.p == null ? 'z' : pitchToken(n.p, ki, cur);
        emit(tok + durStr(u));
        map.push({ start: head.length + start, end: head.length + body.length, note: i, first });
        first = false;
        const isLastPiece = k === parts.length - 1 && remaining - segLen < EPS;
        if (n.p != null && !isLastPiece) emit('-');
      });
      pos += segLen; remaining -= segLen;
    }
  }
  emit(' |]');
  return { text: head + body, map };
}

// ---------- Parser ----------
const SIG_MAP = { '':'maj', maj:'maj', major:'maj', ion:'maj', m:'min', min:'min', minor:'min', aeo:'min',
  dor:'dor', phr:'phr', mix:'mix', lyd:'lyd', loc:'loc' };
const SIG_TO_MODE = { maj:'major', min:'minor', dor:'dorian', phr:'shur', mix:'mixolydian', lyd:'major', loc:'shur' };
const SIG_STEPS_LOCAL = {
  maj:[0,2,4,5,7,9,11], min:[0,2,3,5,7,8,10], dor:[0,2,3,5,7,9,10],
  phr:[0,1,3,5,7,8,10], lyd:[0,2,4,6,7,9,11], mix:[0,2,4,5,7,9,10], loc:[0,1,3,5,6,8,10],
};

function parseKey(v) {
  v = v.trim();
  if (!v || /^none/i.test(v)) return { tonic: 0, sig: 'maj', sigAcc: [0,0,0,0,0,0,0] };
  const m = /^([A-Ga-g])([#b]?)\s*([A-Za-z]*)/.exec(v);
  if (!m) throw new Error('I could not read the key line "K:' + v + '"');
  const letter = LETTER_NAMES.indexOf(m[1].toUpperCase());
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const modeWord = m[3].toLowerCase().slice(0, 3) === 'm' ? 'm' : m[3].toLowerCase();
  const sig = SIG_MAP[modeWord] || SIG_MAP[modeWord.slice(0, 3)] || 'maj';
  const sigAcc = [0,0,0,0,0,0,0];
  spellWith(letter, acc, SIG_STEPS_LOCAL[sig]).forEach(x => { sigAcc[x.letter] = x.acc; });
  return { tonic: (LETTER_PCS[letter] + acc + 12) % 12, sig, sigAcc };
}
function parseFrac(s) { const m = /^(\d+)\/(\d+)$/.exec(s.trim()); return m ? +m[1] / +m[2] : null; }

export function parseAbc(text) {
  const song = { title: 'Untitled', meter: [4, 4], tempo: 90, tonic: 0, mode: 'major', melody: [], chords: null, chordEvery: null, harmony: false };
  let L = 1 / 8, key = parseKey('C'), customMode = null, chordEveryHint = null;
  const chordMarks = [];
  let bodyLines = [];
  let sawK = false;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    let m;
    if ((m = /^%%composer-mode\s+(\w+)/.exec(line))) { if (MODES[m[1]]) customMode = m[1]; continue; }
    if ((m = /^%%composer-chords\s+([\d.]+)/.exec(line))) { chordEveryHint = +m[1]; continue; }
    if (line.startsWith('%')) continue;
    if ((m = /^([A-Za-z]):(.*)$/.exec(line)) && !(sawK && /^[A-Ga-gz]/.test(line) && !/^[TMLQKXCWRNOSZBHPIGFDw]:/.test(line))) {
      const f = m[1], v = m[2].replace(/%.*$/, '').trim();
      if (f === 'T' && song.title === 'Untitled') song.title = v || 'Untitled';
      else if (f === 'M') { const fr = /(\d+)\s*\/\s*(\d+)/.exec(v); if (fr) song.meter = [+fr[1], +fr[2]]; else if (/^C\|/.test(v)) song.meter = [2, 2]; else if (/^C/.test(v)) song.meter = [4, 4]; }
      else if (f === 'L') { const fr = parseFrac(v); if (fr) L = fr; }
      else if (f === 'Q') {
        const q = /(?:(\d+)\/(\d+)\s*=\s*)?(\d+)/.exec(v);
        if (q) { const unit = q[1] ? +q[1] / +q[2] : 0.25; song.tempo = Math.round(+q[3] * unit * 4); }
      }
      else if (f === 'K') { key = parseKey(v); sawK = true; }
      continue;
    }
    if (line) bodyLines.push(line.replace(/%.*$/, ''));
  }
  song.tonic = key.tonic;
  song.mode = customMode || SIG_TO_MODE[key.sig] || 'major';
  song.tempo = Math.max(30, Math.min(240, song.tempo || 90));
  const body = bodyLines.join(' ').replace(/\\/g, ' ');
  const mel = song.melody;
  let pos = 0, barAcc = {}, tieNext = false, broken = null, tuplet = null, repeatStart = 0, repeatChordStart = 0;
  const bpb = beatsPerBar(song.meter);

  const addNote = (p, beats) => {
    if (tuplet && tuplet.left > 0) { beats *= tuplet.ratio; tuplet.left--; }
    if (broken) { beats *= broken; broken = null; }
    if (tieNext && p != null && mel.length && mel[mel.length - 1].p === p) {
      mel[mel.length - 1].d += beats;
    } else mel.push({ p, d: beats });
    tieNext = false;
    pos += beats;
  };
  let i = 0;
  const readDur = () => {
    let num = '', den = 1;
    while (i < body.length && /\d/.test(body[i])) num += body[i++];
    let n = num ? +num : 1;
    while (body[i] === '/') {
      i++;
      let d = '';
      while (i < body.length && /\d/.test(body[i])) d += body[i++];
      den *= d ? +d : 2;
    }
    return n / den * L * 4; // beats
  };
  const readPitch = () => {
    let acc = null;
    while (body[i] === '^' || body[i] === '_' || body[i] === '=') {
      acc = (acc || 0) + (body[i] === '^' ? 1 : body[i] === '_' ? -1 : 0); i++;
    }
    const ch = body[i];
    if (!/[A-Ga-g]/.test(ch)) return null;
    i++;
    const letter = LETTER_NAMES.indexOf(ch.toUpperCase());
    let octave = ch === ch.toUpperCase() ? 4 : 5;
    while (body[i] === "'" || body[i] === ',') { octave += body[i] === "'" ? 1 : -1; i++; }
    const k = letter + ':' + octave;
    let a;
    if (acc !== null) { a = acc; barAcc[k] = acc; }
    else a = k in barAcc ? barAcc[k] : key.sigAcc[letter];
    return (octave + 1) * 12 + LETTER_PCS[letter] + a;
  };
  while (i < body.length) {
    const c = body[i];
    if (c === '"') {
      const j = body.indexOf('"', i + 1);
      const s = body.slice(i + 1, j < 0 ? body.length : j);
      i = j < 0 ? body.length : j + 1;
      if (!/^[\^_<>@]/.test(s)) { const ch = parseChord(s); if (ch) chordMarks.push({ pos, chord: ch }); }
    } else if (c === '!' || c === '+') {
      const j = body.indexOf(c, i + 1); i = j < 0 ? body.length : j + 1;
    } else if (c === '{') {
      const j = body.indexOf('}', i + 1); i = j < 0 ? body.length : j + 1;
    } else if (c === '[' && /[A-Za-z]:/.test(body.slice(i + 1, i + 3))) {
      const j = body.indexOf(']', i); i = j < 0 ? body.length : j + 1;
    } else if (c === '[' && /\d/.test(body[i + 1] || '')) {
      i += 2;
    } else if (c === '[' && body[i + 1] === '|') {
      i += 2; barAcc = {};
    } else if (c === '[') {
      i++;
      let top = null, dur = null;
      while (i < body.length && body[i] !== ']') {
        const p = readPitch();
        if (p == null) { i++; continue; }
        const d = readDur();
        if (top == null || p > top) top = p;
        if (dur == null) dur = d;
      }
      i++;
      const mult = readDur() / (L * 4);
      if (top != null) addNote(top, (dur || L * 4) * mult);
    } else if (c === '|' || c === ':') {
      let tok = '';
      while (i < body.length && /[|:\]\[]/.test(body[i]) && !(body[i] === '[' && /[\dA-Za-z]/.test(body[i + 1] || ''))) tok += body[i++];
      while (/\d/.test(body[i] || '')) i++; // |1 endings
      barAcc = {};
      if (tok.startsWith(':') || tok.includes(':|')) {
        // repeat back once
        const seg = mel.slice(repeatStart).map(n => ({ ...n }));
        const segStartPos = mel.slice(0, repeatStart).reduce((a, n) => a + n.d, 0);
        const marks = chordMarks.filter(m => m.pos >= segStartPos - EPS).map(m => ({ pos: m.pos - segStartPos + pos, chord: m.chord }));
        mel.push(...seg); chordMarks.push(...marks);
        pos += seg.reduce((a, n) => a + n.d, 0);
        repeatStart = mel.length;
      }
      if (tok.endsWith(':')) repeatStart = mel.length;
      if (tok.includes(']') && !tok.includes(':')) repeatStart = mel.length;
    } else if (c === '(') {
      if (/\d/.test(body[i + 1] || '')) {
        const n = +body[i + 1]; i += 2;
        const q = n === 2 ? 3 : n === 3 ? 2 : n === 4 ? 3 : n === 6 ? 2 : 2;
        tuplet = { left: n, ratio: q / n };
        while (body[i] === ':' || /\d/.test(body[i] || '')) i++;
      } else i++;
    } else if (c === '-') { tieNext = true; i++; }
    else if (c === '>' || c === '<') {
      let n = 0; while (body[i] === c) { n++; i++; }
      const f = 1 - Math.pow(0.5, n);
      const last = mel[mel.length - 1];
      if (last) { const delta = last.d * f; if (c === '>') { last.d += delta; pos += delta; broken = 1 - f; } else { last.d -= delta; pos -= delta; broken = 1 + f; } }
    } else if (c === 'z' || c === 'x') { i++; addNote(null, readDur()); }
    else if (c === 'Z') { i++; let num = ''; while (/\d/.test(body[i] || '')) num += body[i++]; addNote(null, (num ? +num : 1) * bpb); }
    else if (/[\^_=A-Ga-g]/.test(c)) {
      const p = readPitch();
      if (p == null) { i++; continue; }
      const t = tieNext; // readDur may change nothing
      addNote(p, readDur());
      void t;
    } else i++;
  }
  // merge consecutive rests
  for (let k = mel.length - 1; k > 0; k--) if (mel[k].p == null && mel[k - 1].p == null) { mel[k - 1].d += mel[k].d; mel.splice(k, 1); }
  if (!mel.length) throw new Error('I could not find any notes in that song text.');
  if (chordMarks.length) {
    const total = mel.reduce((a, n) => a + n.d, 0);
    const onGrid = g => chordMarks.every(m => Math.abs(m.pos / g - Math.round(m.pos / g)) < 1e-3);
    const E = chordEveryHint && onGrid(chordEveryHint) ? chordEveryHint : onGrid(bpb) ? bpb : (bpb % 2 === 0 && onGrid(bpb / 2)) ? bpb / 2 : 1;
    const n = Math.ceil(total / E - 1e-6);
    const chords = [];
    let last = null;
    for (let s = 0; s < n; s++) {
      const here = chordMarks.filter(m => m.pos <= s * E + 1e-3);
      if (here.length) last = here[here.length - 1].chord;
      chords.push(last ? { ...last, locked: true } : null);
    }
    song.chords = chords; song.chordEvery = E; song.harmony = true;
  }
  return song;
}
