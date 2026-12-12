// Plucked-string voices. Prefers the AudioWorklet (the string is computed live on the audio
// thread); if worklets are unavailable it renders the same DSP into a buffer instead.

import { midiToFreq } from '../core/theory.js';
import { renderPluck, decaySeconds } from './pluck-dsp.js';

const loaded = new WeakMap();
let seed = 1;

export async function loadPluckWorklet(ctx) {
  if (loaded.has(ctx)) return loaded.get(ctx);
  const p = (async () => {
    if (!ctx.audioWorklet) return false;
    try {
      await ctx.audioWorklet.addModule(new URL('./pluck-worklet.js', import.meta.url));
      return true;
    } catch (err) {
      console.warn('拨弦 AudioWorklet 不可用，改用预渲染', err);
      return false;
    }
  })();
  loaded.set(ctx, p);
  return p;
}

export function startPluckVoice(ctx, dest, patch, { pitch, vel = 0.8, time, useWorklet }) {
  const freq = midiToFreq(pitch);
  const amp = ctx.createGain();
  amp.gain.value = patch.gain * (0.25 + 0.75 * vel) * 0.8;
  amp.connect(dest);
  const opts = { freq, decay: patch.decay, brightness: patch.brightness * (0.6 + 0.4 * vel), body: patch.body, seed: seed++, amp: 0.9 };
  const ring = decaySeconds(patch.decay) * 1.1 + 0.1;
  const voice = { end: time + ring, released: false };

  if (useWorklet) {
    const node = new AudioWorkletNode(ctx, 'ks-pluck', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
      processorOptions: { ...opts, start: time, release: Infinity }
    });
    node.connect(amp);
    voice.release = rt => {
      if (voice.released) return voice.end;
      voice.released = true;
      rt = Math.max(rt, time);
      node.port.postMessage({ release: rt });
      voice.end = Math.min(voice.end, rt + 0.6);
      return voice.end;
    };
    voice.cancel = ct => {
      ct = Math.max(ct, ctx.currentTime);
      amp.gain.cancelScheduledValues(ct);
      amp.gain.setTargetAtTime(0, ct, 0.01);
      voice.released = true;
      voice.end = ct + 0.06;
      setTimeout(() => { node.port.postMessage({ kill: true }); node.disconnect(); amp.disconnect(); }, 200);
    };
    return voice;
  }

  // Fallback: pre-render. Release is applied as a fast fade on the gain instead.
  const buf = ctx.createBuffer(1, Math.ceil(ring * ctx.sampleRate), ctx.sampleRate);
  buf.getChannelData(0).set(renderPluck(ctx.sampleRate, opts, ring));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(amp);
  src.start(time);
  src.onended = () => amp.disconnect();
  const fade = (t, tau) => {
    amp.gain.cancelScheduledValues(t);
    amp.gain.setTargetAtTime(0, t, tau);
    try { src.stop(t + tau * 8); } catch { /* already stopped */ }
  };
  voice.release = rt => {
    if (voice.released) return voice.end;
    voice.released = true;
    rt = Math.max(rt, time);
    fade(rt, 0.03);
    voice.end = Math.min(voice.end, rt + 0.25);
    return voice.end;
  };
  voice.cancel = ct => {
    ct = Math.max(ct, ctx.currentTime);
    voice.released = true;
    fade(ct, 0.01);
    voice.end = ct + 0.08;
  };
  return voice;
}
