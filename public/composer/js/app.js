// Composer UI
import { MODES, KEY_NAMES, keyInfo, noteName, degreeToMidi, midiToDegree, chordName, romanFor, LETTER_NAMES } from './music.js';
import { writeAbc, parseAbc, beatsPerBar } from './abc.js';
import { generateMelody } from './generator.js';
import { harmonize, buildParts, suggestions, songLengthBeats, totalBeats } from './harmony.js';
import { INSTRUMENTS, unlockAudio, playNote, Player, getCtx, bus, click } from './audio.js';
import { HumRecorder, framesToMelody } from './pitch.js';
import { writeMidi } from './midi.js';

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const STORE = 'composer.song.v1', LIB = 'composer.library.v1', UI = 'composer.ui.v1';
const PART_NAMES = { melody: 'Melody', chords: 'Chords', bass: 'Bass', second: 'Second voice', choir: 'Choir (4 parts)' };
const PART_CH = { melody: 0, chords: 1, bass: 2, second: 3, choir: 4 };
const PART_VEL = { melody: 100, chords: 68, bass: 92, second: 80, choir: 70 };
const DURS = [0.5, 1, 1.5, 2, 3, 4];

const defaultParts = () => ({
  melody: { on: true, inst: 'piano', vol: 1 },
  chords: { on: true, inst: 'pad', vol: 0.8 },
  bass:   { on: true, inst: 'bass', vol: 0.9 },
  second: { on: false, inst: 'flute', vol: 0.7 },
  choir:  { on: false, inst: 'voices', vol: 0.7 },
});
const newSong = () => ({ title: 'My song', tonic: 0, mode: 'major', meter: [4, 4], tempo: 90, melody: [], chords: null, chordEvery: 4, harmony: false, chordStyle: 'held', secondVoice: 'auto', loop: false, parts: defaultParts() });

let song = load(STORE) || newSong();
song.parts = Object.assign(defaultParts(), song.parts || {});
let ui = Object.assign({ tab: 'melody', method: 'keys', dur: 1, octave: 0, pad: 'scale', selected: null, pick: null, mood: 'gentle', bars: 8, form: 'aaba', snap: true }, load(UI) || {});
ui.selected = null; ui.pick = null;
const history = [];
const player = new Player();
let visual = null, abcMap = [], noteEls = new Map(), lastHl = -1, lastSlotHl = -1;

function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(song)); localStorage.setItem(UI, JSON.stringify(ui)); } catch (e) { /* storage full or private mode */ }
}
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
const ki = () => keyInfo(song.tonic, song.mode);
const bpb = () => beatsPerBar(song.meter);

// ---- state changes ----
function commit(fn, opts = {}) {
  history.push(JSON.stringify(song));
  if (history.length > 80) history.shift();
  fn(song);
  if (song.harmony && opts.reharm !== false) {
    song.chords = harmonize(song);
  }
  save(); renderAll();
}
function undo() {
  if (!history.length) { toast('Nothing to undo'); return; }
  player.stop(); setPlaying(false);
  song = JSON.parse(history.pop());
  ui.selected = null; ui.pick = null;
  save(); renderAll(); toast('Undone');
}

// ---- notation ----
function renderSheet() {
  $('#songTitle').textContent = song.title || 'My song';
  const k = ki();
  const bars = Math.ceil(totalBeats(song) / bpb() - 1e-6);
  $('#songInfo').textContent = `${k.tonicName} ${MODES[song.mode].label.replace(/ \(.*/, '')} · ${song.tempo} bpm · ${bars} bar${bars === 1 ? '' : 's'}`;
  const el = $('#notation');
  const width = el.clientWidth || 360;
  const res = writeAbc(song, { display: true, barsPerLine: width < 500 ? 2 : width < 800 ? 3 : 4 });
  abcMap = res.map; noteEls = new Map(); lastHl = -1;
  if (!window.ABCJS) { el.textContent = 'Sheet music could not load.'; return; }
  const out = window.ABCJS.renderAbc(el, res.text, {
    responsive: 'resize', add_classes: true, scale: width < 500 ? 1.15 : 1.3, paddingtop: 0, paddingbottom: 4, paddingleft: 0, paddingright: 4,
    staffwidth: Math.max(300, width - 10),
  });
  visual = out[0];
  if (ui.selected != null) markSelected();
}
// Tap anywhere near a note to pick it (forgiving for shaky fingers).
function sheetTap(ev) {
  if (!song.melody.length) return;
  let best = -1, bd = 1e9;
  for (let i = 0; i < song.melody.length; i++) {
    for (const e of elsForNote(i)) {
      const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue;
      const dx = Math.max(0, Math.abs(ev.clientX - (r.left + r.width / 2)) - r.width / 2);
      const dy = Math.max(0, Math.abs(ev.clientY - (r.top + r.height / 2)) - r.height / 2);
      const d = dx + dy * 0.7;
      if (d < bd) { bd = d; best = i; }
    }
  }
  if (best >= 0 && bd < 45) selectNote(best);
}
function elsForNote(i) {
  if (noteEls.has(i)) return noteEls.get(i);
  const list = [];
  if (visual) for (const m of abcMap) if (m.note === i) {
    const e = visual.getElementFromChar(m.start);
    if (e && e.abselem && e.abselem.elemset) list.push(...e.abselem.elemset);
  }
  noteEls.set(i, list); return list;
}
function highlight(i) {
  if (i === lastHl) return;
  if (lastHl >= 0) elsForNote(lastHl).forEach(e => e.classList.remove('hl'));
  lastHl = i;
  if (i >= 0) {
    const els = elsForNote(i);
    els.forEach(e => e.classList.add('hl'));
    const box = $('#notation');
    if (els[0] && box.scrollHeight > box.clientHeight) {
      const r = els[0].getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - 30;
    }
  }
}
function markSelected() {
  $$('#notation .sel').forEach(e => e.classList.remove('sel'));
  if (ui.selected != null) elsForNote(ui.selected).forEach(e => e.classList.add('sel'));
}

// ---- melody input ----
function tapNoteSound(p) {
  unlockAudio();
  const c = getCtx();
  playNote(song.parts.melody.inst, p, c.currentTime + 0.01, 0.5, 0.85, bus('melody', song.parts.melody.vol));
}
let lastTap = { p: null, t: 0 };
function tapKey(p) {
  const now = performance.now();
  if (lastTap.p === p && now - lastTap.t < 140) return; // ignore accidental double taps
  lastTap = { p, t: now };
  tapNoteSound(p);
  if (ui.selected != null && song.melody[ui.selected]) {
    const i = ui.selected;
    commit(s => { s.melody[i].p = p; });
    selectNote(Math.min(i + 1, song.melody.length - 1), true);
  } else {
    commit(s => { s.melody.push({ p, d: ui.dur }); });
  }
}
function selectNote(i, quiet) {
  ui.selected = i; ui.pick = null;
  if (ui.tab !== 'melody' || ui.method !== 'keys') { ui.tab = 'melody'; ui.method = 'keys'; renderTabs(); }
  renderSelBox(); markSelected();
  const n = song.melody[i];
  if (n && n.p != null && !quiet) tapNoteSound(n.p);
  if (!quiet) $('#selBox').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function renderSelBox() {
  const box = $('#selBox');
  const n = ui.selected != null ? song.melody[ui.selected] : null;
  if (!n) { ui.selected = null; box.hidden = true; return; }
  box.hidden = false;
  const len = n.d === 1 ? '1 beat' : `${String(n.d).replace('.5', '½').replace(/^0/, '')} beats`;
  $('#selText').textContent = `Note ${ui.selected + 1} of ${song.melody.length}: ${n.p == null ? 'Rest' : noteName(n.p, ki())}, ${len}`;
}
function selAction(a) {
  const i = ui.selected; if (i == null) return;
  const n = song.melody[i]; const k = ki(); const base = song.tonic + 60;
  if (a === 'done') { ui.selected = null; renderSelBox(); markSelected(); return; }
  if (a === 'prev' || a === 'next') { selectNote(Math.max(0, Math.min(song.melody.length - 1, i + (a === 'next' ? 1 : -1)))); return; }
  if (a === 'delete') { commit(s => s.melody.splice(i, 1)); ui.selected = song.melody.length ? Math.min(i, song.melody.length - 1) : null; renderSelBox(); markSelected(); return; }
  if (a === 'up' || a === 'down') {
    if (n.p == null) return;
    const d = midiToDegree(n.p, k, base) + (a === 'up' ? 1 : -1);
    const p = degreeToMidi(d, k, base);
    commit(s => { s.melody[i].p = p; }); tapNoteSound(p);
  }
  if (a === 'longer' || a === 'shorter') {
    let j = DURS.findIndex(x => x >= n.d - 1e-6); if (j < 0) j = DURS.length - 1;
    const nd = DURS[Math.max(0, Math.min(DURS.length - 1, j + (a === 'longer' ? (DURS[j] > n.d + 1e-6 ? 0 : 1) : -1)))];
    commit(s => { s.melody[i].d = nd; });
  }
  renderSelBox(); markSelected();
}

function renderPad() {
  const pad = $('#pad'); pad.innerHTML = '';
  const k = ki();
  if (ui.pad === 'scale') {
    const base = song.tonic + 60 + ui.octave * 12;
    pad.className = 'scalepad';
    for (let d = 0; d < 8; d++) {
      const p = degreeToMidi(d, k, base);
      const b = document.createElement('button');
      const nm = noteName(p, k);
      b.innerHTML = `${nm.replace(/-?\d+$/, '')}<small>${nm.match(/-?\d+$/)[0]}</small>`;
      b.setAttribute('aria-label', `Note ${nm}`);
      if (d % 7 === 0) b.classList.add('tonic');
      b.addEventListener('click', () => tapKey(p));
      pad.appendChild(b);
    }
    $('#octLabel').textContent = noteName(base, k).replace(/^[^\d-]+/, 'Octave ');
  } else {
    pad.className = 'piano';
    const wide = pad.clientWidth > 640 || window.innerWidth > 700;
    const start = 60 + ui.octave * 12, octs = wide ? 2 : 1;
    const whites = [];
    for (let p = start; p <= start + 12 * octs; p++) if ([0, 2, 4, 5, 7, 9, 11].includes(p % 12)) whites.push(p);
    const wPct = 100 / whites.length;
    whites.forEach(p => {
      const b = document.createElement('button');
      b.className = 'white'; b.textContent = LETTER_NAMES[[0, 2, 4, 5, 7, 9, 11].indexOf(p % 12)] + (p % 12 === 0 ? Math.floor(p / 12) - 1 : '');
      const rel = (p - song.tonic + 120) % 12;
      if (k.steps.includes(rel)) b.classList.add('inkey'); if (rel === 0) b.classList.add('tonic');
      b.setAttribute('aria-label', noteName(p, k));
      b.addEventListener('click', () => tapKey(p));
      pad.appendChild(b);
    });
    whites.forEach((p, idx) => {
      if (![0, 2, 5, 7, 9].includes(p % 12) || p + 1 > start + 12 * octs) return;
      const bp = p + 1;
      const b = document.createElement('button');
      b.className = 'black';
      b.style.left = `calc(${(idx + 1) * wPct}% - ${wPct * 0.32}%)`; b.style.width = `${wPct * 0.64}%`;
      const nm = noteName(bp, k).replace(/-?\d+$/, '');
      b.textContent = nm;
      const rel = (bp - song.tonic + 120) % 12;
      if (k.steps.includes(rel)) b.style.background = '#3b3b6b';
      b.setAttribute('aria-label', noteName(bp, k));
      b.addEventListener('click', () => tapKey(bp));
      pad.appendChild(b);
    });
    $('#octLabel').textContent = `C${4 + ui.octave}–C${4 + ui.octave + octs}`;
  }
}

// ---- hum ----
let rec = null, humResult = null, humTimer = null;
async function humToggle() {
  const btn = $('#humBtn');
  if (rec && rec.state === 'rec') return stopHum();
  if (rec) return;
  const ctx = unlockAudio();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('This browser cannot use the microphone here.'); return; }
  rec = new HumRecorder(ctx); rec.state = 'opening';
  try { await rec.open(); } catch (e) { rec = null; toast('I could not use the microphone. Please allow it and try again.', 4000); return; }
  $('#humResult').hidden = true; $('#humLive').hidden = false;
  btn.textContent = '■ Stop'; btn.classList.remove('primary');
  // count in: one bar of clicks
  const spb = 60 / song.tempo, n = bpb(), t0 = ctx.currentTime + 0.15;
  for (let i = 0; i < n; i++) click(t0 + i * spb, i === 0);
  let c = n; $('#humCount').textContent = c;
  rec.state = 'count';
  humTimer = setInterval(() => { c--; $('#humCount').textContent = c > 0 ? c : 'Sing!'; if (c <= 0) clearInterval(humTimer); }, spb * 1000);
  setTimeout(() => {
    if (!rec) return;
    rec.state = 'rec';
    rec.start(fr => {
      $('#humLevel').style.width = Math.min(100, fr.rms * 600) + '%';
      $('#humNote').textContent = fr.f ? noteName(Math.round(69 + 12 * Math.log2(fr.f / 440)), ki()) : '–';
      if (fr.t > 40) stopHum();
    });
  }, (0.15 + n * spb) * 1000);
}
function stopHum() {
  if (!rec) return;
  clearInterval(humTimer);
  const frames = rec.stop(); rec = null;
  const btn = $('#humBtn'); btn.textContent = '● Start singing'; btn.classList.add('primary');
  $('#humLive').hidden = true;
  humResult = framesToMelody(frames, ki(), song.tempo, { snap: ui.snap });
  showHumResult();
}
function showHumResult() {
  $('#humResult').hidden = false;
  if (!humResult || !humResult.length) {
    $('#humMsg').textContent = "I didn't hear clear notes. Hum a little louder, closer to the phone, one note at a time.";
    $('#humPreview').innerHTML = ''; $('#humUse').disabled = $('#humAdd').disabled = $('#humListen').disabled = true; return;
  }
  $('#humUse').disabled = $('#humAdd').disabled = $('#humListen').disabled = false;
  $('#humMsg').textContent = `I heard ${humResult.filter(n => n.p != null).length} notes:`;
  const tmp = { ...song, melody: humResult, harmony: false, title: '' };
  window.ABCJS.renderAbc($('#humPreview'), writeAbc(tmp, { display: true, barsPerLine: 2 }).text, { responsive: 'resize', scale: 1.1 });
}
function playMelodyOnly(mel) {
  unlockAudio();
  const ev = []; let t = 0;
  mel.forEach(n => { if (n.p != null) ev.push({ t, d: n.d, p: n.p, part: 'melody' }); t += n.d; });
  player.onTick = null;
  player.start(ev, t, song.tempo, { melody: song.parts.melody }, false);
  setPlaying(true);
  player.onEnd = () => setPlaying(false);
}

// ---- write for me ----
function writeForMe() {
  unlockAudio();
  const g = generateMelody({ tonic: song.tonic, mode: song.mode, meter: song.meter, bars: ui.bars, mood: ui.mood, form: ui.form, seed: (Math.random() * 2 ** 31) | 0 });
  player.stop(); setPlaying(false);
  commit(s => { s.melody = g.melody; s.tempo = g.tempo; if (s.chords) s.chords = s.chords.map(() => null); s.chords = null; });
  ui.selected = null;
  scrollTo({ top: 0, behavior: 'smooth' });
  toast('Here is a new melody. Tap Play to hear it.');
}

// ---- songs ----
async function renderSongs() {
  const box = $('#songList');
  try {
    const r = await fetch('songs/index.json', { cache: 'no-cache' });
    const list = await r.json();
    box.innerHTML = '';
    list.forEach(item => {
      const row = document.createElement('div'); row.className = 'item';
      const b = document.createElement('button'); b.className = 'main';
      b.innerHTML = `${esc(item.title)}${item.about ? `<small>${esc(item.about)}</small>` : ''}`;
      b.addEventListener('click', () => loadSongFile(item.file));
      row.appendChild(b); box.appendChild(row);
    });
  } catch (e) { box.textContent = 'The song list could not load.'; }
  renderMySongs();
}
function renderMySongs() {
  const box = $('#myList'); box.innerHTML = '';
  const lib = load(LIB) || [];
  if (!lib.length) { box.innerHTML = '<p class="muted small">None yet. In Save, tap "Save to My songs".</p>'; return; }
  lib.forEach((item, idx) => {
    const row = document.createElement('div'); row.className = 'item';
    const b = document.createElement('button'); b.className = 'main';
    b.innerHTML = `${esc(item.title)}<small>${new Date(item.saved).toLocaleDateString()}</small>`;
    b.addEventListener('click', () => loadText(item.text, item.title));
    const del = document.createElement('button'); del.textContent = '✕'; del.setAttribute('aria-label', 'Remove ' + item.title);
    del.addEventListener('click', () => {
      if (!confirm(`Remove "${item.title}" from My songs?`)) return;
      const l = load(LIB) || []; l.splice(idx, 1); localStorage.setItem(LIB, JSON.stringify(l)); renderMySongs();
    });
    row.append(b, del); box.appendChild(row);
  });
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function loadSongFile(file) {
  try {
    const r = await fetch('songs/' + encodeURIComponent(file).replace(/%2F/g, '/'), { cache: 'no-cache' });
    if (!r.ok) throw new Error('missing');
    loadText(await r.text());
  } catch (e) { toast('That song could not load.'); }
}
function loadText(text, titleHint) {
  let s;
  try { s = parseAbc(text); } catch (e) { toast(e.message || 'I could not read that song text.', 4000); return false; }
  player.stop(); setPlaying(false);
  commit(cur => {
    const parts = cur.parts, style = cur.chordStyle, second = cur.secondVoice, loop = cur.loop;
    Object.keys(cur).forEach(k => delete cur[k]);
    Object.assign(cur, newSong(), s, { parts, chordStyle: style, secondVoice: second, loop });
    if (!cur.chordEvery) cur.chordEvery = beatsPerBar(cur.meter);
    if (titleHint && cur.title === 'Untitled') cur.title = titleHint;
  }, { reharm: false });
  ui.selected = null;
  scrollTo({ top: 0, behavior: 'smooth' });
  toast(`Loaded "${song.title}"`);
  return true;
}

// ---- harmony ----
function addHarmony() {
  unlockAudio();
  if (!song.melody.some(n => n.p != null)) { toast('Make a melody first.'); return; }
  commit(s => { s.harmony = true; if (!s.chordEvery) s.chordEvery = bpb(); s.chords = null; });
  ui.pick = null;
  toast('Harmony added. Tap Play to hear it.');
}
function renderHarmony() {
  const on = song.harmony && song.chords;
  $('#harmBtn').textContent = on ? '🎶 Choose all new chords' : '🎶 Add harmony';
  $('#harmBody').hidden = !on;
  if (!on) return;
  const k = ki(), E = song.chordEvery || bpb(), perBar = Math.max(1, Math.round(bpb() / E));
  const grid = $('#chordGrid'); grid.innerHTML = '';
  for (let bar = 0; bar * perBar < song.chords.length; bar++) {
    const box = document.createElement('div'); box.className = 'chordbar';
    box.innerHTML = `<span class="barno">Bar ${bar + 1}</span>`;
    for (let j = 0; j < perBar; j++) {
      const s = bar * perBar + j, c = song.chords[s];
      if (s >= song.chords.length) break;
      const b = document.createElement('button');
      b.dataset.slot = s;
      b.innerHTML = c ? `${chordName(c, k)}<small>${romanFor(c, k) || '&nbsp;'}</small>` : '–';
      if (c && c.locked) b.classList.add('locked');
      if (ui.pick === s) b.setAttribute('aria-pressed', 'true');
      b.setAttribute('aria-label', `Bar ${bar + 1} chord ${c ? chordName(c, k) : 'none'}. Tap to change.`);
      b.addEventListener('click', () => { ui.pick = ui.pick === s ? null : s; renderHarmony(); if (c) previewChord(c); });
      box.appendChild(b);
    }
    grid.appendChild(box);
  }
  const pick = $('#chordPick');
  if (ui.pick == null || !song.chords[ui.pick]) { pick.hidden = true; }
  else {
    const s = ui.pick, cur = song.chords[s];
    pick.hidden = false;
    const sug = suggestions(song, s);
    pick.innerHTML = `<p>Bar ${Math.floor(s / perBar) + 1}: now ${chordName(cur, k)}. Try:</p><div class="choices"></div><div class="grid2"><button data-act="hear">▶ Hear it</button><button data-act="close" class="primary">Done</button></div>`;
    const ch = pick.querySelector('.choices');
    sug.forEach(c => {
      const b = document.createElement('button');
      b.innerHTML = `${c.name}<small>${c.roman || '&nbsp;'}</small>`;
      b.addEventListener('click', () => { previewChord(c); commit(so => { so.chords[s] = { root: c.root, q: c.q, locked: true }; }); });
      ch.appendChild(b);
    });
    pick.querySelector('[data-act=hear]').addEventListener('click', () => playBars(s));
    pick.querySelector('[data-act=close]').addEventListener('click', () => { ui.pick = null; renderHarmony(); });
  }
  setPressed('#everySeg', 'every', E >= bpb() ? 'bar' : 'half');
  setPressed('#styleSeg', 'style', song.chordStyle || 'held');
  setPressed('#secondSeg', 'second', song.secondVoice || 'auto');
}
function previewChord(c) {
  unlockAudio();
  const t = getCtx().currentTime + 0.02;
  const pcs = [0, ...({ maj: [4, 7], min: [3, 7], dim: [3, 6], aug: [4, 8], '7': [4, 7, 10], m7: [3, 7, 10], maj7: [4, 7, 11], sus4: [5, 7], b5: [4, 6] }[c.q])];
  const root = 48 + c.root;
  pcs.forEach(i => playNote(song.parts.chords.inst, root + i + 12, t, 0.9, 0.7, bus('chords', song.parts.chords.vol)));
  playNote('bass', 36 + c.root, t, 0.9, 0.7, bus('bass', song.parts.bass.vol));
}
function playBars(slot) {
  const E = song.chordEvery || bpb();
  const from = Math.max(0, (slot - 1) * E), to = (slot + 2) * E;
  const parts = buildParts(song);
  const ev = [];
  Object.entries(parts).forEach(([name, list]) => list.forEach(e => { if (e.t + e.d > from && e.t < to) ev.push({ ...e, t: e.t - from, d: Math.min(e.d, to - e.t), part: name }); }));
  unlockAudio(); player.onTick = null;
  player.start(ev.filter(e => e.t >= 0), to - from, song.tempo, song.parts, false);
  setPlaying(true); player.onEnd = () => setPlaying(false);
}

// ---- sound ----
function renderSound() {
  $('#tempoVal').textContent = song.tempo;
  setPressed('#loopSeg', 'loop', song.loop ? '1' : '0');
  const list = $('#partList'); list.innerHTML = '';
  Object.keys(PART_NAMES).forEach(name => {
    const cfg = song.parts[name];
    const needsHarm = name !== 'melody' && !song.harmony;
    const row = document.createElement('div'); row.className = 'part' + (needsHarm ? ' na' : '');
    const opts = Object.entries(INSTRUMENTS).map(([k, v]) => `<option value="${k}" ${k === cfg.inst ? 'selected' : ''}>${v.label}</option>`).join('');
    const vols = [[0.4, 'Soft'], [0.7, 'Medium'], [1, 'Loud']].map(([v, l]) => `<option value="${v}" ${Math.abs((cfg.vol ?? 1) - v) < 0.16 ? 'selected' : ''}>${l}</option>`).join('');
    row.innerHTML = `<h3>${PART_NAMES[name]}${needsHarm ? '<br><span class="muted small">Add harmony first</span>' : ''}</h3>
      <button class="onoff" aria-pressed="${cfg.on}" aria-label="${PART_NAMES[name]} on or off">${cfg.on ? 'On' : 'Off'}</button>
      <label>Instrument<select data-k="inst">${opts}</select></label>
      <label>Loudness<select data-k="vol">${vols}</select></label>`;
    row.querySelector('.onoff').addEventListener('click', () => { cfg.on = !cfg.on; save(); renderSound(); });
    row.querySelectorAll('select').forEach(sel => sel.addEventListener('change', () => {
      cfg[sel.dataset.k] = sel.dataset.k === 'vol' ? +sel.value : sel.value; save();
      if (getCtx() && sel.dataset.k === 'vol') bus(name, cfg.vol);
    }));
    list.appendChild(row);
  });
}
function setTempo(v) {
  song.tempo = Math.max(40, Math.min(200, v));
  player.setTempo(song.tempo); save(); renderSound(); renderSheet();
}

// ---- play ----
function setPlaying(on) {
  const b = $('#playBtn');
  b.classList.toggle('playing', on); b.textContent = on ? '▶ Playing' : '▶ Play';
  if (!on) { highlight(-1); markSlot(-1); }
}
function play() {
  unlockAudio();
  if (!song.melody.length) { toast('There is nothing to play yet. Make a melody first.'); return; }
  const parts = buildParts(song);
  const ev = [];
  Object.entries(parts).forEach(([name, list]) => list.forEach(e => ev.push({ ...e, part: name, v: PART_VEL[name] / 110 })));
  const mel = []; let t = 0; song.melody.forEach((n, i) => { mel.push({ t, e: t + n.d, i }); t += n.d; });
  const E = song.chordEvery || bpb();
  player.onTick = beat => {
    const m = mel.find(x => beat >= x.t && beat < x.e);
    highlight(m && song.melody[m.i].p != null ? m.i : -1);
    if (song.harmony && ui.tab === 'harmony') markSlot(Math.floor(beat / E));
  };
  player.onEnd = () => setPlaying(false);
  player.start(ev, songLengthBeats(song), song.tempo, song.parts, !!song.loop);
  setPlaying(true);
}
function markSlot(s) {
  if (s === lastSlotHl) return;
  $$('#chordGrid button.now').forEach(b => b.classList.remove('now'));
  lastSlotHl = s;
  const b = document.querySelector(`#chordGrid button[data-slot="${s}"]`); if (b) b.classList.add('now');
}
function stop() { player.stop(); setPlaying(false); }

// ---- save / export ----
function midiBytes() {
  const parts = buildParts(song);
  const tracks = Object.keys(PART_NAMES).filter(n => parts[n].length && (n === 'melody' || song.parts[n].on)).map(n => ({
    name: PART_NAMES[n], channel: PART_CH[n], program: INSTRUMENTS[song.parts[n].inst].gm,
    notes: parts[n].map(e => ({ ...e, v: PART_VEL[n] })),
  }));
  return writeMidi({ title: song.title, tempo: song.tempo, meter: song.meter, tracks });
}
const fileName = ext => ((song.title || '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'song') + ext;
function exportMidi() {
  if (!song.melody.length) { toast('Make a melody first.'); return; }
  const blob = new Blob([midiBytes()], { type: 'audio/midi' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fileName('.mid');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('MIDI file saved. Open it in GarageBand.');
}
async function shareMidi() {
  const file = new File([midiBytes()], fileName('.mid'), { type: 'audio/midi' });
  try { await navigator.share({ files: [file], title: song.title }); } catch (e) { /* cancelled */ }
}
const songText = () => writeAbc(song, { barsPerLine: 4 }).text;
async function copyText() {
  const txt = songText();
  try { await navigator.clipboard.writeText(txt); toast('Song text copied. Paste it in a message to Grok Bot.'); }
  catch (e) {
    const ta = $('#exportText'); ta.value = txt; ta.closest('details').open = true; ta.select();
    try { document.execCommand('copy'); toast('Song text copied.'); } catch (e2) { toast('Select the text below and copy it.'); }
  }
}
async function pasteAndLoad() {
  try {
    const txt = await navigator.clipboard.readText();
    if (!txt.trim()) { toast('The clipboard is empty.'); return; }
    if (loadText(txt)) { $('#importText').value = ''; ui.tab = 'melody'; renderTabs(); }
  } catch (e) { toast('Please paste into the box below, then tap Load.', 3500); $('#importText').focus(); }
}

// ---- tabs and rendering ----
function setPressed(sel, key, val) { $$(sel + ' button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset[key] === String(val)))); }
function renderTabs() {
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === ui.tab)));
  $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + ui.tab));
  $$('.method').forEach(m => m.classList.toggle('active', m.id === 'm-' + ui.method));
  setPressed('#methodSeg', 'method', ui.method);
  save();
}
function renderMelodyPanel() {
  $('#keySel').value = song.tonic; $('#modeSel').value = song.mode; $('#meterSel').value = song.meter.join('/');
  setPressed('#durSeg', 'dur', ui.dur); setPressed('#padSeg', 'pad', ui.pad);
  setPressed('#moodSeg', 'mood', ui.mood); setPressed('#barsSeg', 'bars', ui.bars); setPressed('#formSeg', 'form', ui.form);
  setPressed('#snapSeg', 'snap', ui.snap ? '1' : '0');
  renderPad(); renderSelBox();
}
function renderSave() {
  $('#titleInput').value = song.title || '';
  $('#exportText').value = songText();
}
function renderAll() {
  renderSheet(); renderTabs(); renderMelodyPanel(); renderHarmony(); renderSound(); renderSave();
  $('#undoBtn').disabled = !history.length;
}

function changeKey(tonic, mode) {
  const oldK = ki(), oldBase = song.tonic + 60;
  let newBase = tonic + 60; if (newBase - oldBase > 6) newBase -= 12; if (oldBase - newBase > 6) newBase += 12;
  const newK = keyInfo(tonic, mode);
  commit(s => {
    s.melody = s.melody.map(n => {
      if (n.p == null) return n;
      const d = midiToDegree(n.p, oldK, oldBase);
      const off = n.p - degreeToMidi(d, oldK, oldBase);
      return { ...n, p: degreeToMidi(d, newK, newBase) + off };
    });
    s.tonic = tonic; s.mode = mode; if (s.chords) s.chords = null;
  });
}

function init() {
  $('#keySel').innerHTML = KEY_NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
  $('#modeSel').innerHTML = Object.entries(MODES).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join('');
  $('#notation').addEventListener('click', sheetTap);
  $('#playBtn').addEventListener('click', play);
  $('#stopBtn').addEventListener('click', stop);
  $('#undoBtn').addEventListener('click', undo);
  $$('.tabs button').forEach(b => b.addEventListener('click', () => { ui.tab = b.dataset.tab; renderTabs(); if (ui.tab === 'harmony') renderHarmony(); }));
  $$('#methodSeg button').forEach(b => b.addEventListener('click', () => { ui.method = b.dataset.method; renderTabs(); if (ui.method === 'keys') renderPad(); }));
  $('#keySel').addEventListener('change', e => changeKey(+e.target.value, song.mode));
  $('#modeSel').addEventListener('change', e => changeKey(song.tonic, e.target.value));
  $('#meterSel').addEventListener('change', e => commit(s => { s.meter = e.target.value.split('/').map(Number); s.chordEvery = beatsPerBar(s.meter); s.chords = null; }));
  $$('#durSeg button').forEach(b => b.addEventListener('click', () => { ui.dur = +b.dataset.dur; setPressed('#durSeg', 'dur', ui.dur); save(); }));
  $$('#padSeg button').forEach(b => b.addEventListener('click', () => { ui.pad = b.dataset.pad; ui.octave = 0; renderMelodyPanel(); save(); }));
  $('#octDown').addEventListener('click', () => { if (ui.octave > -2) ui.octave--; renderPad(); save(); });
  $('#octUp').addEventListener('click', () => { if (ui.octave < 2) ui.octave++; renderPad(); save(); });
  $('#restBtn').addEventListener('click', () => commit(s => s.melody.push({ p: null, d: ui.dur })));
  $('#delLastBtn').addEventListener('click', () => { if (song.melody.length) commit(s => s.melody.pop()); });
  $('#clearBtn').addEventListener('click', () => { if (song.melody.length) { commit(s => { s.melody = []; s.chords = null; s.harmony = false; }); toast('Cleared. Tap Undo to bring it back.'); } });
  $$('#selBox [data-sel]').forEach(b => b.addEventListener('click', () => selAction(b.dataset.sel)));
  $('#humBtn').addEventListener('click', humToggle);
  $$('#snapSeg button').forEach(b => b.addEventListener('click', () => { ui.snap = b.dataset.snap === '1'; setPressed('#snapSeg', 'snap', ui.snap ? '1' : '0'); save(); }));
  $('#humAgain').addEventListener('click', () => { $('#humResult').hidden = true; humToggle(); });
  $('#humListen').addEventListener('click', () => humResult && playMelodyOnly(humResult));
  $('#humUse').addEventListener('click', () => { if (!humResult) return; const m = humResult; commit(s => { s.melody = m.map(n => ({ ...n })); }); $('#humResult').hidden = true; scrollTo({ top: 0, behavior: 'smooth' }); toast('Your melody is in.'); });
  $('#humAdd').addEventListener('click', () => { if (!humResult) return; const m = humResult; commit(s => { s.melody.push(...m.map(n => ({ ...n }))); }); $('#humResult').hidden = true; toast('Added to the end.'); });
  $$('#moodSeg button').forEach(b => b.addEventListener('click', () => { ui.mood = b.dataset.mood; renderMelodyPanel(); save(); }));
  $$('#barsSeg button').forEach(b => b.addEventListener('click', () => { ui.bars = +b.dataset.bars; renderMelodyPanel(); save(); }));
  $$('#formSeg button').forEach(b => b.addEventListener('click', () => { ui.form = b.dataset.form; renderMelodyPanel(); save(); }));
  $('#writeBtn').addEventListener('click', writeForMe);
  $('#harmBtn').addEventListener('click', addHarmony);
  $('#harmOff').addEventListener('click', () => commit(s => { s.harmony = false; s.chords = null; }));
  $$('#everySeg button').forEach(b => b.addEventListener('click', () => commit(s => { const B = beatsPerBar(s.meter); s.chordEvery = b.dataset.every === 'bar' ? B : (B % 2 === 0 ? B / 2 : 1); s.chords = null; ui.pick = null; })));
  $$('#styleSeg button').forEach(b => b.addEventListener('click', () => commit(s => { s.chordStyle = b.dataset.style; }, { reharm: false })));
  $$('#secondSeg button').forEach(b => b.addEventListener('click', () => commit(s => { s.secondVoice = b.dataset.second; s.parts.second.on = true; }, { reharm: false })));
  $('#tempoDown').addEventListener('click', () => setTempo(song.tempo - 5));
  $('#tempoUp').addEventListener('click', () => setTempo(song.tempo + 5));
  $$('#loopSeg button').forEach(b => b.addEventListener('click', () => { song.loop = b.dataset.loop === '1'; player.loop = song.loop; save(); renderSound(); }));
  $('#titleInput').addEventListener('change', e => commit(s => { s.title = e.target.value.trim() || 'My song'; }, { reharm: false }));
  $('#midiBtn').addEventListener('click', exportMidi);
  if (navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(4)], 'a.mid', { type: 'audio/midi' })] })) {
    $('#shareBtn').hidden = false; $('#shareBtn').addEventListener('click', shareMidi);
  }
  $('#copyBtn').addEventListener('click', copyText);
  $('#pasteBtn').addEventListener('click', pasteAndLoad);
  $('#importBtn').addEventListener('click', () => { const t = $('#importText').value; if (!t.trim()) { toast('Paste song text into the box first.'); return; } if (loadText(t)) { $('#importText').value = ''; ui.tab = 'melody'; renderTabs(); } });
  $('#keepBtn').addEventListener('click', () => {
    const lib = load(LIB) || [];
    const i = lib.findIndex(x => x.title === song.title);
    const item = { title: song.title, text: songText(), saved: Date.now() };
    if (i >= 0) lib[i] = item; else lib.unshift(item);
    localStorage.setItem(LIB, JSON.stringify(lib)); renderMySongs();
    toast(`Saved "${song.title}" to My songs.`);
  });
  $('#newBtn').addEventListener('click', () => { stop(); commit(s => { const parts = s.parts; Object.keys(s).forEach(k => delete s[k]); Object.assign(s, newSong(), { parts }); }, { reharm: false }); ui.tab = 'melody'; renderTabs(); toast('New song. Tap Undo to go back.'); });
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.code === 'Space') { e.preventDefault(); player.playing ? stop() : play(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undo(); }
  });
  let rw; window.addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(() => { renderSheet(); renderPad(); }, 250); });
  renderAll();
  renderSongs();
  // Links: ?song=file.abc loads from the songs folder; #abc=... loads song text
  const params = new URLSearchParams(location.search);
  if (params.get('song')) loadSongFile(params.get('song'));
  else if (location.hash.startsWith('#abc=')) { loadText(decodeURIComponent(location.hash.slice(5))); history.length = 0; }
  if (!song.melody.length && !params.get('song') && !location.hash) { ui.method = ui.method || 'keys'; renderTabs(); }
}
init();
window.__composer = { get song() { return song; }, abcWarnings: () => (visual && visual.warnings) || [], loadText, play, stop, midiBytes, songText, writeForMe, addHarmony, framesToMelody, ki };
