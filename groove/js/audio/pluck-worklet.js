// AudioWorklet processor: one Karplus-Strong string per node, sample-accurate start and release.
import { KarplusString } from './pluck-dsp.js';

class PluckProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.string = new KarplusString(sampleRate, o);
    this.startFrame = Math.round(o.start * sampleRate);
    this.releaseFrame = Number.isFinite(o.release) ? Math.round(o.release * sampleRate) : Infinity;
    this.port.onmessage = e => {
      if (e.data && Number.isFinite(e.data.release)) this.releaseFrame = Math.min(this.releaseFrame, Math.round(e.data.release * sampleRate));
      if (e.data && e.data.kill) this.string.done = true;
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const ch0 = out[0];
    if (!ch0) return true;
    const n = ch0.length;
    const t0 = currentFrame;
    if (this.string.done) return false;
    let i = Math.max(0, Math.min(n, this.startFrame - t0));
    ch0.fill(0, 0, i);
    while (i < n) {
      const rel = this.releaseFrame - t0;
      if (!this.string.released && rel <= i) this.string.release();
      const stop = !this.string.released && rel < n ? Math.max(i, rel) : n;
      this.string.process(ch0, i, stop);
      i = stop;
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0);
    return !this.string.done;
  }
}

registerProcessor('ks-pluck', PluckProcessor);
