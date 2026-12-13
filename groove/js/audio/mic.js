// Microphone capture on the audio clock. Uses the 'mic-tap' AudioWorklet where available and
// a ScriptProcessor otherwise. Keeps everything recorded so a take can be cut out by time.

const loaded = new WeakMap();

async function loadTap(ctx) {
  if (!ctx.audioWorklet) return false;
  if (!loaded.has(ctx)) {
    loaded.set(ctx, ctx.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url)).then(() => true, () => false));
  }
  return loaded.get(ctx);
}

export class MicCapture {
  constructor(ctx) {
    this.ctx = ctx;
    this.chunks = [];
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('这个浏览器不能使用麦克风（需要 HTTPS）');
    const ctx = this.ctx;
    // Echo cancellation keeps the backing track (from speakers) out of the take. Noise suppression
    // would eat held notes and automatic gain would pump the level the note splitter listens to.
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    this.src = ctx.createMediaStreamSource(this.stream);
    // Processing nodes only run while connected towards the output: feed a silent gain.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(ctx.destination);
    if (await loadTap(ctx)) {
      this.node = new AudioWorkletNode(ctx, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = e => this.chunks.push(e.data);
    } else {
      const size = 2048;
      this.node = ctx.createScriptProcessor(size, 1, 1);
      this.node.onaudioprocess = e => {
        // The input block was captured about one block before it is due to play out.
        this.chunks.push({ t: e.playbackTime - size / ctx.sampleRate, data: Float32Array.from(e.inputBuffer.getChannelData(0)) });
      };
    }
    this.src.connect(this.node).connect(this.sink);
  }

  /** `seconds` of audio starting at audio-clock time `from` (silence where nothing was captured). */
  slice(from, seconds) {
    const sr = this.ctx.sampleRate;
    const out = new Float32Array(Math.max(0, Math.round(seconds * sr)));
    for (const c of this.chunks) {
      const at = Math.round((c.t - from) * sr);
      const a = Math.max(0, -at), b = Math.min(c.data.length, out.length - at);
      if (b > a) out.set(c.data.subarray(a, b), at + a);
    }
    return out;
  }

  /** The latest `seconds` captured. */
  tail(seconds) {
    const last = this.chunks[this.chunks.length - 1];
    if (!last) return new Float32Array(0);
    const end = last.t + last.data.length / this.ctx.sampleRate;
    return this.slice(end - seconds, seconds);
  }

  stop() {
    try { this.src?.disconnect(); this.node?.disconnect(); this.sink?.disconnect(); } catch { /* already gone */ }
    if (this.node?.port) this.node.port.onmessage = null;
    for (const t of this.stream?.getTracks() || []) t.stop();
    this.stream = null;
  }
}
