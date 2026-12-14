// Waveforms as a VCD (Value Change Dump) file, the format GTKWave and other waveform
// viewers read. One 门道 tick is 1ns; samples within a tick (input changes, or gate
// levels in step-by-step mode) are 1ps apart.
import type { Val } from '../engine/values.ts';
import type { WaveSample, WaveSignal } from './simctl.ts';

const bit = (v: Val | undefined): string => (v === 0 ? '0' : v === 1 ? '1' : v === 3 ? 'z' : 'x');

/** Short VCD identifier codes: !, ", #, … then two characters. */
function code(i: number): string {
  let s = '';
  do {
    s += String.fromCharCode(33 + (i % 94));
    i = Math.floor(i / 94);
  } while (i > 0);
  return s;
}

export function toVCD(signals: readonly WaveSignal[], samples: readonly WaveSample[], scope = 'mendao'): string {
  const L: string[] = [];
  L.push('$version 门道 数字电路实验台 $end');
  L.push('$comment 一个 tick = 1ns $end');
  L.push('$timescale 1ps $end');
  L.push(`$scope module ${scope.replace(/\s+/g, '_') || 'mendao'} $end`);
  const ids = signals.map((_, i) => code(i));
  signals.forEach((s, i) => {
    const name = s.label.trim().replace(/\s+/g, '_') || s.id;
    L.push(`$var wire ${s.width ?? 1} ${ids[i]} ${name}${s.width ? ` [${s.width - 1}:0]` : ''} $end`);
  });
  L.push('$upscope $end');
  L.push('$enddefinitions $end');
  const value = (s: WaveSignal, smp: WaveSample, id: string) => {
    if (!s.width) return `${bit(smp.v[s.id])}${id}`;
    const n = smp.n[s.id];
    return `b${n === undefined || n < 0 ? 'x'.repeat(s.width) : n.toString(2)} ${id}`;
  };
  let lastTime = -1;
  let prev: string[] = [];
  samples.forEach((smp, k) => {
    // Strictly increasing times, even for two samples in the same tick.
    const time = Math.max(lastTime + 1, smp.t * 1000 + smp.d);
    const now = signals.map((s, i) => value(s, smp, ids[i]));
    const changed = now.filter((v, i) => k === 0 || v !== prev[i]);
    if (k > 0 && changed.length === 0) return;
    L.push(`#${time}`);
    if (k === 0) L.push('$dumpvars', ...now, '$end');
    else L.push(...changed);
    lastTime = time;
    prev = now;
  });
  if (samples.length) L.push(`#${Math.max(lastTime + 1, (samples[samples.length - 1].t + 1) * 1000)}`);
  return `${L.join('\n')}\n`;
}
