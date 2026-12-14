import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harmonize } from '../../js/core/harmony.js';
import { accompany, applyAccompaniment, buildTrack, voicings, voiceLead, melodyOf, STYLES, ACC_PREFIX } from '../../js/core/accompany.js';
import { createSong, makeTrack, makePattern, addNote, placeClip, normalizeSong, songEndBar } from '../../js/core/song.js';
import { collectEvents } from '../../js/core/schedule.js';
import { packSong, unpackSong } from '../../js/core/share.js';
import { mel, TWINKLE } from '../fixtures/melody.js';

const KEY = { root: 0, scale: 'major' };
const gen = (style, notes = TWINKLE, bars = 12, fromBar = 0) => {
  const h = harmonize(notes, { ...KEY, fromBar, bars });
  return { h, r: accompany({ chords: h.chords, melody: notes, fromBar, bars, style }) };
};
const chordAt = (chords, step) => chords.find(c => step >= c.step && step < c.step + c.len);

test('voicings: every close position of a chord inside the range', () => {
  const v = voicings([0, 4, 7], 55, 74);
  assert.ok(v.some(x => x.join() === '55,60,64')); // G3 C4 E4
  assert.ok(v.some(x => x.join() === '60,64,67'));
  for (const x of v) {
    assert.ok(x[0] >= 55 && x[x.length - 1] <= 74);
    assert.deepEqual(x.map(p => p % 12).sort(), [0, 4, 7]);
    assert.ok(x[x.length - 1] - x[0] < 12);
  }
});

test('voice leading: C to F to G moves each voice a step or two, and stays under the melody', () => {
  const c = voiceLead([0, 4, 7], null, { lo: 55, hi: 74 });
  const f = voiceLead([5, 9, 0], c, { lo: 55, hi: 74 });
  const g = voiceLead([7, 11, 2], f, { lo: 55, hi: 74 });
  const moved = (a, b) => b.reduce((s, p) => s + Math.min(...a.map(q => Math.abs(p - q))), 0);
  assert.ok(moved(c, f) <= 4, `${c} -> ${f}`);
  assert.ok(moved(f, g) <= 6, `${f} -> ${g}`);
  const under = voiceLead([0, 4, 7], null, { lo: 55, hi: 74, under: 67 });
  assert.ok(under[under.length - 1] < 67);
});

test('every style: drums, bass and chord parts, all inside the melody\'s bars', () => {
  for (const style of Object.keys(STYLES)) {
    const { r } = gen(style);
    assert.equal(r.parts[0].name, '鼓');
    assert.equal(r.parts[1].name, '贝斯');
    assert.ok(r.parts.length >= 3, style);
    for (const p of r.parts) {
      assert.ok(p.items.length > 0, `${style} ${p.name}`);
      for (const it of p.items) {
        assert.ok(it.step >= 0 && it.step + (it.len || 1) <= 12 * 16, `${style} ${p.name} ${it.step}`);
        assert.ok(it.vel > 0 && it.vel <= 1);
      }
    }
  }
});

test('bass: the chord root on every chord change, low and in one register', () => {
  for (const style of Object.keys(STYLES)) {
    const { h, r } = gen(style);
    const bass = r.parts[1].items;
    for (const n of bass) assert.ok(n.pitch >= 33 && n.pitch <= 55, `${style} ${n.pitch}`);
    for (const c of h.chords) {
      const first = bass.filter(n => n.step >= c.step && n.step < c.step + c.len).sort((a, b) => a.step - b.step)[0];
      if (!first) continue; // e.g. off-beat bass waits for its first off-beat
      assert.equal(first.pitch % 12, c.root, `${style}: chord ${c.name} at ${c.step} starts with ${first.pitch}`);
    }
    // Notes never overlap (one string).
    const sorted = [...bass].sort((a, b) => a.step - b.step);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].step >= sorted[i - 1].step + sorted[i - 1].len, `${style} overlap at ${sorted[i].step}`);
  }
});

test('bass approach notes lead a half step into the next chord', () => {
  const { h, r } = gen('pop');
  const bass = r.parts[1].items;
  let approaches = 0;
  for (const n of bass) {
    const end = n.step + n.len;
    const next = chordAt(h.chords, end), cur = chordAt(h.chords, n.step);
    if (n.step % 16 === 14 && next && next !== cur && next.root !== cur.root) {
      const following = bass.find(m => m.step === end);
      assert.equal(following.pitch - n.pitch, 1, `approach at ${n.step}`);
      approaches++;
    }
  }
  assert.ok(approaches >= 3);
});

test('chord parts play only chord tones, under the melody', () => {
  for (const style of Object.keys(STYLES)) {
    const { h, r } = gen(style);
    for (const part of r.parts.slice(2)) {
      for (const n of part.items) {
        const c = chordAt(h.chords, n.step);
        const tones = style === 'lofi' ? null : c.tones;
        if (tones) assert.ok(tones.includes(n.pitch % 12), `${style} ${part.name}: ${n.pitch} in ${c.name}`);
        const mel = TWINKLE.filter(m => m.step < c.step + c.len && m.step + m.len > c.step);
        const low = Math.min(...mel.map(m => m.pitch));
        if (part.name !== '琶音') assert.ok(n.pitch < low || n.pitch < 57, `${style} ${part.name}: ${n.pitch} above melody ${low} at ${n.step}`);
      }
    }
  }
});

test('lo-fi voices sevenths and swings', () => {
  const { r } = gen('lofi');
  assert.equal(r.swing, 0.18);
  const first = r.parts[2].items.filter(n => n.step === 0).map(n => n.pitch % 12).sort((a, b) => a - b);
  assert.deepEqual(first, [0, 4, 7, 11]); // Cmaj7
});

test('drums: a fill closes every 4-bar phrase and the last bar is one hit', () => {
  const { r } = gen('pop');
  const d = r.parts[0].items;
  const bar = b => d.filter(x => Math.floor(x.step / 16) === b);
  const sig = b => bar(b).map(x => `${x.step % 16}${x.row}`).sort().join();
  assert.equal(sig(0), sig(1));
  assert.notEqual(sig(3), sig(0));
  assert.equal(sig(3), sig(7));
  assert.deepEqual(bar(11).map(x => x.step % 16), [0, 0]);
  const noEnding = accompany({ chords: harmonize(TWINKLE, { ...KEY, fromBar: 0, bars: 12 }).chords, melody: TWINKLE, fromBar: 0, bars: 12, style: 'pop', ending: false });
  assert.ok(noEnding.parts[0].items.filter(x => x.step >= 176).length > 2);
});

test('the same input gives the same accompaniment', () => {
  assert.deepEqual(gen('folk').r, gen('folk').r);
});

test('into the song: repeats share patterns, old accompaniment is replaced, loop and swing set', () => {
  const song = createSong({ bpm: 100, root: 0, scale: 'major' });
  const lead = makeTrack('synth', { name: '旋律' });
  const p = makePattern('synth', 4, '旋律');
  for (const n of TWINKLE.slice(0, 13)) addNote(p, n); // first 4 bars
  lead.patterns = [p];
  placeClip(lead, 4, p.id);
  placeClip(lead, 8, p.id);
  song.tracks.push(lead);
  const m = melodyOf(lead, p.id);
  assert.deepEqual([m.fromBar, m.bars, m.placed], [4, 8, true]);
  assert.equal(m.notes[0].step, 64);
  const h = harmonize(m.notes, { ...KEY, fromBar: m.fromBar, bars: m.bars });
  const r = accompany({ chords: h.chords, melody: m.notes, fromBar: 4, bars: 8, style: 'lofi', ending: false });
  const added = applyAccompaniment(song, r, { fromBar: 4, bars: 8 });
  assert.equal(song.tracks.length, 1 + added.length);
  assert.ok(added.every(t => t.name.startsWith(ACC_PREFIX)));
  assert.deepEqual(song.loop, { on: true, start: 4, end: 12 });
  assert.equal(song.swing, 0.18);
  // The melody repeats, so most bars repeat and share patterns (the final cadence differs).
  const keys = added.find(t => t.name === ACC_PREFIX + '电钢');
  assert.ok(keys.patterns.length <= 5 && keys.patterns.length < keys.clips.length, `${keys.patterns.length} patterns`);
  assert.equal(keys.clips[0].bar, 4);
  const drums = added.find(t => t.kind === 'drums');
  assert.ok(drums.patterns.length <= 2);
  // What plays is exactly what was generated.
  const ev = collectEvents(song, 0, songEndBar(song) * 16).filter(e => e.track === keys.id);
  assert.equal(ev.length, r.parts.find(x => x.name === '电钢').items.length);
  // Generating again replaces, never piles up; other tracks can be muted so only melody and backing play.
  const other = makeTrack('drums', { name: '旧鼓' });
  song.tracks.splice(1, 0, other);
  applyAccompaniment(song, accompany({ chords: h.chords, melody: m.notes, fromBar: 4, bars: 8, style: 'edm' }), { fromBar: 4, bars: 8, soloWith: lead.id });
  assert.equal(other.mute, true);
  assert.equal(lead.mute, false);
  song.tracks.splice(1, 1);
  assert.deepEqual(song.tracks.map(t => t.name), ['旋律', '伴奏·鼓', '伴奏·贝斯', '伴奏·琶音', '伴奏·铺底']);
  assert.equal(song.tracks.find(t => t.name === '伴奏·琶音').arp.on, true);
  // Still a valid song, and it survives a share link.
  const again = normalizeSong(JSON.parse(JSON.stringify(song)));
  assert.equal(again.tracks.length, 5);
  assert.equal(unpackSong(JSON.parse(JSON.stringify(packSong(song)))).tracks.length, 5);
  // Too many tracks: refused with a reason.
  const full = createSong();
  for (let i = 0; i < 14; i++) full.tracks.push(makeTrack('synth'));
  assert.throws(() => applyAccompaniment(full, r, { fromBar: 4, bars: 8 }), /音轨太多/);
});

test('a melody that is not in the arrangement yet is read from its pattern at bar 1', () => {
  const t = makeTrack('synth');
  addNote(t.patterns[0], { step: 0, len: 4, pitch: 60 });
  const m = melodyOf(t, t.patterns[0].id);
  assert.deepEqual([m.fromBar, m.bars, m.placed, m.notes.length], [0, 1, false, 1]);
});

test('a new pattern on a track that already has clips is read on its own and goes after the song', () => {
  const t = makeTrack('synth');
  addNote(t.patterns[0], { step: 0, len: 16, pitch: 48 });
  placeClip(t, 0, t.patterns[0].id);
  const hummed = makePattern('synth', 2);
  addNote(hummed, { step: 4, len: 4, pitch: 67 });
  t.patterns.push(hummed);
  const m = melodyOf(t, hummed.id, 8);
  assert.deepEqual([m.fromBar, m.bars, m.placed, m.patternId], [8, 2, false, hummed.id]);
  assert.deepEqual(m.notes.map(n => [n.step, n.pitch]), [[8 * 16 + 4, 67]]);
  // The placed pattern itself still means the whole line on the track.
  assert.equal(melodyOf(t, t.patterns[0].id).notes[0].pitch, 48);
  // No room after the song: back to bar 1.
  assert.equal(melodyOf(t, hummed.id, 63).fromBar, 0);
});

test('patterns near the end of the song never run past the last bar', () => {
  const notes = mel('C4:16 | F4:16 | G4:16 | C4:16 | F4:16 | C4:16', 58 * 16);
  const h = harmonize(notes, { ...KEY, fromBar: 58, bars: 6 });
  const r = accompany({ chords: h.chords, melody: notes, fromBar: 58, bars: 6, style: 'pop' });
  for (const part of r.parts) {
    const t = buildTrack(part, 58, '#fff');
    for (const c of t.clips) assert.ok(c.bar + t.patterns.find(p => p.id === c.pattern).bars <= 64);
  }
});
