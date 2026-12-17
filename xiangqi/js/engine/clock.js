// A two-sided game clock. Time is passed in (milliseconds) so it can be tested without
// waiting: the app passes performance.now()-style timestamps.
//
//   base: starting time per side, inc: added to the mover after each move (Fischer).

export const TIME_CONTROLS = [
  { id: 'none', name: '不计时', base: 0, inc: 0 },
  { id: '3+2', name: '3 分 + 每步 2 秒', base: 180000, inc: 2000 },
  { id: '5', name: '5 分钟', base: 300000, inc: 0 },
  { id: '10', name: '10 分钟', base: 600000, inc: 0 },
  { id: '20', name: '20 分钟', base: 1200000, inc: 0 }
];

export class Clock {
  constructor({ base, inc = 0, remaining = null }) {
    this.base = base;
    this.inc = inc;
    this.remaining = remaining ? [...remaining] : [base, base];
    this.side = null;      // side whose time is running, null when stopped
    this.since = 0;        // timestamp when `side` started thinking
  }

  // Start (or resume) `side`'s time.
  start(side, now) {
    this.stop(now);
    this.side = side;
    this.since = now;
  }

  // Charge the running side for the time used and stop.
  stop(now) {
    if (this.side === null) return;
    this.remaining[this.side] = Math.max(0, this.remaining[this.side] - (now - this.since));
    this.side = null;
  }

  // The running side finished its move: add the increment and start the other side.
  press(now) {
    const s = this.side;
    if (s === null) return;
    this.stop(now);
    if (this.remaining[s] > 0) this.remaining[s] += this.inc;
    this.start(s ^ 1, now);
  }

  left(side, now) {
    const used = this.side === side ? now - this.since : 0;
    return Math.max(0, this.remaining[side] - used);
  }

  // The side whose time has run out, or null.
  flagged(now) {
    return this.side !== null && this.left(this.side, now) === 0 ? this.side : null;
  }

  toJSON(now) {
    return { base: this.base, inc: this.inc, remaining: [this.left(0, now), this.left(1, now)] };
  }
}

// "9:58", "0:07.3" under ten seconds.
export function formatClock(ms) {
  if (ms < 10000) return `0:0${(Math.floor(ms / 100) / 10).toFixed(1)}`;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
