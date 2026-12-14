// Reduced ordered binary decision diagrams.
//
// A node is a number: 0 and 1 are the constants, every other node is (var, lo, hi) and means
// "if var then hi else lo". Nodes are unique (hash-consed), so two functions are equal exactly
// when their nodes are equal. Variables are numbered in their order from the root: a node's
// children always have larger variables.

export class BddLimitError extends Error {}

export class Bdd {
  private vars: Int32Array;
  private los: Int32Array;
  private his: Int32Array;
  private next: Int32Array;
  private buckets: Int32Array;
  private count = 2;
  private cache = new Map<string, number>();
  readonly limit: number;

  constructor(limit = 2_000_000) {
    this.limit = limit;
    const n = 1 << 12;
    this.vars = new Int32Array(n);
    this.los = new Int32Array(n);
    this.his = new Int32Array(n);
    this.next = new Int32Array(n);
    this.buckets = new Int32Array(n).fill(-1);
    this.vars[0] = this.vars[1] = 0x7fffffff;
  }

  /** Number of nodes made so far. */
  get size(): number {
    return this.count;
  }

  varOf(f: number): number {
    return this.vars[f];
  }
  lo(f: number): number {
    return this.los[f];
  }
  hi(f: number): number {
    return this.his[f];
  }

  private grow(): void {
    const n = this.vars.length * 2;
    const copy = (a: Int32Array) => {
      const b = new Int32Array(n);
      b.set(a);
      return b;
    };
    this.vars = copy(this.vars);
    this.los = copy(this.los);
    this.his = copy(this.his);
    this.next = copy(this.next);
    this.buckets = new Int32Array(n).fill(-1);
    for (let i = 2; i < this.count; i++) {
      const h = this.hash(this.vars[i], this.los[i], this.his[i]);
      this.next[i] = this.buckets[h];
      this.buckets[h] = i;
    }
  }

  private hash(v: number, lo: number, hi: number): number {
    let h = Math.imul(v, 0x9e3779b1) ^ Math.imul(lo, 0x85ebca77) ^ Math.imul(hi, 0xc2b2ae3d);
    h ^= h >>> 15;
    return h & (this.buckets.length - 1);
  }

  /** The node "if v then hi else lo". */
  mk(v: number, lo: number, hi: number): number {
    if (lo === hi) return lo;
    let h = this.hash(v, lo, hi);
    for (let i = this.buckets[h]; i !== -1; i = this.next[i]) if (this.vars[i] === v && this.los[i] === lo && this.his[i] === hi) return i;
    if (this.count >= this.limit) throw new BddLimitError(`BDD 超过 ${this.limit} 个结点`);
    if (this.count >= this.vars.length) {
      this.grow();
      h = this.hash(v, lo, hi);
    }
    const i = this.count++;
    this.vars[i] = v;
    this.los[i] = lo;
    this.his[i] = hi;
    this.next[i] = this.buckets[h];
    this.buckets[h] = i;
    return i;
  }

  variable(v: number): number {
    return this.mk(v, 0, 1);
  }

  /** if f then g else h */
  ite(f: number, g: number, h: number): number {
    if (f === 1) return g;
    if (f === 0) return h;
    if (g === h) return g;
    if (g === 1 && h === 0) return f;
    const key = `i${f},${g},${h}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const v = Math.min(this.vars[f], this.vars[g], this.vars[h]);
    const lo = this.ite(this.cof(f, v, 0), this.cof(g, v, 0), this.cof(h, v, 0));
    const hi = this.ite(this.cof(f, v, 1), this.cof(g, v, 1), this.cof(h, v, 1));
    const r = this.mk(v, lo, hi);
    this.cache.set(key, r);
    return r;
  }

  private cof(f: number, v: number, b: 0 | 1): number {
    return this.vars[f] !== v ? f : b ? this.his[f] : this.los[f];
  }

  not(f: number): number {
    return this.ite(f, 0, 1);
  }
  and(f: number, g: number): number {
    return this.ite(f, g, 0);
  }
  or(f: number, g: number): number {
    return this.ite(f, 1, g);
  }
  xor(f: number, g: number): number {
    return this.ite(f, this.not(g), g);
  }
  xnor(f: number, g: number): number {
    return this.ite(f, g, this.not(g));
  }
  andAll(fs: number[]): number {
    return fs.reduce((a, b) => this.and(a, b), 1);
  }
  orAll(fs: number[]): number {
    return fs.reduce((a, b) => this.or(a, b), 0);
  }

  /** f with variable v set to b. */
  restrict(f: number, v: number, b: 0 | 1): number {
    if (f < 2 || this.vars[f] > v) return f;
    if (this.vars[f] === v) return b ? this.his[f] : this.los[f];
    const key = `r${f},${v},${b}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const r = this.mk(this.vars[f], this.restrict(this.los[f], v, b), this.restrict(this.his[f], v, b));
    this.cache.set(key, r);
    return r;
  }

  /** ∃ vars. f — `vars` is a cube (the AND of the variables), see `cube`. */
  exists(f: number, vars: number): number {
    if (f < 2 || vars === 1) return f;
    while (vars !== 1 && this.vars[vars] < this.vars[f]) vars = this.his[vars];
    if (vars === 1) return f;
    const key = `e${f},${vars}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const v = this.vars[f];
    let r: number;
    if (this.vars[vars] === v) {
      const rest = this.his[vars];
      const lo = this.exists(this.los[f], rest);
      r = lo === 1 ? 1 : this.or(lo, this.exists(this.his[f], rest));
    } else r = this.mk(v, this.exists(this.los[f], vars), this.exists(this.his[f], vars));
    this.cache.set(key, r);
    return r;
  }

  /** ∃ vars. f ∧ g, without building f ∧ g first. */
  andExists(f: number, g: number, vars: number): number {
    if (f === 0 || g === 0) return 0;
    if (f === 1 && g === 1) return 1;
    if (f === 1) return this.exists(g, vars);
    if (g === 1) return this.exists(f, vars);
    if (f > g) [f, g] = [g, f];
    const v = Math.min(this.vars[f], this.vars[g]);
    while (vars !== 1 && this.vars[vars] < v) vars = this.his[vars];
    if (vars === 1) return this.and(f, g);
    const key = `a${f},${g},${vars}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    let r: number;
    if (this.vars[vars] === v) {
      const rest = this.his[vars];
      const lo = this.andExists(this.cof(f, v, 0), this.cof(g, v, 0), rest);
      r = lo === 1 ? 1 : this.or(lo, this.andExists(this.cof(f, v, 1), this.cof(g, v, 1), rest));
    } else r = this.mk(v, this.andExists(this.cof(f, v, 0), this.cof(g, v, 0), vars), this.andExists(this.cof(f, v, 1), this.cof(g, v, 1), vars));
    this.cache.set(key, r);
    return r;
  }

  /** The AND of the given variables, used to name a set of variables. */
  cube(vars: number[]): number {
    return [...vars].sort((a, b) => b - a).reduce((c, v) => this.mk(v, 0, c), 1);
  }

  /**
   * Rename variables. The map must keep the order of the variables that occur in f
   * (for example next-state → current-state when each pair is adjacent).
   */
  rename(f: number, map: Map<number, number>, memo = new Map<number, number>()): number {
    if (f < 2) return f;
    const hit = memo.get(f);
    if (hit !== undefined) return hit;
    const v = this.vars[f];
    const r = this.mk(map.get(v) ?? v, this.rename(this.los[f], map, memo), this.rename(this.his[f], map, memo));
    memo.set(f, r);
    return r;
  }

  /** One satisfying assignment (variables not mentioned are free), or null if f = 0. */
  satOne(f: number): Map<number, 0 | 1> | null {
    if (f === 0) return null;
    const out = new Map<number, 0 | 1>();
    while (f !== 1) {
      const v = this.vars[f];
      if (this.los[f] !== 0) {
        out.set(v, 0);
        f = this.los[f];
      } else {
        out.set(v, 1);
        f = this.his[f];
      }
    }
    return out;
  }

  /** Number of satisfying assignments over variables 0 … n-1 (as a float). */
  satCount(f: number, n: number): number {
    const memo = new Map<number, number>();
    const level = (g: number) => (g < 2 ? n : this.vars[g]);
    const go = (g: number): number => {
      if (g < 2) return g;
      const hit = memo.get(g);
      if (hit !== undefined) return hit;
      const v = this.vars[g];
      const r = go(this.los[g]) * 2 ** (level(this.los[g]) - v - 1) + go(this.his[g]) * 2 ** (level(this.his[g]) - v - 1);
      memo.set(g, r);
      return r;
    };
    return go(f) * 2 ** (level(f) - 0);
  }

  /** Value of f under an assignment (missing variables count as 0). */
  evaluate(f: number, values: (v: number) => 0 | 1): 0 | 1 {
    while (f >= 2) f = values(this.vars[f]) ? this.his[f] : this.los[f];
    return f as 0 | 1;
  }

  /** Drop the operation caches (nodes stay valid). */
  clearCache(): void {
    this.cache.clear();
  }
}
