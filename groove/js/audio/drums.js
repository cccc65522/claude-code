// A synthesized drum kit — no samples. Each hit builds a few nodes, schedules them and
// lets them stop on their own. Recipes follow classic analog drum machines.

const HAT_RATIOS = [2, 3, 4.16, 5.43, 6.79, 8.21]; // inharmonic square-wave bank (metallic)

/**
 * Play one drum hit.
 * @returns {{ end:number, gain?:GainNode }} end time (and the hat gain, for open-hat choke)
 */
export function playDrum(ctx, dest, row, { vel = 0.8, time, params = {}, noiseBuffer }) {
  const tune = 2 ** ((params.tune || 0) / 12);
  const dk = params.decay ?? 1;
  const level = (params.level ?? 1) * (0.2 + 0.8 * vel);
  const out = ctx.createGain();
  out.connect(dest);
  const parts = [];

  const env = (g, peak, dur, attack = 0.001) => {
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(peak, time + attack);
    g.gain.setTargetAtTime(0, time + attack, dur / 4);
    return time + attack + dur * 1.3;
  };
  const osc = (type, freq) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; parts.push(o); return o; };
  const noise = () => { const n = ctx.createBufferSource(); n.buffer = noiseBuffer; n.loop = true; parts.push(n); return n; };
  const filter = (type, freq, q = 0.7) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; };
  const gain = () => ctx.createGain();
  let end = time + 0.1;

  switch (row) {
    case 'kick': {
      const o = osc('sine', 150 * tune);
      o.frequency.setValueAtTime(160 * tune, time);
      o.frequency.exponentialRampToValueAtTime(48 * tune, time + 0.09);
      const g = gain();
      o.connect(g).connect(out);
      end = env(g, 1.1 * level, 0.42 * dk);
      // Beater click.
      const n = noise(), f = filter('highpass', 2500), cg = gain();
      n.connect(f).connect(cg).connect(out);
      env(cg, 0.25 * level, 0.008);
      break;
    }
    case 'snare': {
      const o = osc('triangle', 190 * tune);
      o.frequency.setValueAtTime(230 * tune, time);
      o.frequency.exponentialRampToValueAtTime(170 * tune, time + 0.05);
      const g = gain();
      o.connect(g).connect(out);
      env(g, 0.55 * level, 0.09 * dk);
      const n = noise(), f = filter('highpass', 1600), f2 = filter('peaking', 5000, 1), ng = gain();
      f2.gain.value = 4;
      n.connect(f).connect(f2).connect(ng).connect(out);
      end = env(ng, 0.6 * level, 0.2 * dk);
      break;
    }
    case 'clap': {
      const n = noise(), f = filter('bandpass', 1300 * tune, 1.4), g = gain();
      n.connect(f).connect(g).connect(out);
      // Several hands, a few ms apart, then the room tail.
      g.gain.setValueAtTime(0, time);
      for (let k = 0; k < 3; k++) {
        const t = time + k * 0.011;
        g.gain.setValueAtTime(0.9 * level, t);
        g.gain.setTargetAtTime(0.05, t, 0.003);
      }
      const t = time + 0.033;
      g.gain.setValueAtTime(0.8 * level, t);
      g.gain.setTargetAtTime(0, t, 0.05 * dk);
      end = t + 0.3 * dk;
      break;
    }
    case 'hatClosed':
    case 'hatOpen': {
      const open = row === 'hatOpen';
      const bank = gain();
      bank.gain.value = 0.5;
      for (const r of HAT_RATIOS) osc('square', 80 * r * tune).connect(bank);
      const n = noise(), ng = gain();
      ng.gain.value = 0.6;
      n.connect(ng);
      const bp = filter('bandpass', 10000, 0.7), hp = filter('highpass', 6500), g = gain();
      bank.connect(bp);
      ng.connect(bp);
      bp.connect(hp).connect(g).connect(out);
      end = env(g, (open ? 1.1 : 1.3) * level, (open ? 0.38 : 0.05) * dk);
      parts.hat = g;
      break;
    }
    case 'tom': {
      const o = osc('sine', 120 * tune);
      o.frequency.setValueAtTime(150 * tune, time);
      o.frequency.exponentialRampToValueAtTime(95 * tune, time + 0.18);
      const g = gain();
      o.connect(g).connect(out);
      end = env(g, 0.9 * level, 0.35 * dk);
      const n = noise(), f = filter('lowpass', 2000), ng = gain();
      n.connect(f).connect(ng).connect(out);
      env(ng, 0.12 * level, 0.03);
      break;
    }
    case 'rim': {
      const o = osc('triangle', 1700 * tune), g = gain();
      o.connect(g).connect(out);
      env(g, 0.5 * level, 0.025 * dk);
      const n = noise(), f = filter('bandpass', 4000, 2), ng = gain();
      n.connect(f).connect(ng).connect(out);
      end = env(ng, 0.4 * level, 0.03 * dk);
      break;
    }
    case 'cowbell': {
      const bank = gain();
      bank.gain.value = 0.35;
      osc('square', 540 * tune).connect(bank);
      osc('square', 800 * tune).connect(bank);
      const bp = filter('bandpass', 2600 * tune, 1.2), g = gain();
      bank.connect(bp).connect(g).connect(out);
      end = env(g, 0.6 * level, 0.28 * dk, 0.002);
      break;
    }
    default:
      out.disconnect();
      return { end: time };
  }
  for (const p of parts) { p.start(time); p.stop(end); }
  parts[0].onended = () => out.disconnect();
  return { end, gain: parts.hat, out };
}

/** Cut an open hat short (a closed hat chokes an open one, like on a real hi-hat). */
export function choke(hit, time) {
  if (!hit?.gain || time >= hit.end) return;
  hit.gain.gain.cancelScheduledValues(time);
  hit.gain.gain.setTargetAtTime(0, time, 0.008);
}

/** Two seconds of white noise, shared by all voices of a context. */
export function makeNoiseBuffer(ctx, rnd = Math.random) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return buf;
}
