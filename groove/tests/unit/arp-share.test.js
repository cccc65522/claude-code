import { test } from 'node:test';
import assert from 'node:assert/strict';

import { arpeggiate, arpSequence, normalizeArp, defaultArp, ARP_RATES } from '../../js/core/arp.js';
import { collectEvents, swingOffset, Transport } from '../../js/core/schedule.js';
import { createSong, makeTrack, makePattern, addNote, placeClip, normalizeSong, songEndBar } from '../../js/core/song.js';
import { presetPatch } from '../../js/core/patches.js';
import { songToMidi, parseMidi } from '../../js/core/midi.js';
import { packSong, unpackSong, encodeShare, decodeShare, shareToken } from '../../js/core/share.js';
import { makeDemo, DEMOS } from '../../js/core/demos.js';
import { chordInScale } from '../../js/core/theory.js';

const arp = over => ({ ...defaultArp(), on: true, ...over });
const chord = (step, len, pitches, vel = 0.8) => pitches.map(pitch => ({ step, len, pitch, vel }));
const pitches = list => list.map(n => n.pitch);

// ------------------------------------------------------------------ arpeggiator

test('arpeggio orders: up, down, up-and-down, as played, over several octaves', () => {
  const cmaj = chord(0, 16, [64, 60, 67]);
  assert.deepEqual(pitches(arpeggiate(cmaj, 16, arp({ mode: 'up' }))).slice(0, 7), [60, 64, 67, 60, 64, 67, 60]);
  assert.deepEqual(pitches(arpeggiate(cmaj, 16, arp({ mode: 'down' }))).slice(0, 4), [67, 64, 60, 67]);
  assert.deepEqual(pitches(arpeggiate(cmaj, 16, arp({ mode: 'updown' }))).slice(0, 9), [60, 64, 67, 64, 60, 64, 67, 64, 60]);
  assert.deepEqual(pitches(arpeggiate(cmaj, 16, arp({ mode: 'up', octaves: 2 }))).slice(0, 7), [60, 64, 67, 72, 76, 79, 60]);
  const played = [{ step: 0, len: 16, pitch: 67, vel: 0.8 }, { step: 1, len: 15, pitch: 60, vel: 0.8 }];
  assert.deepEqual(pitches(arpeggiate(played, 16, arp({ mode: 'played' }))).slice(0, 5), [67, 60, 67, 60, 67], 'the order notes were struck, not their height');
  assert.deepEqual(pitches(arpSequence(chord(0, 1, [100]), 'up', 3)), [100], 'octaves above C8 are skipped');
});

test('one note per rate while held, with the gate setting the length', () => {
  const notes = chord(0, 16, [60, 64, 67]);
  for (const [rate, { steps }] of Object.entries(ARP_RATES)) {
    const out = arpeggiate(notes, 16, arp({ rate, gate: 0.5 }));
    assert.equal(out.length, Math.round(16 / steps), rate);
    out.forEach((n, i) => {
      assert.ok(Math.abs(n.step - i * steps) < 1e-9, `${rate} #${i} at ${n.step}`);
      assert.ok(Math.abs(n.len - steps * 0.5) < 1e-9);
    });
  }
});

test('a chord starts its arpeggio where it starts; a gap restarts the order, a legato change continues it', () => {
  const late = arpeggiate(chord(3, 4, [60, 64]), 16, arp({ rate: '8' }));
  assert.deepEqual(late.map(n => n.step), [3, 5], 'a chord on step 3 at 1/8 still sounds at step 3');

  const legato = [...chord(0, 8, [60, 64, 67]), ...chord(8, 8, [57, 60, 64])];
  const a = arpeggiate(legato, 16, arp({ mode: 'up' }));
  assert.deepEqual(pitches(a).slice(6, 10), [60, 64, 64, 57], 'index keeps counting across the change');

  const gap = [...chord(0, 4, [60, 64, 67]), ...chord(8, 4, [57, 60, 64])];
  const b = arpeggiate(gap, 16, arp({ mode: 'up' }));
  assert.equal(b.length, 8);
  assert.equal(b[4].step, 8);
  assert.equal(b[4].pitch, 57, 'after a gap the order starts over from the bottom');
});

test('random order is repeatable and uses only chord tones', () => {
  const notes = chord(0, 32, [60, 63, 67, 70]);
  const a = pitches(arpeggiate(notes, 32, arp({ mode: 'random' })));
  const b = pitches(arpeggiate(notes, 32, arp({ mode: 'random' })));
  assert.deepEqual(a, b);
  assert.ok(a.every(p => [60, 63, 67, 70].includes(p)));
  assert.ok(new Set(a).size >= 3, 'not stuck on one note');
});

test('settings are validated; only melodic tracks carry them', () => {
  assert.deepEqual(normalizeArp({ on: true, mode: 'sideways', rate: '7', octaves: 9, gate: 5 }), { on: true, mode: 'up', rate: '16', octaves: 1, gate: 1 });
  assert.deepEqual(normalizeArp(null), defaultArp());
  const song = normalizeSong({ tracks: [{ kind: 'drums', arp: { on: true } }, { kind: 'synth', arp: { on: true, rate: '8t' } }] });
  assert.equal(song.tracks[0].arp, undefined);
  assert.deepEqual(song.tracks[1].arp, { ...defaultArp(), on: true, rate: '8t' });
});

function arpSong(settings) {
  const song = createSong({ bpm: 120, bars: 2 });
  const t = makeTrack('synth', { instrument: presetPatch('lead'), arp: arp(settings) });
  const p = makePattern('synth', 1);
  for (const pitch of [60, 64, 67]) addNote(p, { step: 0, len: 16, pitch });
  t.patterns = [p];
  placeClip(t, 0, p.id);
  placeClip(t, 1, p.id);
  song.tracks = [t];
  return song;
}

test('the player hears arpeggios, including notes between steps, and MIDI export writes them', () => {
  const song = arpSong({ rate: '32' });
  const all = collectEvents(song, 0, 32);
  assert.equal(all.length, 64);
  assert.deepEqual(collectEvents(song, 0, 0.5).map(e => e.step), [0]);
  assert.deepEqual(collectEvents(song, 0.25, 1).map(e => e.step), [0.5]);
  assert.deepEqual(collectEvents(song, 15.9, 16.6).map(e => [e.step, e.pitch]), [[16, 60], [16.5, 64]], 'second clip starts its own arpeggio');

  song.tracks[0].arp.on = false;
  assert.equal(collectEvents(song, 0, 32).length, 6, 'off: the chord itself');

  song.tracks[0].arp.on = true;
  const midi = parseMidi(songToMidi(song));
  assert.equal(midi.tracks[1].filter(e => e.kind === 'on').length, 64);
});

test('the transport schedules every arpeggio note exactly once across loop seams', () => {
  const song = arpSong({ rate: '16t' });
  song.loop = { on: true, start: 0, end: 2 };
  let clock = 0;
  const got = [];
  const tr = new Transport({ getSong: () => song, now: () => clock, onEvent: (ev, time) => got.push(time) });
  tr.start(0, 0);
  for (; clock < 8.2; clock += 0.025) tr.tick(); // 2 loops of 2 bars at 120 BPM = 8 s
  const per = 2 * 24; // triplet 16ths: 24 per bar, 2 bars per loop
  assert.equal(got.filter(t => t < 8 - 1e-9).length, 2 * per);
  const sorted = [...got].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] > 0.08, 'no duplicates');
});

test('swing stretches positions between steps without reordering them', () => {
  for (const s of [0.2, 0.33, 0.6]) {
    assert.equal(swingOffset(1, s), s);
    assert.equal(swingOffset(2, s), 0);
    assert.equal(swingOffset(3, s), s);
    let prev = -1;
    for (let x = 0; x <= 4; x += 0.25) {
      const t = x + swingOffset(x, s);
      assert.ok(t > prev, `order kept at ${x}`);
      prev = t;
    }
  }
});

// ------------------------------------------------------------------ chord brush

test('chord brush: stacked thirds from the scale, or the chord type you pick', () => {
  assert.deepEqual(chordInScale(60, 0, 'major', 'triad'), [60, 64, 67]); // C
  assert.deepEqual(chordInScale(62, 0, 'major', 'triad'), [62, 65, 69]); // Dm
  assert.deepEqual(chordInScale(71, 0, 'major', 'seventh'), [71, 74, 77, 81]); // Bø7
  assert.deepEqual(chordInScale(57, 9, 'minor', 'seventh'), [57, 60, 64, 67]); // Am7
  assert.deepEqual(chordInScale(64, 9, 'minor', 'triad'), [64, 67, 71]); // Em in A natural minor
  assert.deepEqual(chordInScale(61, 0, 'major', 'triad'), [60, 64, 67], 'off-scale roots snap first');
  assert.deepEqual(chordInScale(67, 7, 'pentatonic', 'triad'), [67, 71, 74], '五声: stacked every other scale tone');
  assert.deepEqual(chordInScale(60, 0, 'chromatic', 'triad'), [60, 64, 67], 'no scale: a major triad');
  assert.deepEqual(chordInScale(60, 0, 'major', 'power'), [60, 67, 72]);
  assert.deepEqual(chordInScale(60, 0, 'major', 'single'), [60]);
});

// ------------------------------------------------------------------ share links

const rounded = song => JSON.stringify(song, (k, v) => (k === 'id' || k === 'pattern' ? undefined : typeof v === 'number' ? Math.round(v * 100) / 100 : v));

test('share links carry a whole song in a short, URL-safe token', async () => {
  for (const key of Object.keys(DEMOS)) {
    const song = makeDemo(key);
    const token = await encodeShare(song);
    assert.match(token, /^z[A-Za-z0-9_-]+$/);
    assert.ok(token.length < 2000, `${key}: ${token.length} chars`);
    const back = await decodeShare(token);
    assert.equal(rounded(back), rounded(song), key);
    assert.equal(back.tracks[0].clips[0].pattern, back.tracks[0].patterns.find(p => p.id === back.tracks[0].clips[0].pattern).id);
  }
});

test('custom sounds, drum tweaks, arpeggios, mute and solo survive a share link', async () => {
  const song = makeDemo('neon');
  song.tracks[1].instrument.filter.cutoff = 777;
  song.tracks[1].arp = arp({ mode: 'updown', rate: '8t', octaves: 2, gate: 0.4 });
  song.tracks[0].instrument.kit.snare.tune = -3;
  song.tracks[2].mute = true;
  song.tracks[3].solo = true;
  const back = await decodeShare(await encodeShare(song));
  assert.equal(back.tracks[1].instrument.filter.cutoff, 777);
  assert.deepEqual(back.tracks[1].arp, song.tracks[1].arp);
  assert.equal(back.tracks[0].instrument.kit.snare.tune, -3);
  assert.equal(back.tracks[2].mute, true);
  assert.equal(back.tracks[3].solo, true);
  assert.equal(rounded(back), rounded(song));
  assert.equal(JSON.stringify(packSong(song)).includes('"id"'), false, 'no ids in links');
});

test('broken, truncated or foreign links fail with a readable message', async () => {
  const token = await encodeShare(makeDemo('nightWalk'));
  await assert.rejects(decodeShare(token.slice(0, token.length / 2)), /链接/);
  await assert.rejects(decodeShare('q123'), /无法识别/);
  await assert.rejects(decodeShare('z!!!'), /链接/);
  const plain = `j${Buffer.from(JSON.stringify(packSong(makeDemo('blank')))).toString('base64url')}`;
  assert.equal((await decodeShare(plain)).title, makeDemo('blank').title, 'uncompressed fallback');
  assert.throws(() => unpackSong({ v: 99, r: [] }), /更新版本/);
  assert.throws(() => unpackSong({}), /没有曲子/);

  assert.equal(shareToken('#s=abc_-1'), 'abc_-1');
  assert.equal(shareToken('https://x.dev/groove/#s=zzz'), 'zzz');
  assert.equal(shareToken('#foo=1&s=k'), 'k');
  assert.equal(shareToken('#x'), null);
  assert.equal(songEndBar(unpackSong(packSong(makeDemo('landscape')))), songEndBar(makeDemo('landscape')));
});
