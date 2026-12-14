// Impact sounds synthesised with Web Audio: a short filtered noise burst plus a decaying tone, tuned per
// material and scaled by the impact speed and the size of the body.

const VOICES = {
  wood: { freq: 380, q: 6, decay: 0.07, tone: 0.5, noise: 0.6, type: 'triangle' },
  metal: { freq: 1250, q: 18, decay: 0.32, tone: 0.55, noise: 0.25, type: 'sine', partial: 2.76 },
  rubber: { freq: 150, q: 3, decay: 0.09, tone: 0.8, noise: 0.15, type: 'sine' },
  ice: { freq: 2100, q: 10, decay: 0.12, tone: 0.35, noise: 0.5, type: 'sine', partial: 1.5 },
  stone: { freq: 220, q: 2, decay: 0.06, tone: 0.25, noise: 0.9, type: 'triangle' },
  glass: { freq: 2600, q: 16, decay: 0.12, tone: 0.4, noise: 0.45, type: 'sine', partial: 2.3 }
};

export class Sound {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.noise = null;
    this.recent = [];
  }

  // Must be called from a user gesture on iOS.
  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.5;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate * 0.5;
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  // speed: m/s, size: metres (bigger bodies sound lower), kind: material sound name.
  impact(kind, speed, size = 1) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recent = this.recent.filter(t => now - t < 0.08);
    if (this.recent.length >= 6) return;
    this.recent.push(now);
    const v = VOICES[kind] || VOICES.wood;
    const gain = Math.min(1, (speed - 0.8) / 8) * 0.6;
    if (gain <= 0.01) return;
    const pitch = v.freq * Math.min(2, Math.max(0.45, 1 / Math.sqrt(Math.max(0.05, size)))) * (0.94 + Math.random() * 0.12);
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.setValueAtTime(gain, now);
    out.gain.exponentialRampToValueAtTime(0.0001, now + v.decay * 2.5);
    out.connect(this.master);

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = pitch * 1.5;
    bp.Q.value = v.q;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(v.noise, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + v.decay);
    src.connect(bp).connect(ng).connect(out);
    src.start(now, Math.random() * 0.3, v.decay * 2);

    const osc = ctx.createOscillator();
    osc.type = v.type;
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.8, now + v.decay * 2);
    const og = ctx.createGain();
    og.gain.setValueAtTime(v.tone, now);
    og.gain.exponentialRampToValueAtTime(0.0001, now + v.decay * 2.2);
    osc.connect(og).connect(out);
    osc.start(now);
    osc.stop(now + v.decay * 2.5);
    if (v.partial) {
      const o2 = ctx.createOscillator();
      o2.frequency.value = pitch * v.partial;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(v.tone * 0.4, now);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + v.decay * 1.4);
      o2.connect(g2).connect(out);
      o2.start(now);
      o2.stop(now + v.decay * 2);
    }
  }

  // Breaking glass: a bright noise burst and a scatter of tinkles.
  shatter(size = 1) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.8, 0.4 + 0.2 * size), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    src.connect(hp).connect(g).connect(this.master);
    src.start(now, Math.random() * 0.1, 0.4);
    for (let i = 0; i < 7; i++) {
      const t = now + 0.02 + Math.random() * 0.3;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = 2200 + Math.random() * 3800;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, now);
      og.gain.setValueAtTime(0.12, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + 0.15);
    }
  }

  // A short filtered noise burst (the building block of fire sounds).
  burst(type, freq, q, gain, len) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + len);
    src.connect(f).connect(g).connect(this.master);
    src.start(now, Math.random() * 0.3, len + 0.05);
  }

  // Fire: random crackles, more of them for a bigger fire (call every frame with the number of burning bodies).
  crackle(n, dt) {
    if (n <= 0 || Math.random() > Math.min(0.9, (3 + 2 * Math.sqrt(n)) * dt)) return;
    this.burst('bandpass', 1800 + Math.random() * 2600, 4, 0.08 + Math.random() * 0.14, 0.02 + Math.random() * 0.05);
  }

  hiss() {
    const now = this.ctx?.currentTime ?? 0;
    if (now - (this.lastHiss || 0) < 0.15) return;
    this.lastHiss = now;
    this.burst('highpass', 3500, 0.7, 0.18, 0.35);
  }

  pop() {
    this.burst('lowpass', 900, 1, 0.7, 0.12);
  }

  // A bigger bang for TNT: a crack, then a long low rumble (bigger charges rumble longer).
  blast(r = 4) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now0 = this.ctx.currentTime;
    if (now0 - (this.lastBlast || 0) < 0.06) return;
    this.lastBlast = now0;
    this.burst('highpass', 1500, 0.6, 0.5, 0.08);
    const ctx = this.ctx, now = ctx.currentTime, len = 0.9 + Math.min(1.2, r * 0.12);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(45, now + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1.1, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + len);
    src.connect(lp).connect(g).connect(this.master);
    src.start(now, Math.random() * 0.2, len + 0.05);
  }

  // A fuse catching: a short fizz.
  fuse() {
    this.burst('highpass', 5000, 0.8, 0.22, 0.25);
  }

  boom() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, now);
    lp.frequency.exponentialRampToValueAtTime(80, now + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    src.connect(lp).connect(g).connect(this.master);
    src.start(now, 0, 0.6);
  }

  // Something going through a portal: a short rising "whoop" with a breath of noise (throttled: water pours
  // through in streams).
  warp(speed = 3) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (now - (this.lastWarp || 0) < 0.08) return;
    this.lastWarp = now;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = 260 + Math.min(300, speed * 18);
    o.frequency.setValueAtTime(f0, now);
    o.frequency.exponentialRampToValueAtTime(f0 * 3.2, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.25);
    this.burst('bandpass', 2400, 2, 0.12, 0.14);
  }

  // Something falling into a black hole: a deep falling tone and a rush of noise. Water: a short low sizzle.
  gulp(size = 1, drops = false) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (now - (this.lastGulp || 0) < (drops ? 0.15 : 0.06)) return;
    this.lastGulp = now;
    if (drops) { this.burst('lowpass', 500, 1, 0.08, 0.18); return; }
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = 180 / Math.min(2.5, Math.max(0.6, size));
    o.frequency.setValueAtTime(f0, now);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.22, now + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.55);
    this.burst('lowpass', 900, 1, 0.14, 0.35);
  }

  chime() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      const t = now + i * 0.09;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.setValueAtTime(0.25, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.55);
    });
  }
}
