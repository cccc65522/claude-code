// Offline rendering: the whole song (or the loop) through the same engine, faster than real
// time, into an AudioBuffer — then to a WAV file.

import { songEndBar, STEPS_PER_BAR } from '../core/song.js';
import { timedEvents, spanSeconds, stepDuration } from '../core/schedule.js';
import { encodeWav } from '../core/wav.js';
import { AudioEngine } from './engine.js';

/**
 * @param {object} song
 * @param {{from?:number, to?:number, sampleRate?:number, tail?:number, worklet?:boolean}} [o]
 *   from/to in song steps (default: whole song); tail = seconds after the last bar for reverb/release.
 */
export async function renderSong(song, o = {}) {
  const from = o.from ?? 0;
  const to = o.to ?? songEndBar(song) * STEPS_PER_BAR;
  const sampleRate = o.sampleRate ?? 44100;
  const tail = o.tail ?? 2;
  const lead = 0.01;
  const seconds = spanSeconds(song, from, to) + tail + lead;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const engine = new AudioEngine(ctx);
  if (o.worklet !== false) await engine.init();
  engine.sync(song, false);
  const sd = stepDuration(song.bpm);
  for (const ev of timedEvents(song, from, to)) engine.play(song, ev, ev.time + lead, sd);
  const buffer = await ctx.startRendering();
  return { buffer, lead, usedWorklet: engine.useWorklet };
}

export function bufferToWav(buffer) {
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  return encodeWav(chans, buffer.sampleRate);
}

export async function exportWav(song, o) {
  const { buffer } = await renderSong(song, o);
  return new Blob([bufferToWav(buffer)], { type: 'audio/wav' });
}
