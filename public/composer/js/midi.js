// Standard MIDI File (format 1) writer. One track per part.
const PPQ = 480;
function vlq(n) {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}
const str = s => Array.from(new TextEncoder().encode(s));
function track(events) {
  // events: [{tick, data:[...]}] sorted
  const out = [];
  let last = 0;
  for (const e of events) { out.push(...vlq(e.tick - last), ...e.data); last = e.tick; }
  out.push(0, 0xff, 0x2f, 0);
  return [0x4d, 0x54, 0x72, 0x6b, (out.length >>> 24) & 255, (out.length >>> 16) & 255, (out.length >>> 8) & 255, out.length & 255, ...out];
}
// tracks: [{name, program, channel, notes:[{t,d,p,v}]}]  (t,d in beats)
export function writeMidi({ title, tempo, meter, tracks }) {
  const t0 = [];
  const name = str(title || 'Song');
  t0.push({ tick: 0, data: [0xff, 0x03, ...vlq(name.length), ...name] });
  const us = Math.round(60000000 / tempo);
  t0.push({ tick: 0, data: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  t0.push({ tick: 0, data: [0xff, 0x58, 0x04, meter[0], Math.round(Math.log2(meter[1])), 24, 8] });
  const chunks = [track(t0)];
  for (const tr of tracks) {
    const ev = [];
    const nm = str(tr.name);
    ev.push({ tick: 0, ord: 0, data: [0xff, 0x03, ...vlq(nm.length), ...nm] });
    ev.push({ tick: 0, ord: 1, data: [0xc0 | tr.channel, tr.program & 127] });
    for (const n of tr.notes) {
      const on = Math.round(n.t * PPQ), off = Math.max(on + 1, Math.round((n.t + n.d) * PPQ) - 1);
      const p = Math.max(0, Math.min(127, Math.round(n.p)));
      ev.push({ tick: on, ord: 3, data: [0x90 | tr.channel, p, Math.max(1, Math.min(127, n.v || 90))] });
      ev.push({ tick: off, ord: 2, data: [0x80 | tr.channel, p, 0] });
    }
    ev.sort((a, b) => a.tick - b.tick || a.ord - b.ord);
    chunks.push(track(ev));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, (PPQ >> 8) & 255, PPQ & 255];
  return new Uint8Array([...head, ...chunks.flat()]);
}
