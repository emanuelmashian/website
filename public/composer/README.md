# Composer (v1)

Static, no build step. Serve the folder as-is (e.g. at /website/composer/). All paths are relative.
Library: abcjs 6.7.3 (vendor/, MIT) for sheet music. Audio is plain Web Audio (no samples).

## Song text format = ABC notation (subset)
```
X:1
T:Evening in Shur
M:4/4            meter (4/4, 3/4, 2/4, 6/8 ...)
L:1/8            default note length (1/8 or 1/4 are easiest)
Q:1/4=72         tempo, quarter notes per minute
%%composer-mode shur      optional: major minor harmonic dorian mixolydian shur chahargah
%%composer-chords 4       optional: beats per chord slot (written automatically)
K:D phr          key: D, Dm, D dor, D phr, D mix ... (must be the last header line)
"Dm"D2 EF G2 FE | D4 z2 CD | EF GA GF ED | E4 D4 |]
```
- Notes: C D E F G A B = octave from middle C; c d e ... = octave above; C, = below; c' = higher still.
- Accidentals: ^C sharp, _B flat, =B natural (they last until the next bar line, as in normal notation).
- Length multiplies L: A2 = twice, A3 = dotted, A/ = half, A3/2. z = rest. A- A = tie. (3ABC = triplet. A>B dotted pair.
- Chord symbols in quotes before a note ("Am", "G7", "F#m", "Bbmaj7", "Edim") become locked chords.
- |: ... :| repeats are expanded once. First/second endings, grace notes and decorations are ignored.
- Without %%composer-mode the scale comes from K: (phr = Shur, maj/min/dor/mix as named).

## Adding a song
Put `my-song.abc` in songs/ and add `{ "file": "my-song.abc", "title": "...", "about": "..." }` to songs/index.json.
Direct link: `.../composer/?song=my-song.abc`. A link with the text itself: `.../composer/#abc=<encodeURIComponent(text)>`.
