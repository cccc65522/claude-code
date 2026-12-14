import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harmonize, vocabulary, alternatives, fitScore, slotWeights, withQuality } from '../../js/core/harmony.js';
import { mel, TWINKLE } from '../fixtures/melody.js';

/** Chart text: one chord per bar, or two when it changes in the middle. */
function chart(r, bars) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    const a = r.slots[2 * b], c = r.slots[2 * b + 1];
    out.push(a.id === c.id ? a.name : `${a.name} ${c.name}`);
  }
  return out.join(' | ');
}
const C = { root: 0, scale: 'major', fromBar: 0 };

test('vocabulary: diatonic chords of the key with names and roman numerals', () => {
  const v = vocabulary(0, 'major');
  assert.deepEqual(v.slice(0, 6).map(c => `${c.roman}=${c.name}`), ['I=C', 'ii=Dm', 'iii=Em', 'IV=F', 'V=G', 'vi=Am']);
  const am = vocabulary(9, 'minor');
  assert.deepEqual(am.filter(c => ['i', 'iv', 'V', 'VI', 'III', 'VII'].includes(c.roman)).map(c => c.name), ['Am', 'C', 'Dm', 'E', 'F', 'G']);
  // Pentatonic and blues borrow from their parent scale.
  assert.equal(vocabulary(7, 'pentatonic')[0].name, 'G');
  assert.equal(vocabulary(4, 'blues')[0].name, 'Em');
  assert.deepEqual(withQuality(v[4], 'dom7').tones, [7, 11, 2, 5]);
  assert.equal(withQuality(v[4], 'dom7').name, 'G7');
});

test('fit: chord tones on strong beats score high, clashing notes low', () => {
  const w = slotWeights(mel('E4:4 G4:4'), 0, 8);
  const [cMaj, , , fMaj] = vocabulary(0, 'major');
  assert.ok(fitScore(cMaj, w, 0, 'major') > 1.5);
  assert.ok(fitScore(fMaj, w, 0, 'major') < 0);
  assert.equal(fitScore(cMaj, new Array(12).fill(0), 0, 'major'), 0);
  // A note held into the slot counts for less than one struck in it.
  const held = slotWeights([{ step: 0, len: 16, pitch: 64 }], 8, 16)[4];
  const struck = slotWeights([{ step: 8, len: 8, pitch: 64 }], 8, 16)[4];
  assert.ok(held < struck);
});

test('twinkle twinkle gets its textbook harmony', () => {
  assert.equal(chart(harmonize(TWINKLE, { ...C, bars: 12 }), 12),
    'C | F C | F C | G C | C F | C G | C F | C G | C | F C | F C | G C');
});

test('one chord per bar when asked; every half bar when asked', () => {
  const bar = harmonize(TWINKLE, { ...C, bars: 12, rhythm: 'bar' });
  for (let k = 0; k < 24; k += 2) assert.equal(bar.slots[k].id, bar.slots[k + 1].id);
  assert.equal(bar.chords.length <= 12, true);
  const half = harmonize(TWINKLE, { ...C, bars: 12, rhythm: 'half' });
  assert.ok(half.chords.length > harmonize(TWINKLE, { ...C, bars: 12 }).chords.length - 1);
});

test('minor key: i iv V i, with the raised leading tone heard as V', () => {
  const r = harmonize(mel('A4:4 C5:4 E5:4 C5:4 | D5:4 F5:4 A5:4 F5:4 | E5:4 G#5:4 B5:4 G#5:4 | A5:16'), { root: 9, scale: 'minor', fromBar: 0, bars: 4 });
  assert.equal(chart(r, 4), 'Am | Dm | E | Am');
  assert.deepEqual(r.slots.map(c => c.roman).filter((_, k) => k % 2 === 0), ['i', 'iv', 'V', 'i']);
});

test('an out-of-key note brings in a secondary dominant that resolves', () => {
  const r = harmonize(mel('C5:8 E5:8 | G#4:8 B4:8 | A4:8 C5:8 | D5:8 F5:4 B4:4 | C5:16'), { ...C, bars: 5 });
  assert.equal(chart(r, 5), 'C | E | Am | Dm G | C');
  assert.equal(r.slots[2].roman, 'III');
});

test('the same tune in another key gets the same harmony, transposed', () => {
  const base = harmonize(TWINKLE, { ...C, bars: 12 });
  for (const shift of [2, 5, 7, -3]) {
    const moved = TWINKLE.map(n => ({ ...n, pitch: n.pitch + shift }));
    const r = harmonize(moved, { ...C, root: (shift + 12) % 12, bars: 12 });
    assert.deepEqual(r.slots.map(c => c.roman), base.slots.map(c => c.roman), `shift ${shift}`);
  }
});

test('the melody can start later in the song, and the chord spans land on the song timeline', () => {
  const r = harmonize(mel('C4:4 C4:4 G4:4 G4:4 | A4:4 A4:4 G4:8 | F4:4 F4:4 E4:4 E4:4 | D4:4 D4:4 C4:8', 64), { ...C, fromBar: 4, bars: 4 });
  assert.equal(chart(r, 4), 'C | F C | F C | G C');
  assert.equal(r.chords[0].step, 64);
  assert.equal(r.chords.reduce((s, c) => s + c.len, 0), 64);
  for (let i = 1; i < r.chords.length; i++) assert.equal(r.chords[i].step, r.chords[i - 1].step + r.chords[i - 1].len);
});

test('no melody at all: still a progression that starts and ends at home', () => {
  for (const [root, scale, home] of [[0, 'major', 'C'], [9, 'minor', 'Am'], [2, 'dorian', 'Dm']]) {
    const r = harmonize([], { root, scale, fromBar: 0, bars: 8 });
    assert.equal(r.slots[0].name, home);
    assert.equal(r.slots[15].name, home);
    assert.ok(new Set(r.slots.map(c => c.id)).size >= 3, `${scale}: some movement`);
  }
});

test('a chord fixed by the user stays, and the rest is re-chosen around it', () => {
  const v = vocabulary(0, 'major');
  const am = v.find(c => c.name === 'Am').id;
  const fixed = []; fixed[2] = am; fixed[3] = am;
  const r = harmonize(TWINKLE, { ...C, bars: 12, fixed });
  assert.equal(r.slots[2].name, 'Am');
  assert.equal(r.slots[3].name, 'Am');
  assert.equal(r.slots[0].name, 'C');
});

test('alternatives for a bar: the best fit first, all chords offered', () => {
  const r = harmonize(TWINKLE, { ...C, bars: 12 });
  const alt = alternatives(TWINKLE, r.slots, 6, 8, { ...C }); // bar 4: D D C-
  assert.equal(alt.length, vocabulary(0, 'major').length);
  assert.ok(['G', 'Dm'].includes(alt[0].chord.name), alt.map(a => a.chord.name).join());
  for (let i = 1; i < alt.length; i++) assert.ok(alt[i - 1].score >= alt[i].score);
});

test('most strong-beat melody notes are chord tones (the rest are passing tones)', () => {
  const tunes = [
    [TWINKLE, C, 12],
    [mel('E4:4 E4:4 F4:4 G4:4 | G4:4 F4:4 E4:4 D4:4 | C4:4 C4:4 D4:4 E4:4 | E4:6 D4:2 D4:8 | E4:4 E4:4 F4:4 G4:4 | G4:4 F4:4 E4:4 D4:4 | C4:4 C4:4 D4:4 E4:4 | D4:6 C4:2 C4:8'), C, 8]
  ];
  for (const [notes, key, bars] of tunes) {
    const r = harmonize(notes, { ...key, bars });
    const strong = notes.filter(n => n.step % 8 === 0);
    const hit = strong.filter(n => {
      const c = r.chords.find(ch => n.step >= ch.step && n.step < ch.step + ch.len);
      return c.tones.includes(n.pitch % 12);
    });
    assert.ok(hit.length / strong.length >= 0.8, `${hit.length}/${strong.length}`);
  }
});
