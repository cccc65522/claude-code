// AudioWorklet processor: hands microphone samples to the page in ~43 ms blocks, each stamped
// with the audio-clock time of its first sample, so a take lines up exactly with the music.

class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(4096);
    this.n = 0;
    this.t = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      if (this.n + ch.length > this.buf.length) this.flush();
      if (this.n === 0) this.t = currentFrame / sampleRate;
      this.buf.set(ch, this.n);
      this.n += ch.length;
      if (this.n >= 1920) this.flush();
    }
    return true;
  }

  flush() {
    if (!this.n) return;
    this.port.postMessage({ t: this.t, data: this.buf.slice(0, this.n) });
    this.n = 0;
  }
}

registerProcessor('mic-tap', MicTap);
