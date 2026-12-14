// Verilog import: synthesizes a Verilog design into a 门道 project.
//
// 1. vparse.ts parses the source into modules.
// 2. Each module is elaborated into a bit-level netlist: gates built with constant folding
//    and structural hashing, flip-flops and registers from always @(posedge ...) blocks
//    (with asynchronous reset and enable detection), memories as ROM, RAM or a register
//    file, $write("%c", ...) as a terminal, and module instances as chip instances.
// 3. The netlist is cleaned up (dead logic removed, 2-input gates merged into wide ones),
//    then laid out: every named signal becomes a label (tunnel), every piece of logic
//    between named signals is drawn as a small tree, and blocks are packed into columns.
import { CircuitBuilder, type PartOpts } from './builder.ts';
import { partSpec, placedPins, rotatedSize } from './parts.ts';
import { literals, minimize, type Implicant } from './qm.ts';
import type { Circuit, Part, PartKind, Project, Rot } from './types.ts';
import { parseVerilog, VerilogError, type Expr, type ModuleAst, type Stmt } from './vparse.ts';

export { VerilogError };

// ---------------------------------------------------------------------------
// Bit-level netlist

/** A bit: 0 or 1 (constants), Z (high impedance) or a net id (≥ 2). Unknown (x) is read as 0. */
type Bit = number;
const Z = -1;

type CombKind = 'and' | 'or' | 'xor' | 'nand' | 'nor' | 'xnor' | 'not' | 'buf' | 'mux' | 'tri' | 'const';
/** Combinational cell. mux inputs: [a (select 0), b (select 1), s]; tri: [i, en]. */
interface Cell {
  kind: CombKind;
  ins: Bit[];
  out: number;
  value?: 0 | 1;
}

type SeqCell =
  | { kind: 'dff'; name: string; d: Bit; c: Bit; clr: Bit; q: number | null; nq: number | null }
  | { kind: 'reg'; name: string; d: Bit[]; c: Bit; en: Bit; clr: Bit; q: number[] }
  | { kind: 'rom'; name: string; a: Bit[]; d: number[]; data: number[] }
  | { kind: 'ram'; name: string; a: Bit[]; i: Bit[]; we: Bit; c: Bit; o: number[] }
  | { kind: 'term'; d: Bit[]; we: Bit; c: Bit }
  | { kind: 'kbd'; ack: Bit; c: Bit; d: number[]; rdy: number }
  | { kind: 'chip'; mod: ModuleNet; inst: string; ins: Bit[][]; outs: number[][] };

class Netlist {
  private parent: number[] = [0, 1];
  readonly cells: Cell[] = [];
  readonly seq: SeqCell[] = [];
  private hash = new Map<string, number>();
  private inverse = new Map<number, number>();
  private byOut = new Map<number, Cell>();

  net(): number {
    const n = this.parent.length;
    this.parent.push(n);
    return n;
  }
  nets(w: number): number[] {
    return Array.from({ length: w }, () => this.net());
  }
  find(b: Bit): Bit {
    if (b < 2) return b;
    let r = b;
    while (this.parent[r] !== r) r = this.parent[r];
    while (this.parent[b] !== r) {
      const n = this.parent[b];
      this.parent[b] = r;
      b = n;
    }
    return r;
  }
  /** Value of a bit as a logic input: Z reads as 0. */
  private lg(b: Bit): Bit {
    return b === Z ? 0 : this.find(b);
  }
  driver(b: Bit): Cell | undefined {
    if (b < 2) return undefined;
    return this.byOut.get(this.find(b)) ?? this.byOut.get(b);
  }
  private cell(kind: CombKind, ins: Bit[], key: string): number {
    const hit = this.hash.get(key);
    if (hit !== undefined) return this.find(hit);
    const out = this.net();
    const c: Cell = { kind, ins, out };
    this.cells.push(c);
    this.byOut.set(out, c);
    this.hash.set(key, out);
    return out;
  }
  private invOf(a: number): number | undefined {
    const i = this.inverse.get(a);
    return i === undefined ? undefined : this.find(i);
  }
  isNot(a: Bit, b: Bit): boolean {
    a = this.lg(a);
    b = this.lg(b);
    if (a < 2 || b < 2) return a < 2 && b < 2 && a !== b;
    return this.invOf(a) === b || this.invOf(b) === a;
  }
  not(a: Bit): Bit {
    a = this.lg(a);
    if (a < 2) return 1 - a;
    const i = this.invOf(a);
    if (i !== undefined) return i;
    const out = this.cell('not', [a], `~${a}`);
    this.inverse.set(out, a);
    return out;
  }
  and(a: Bit, b: Bit): Bit {
    a = this.lg(a);
    b = this.lg(b);
    if (a === 0 || b === 0) return 0;
    if (a === 1) return b;
    if (b === 1 || a === b) return a;
    if (this.isNot(a, b)) return 0;
    return this.cell('and', [a, b], `&${Math.min(a, b)},${Math.max(a, b)}`);
  }
  or(a: Bit, b: Bit): Bit {
    a = this.lg(a);
    b = this.lg(b);
    if (a === 1 || b === 1) return 1;
    if (a === 0) return b;
    if (b === 0 || a === b) return a;
    if (this.isNot(a, b)) return 1;
    return this.cell('or', [a, b], `|${Math.min(a, b)},${Math.max(a, b)}`);
  }
  xor(a: Bit, b: Bit): Bit {
    a = this.lg(a);
    b = this.lg(b);
    if (a === 0) return b;
    if (b === 0) return a;
    if (a === 1) return this.not(b);
    if (b === 1) return this.not(a);
    if (a === b) return 0;
    if (this.isNot(a, b)) return 1;
    return this.cell('xor', [a, b], `^${Math.min(a, b)},${Math.max(a, b)}`);
  }
  /** s ? b : a */
  mux(s: Bit, a: Bit, b: Bit): Bit {
    s = this.lg(s);
    a = this.lg(a);
    b = this.lg(b);
    if (s === 0 || a === b) return a;
    if (s === 1) return b;
    if (a === 0 && b === 1) return s;
    if (a === 1 && b === 0) return this.not(s);
    if (a === 0) return this.and(s, b);
    if (b === 0) return this.and(this.not(s), a);
    if (a === 1) return this.or(this.not(s), b);
    if (b === 1) return this.or(s, a);
    if (s === a) return this.and(s, b);
    if (s === b) return this.or(s, a);
    if (this.isNot(s, a)) return this.or(a, b);
    if (this.isNot(s, b)) return this.and(b, a);
    if (this.isNot(a, b)) return this.xor(s, a);
    const sn = this.invOf(s);
    if (sn !== undefined) return this.mux(sn, b, a);
    return this.cell('mux', [a, b, s], `?${s},${a},${b}`);
  }
  tri(i: Bit, en: Bit): Bit {
    en = this.lg(en);
    i = this.lg(i);
    if (en === 0) return Z;
    if (en === 1) return i;
    return this.cell('tri', [i, en], `T${i},${en}`);
  }
  private reduce(bits: Bit[], f: (a: Bit, b: Bit) => Bit, unit: Bit): Bit {
    if (!bits.length) return unit;
    let level = bits;
    while (level.length > 1) {
      const next: Bit[] = [];
      for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? f(level[i], level[i + 1]) : level[i]);
      level = next;
    }
    return this.lg(level[0]);
  }
  andAll(bits: Bit[]): Bit {
    return this.reduce(bits, (a, b) => this.and(a, b), 1);
  }
  orAll(bits: Bit[]): Bit {
    return this.reduce(bits, (a, b) => this.or(a, b), 0);
  }
  xorAll(bits: Bit[]): Bit {
    return this.reduce(bits, (a, b) => this.xor(a, b), 0);
  }
  /** Drive net `lhs` with `rhs` (a continuous assignment). */
  connect(lhs: number, rhs: Bit): void {
    if (rhs === Z) return;
    const l = this.find(lhs);
    if (rhs < 2) {
      this.cells.push({ kind: 'const', ins: [], out: l, value: rhs as 0 | 1 });
      return;
    }
    const r = this.find(rhs);
    if (l !== r) this.parent[l] = r;
  }
  /** True if `b` depends combinationally on net `target`. */
  dependsOn(b: Bit, target: number): boolean {
    const t = this.find(target);
    const seen = new Set<number>();
    const stack = [b];
    while (stack.length) {
      const x = this.find(stack.pop()!);
      if (x < 2 || seen.has(x)) continue;
      if (x === t) return true;
      seen.add(x);
      const c = this.driver(x);
      if (c) stack.push(...c.ins);
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Elaboration

interface Mem {
  name: string;
  width: number;
  lo: number;
  words: number;
  reads: { addr: Bit[]; out: number[] }[];
  writes: { c: Bit; we: Bit; addr: Bit[]; data: Bit[]; line: number }[];
  init: (Bit[] | undefined)[];
  line: number;
}

interface Sig {
  name: string;
  kind: 'wire' | 'reg' | 'integer';
  dir: 'input' | 'output' | null;
  width: number;
  msb: number;
  lsb: number;
  nets: number[];
  mem: Mem | null;
  init: Bit[] | null;
  /** Set for wires assigned a constant: reads give the constant directly. */
  constant: Bit[] | null;
  driven: boolean;
  line: number;
}

export interface PortInfo {
  name: string;
  dir: 'input' | 'output';
  width: number;
  msb: number;
  lsb: number;
  nets: number[];
}

interface ModuleNet {
  key: string;
  name: string;
  nl: Netlist;
  ports: PortInfo[];
  sigs: Map<string, Sig>;
  clockPorts: Set<string>;
  sideEffects: boolean;
}

interface Env {
  cur: Map<string, Bit[]>;
  nb: Map<string, Bit[]>;
  blk: Set<string>;
  nbk: Set<string>;
}
const newEnv = (): Env => ({ cur: new Map(), nb: new Map(), blk: new Set(), nbk: new Set() });
const cloneEnv = (e: Env): Env => ({ cur: new Map(e.cur), nb: new Map(e.nb), blk: new Set(e.blk), nbk: new Set(e.nbk) });

function fail(msg: string, line: number): never {
  throw new VerilogError(msg, line);
}

const fit = (bits: Bit[], w: number, fill: Bit = 0): Bit[] =>
  bits.length >= w ? bits.slice(0, w) : [...bits, ...Array<Bit>(w - bits.length).fill(fill)];

const constOf = (bits: Bit[]): bigint | null => {
  let v = 0n;
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i];
    if (b !== 0 && b !== 1) return null;
    v = (v << 1n) | BigInt(b);
  }
  return v;
};

const bigBits = (v: bigint, w: number): Bit[] => {
  const u = BigInt.asUintN(w, v);
  return Array.from({ length: w }, (_, i) => Number((u >> BigInt(i)) & 1n));
};

const numBits = (bits: string): Bit[] => [...bits].reverse().map((c) => (c === '1' ? 1 : c === 'z' ? Z : 0));

const bitsFor = (n: number) => Math.max(1, Math.ceil(Math.log2(Math.max(2, n))));

class Lib {
  readonly done = new Map<string, ModuleNet>();
  private stack: string[] = [];
  readonly warnings: string[] = [];
  readonly asts: Map<string, ModuleAst>;
  constructor(asts: Map<string, ModuleAst>) {
    this.asts = asts;
  }
  warn(msg: string): void {
    if (!this.warnings.includes(msg) && this.warnings.length < 50) this.warnings.push(msg);
  }
  get(name: string, overrides: Map<string, Bit[]>, line: number): ModuleNet {
    const key = overrides.size
      ? `${name}(${[...overrides].map(([k, v]) => `${k}=${constOf(v) ?? '?'}`).join(',')})`
      : name;
    const hit = this.done.get(key);
    if (hit) return hit;
    const ast = this.asts.get(name) ?? fail(`找不到模块 ${name}`, line);
    if (this.stack.includes(key)) fail(`模块 ${name} 递归地实例化了自己`, line);
    if (this.stack.length > 30) fail('模块嵌套太深', line);
    this.stack.push(key);
    const m = elaborate(ast, overrides, this, key);
    this.stack.pop();
    this.done.set(key, m);
    return m;
  }
}

const ARITH = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '~^']);
const SHIFTS = new Set(['<<', '>>', '<<<', '>>>', '**']);

function elaborate(ast: ModuleAst, overrides: Map<string, Bit[]>, lib: Lib, key: string): ModuleNet {
  const nl = new Netlist();
  const sigs = new Map<string, Sig>();
  const params = new Map<string, Bit[]>();
  const mems: Mem[] = [];
  const clockBits: Bit[] = [];
  let sideEffects = false;
  let mode: 'module' | 'comb' | 'seq' | 'initial' = 'module';
  let curEnv: Env | null = null;
  let clock: Bit = 0;
  const warn = (msg: string, line?: number) => lib.warn(`${ast.name}${line ? ` 第 ${line} 行` : ''}：${msg}`);

  // --- Expressions -------------------------------------------------------

  const sigOf = (name: string, line: number): Sig => sigs.get(name) ?? fail(`没有声明 ${name}`, line);
  const idOf = (e: Expr): string => (e.t === 'id' ? e.name : fail('这里只能写信号名', e.line));
  /** Declared range of a signal or parameter used as a vector. */
  const shape = (name: string, line: number): { msb: number; lsb: number; width: number; sig: Sig | null } => {
    const s = sigs.get(name);
    if (s) return { msb: s.msb, lsb: s.lsb, width: s.width, sig: s };
    const p = params.get(name) ?? fail(`没有声明 ${name}`, line);
    return { msb: p.length - 1, lsb: 0, width: p.length, sig: null };
  };
  const offsetOf = (sh: { msb: number; lsb: number }, idx: number) => (sh.msb >= sh.lsb ? idx - sh.lsb : sh.lsb - idx);
  const indexAt = (sh: { msb: number; lsb: number }, off: number) => (sh.msb >= sh.lsb ? sh.lsb + off : sh.lsb - off);

  const read = (name: string, line: number): Bit[] => {
    const v = curEnv?.cur.get(name);
    if (v) return v;
    const s = sigs.get(name);
    if (s) {
      if (s.mem) fail(`存储器 ${name} 要写下标，比如 ${name}[0]`, line);
      return s.constant ?? s.nets;
    }
    return params.get(name) ?? fail(`没有声明 ${name}`, line);
  };

  const cnum = (e: Expr): number => {
    const v = constOf(ev(e, sw(e)));
    if (v === null) return fail('这里要求一个常量', e.line);
    if (v > 1_000_000_000n) fail('常量太大', e.line);
    return Number(v);
  };

  const sw = (e: Expr): number => {
    switch (e.t) {
      case 'id':
        return shape(e.name, e.line).width;
      case 'num':
        return e.width ?? Math.max(32, e.bits.length);
      case 'str':
        return Math.max(8, 8 * e.value.length);
      case 'index': {
        const s = sigs.get(idOf(e.base));
        return s?.mem ? s.mem.width : 1;
      }
      case 'range':
        return Math.abs(cnum(e.msb) - cnum(e.lsb)) + 1;
      case 'indexed':
        return cnum(e.width);
      case 'concat':
        return e.parts.reduce((s, p) => s + sw(p), 0);
      case 'repl':
        return cnum(e.count) * e.parts.reduce((s, p) => s + sw(p), 0);
      case 'unary':
        return e.op === '~' || e.op === '-' || e.op === '+' ? sw(e.a) : 1;
      case 'binary':
        if (ARITH.has(e.op)) return Math.max(sw(e.a), sw(e.b));
        if (SHIFTS.has(e.op)) return sw(e.a);
        return 1;
      case 'cond':
        return Math.max(sw(e.a), sw(e.b));
      case 'call':
        if (e.name === '$signed' || e.name === '$unsigned') return sw(e.args[0] ?? fail(`${e.name} 需要参数`, e.line));
        if (e.name === '$clog2' || e.name === '$bits') return 32;
        return fail(`不支持函数 ${e.name}`, e.line);
    }
  };

  const add = (a: Bit[], b: Bit[], cin: Bit): { sum: Bit[]; carry: Bit } => {
    let c = cin;
    const sum: Bit[] = [];
    for (let i = 0; i < a.length; i++) {
      const x = nl.xor(a[i], b[i]);
      sum.push(nl.xor(x, c));
      c = nl.or(nl.and(a[i], b[i]), nl.and(x, c));
    }
    return { sum, carry: c };
  };
  const sub = (a: Bit[], b: Bit[]) => add(a, b.map((x) => nl.not(x)), 1);
  const eq = (a: Bit[], b: Bit[]): Bit => nl.not(nl.orAll(a.map((x, i) => nl.xor(x, b[i] ?? 0))));
  const lt = (a: Bit[], b: Bit[]): Bit => nl.not(sub(a, b).carry);
  const mul = (a: Bit[], b: Bit[]): Bit[] => {
    let acc: Bit[] = a.map(() => 0);
    b.forEach((bi, i) => {
      if (bi === 0 || i >= a.length) return;
      const pp = a.map((_, j) => (j >= i ? nl.and(a[j - i], bi) : 0));
      acc = add(acc, pp, 0).sum;
    });
    return acc;
  };
  const shiftBy = (a: Bit[], n: number, left: boolean): Bit[] =>
    a.map((_, i) => (left ? (i - n >= 0 ? a[i - n] : 0) : i + n < a.length ? a[i + n] : 0));
  const barrel = (a: Bit[], amt: Bit[], left: boolean): Bit[] => {
    let cur = a;
    amt.forEach((s, k) => {
      const shifted = 2 ** k >= a.length ? a.map(() => 0) : shiftBy(cur, 2 ** k, left);
      cur = cur.map((x, i) => nl.mux(s, x, shifted[i]));
    });
    return cur;
  };
  /** Word number `idx` (a bit vector) out of count words, via a tree of multiplexers. */
  const select = (idx: Bit[], count: number, word: (v: number) => Bit[], w: number): Bit[] => {
    const v = constOf(idx);
    if (v !== null) return v < BigInt(count) ? fit(word(Number(v)), w) : Array<Bit>(w).fill(0);
    const k = Math.min(idx.length, bitsFor(count));
    if (k > 12) fail('用变量做下标时，范围太大', 0);
    let words: Bit[][] = Array.from({ length: 2 ** k }, (_, i) => (i < count ? fit(word(i), w) : Array<Bit>(w).fill(0)));
    for (let j = 0; j < k; j++) {
      const next: Bit[][] = [];
      for (let i = 0; i < words.length; i += 2) next.push(words[i].map((x, b) => nl.mux(idx[j], x, words[i + 1][b])));
      words = next;
    }
    const high = idx.slice(k);
    if (!high.length) return words[0];
    const ok = nl.not(nl.orAll(high));
    return words[0].map((x) => nl.and(ok, x));
  };
  /** Index of the k-th least significant bit of a part select. */
  const partIndex = (sh: { msb: number; lsb: number }, e: Extract<Expr, { t: 'range' | 'indexed' }>, start: number, n: number) => {
    if (e.t === 'range') {
      const m = start;
      const l = cnum(e.lsb);
      const dir = m >= l ? 1 : -1;
      return (k: number) => l + k * dir;
    }
    if (sh.msb >= sh.lsb) {
      const low = e.down ? start - n + 1 : start;
      return (k: number) => low + k;
    }
    return (k: number) => (e.down ? start - k : start + n - 1 - k);
  };

  const memRead = (mem: Mem, addr: Bit[]): Bit[] => {
    if (mode === 'initial') return Array<Bit>(mem.width).fill(0);
    const out = nl.nets(mem.width);
    mem.reads.push({ addr, out });
    return out;
  };

  const constBinary = (op: string, a: bigint, b: bigint, line: number): bigint => {
    switch (op) {
      case '*':
        return a * b;
      case '/':
        return b === 0n ? fail('除数是 0', line) : a / b;
      case '%':
        return b === 0n ? fail('除数是 0', line) : a % b;
      default:
        if (b > 64n) fail('指数太大', line);
        return a ** b;
    }
  };

  const ev = (e: Expr, W: number): Bit[] => {
    switch (e.t) {
      case 'num': {
        const fill = e.width === null && e.bits[0] === 'z' ? Z : 0;
        return fit(numBits(e.bits), W, fill);
      }
      case 'str': {
        const bits: Bit[] = [];
        for (let i = e.value.length - 1; i >= 0; i--) bits.push(...bigBits(BigInt(e.value.charCodeAt(i) & 255), 8));
        return fit(bits, W);
      }
      case 'id':
        return fit(read(e.name, e.line), W);
      case 'index': {
        const name = idOf(e.base);
        const s = sigs.get(name);
        const idx = ev(e.index, sw(e.index));
        if (s?.mem) return fit(memRead(s.mem, idx), W);
        const sh = shape(name, e.line);
        const bits = read(name, e.line);
        const lo = Math.min(sh.msb, sh.lsb);
        const hi = Math.max(sh.msb, sh.lsb);
        if (lo < 0) fail('不支持负的下标', e.line);
        return fit(select(idx, hi + 1, (v) => (v >= lo ? [bits[offsetOf(sh, v)]] : [0]), 1), W);
      }
      case 'range':
      case 'indexed': {
        const name = idOf(e.base);
        if (sigs.get(name)?.mem) fail('存储器不能取一段位', e.line);
        const sh = shape(name, e.line);
        const bits = read(name, e.line);
        const n = e.t === 'range' ? Math.abs(cnum(e.msb) - cnum(e.lsb)) + 1 : cnum(e.width);
        const word = (start: number): Bit[] => {
          const at = partIndex(sh, e, start, n);
          return Array.from({ length: n }, (_, k) => {
            const off = offsetOf(sh, at(k));
            return off >= 0 && off < sh.width ? bits[off] : 0;
          });
        };
        if (e.t === 'range') return fit(word(cnum(e.msb)), W);
        const st = ev(e.start, sw(e.start));
        return fit(select(st, Math.max(sh.msb, sh.lsb) + 1, word, n), W);
      }
      case 'concat': {
        const out: Bit[] = [];
        for (let i = e.parts.length - 1; i >= 0; i--) out.push(...ev(e.parts[i], sw(e.parts[i])));
        return fit(out, W);
      }
      case 'repl': {
        const n = cnum(e.count);
        if (n > 4096) fail('重复次数太多', e.line);
        const one: Bit[] = [];
        for (let i = e.parts.length - 1; i >= 0; i--) one.push(...ev(e.parts[i], sw(e.parts[i])));
        const out: Bit[] = [];
        for (let i = 0; i < n; i++) out.push(...one);
        return fit(out, W);
      }
      case 'unary': {
        const Wx = Math.max(W, sw(e));
        switch (e.op) {
          case '~':
            return fit(
              ev(e.a, Wx).map((b) => nl.not(b)),
              W
            );
          case '-':
            return fit(sub(Array<Bit>(Wx).fill(0), ev(e.a, Wx)).sum, W);
          case '+':
            return fit(ev(e.a, Wx), W);
        }
        const a = ev(e.a, sw(e.a));
        const r: Record<string, () => Bit> = {
          '!': () => nl.not(nl.orAll(a)),
          '&': () => nl.andAll(a),
          '|': () => nl.orAll(a),
          '^': () => nl.xorAll(a),
          '~&': () => nl.not(nl.andAll(a)),
          '~|': () => nl.not(nl.orAll(a)),
          '~^': () => nl.not(nl.xorAll(a))
        };
        return fit([(r[e.op] ?? (() => fail(`不支持运算符 ${e.op}`, e.line)))()], W);
      }
      case 'binary': {
        const op = e.op;
        if (op === '==' || op === '!=' || op === '===' || op === '!==' || op === '<' || op === '<=' || op === '>' || op === '>=') {
          const w = Math.max(sw(e.a), sw(e.b));
          const a = ev(e.a, w);
          const b = ev(e.b, w);
          const r =
            op === '==' || op === '==='
              ? eq(a, b)
              : op === '!=' || op === '!=='
                ? nl.not(eq(a, b))
                : op === '<'
                  ? lt(a, b)
                  : op === '>'
                    ? lt(b, a)
                    : op === '<='
                      ? nl.not(lt(b, a))
                      : nl.not(lt(a, b));
          return fit([r], W);
        }
        if (op === '&&' || op === '||') {
          const a = nl.orAll(ev(e.a, sw(e.a)));
          const b = nl.orAll(ev(e.b, sw(e.b)));
          return fit([op === '&&' ? nl.and(a, b) : nl.or(a, b)], W);
        }
        const Wx = Math.max(W, sw(e));
        if (SHIFTS.has(op)) {
          const a = ev(e.a, Wx);
          const amt = ev(e.b, sw(e.b));
          const n = constOf(amt);
          if (op === '**') {
            const base = constOf(a);
            if (base === null || n === null) fail('乘方只支持常量', e.line);
            return fit(bigBits(constBinary(op, base!, n!, e.line), Wx), W);
          }
          const left = op === '<<' || op === '<<<';
          if (n !== null) return fit(shiftBy(a, n > BigInt(Wx) ? Wx : Number(n), left), W);
          return fit(barrel(a, amt, left), W);
        }
        const a = ev(e.a, Wx);
        const b = ev(e.b, Wx);
        switch (op) {
          case '&':
            return fit(
              a.map((x, i) => nl.and(x, b[i])),
              W
            );
          case '|':
            return fit(
              a.map((x, i) => nl.or(x, b[i])),
              W
            );
          case '^':
            return fit(
              a.map((x, i) => nl.xor(x, b[i])),
              W
            );
          case '~^':
            return fit(
              a.map((x, i) => nl.not(nl.xor(x, b[i]))),
              W
            );
          case '+':
            return fit(add(a, b, 0).sum, W);
          case '-':
            return fit(sub(a, b).sum, W);
        }
        const ca = constOf(a);
        const cb = constOf(b);
        if (ca !== null && cb !== null) return fit(bigBits(constBinary(op, ca, cb, e.line), Wx), W);
        if (op === '*') return fit(mul(a, b), W);
        return fail(`除法和取余只支持常量（${op}）`, e.line);
      }
      case 'cond': {
        const c = nl.orAll(ev(e.c, sw(e.c)));
        const Wx = Math.max(W, sw(e));
        const av = ev(e.a, Wx);
        const bv = ev(e.b, Wx);
        return fit(
          av.map((x, i) => {
            const y = bv[i];
            if (x === Z && y === Z) return Z;
            if (y === Z) return nl.tri(x, c);
            if (x === Z) return nl.tri(y, nl.not(c));
            return nl.mux(c, y, x);
          }),
          W
        );
      }
      case 'call': {
        if (e.name === '$signed' || e.name === '$unsigned') return ev(e.args[0], W);
        if (e.name === '$clog2') return fit(bigBits(BigInt(Math.ceil(Math.log2(Math.max(1, cnum(e.args[0]))))), 32), W);
        if (e.name === '$bits') return fit(bigBits(BigInt(sw(e.args[0])), 32), W);
        return fail(`不支持函数 ${e.name}`, e.line);
      }
    }
  };
  const evIn = (env: Env | null, e: Expr, w: number): Bit[] => {
    const saved = curEnv;
    curEnv = env;
    try {
      return ev(e, w);
    } finally {
      curEnv = saved;
    }
  };

  /** Nets of an expression on the left of a continuous assignment or a module output. */
  const lvNets = (e: Expr): number[] => {
    switch (e.t) {
      case 'id': {
        const s = sigOf(e.name, e.line);
        if (s.mem) fail(`存储器 ${e.name} 不能整体赋值`, e.line);
        if (s.dir === 'input') fail(`不能给输入 ${e.name} 赋值`, e.line);
        s.driven = true;
        return s.nets;
      }
      case 'index':
      case 'range':
      case 'indexed': {
        const s = sigOf(idOf(e.base), e.line);
        if (s.mem) fail('存储器只能在 always 块里写', e.line);
        if (s.dir === 'input') fail(`不能给输入 ${s.name} 赋值`, e.line);
        s.driven = true;
        const n = e.t === 'index' ? 1 : e.t === 'range' ? Math.abs(cnum(e.msb) - cnum(e.lsb)) + 1 : cnum(e.width);
        const start = e.t === 'index' ? cnum(e.index) : e.t === 'range' ? cnum(e.msb) : cnum(e.start);
        const at = e.t === 'index' ? () => start : partIndex(s, e, start, n);
        return Array.from({ length: n }, (_, k) => {
          const off = offsetOf(s, at(k));
          return off >= 0 && off < s.width ? s.nets[off] : nl.net();
        });
      }
      case 'concat': {
        const out: number[] = [];
        for (let i = e.parts.length - 1; i >= 0; i--) out.push(...lvNets(e.parts[i]));
        return out;
      }
      default:
        return fail('不能给这个表达式赋值', e.line);
    }
  };

  // --- Parameters and declarations ---------------------------------------

  const nonLocal = ast.params.filter((p) => !p.local).map((p) => p.name);
  for (const name of overrides.keys()) if (!nonLocal.includes(name)) fail(`模块 ${ast.name} 没有参数 ${name}`, ast.line);
  for (const p of ast.params) {
    const o = p.local ? undefined : overrides.get(p.name);
    if (o) params.set(p.name, o);
    else {
      const v = ev(p.value, sw(p.value));
      if (constOf(v) === null) fail(`参数 ${p.name} 必须是常量`, p.line);
      params.set(p.name, v);
    }
  }

  interface DeclInfo {
    name: string;
    dir: 'input' | 'output' | null;
    kind: 'wire' | 'reg' | 'integer';
    typed: boolean;
    range: { msb: Expr; lsb: Expr } | null;
    dims: { msb: Expr; lsb: Expr } | null;
    init: Expr | null;
    line: number;
  }
  const info = new Map<string, DeclInfo>();
  for (const d of ast.decls) {
    const cur = info.get(d.name);
    if (d.kind === 'inout') fail('不支持 inout 端口', d.line);
    if (d.kind === 'input' || d.kind === 'output') {
      if (cur?.dir) fail(`${d.name} 重复声明`, d.line);
      if (cur) {
        cur.dir = d.kind;
        cur.range ??= d.range;
        cur.init ??= d.init;
        if (d.isReg) cur.kind = 'reg';
      } else
        info.set(d.name, { name: d.name, dir: d.kind, kind: d.isReg ? 'reg' : 'wire', typed: d.isReg, range: d.range, dims: null, init: d.init, line: d.line });
    } else {
      if (cur && (cur.typed || !cur.dir)) fail(`${d.name} 重复声明`, d.line);
      if (cur) {
        cur.kind = d.kind;
        cur.typed = true;
        cur.range ??= d.range;
        cur.init ??= d.init;
        if (d.dims) fail('端口不能是存储器', d.line);
      } else info.set(d.name, { name: d.name, dir: null, kind: d.kind, typed: true, range: d.range, dims: d.dims, init: d.init, line: d.line });
    }
  }
  for (const p of ast.ports) if (!info.get(p)?.dir) fail(`端口 ${p} 没有声明是 input 还是 output`, ast.line);
  for (const d of info.values()) if (d.dir && !ast.ports.includes(d.name)) fail(`${d.name} 声明成了端口，但不在模块的端口列表里`, d.line);

  const mkSig = (name: string, kind: Sig['kind'], dir: Sig['dir'], msb: number, lsb: number, line: number): Sig => {
    const width = Math.abs(msb - lsb) + 1;
    if (width > 4096) fail(`${name} 太宽了`, line);
    const s: Sig = { name, kind, dir, width, msb, lsb, nets: nl.nets(width), mem: null, init: null, constant: null, driven: false, line };
    sigs.set(name, s);
    return s;
  };
  for (const d of info.values()) {
    const [msb, lsb] = d.kind === 'integer' ? [31, 0] : d.range ? [cnum(d.range.msb), cnum(d.range.lsb)] : [0, 0];
    const s = mkSig(d.name, d.kind, d.dir, msb, lsb, d.line);
    if (d.dims) {
      const a = cnum(d.dims.msb);
      const b = cnum(d.dims.lsb);
      const words = Math.abs(a - b) + 1;
      if (words > 65536) fail(`存储器 ${d.name} 太大`, d.line);
      s.nets = [];
      s.mem = { name: d.name, width: s.width, lo: Math.min(a, b), words, reads: [], writes: [], init: [], line: d.line };
      mems.push(s.mem);
    }
  }
  // Implicit one-bit wires: names used only in instance connections and gate terminals.
  const implicit = (e: Expr | null) => {
    if (e?.t === 'id' && !sigs.has(e.name) && !params.has(e.name)) mkSig(e.name, 'wire', null, 0, 0, e.line);
  };
  ast.instances.forEach((i) => i.conns.forEach((c) => implicit(c.expr)));
  ast.gates.forEach((g) => g.terms.forEach(implicit));

  // --- Procedural code ---------------------------------------------------

  const update = (e: Env, s: Sig, blocking: boolean, line: number, fn: (old: Bit[]) => Bit[]) => {
    if (s.dir === 'input') fail(`不能给输入 ${s.name} 赋值`, line);
    const map = blocking ? e.cur : e.nb;
    (blocking ? e.blk : e.nbk).add(s.name);
    map.set(s.name, fn(map.get(s.name) ?? s.nets));
  };
  const memWrite = (mem: Mem, addr: Bit[], data: Bit[], path: Bit, line: number) => {
    if (mode === 'initial') {
      const a = constOf(addr);
      if (a === null) return warn('初始化存储器时地址必须是常量，这一句被忽略了', line);
      const i = Number(a) - mem.lo;
      if (i >= 0 && i < mem.words) mem.init[i] = data;
      return;
    }
    if (mode !== 'seq') fail('存储器只能在 always @(posedge ...) 里写入', line);
    mem.writes.push({ c: clock, we: path, addr, data, line });
  };
  const writeLv = (e: Env, lhs: Expr, val: Bit[], blocking: boolean, path: Bit, line: number): void => {
    switch (lhs.t) {
      case 'concat': {
        let pos = 0;
        for (let i = lhs.parts.length - 1; i >= 0; i--) {
          const w = sw(lhs.parts[i]);
          writeLv(e, lhs.parts[i], val.slice(pos, pos + w), blocking, path, line);
          pos += w;
        }
        return;
      }
      case 'id': {
        const s = sigOf(lhs.name, line);
        if (s.mem) fail(`存储器 ${s.name} 不能整体赋值`, line);
        update(e, s, blocking, line, () => fit(val, s.width));
        return;
      }
      case 'index': {
        const s = sigOf(idOf(lhs.base), line);
        const idx = evIn(e, lhs.index, sw(lhs.index));
        if (s.mem) {
          memWrite(s.mem, idx, fit(val, s.mem.width), path, line);
          return;
        }
        const v = constOf(idx);
        update(e, s, blocking, line, (old) => {
          if (v !== null) {
            const off = offsetOf(s, Number(v));
            if (off < 0 || off >= s.width) return old;
            const n = [...old];
            n[off] = val[0];
            return n;
          }
          return old.map((b, off) => {
            const at = indexAt(s, off);
            if (at < 0 || at >= 2 ** Math.min(30, idx.length)) return b;
            return nl.mux(eq(idx, bigBits(BigInt(at), idx.length)), b, val[0]);
          });
        });
        return;
      }
      case 'range':
      case 'indexed': {
        const s = sigOf(idOf(lhs.base), line);
        if (s.mem) fail('存储器不能取一段位', line);
        const n = lhs.t === 'range' ? Math.abs(cnum(lhs.msb) - cnum(lhs.lsb)) + 1 : cnum(lhs.width);
        const start = lhs.t === 'range' ? cnum(lhs.msb) : constOf(evIn(e, lhs.start, sw(lhs.start)));
        if (start === null) fail('给 [i +: n] 赋值时 i 必须是常量', line);
        const at = partIndex(s, lhs, Number(start), n);
        update(e, s, blocking, line, (old) => {
          const out = [...old];
          for (let k = 0; k < n; k++) {
            const off = offsetOf(s, at(k));
            if (off >= 0 && off < s.width) out[off] = val[k] ?? 0;
          }
          return out;
        });
        return;
      }
      default:
        fail('不能给这个表达式赋值', line);
    }
  };
  const merge = (e: Env, c: Bit, a: Env, b: Env) => {
    for (const which of ['cur', 'nb'] as const) {
      const keys = new Set([...a[which].keys(), ...b[which].keys()]);
      for (const k of keys) {
        const base = e[which].get(k) ?? sigs.get(k)!.nets;
        const va = a[which].get(k) ?? base;
        const vb = b[which].get(k) ?? base;
        e[which].set(
          k,
          va.map((x, i) => nl.mux(c, vb[i], x))
        );
      }
    }
    for (const s of [a.blk, b.blk]) s.forEach((x) => e.blk.add(x));
    for (const s of [a.nbk, b.nbk]) s.forEach((x) => e.nbk.add(x));
  };
  const caseMatch = (sel: Bit[], label: Expr, w: number, e: Env): Bit => {
    if (label.t === 'num') {
      const chars = label.bits.padStart(w, label.width === null && /[xz]/.test(label.bits[0]) ? label.bits[0] : '0');
      const terms: Bit[] = [];
      for (let i = 0; i < w; i++) {
        const ch = chars[chars.length - 1 - i] ?? '0';
        if (ch === 'x' || ch === 'z') continue;
        terms.push(ch === '1' ? sel[i] : nl.not(sel[i]));
      }
      return nl.andAll(terms);
    }
    return eq(sel, evIn(e, label, w));
  };
  const warnedTasks = new Set<string>();
  const exec = (s: Stmt, e: Env, path: Bit): void => {
    switch (s.t) {
      case 'empty':
        return;
      case 'block':
        for (const x of s.body) exec(x, e, path);
        return;
      case 'if': {
        const c = nl.orAll(evIn(e, s.c, sw(s.c)));
        if (c === 1) return exec(s.a, e, path);
        if (c === 0) return s.b ? exec(s.b, e, path) : undefined;
        const ea = cloneEnv(e);
        const eb = cloneEnv(e);
        exec(s.a, ea, nl.and(path, c));
        if (s.b) exec(s.b, eb, nl.and(path, nl.not(c)));
        merge(e, c, ea, eb);
        return;
      }
      case 'case': {
        const items = [...s.items.filter((i) => i.labels), ...s.items.filter((i) => !i.labels)];
        const w = Math.max(sw(s.e), ...items.flatMap((i) => (i.labels ?? []).map(sw)));
        const sel = evIn(e, s.e, w);
        const run = (k: number, env: Env, p: Bit): void => {
          if (k >= items.length) return;
          const it = items[k];
          if (!it.labels) return exec(it.body, env, p);
          const c = nl.orAll(it.labels.map((l) => caseMatch(sel, l, w, env)));
          if (c === 1) return exec(it.body, env, p);
          if (c === 0) return run(k + 1, env, p);
          const ea = cloneEnv(env);
          const eb = cloneEnv(env);
          exec(it.body, ea, nl.and(p, c));
          run(k + 1, eb, nl.and(p, nl.not(c)));
          merge(env, c, ea, eb);
        };
        run(0, e, path);
        return;
      }
      case 'assign': {
        const lw = sw(s.lhs);
        const val = evIn(e, s.rhs, Math.max(lw, sw(s.rhs))).slice(0, lw);
        writeLv(e, s.lhs, val, s.blocking, path, s.line);
        return;
      }
      case 'for':
      case 'loop': {
        if (s.t === 'loop' && s.kind === 'forever') fail('综合时不支持 forever', s.line);
        let times = -1;
        if (s.t === 'for') exec(s.init, e, path);
        else if (s.kind === 'repeat') times = cnum(s.e!);
        for (let n = 0; ; n++) {
          if (n > 4096) fail('循环次数太多（最多 4096 次）', s.line);
          if (times >= 0) {
            if (n >= times) break;
          } else {
            const cond = s.t === 'for' ? s.cond : s.e!;
            const c = nl.orAll(evIn(e, cond, sw(cond)));
            if (c === 0) break;
            if (c !== 1) fail('循环条件必须在综合时就能算出来（只能依赖循环变量）', s.line);
          }
          exec(s.body, e, path);
          if (s.t === 'for') exec(s.step, e, path);
        }
        return;
      }
      case 'task': {
        const fmt = s.args[0];
        if ((s.name === '$write' || s.name === '$display') && fmt?.t === 'str' && fmt.value === '%c' && s.args.length === 2 && mode === 'seq') {
          const d = evIn(e, s.args[1], Math.max(8, sw(s.args[1]))).slice(0, 8);
          nl.seq.push({ kind: 'term', d, we: path, c: clock });
          sideEffects = true;
          if (s.name === '$display') warn('$display 会换行，终端不会', s.line);
          return;
        }
        if (s.name === '$readmemh' || s.name === '$readmemb') fail(`不支持 ${s.name}：请把存储器内容写在 initial 块里`, s.line);
        if (mode !== 'initial' && !warnedTasks.has(s.name)) {
          warnedTasks.add(s.name);
          warn(`${s.name} 只在仿真时有用，已忽略`, s.line);
        }
        return;
      }
      case 'timing':
        if (mode !== 'initial') warn('延迟和事件控制在电路里没有意义，已忽略', s.line);
        return exec(s.body, e, path);
    }
  };
  const finals = (e: Env, line: number): Map<string, Bit[]> => {
    const out = new Map<string, Bit[]>();
    for (const n of e.blk) {
      if (e.nbk.has(n) && sigs.get(n)!.kind !== 'integer') fail(`同一个 always 块里 ${n} 既用了 = 又用了 <=`, line);
      out.set(n, e.cur.get(n)!);
    }
    for (const n of e.nbk) if (!out.has(n)) out.set(n, e.nb.get(n)!);
    return out;
  };

  /** Storage bits: flip-flops (one bit) or registers (up to 8 bits each). */
  interface FFBit {
    d: Bit;
    q: number;
    inv: boolean;
  }
  const storage = (name: string, bits: FFBit[], c: Bit, clr: Bit, en: Bit) => {
    if (!bits.length) return;
    if (bits.length === 1 && en === 1) {
      const { d, q, inv } = bits[0];
      nl.seq.push({ kind: 'dff', name, d: inv ? nl.not(d) : d, c, clr, q: inv ? null : q, nq: inv ? q : null });
      return;
    }
    for (let k = 0; k < bits.length; k += 8) {
      const chunk = bits.slice(k, k + 8);
      const qs = chunk.map((b) => {
        if (!b.inv) return b.q;
        const s = nl.net();
        nl.connect(b.q, nl.not(s));
        return s;
      });
      nl.seq.push({ kind: 'reg', name, d: chunk.map((b) => (b.inv ? nl.not(b.d) : b.d)), c, en, clr, q: qs });
    }
  };
  /** Find a common enable: each next state is "en ? x : q". */
  const splitEnable = (bits: FFBit[]): { en: Bit; data: Bit[] } | null => {
    const options = bits.map(({ d, q }) => {
      const c = nl.driver(d);
      const qq = nl.find(q);
      const r: { en: Bit; x: Bit }[] = [];
      if (!c) return r;
      const ins = c.ins.map((x) => nl.find(x));
      if (c.kind === 'mux' && ins[0] === qq) r.push({ en: ins[2], x: ins[1] });
      if (c.kind === 'mux' && ins[1] === qq) r.push({ en: nl.not(ins[2]), x: ins[0] });
      if (c.ins.length === 2 && (ins[0] === qq || ins[1] === qq)) {
        const other = ins[0] === qq ? ins[1] : ins[0];
        if (c.kind === 'xor') r.push({ en: other, x: nl.not(qq) });
        if (c.kind === 'and') r.push({ en: nl.not(other), x: 0 });
        if (c.kind === 'or') r.push({ en: other, x: 1 });
      }
      return r;
    });
    for (const cand of options[0] ?? []) {
      const en = nl.find(cand.en);
      const data: Bit[] = [];
      for (const opt of options) {
        const m = opt.find((o) => nl.find(o.en) === en);
        if (!m) break;
        data.push(m.x);
      }
      if (data.length === bits.length) return { en, data };
    }
    return null;
  };

  const seqBlock = (body: Stmt, edges: { edge: 'posedge' | 'negedge' | null; signal: Expr | null }[], line: number) => {
    const sigBits = edges.map((ed) => evIn(null, ed.signal!, sw(ed.signal!))[0]);
    let clkIdx = 0;
    let clr: Bit = 0;
    let resetStmt: Stmt | null = null;
    let normal = body;
    if (edges.length === 2) {
      let top = body;
      while (top.t === 'block' && top.body.length === 1) top = top.body[0];
      if (top.t !== 'if') return fail('有异步复位时，always 块的第一句应该是 if (复位) ... else ...', line);
      const c = nl.orAll(evIn(null, top.c, sw(top.c)));
      let k = sigBits.findIndex((b) => nl.find(b) === nl.find(c));
      let high = true;
      if (k < 0) {
        k = sigBits.findIndex((b) => nl.isNot(b, c));
        high = false;
      }
      if (k < 0) fail('if 的条件应该是敏感列表里的复位信号', top.line);
      if ((edges[k].edge === 'posedge') !== high) warn('复位的边沿和 if 条件的高低电平不一致', top.line);
      clkIdx = 1 - k;
      clr = high ? sigBits[k] : nl.not(sigBits[k]);
      resetStmt = top.a;
      normal = top.b ?? { t: 'empty', line };
    }
    clockBits.push(sigBits[clkIdx]);
    clock = edges[clkIdx].edge === 'negedge' ? nl.not(sigBits[clkIdx]) : sigBits[clkIdx];
    mode = 'seq';
    const en = newEnv();
    exec(normal, en, clr === 0 ? 1 : nl.not(clr));
    const next = finals(en, line);
    let rst = new Map<string, Bit[]>();
    if (resetStmt) {
      const writes = mems.reduce((s, m) => s + m.writes.length, 0);
      const er = newEnv();
      exec(resetStmt, er, 1);
      if (mems.reduce((s, m) => s + m.writes.length, 0) !== writes) fail('复位分支里不能写存储器', line);
      rst = finals(er, line);
    }
    mode = 'module';
    for (const name of new Set([...next.keys(), ...rst.keys()])) {
      const s = sigs.get(name)!;
      if (s.kind === 'integer') continue;
      s.driven = true;
      const nv = next.get(name) ?? s.nets;
      const rv = rst.get(name);
      const reset: FFBit[] = [];
      const plain: FFBit[] = [];
      for (let i = 0; i < s.width; i++) {
        const q = s.nets[i];
        const d = nv[i];
        const inReset = rv && nl.find(rv[i]) !== nl.find(q);
        if (inReset) {
          const r = rv[i];
          if (r !== 0 && r !== 1) fail(`异步复位只能把 ${name} 设成常量`, line);
          const init = s.init?.[i];
          if (init !== undefined && init !== r) warn(`${name} 的初值和复位值不同，按复位值处理`, s.line);
          reset.push({ d, q, inv: r === 1 });
        } else if (nl.find(d) !== nl.find(q)) {
          plain.push({ d: clr === 0 ? d : nl.mux(clr, d, q), q, inv: s.init?.[i] === 1 });
        }
      }
      for (const [bits, c2] of [
        [reset, clr],
        [plain, 0]
      ] as const) {
        if (!bits.length) continue;
        const e2 = bits.length > 1 ? splitEnable(bits) : null;
        storage(
          name,
          e2 ? bits.map((b, i) => ({ ...b, d: e2.data[i] })) : bits,
          clock,
          c2,
          e2 ? e2.en : 1
        );
      }
    }
  };

  const combBlock = (body: Stmt, line: number) => {
    mode = 'comb';
    const e = newEnv();
    exec(body, e, 1);
    mode = 'module';
    for (const [name, bits] of finals(e, line)) {
      const s = sigs.get(name)!;
      if (s.kind === 'integer') continue;
      s.driven = true;
      let latch = false;
      bits.forEach((b, i) => {
        const q = s.nets[i];
        if (nl.find(b) === nl.find(q)) return;
        if (b >= 2 && nl.dependsOn(b, q)) latch = true;
        nl.connect(q, b);
      });
      if (latch) warn(`${name} 不是在所有分支里都被赋值，生成了锁存器`, line);
    }
  };

  // --- Module items, in order ---------------------------------------------

  // Wires that are assigned a constant (assign vdd = 1'b1;) read as that constant.
  const pureConst = (e: Expr): boolean => {
    switch (e.t) {
      case 'num':
      case 'str':
        return true;
      case 'id':
        return params.has(e.name) && !sigs.has(e.name);
      case 'concat':
        return e.parts.every(pureConst);
      case 'repl':
        return pureConst(e.count) && e.parts.every(pureConst);
      case 'unary':
        return pureConst(e.a);
      case 'binary':
        return pureConst(e.a) && pureConst(e.b);
      case 'cond':
        return pureConst(e.c) && pureConst(e.a) && pureConst(e.b);
      default:
        return false;
    }
  };
  const constAssigns = [
    ...ast.assigns.map((a) => ({ lhs: a.lhs, rhs: a.rhs })),
    ...[...info.values()].filter((d) => d.kind === 'wire' && d.init).map((d) => ({ lhs: { t: 'id', name: d.name, line: d.line } as Expr, rhs: d.init! }))
  ];
  for (const { lhs, rhs } of constAssigns) {
    if (lhs.t !== 'id' || !pureConst(rhs)) continue;
    const s = sigs.get(lhs.name);
    if (!s || s.mem || s.dir === 'input') continue;
    const v = ev(rhs, Math.max(s.width, sw(rhs))).slice(0, s.width);
    if (v.every((b) => b === 0 || b === 1)) s.constant = v;
  }

  // Initial values: declarations, then initial blocks.
  for (const d of info.values()) {
    if (!d.init) continue;
    const s = sigs.get(d.name)!;
    if (d.kind === 'wire') {
      s.driven = true;
      const v = ev(d.init, Math.max(s.width, sw(d.init))).slice(0, s.width);
      v.forEach((b, i) => nl.connect(s.nets[i], b));
    } else {
      const v = ev(d.init, Math.max(s.width, sw(d.init))).slice(0, s.width);
      if (constOf(v) === null) fail(`${d.name} 的初值必须是常量`, d.line);
      s.init = v;
    }
  }
  mode = 'initial';
  for (const ib of ast.initials) {
    const e = newEnv();
    exec(ib.body, e, 1);
    for (const [name, bits] of finals(e, ib.line)) {
      const s = sigs.get(name)!;
      if (s.kind === 'integer') continue;
      s.init = bits.map((b, i) => (b === 0 || b === 1 ? b : (s.init?.[i] ?? 0)));
    }
  }
  mode = 'module';

  for (const a of ast.assigns) {
    const nets = lvNets(a.lhs);
    const v = ev(a.rhs, Math.max(nets.length, sw(a.rhs))).slice(0, nets.length);
    nets.forEach((n, i) => nl.connect(n, v[i]));
  }

  for (const g of ast.gates) {
    const bit = (e: Expr) => ev(e, sw(e))[0];
    const out = (e: Expr, v: Bit) => nl.connect(lvNets(e)[0], v);
    const t = g.terms;
    if (t.length < 2) fail(`${g.kind} 门至少要有输出和一个输入`, g.line);
    switch (g.kind) {
      case 'and':
      case 'nand':
      case 'or':
      case 'nor':
      case 'xor':
      case 'xnor': {
        const ins = t.slice(1).map(bit);
        const base = g.kind.endsWith('and') ? nl.andAll(ins) : g.kind.endsWith('xor') || g.kind === 'xnor' ? nl.xorAll(ins) : nl.orAll(ins);
        out(t[0], g.kind === 'nand' || g.kind === 'nor' || g.kind === 'xnor' ? nl.not(base) : base);
        break;
      }
      case 'not':
      case 'buf': {
        const i = bit(t[t.length - 1]);
        for (const o of t.slice(0, -1)) out(o, g.kind === 'not' ? nl.not(i) : i);
        break;
      }
      default: {
        if (t.length !== 3) fail(`${g.kind} 要写成 (输出, 输入, 使能)`, g.line);
        const i = bit(t[1]);
        const en = bit(t[2]);
        out(t[0], nl.tri(g.kind.startsWith('not') ? nl.not(i) : i, g.kind.endsWith('0') ? nl.not(en) : en));
      }
    }
  }

  for (const a of ast.always) {
    const sens = a.sens;
    if (sens !== null && sens.length === 0) fail('always 后面要写 @(...)；用延迟产生时钟只能写在测试平台里', a.line);
    const edges = sens?.filter((s) => s.edge) ?? [];
    if (sens && edges.length && edges.length !== sens.length) fail('敏感列表里不能混用边沿和电平', a.line);
    if (!edges.length) combBlock(a.body, a.line);
    else if (edges.length > 2) fail('最多支持一个时钟加一个异步复位', a.line);
    else seqBlock(a.body, edges, a.line);
  }

  for (const inst of ast.instances) {
    const ov = new Map<string, Bit[]>();
    const childAst = lib.asts.get(inst.module) ?? fail(`找不到模块 ${inst.module}`, inst.line);
    const childParams = childAst.params.filter((p) => !p.local).map((p) => p.name);
    inst.params.forEach((p, i) => {
      if (!('t' in p)) ov.set(p.name, ev(p.value, sw(p.value)));
      else {
        if (i >= childParams.length) fail(`${inst.module} 的参数没有这么多`, inst.line);
        ov.set(childParams[i], ev(p, sw(p)));
      }
    });
    for (const v of ov.values()) if (constOf(v) === null) fail('参数必须是常量', inst.line);
    const child = lib.get(inst.module, ov, inst.line);
    const conns = new Map<string, Expr | null>();
    if (inst.conns.some((c) => c.port !== null)) {
      for (const c of inst.conns) {
        if (!c.port) fail('不能混用按名字连接和按位置连接', inst.line);
        if (!child.ports.some((p) => p.name === c.port)) fail(`${inst.module} 没有端口 ${c.port}`, inst.line);
        conns.set(c.port!, c.expr);
      }
    } else {
      if (inst.conns.length > child.ports.length) fail(`${inst.module} 只有 ${child.ports.length} 个端口`, inst.line);
      inst.conns.forEach((c, i) => conns.set(child.ports[i].name, c.expr));
    }
    const ins: Bit[][] = [];
    const outs: number[][] = [];
    for (const p of child.ports) {
      const x = conns.get(p.name) ?? null;
      if (p.dir === 'input') {
        const bits = x ? ev(x, Math.max(p.width, sw(x))).slice(0, p.width) : Array<Bit>(p.width).fill(Z);
        ins.push(bits);
        if (child.clockPorts.has(p.name)) clockBits.push(bits[0]);
      } else {
        const o = nl.nets(p.width);
        outs.push(o);
        if (x) lvNets(x).forEach((n, i) => i < o.length && nl.connect(n, o[i]));
      }
    }
    nl.seq.push({ kind: 'chip', mod: child, inst: inst.name, ins, outs });
    if (child.sideEffects) sideEffects = true;
  }

  // --- Memories ---------------------------------------------------------
  for (const mem of mems) {
    if (!mem.reads.length) continue;
    const abits = bitsFor(mem.words);
    const addrOf = (a: Bit[]) => fit(mem.lo ? sub(a, bigBits(BigInt(mem.lo), a.length)).sum : a, abits);
    const same = (a: Bit[], b: Bit[]) => a.length === b.length && a.every((x, i) => nl.find(x) === nl.find(b[i]));
    const chunks = (w: number) => Array.from({ length: Math.ceil(w / 8) }, (_, k) => ({ lo: 8 * k, n: Math.min(8, w - 8 * k) }));
    const initWord = (i: number): bigint => constOf((mem.init[i] ?? []).map((b) => (b === 1 ? 1 : 0))) ?? 0n;
    if (!mem.writes.length) {
      if (abits > 6) fail(`ROM ${mem.name} 太大：门道的 ROM 最多 64 个字`, mem.line);
      for (const r of mem.reads) {
        const a = addrOf(r.addr);
        const ca = constOf(a);
        if (ca !== null) {
          bigBits(initWord(Number(ca)), mem.width).forEach((b, i) => nl.connect(r.out[i], b));
          continue;
        }
        for (const { lo, n } of chunks(mem.width)) {
          const data = Array.from({ length: 1 << abits }, (_, i) => Number((initWord(i) >> BigInt(lo)) & ((1n << BigInt(n)) - 1n)));
          nl.seq.push({ kind: 'rom', name: mem.name, a, d: r.out.slice(lo, lo + n), data });
        }
      }
      continue;
    }
    const w0 = mem.writes[0];
    if (mem.writes.length === 1 && abits <= 6 && mem.reads.every((r) => same(addrOf(r.addr), addrOf(w0.addr)))) {
      if (mem.init.some((x, i) => x && initWord(i) !== 0n)) warn(`RAM ${mem.name} 的初值被忽略了（门道的 RAM 开机时全是 0）`, mem.line);
      const a = addrOf(w0.addr);
      const o = mem.reads[0].out;
      for (const r of mem.reads.slice(1)) r.out.forEach((n, i) => nl.connect(n, o[i]));
      for (const { lo, n } of chunks(mem.width))
        nl.seq.push({ kind: 'ram', name: mem.name, a, i: w0.data.slice(lo, lo + n), we: w0.we, c: w0.c, o: o.slice(lo, lo + n) });
      continue;
    }
    // Anything else (several write ports, separate read addresses): a register file.
    if (mem.words * mem.width > 1024) fail(`存储器 ${mem.name} 太大（不是单端口 RAM 时，最多 1024 位）`, mem.line);
    if (mem.writes.some((w) => nl.find(w.c) !== nl.find(w0.c))) fail(`存储器 ${mem.name} 的写入用了不同的时钟`, mem.line);
    const words = Array.from({ length: mem.words }, () => nl.nets(mem.width));
    words.forEach((q, k) => {
      const sels = mem.writes.map((w) => nl.and(w.we, eq(addrOf(w.addr), bigBits(BigInt(k), abits))));
      let d: Bit[] = q;
      mem.writes.forEach((w, j) => (d = d.map((x, i) => nl.mux(sels[j], x, w.data[i] ?? 0))));
      const en = nl.orAll(sels);
      if (en === 0) return;
      const dEn = mem.writes.length === 1 ? mem.writes[0].data : d;
      const init = bigBits(initWord(k), mem.width);
      storage(
        `${mem.name}[${k + mem.lo}]`,
        q.map((qq, i) => ({ d: dEn[i] ?? 0, q: qq, inv: init[i] === 1 })),
        w0.c,
        0,
        en
      );
    });
    for (const r of mem.reads) {
      const v = select(addrOf(r.addr), mem.words, (k) => words[k], mem.width);
      r.out.forEach((n, i) => nl.connect(n, v[i]));
    }
  }

  // Registers that are never assigned but have an initial value are constants.
  for (const s of sigs.values()) if (!s.driven && s.init && !s.mem && s.dir !== 'input') s.init.forEach((b, i) => nl.connect(s.nets[i], b));
  // Signals that are read but never assigned float (x in Verilog).
  {
    const read = new Set<number>();
    for (const c of nl.cells) for (const b of c.ins) if (b >= 2) read.add(nl.find(b));
    for (const c of nl.seq) for (const b of seqIns(c)) if (b >= 2) read.add(nl.find(b));
    for (const s of sigs.values()) {
      if (s.driven || s.init || s.mem || s.constant || s.kind === 'integer' || s.dir === 'input') continue;
      if (s.dir === 'output' || s.nets.some((n) => read.has(nl.find(n)))) warn(`${s.name} 从来没有被赋值，读到的是悬空的值`, s.line);
    }
  }

  const ports: PortInfo[] = ast.ports.map((name) => {
    const s = sigs.get(name)!;
    return { name, dir: s.dir!, width: s.width, msb: s.msb, lsb: s.lsb, nets: s.nets };
  });
  const clockRoots = new Set(clockBits.filter((b) => b >= 2).map((b) => nl.find(b)));
  const clockPorts = new Set(ports.filter((p) => p.dir === 'input' && clockRoots.has(nl.find(p.nets[0]))).map((p) => p.name));
  return { key, name: ast.name, nl, ports, sigs, clockPorts, sideEffects };
}

// ---------------------------------------------------------------------------
// Layout

/** A laid-out piece of drawing: a box with one connecting pin on its left or right edge. */
interface Laid {
  w: number;
  h: number;
  /** y of the connecting pin, from the top of the box. */
  py: number;
  /** Add the parts at (x, y); returns the connecting pin ("part.pin"). */
  place(b: CircuitBuilder, x: number, y: number): string;
}

const tunnelWidth = (label: string) => partSpec({ id: '_', kind: 'tunnel', x: 0, y: 0, rot: 0, label }).w;

/** A label whose pin faces right: the start of a wire. */
const tunnelSrc = (label: string): Laid => ({
  w: tunnelWidth(label),
  h: 2,
  py: 1,
  place: (b, x, y) => `${b.add('tunnel', x, y, { label, rot: 2 })}.p`
});
/** A label whose pin faces left: the end of a wire. */
const tunnelDst = (label: string): Laid => ({
  w: tunnelWidth(label),
  h: 2,
  py: 1,
  place: (b, x, y) => `${b.add('tunnel', x, y, { label })}.p`
});
const constSrc = (value: 0 | 1): Laid => ({ w: 2, h: 2, py: 1, place: (b, x, y) => `${b.add('const', x, y, { value })}.o` });

/**
 * Bends for a fan of wires running left to right, ordered top to bottom at both ends,
 * so that their vertical segments neither overlap nor cross.
 */
function bendPlan(pairs: { s: number; t: number }[]): { k: number; bend: (number | undefined)[] } {
  const idx = pairs.map((_, i) => i);
  const down = idx.filter((i) => pairs[i].s < pairs[i].t).sort((a, b) => pairs[b].s - pairs[a].s);
  const up = idx.filter((i) => pairs[i].s > pairs[i].t).sort((a, b) => pairs[a].s - pairs[b].s);
  const k = Math.max(down.length, up.length);
  const bend: (number | undefined)[] = pairs.map(() => undefined);
  if (k > 1) {
    down.forEach((i, j) => (bend[i] = 1 + j));
    up.forEach((i, j) => (bend[i] = 1 + j));
  }
  return { k, bend };
}

/**
 * A part with its inputs drawn to its left (west pins) and below-left (south pins), and
 * its outputs to its right. `conn` names the pin that connects to the parent.
 */
function partNode(
  project: Project,
  kind: PartKind,
  opts: PartOpts,
  insAll: [string, Laid | null][],
  outsAll: [string, Laid | null][],
  conn: string | null
): Laid {
  const rot = (opts.rot ?? 0) as Rot;
  const tmp = { id: '_', kind, x: 0, y: 0, ...opts, rot } as Part;
  const spec = partSpec(tmp, project);
  const { w: pw, h: ph } = rotatedSize(spec, rot);
  const pins = new Map(placedPins(tmp, spec).map((p) => [p.name, p]));
  const pin = (n: string) => pins.get(n) ?? fail(`内部错误：${kind} 没有引脚 ${n}`, 0);
  const ins = insAll.filter((x): x is [string, Laid] => x[1] !== null);
  const outs = outsAll.filter((x): x is [string, Laid] => x[1] !== null);
  const west = ins.filter(([n]) => pin(n).wside === 'W').sort((a, b) => pin(a[0]).wy - pin(b[0]).wy);
  const south = ins.filter(([n]) => pin(n).wside !== 'W').sort((a, b) => pin(a[0]).wx - pin(b[0]).wx);
  const east = outs.sort((a, b) => pin(a[0]).wy - pin(b[0]).wy);
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

  const wy: number[] = [];
  let y = 0;
  for (const [, k] of west) {
    wy.push(y);
    y += k.h + 1;
  }
  const westBottom = west.length ? y - 1 : 0;
  const leftW = Math.max(0, ...ins.map(([, k]) => k.w));
  const partY = west.length ? Math.round(mean(west.map(([, k], i) => wy[i] + k.py)) - mean(west.map(([n]) => pin(n).wy))) : 0;
  const sy: number[] = [];
  y = Math.max(west.length ? westBottom + 1 : -Infinity, partY + ph + 1);
  for (const [, k] of south) {
    sy.push(y);
    y += k.h + 1;
  }
  const southBottom = south.length ? y - 1 : -Infinity;
  const eo: number[] = [];
  y = 0;
  for (const [, k] of east) {
    eo.push(y);
    y += k.h + 1;
  }
  const eastH = y - 1;
  const eastY = east.length ? Math.round(mean(east.map(([n]) => partY + pin(n).wy)) - mean(east.map(([, k], i) => eo[i] + k.py))) : 0;
  const lb = bendPlan(west.map(([n, k], i) => ({ s: wy[i] + k.py, t: partY + pin(n).wy })));
  const rb = bendPlan(east.map(([n, k], i) => ({ s: partY + pin(n).wy, t: eastY + eo[i] + k.py })));
  const gapL = ins.length ? Math.max(3, lb.k + 2) : 0;
  const gapR = east.length ? Math.max(3, rb.k + 2) : 0;
  const partX = leftW + gapL;
  const eastX = partX + pw + gapR;
  const top = Math.min(0, partY, east.length ? eastY : 0);
  const bottom = Math.max(westBottom, partY + ph, southBottom, east.length ? eastY + eastH : 0);
  const shift = -top;
  const connPin = conn ? pin(conn) : null;
  return {
    w: east.length ? eastX + Math.max(...east.map(([, k]) => k.w)) : partX + pw,
    h: bottom - top,
    py: connPin ? partY + connPin.wy + shift : 0,
    place(b, x, y0) {
      const yy = y0 + shift;
      const id = b.add(kind, x + partX, yy + partY, opts);
      west.forEach(([n, k], i) => {
        const ref = k.place(b, x + leftW - k.w, yy + wy[i]);
        b.wire(ref, `${id}.${n}`, lb.bend[i] === undefined ? undefined : x + leftW + lb.bend[i]!);
      });
      south.forEach(([n, k], i) => b.wire(k.place(b, x + leftW - k.w, yy + sy[i]), `${id}.${n}`));
      east.forEach(([n, k], i) => {
        const ref = k.place(b, x + eastX, yy + eastY + eo[i]);
        b.wire(`${id}.${n}`, ref, rb.bend[i] === undefined ? undefined : x + partX + pw + rb.bend[i]!);
      });
      return connPin ? `${id}.${conn}` : id;
    }
  };
}

/** Interface parts of a port: one per 8 bits. */
function portChunks(p: PortInfo): { id: string; lo: number; n: number; label: string }[] {
  const count = Math.ceil(p.width / 8);
  return Array.from({ length: count }, (_, k) => {
    const lo = 8 * k;
    const n = Math.min(8, p.width - lo);
    const idx = (off: number) => (p.msb >= p.lsb ? p.lsb + off : p.lsb - off);
    return { id: count > 1 ? `P_${p.name}_${k}` : `P_${p.name}`, lo, n, label: count > 1 ? `${p.name}[${idx(lo + n - 1)}:${idx(lo)}]` : p.name };
  });
}

interface TbInfo {
  values: Map<string, bigint>;
  periods: Map<string, number>;
}

export interface ImportStats {
  gates: number;
  flipflops: number;
  memories: number;
  chips: number;
}

const isComb = (x: Cell | SeqCell | 'port'): x is Cell => x !== 'port' && 'out' in x;

function seqIns(s: SeqCell): Bit[] {
  switch (s.kind) {
    case 'dff':
      return [s.d, s.c, s.clr];
    case 'reg':
      return [...s.d, s.c, s.en, s.clr];
    case 'rom':
      return s.a;
    case 'ram':
      return [...s.a, ...s.i, s.we, s.c];
    case 'term':
      return [...s.d, s.we, s.c];
    case 'kbd':
      return [s.ack, s.c];
    case 'chip':
      return s.ins.flat();
  }
}
function seqOuts(s: SeqCell): number[] {
  switch (s.kind) {
    case 'dff':
      return [s.q, s.nq].filter((x): x is number => x !== null);
    case 'reg':
      return s.q;
    case 'rom':
      return s.d;
    case 'ram':
      return s.o;
    case 'term':
      return [];
    case 'kbd':
      return [...s.d, s.rdy];
    case 'chip':
      return s.outs.flat();
  }
}

/**
 * Two-level minimization: every small piece of logic (at most 6 inputs) between named
 * signals is rebuilt as a minimal sum of products (Quine–McCluskey) when that takes
 * fewer gates. Case statements and comparisons with constants shrink a lot; adders and
 * other XOR-heavy logic stay as they are.
 */
function minimizeCones(m: ModuleNet, nl: Netlist, comb: Cell[], seq: SeqCell[], ports: PortInfo[], f: (b: Bit) => Bit): Cell[] {
  const named = new Set<number>();
  for (const s of m.sigs.values()) for (const n of s.nets) named.add(f(n));
  const drv = new Map<number, Cell[]>();
  for (const c of comb) {
    const l = drv.get(c.out);
    if (l) l.push(c);
    else drv.set(c.out, [c]);
  }
  const external = new Set<number>([...seq.flatMap(seqOuts), ...ports.filter((p) => p.dir === 'input').flatMap((p) => p.nets)]);
  const logicCell = (n: Bit): Cell | null => {
    const l = drv.get(n);
    if (!l || l.length !== 1 || external.has(n) || l[0].kind === 'tri') return null;
    return l[0];
  };
  const readOutside = new Set<Bit>([...seq.flatMap(seqIns), ...ports.filter((p) => p.dir === 'output').flatMap((p) => p.nets)]);
  const sinks = [...drv.keys()].filter((n) => logicCell(n) && logicCell(n)!.kind !== 'const' && (named.has(n) || readOutside.has(n)));
  const sinkSet = new Set(sinks);
  const notOf = new Map<number, number>();
  for (const c of comb) if (c.kind === 'not' && logicCell(c.out) === c) notOf.set(c.ins[0], c.out);
  const readers = new Map<number, Cell[]>();
  for (const c of comb)
    for (const n of new Set(c.ins)) {
      const l = readers.get(n);
      if (l) l.push(c);
      else readers.set(n, [c]);
    }
  type Cand = { root: number; cone: Cell[]; support: number[]; imps: Implicant[]; inverted: boolean };
  const litKey = (c: Cand, imp: Implicant) =>
    literals(imp, c.support.length)
      .map((l) => (l.neg ? '~' : '') + c.support[l.v])
      .sort()
      .join(',');
  // Gates the new logic needs; product terms used by several outputs are built once.
  const cost = (cs: Cand[]) => {
    const nots = new Set<number>();
    const ands = new Set<string>();
    let n = 0;
    for (const c of cs) {
      for (const imp of c.imps) {
        const ls = literals(imp, c.support.length);
        for (const l of ls) if (l.neg && !notOf.has(c.support[l.v])) nots.add(c.support[l.v]);
        if (ls.length > 1) ands.add(litKey(c, imp));
      }
      n += c.imps.length > 1 ? Math.ceil((c.imps.length - 1) / 7) : c.inverted || (c.imps.length === 1 && literals(c.imps[0], c.support.length).length === 1) ? 1 : 0;
    }
    return n + nots.size + ands.size;
  };
  // Gates that go away: the outputs' gates and everything only they read.
  const freed = (cs: Cand[]) => {
    const gone = new Set<Cell>(cs.map((c) => logicCell(c.root)!));
    const pool = [...new Set(cs.flatMap((c) => c.cone))];
    for (let changed = true; changed; ) {
      changed = false;
      for (const c of pool)
        if (!gone.has(c) && !readOutside.has(c.out) && !sinkSet.has(c.out) && (readers.get(c.out) ?? []).every((r) => gone.has(r))) {
          gone.add(c);
          changed = true;
        }
    }
    return gone.size;
  };

  const cands: Cand[] = [];
  for (const root of sinks) {
    const support: number[] = [];
    const cone: Cell[] = [];
    const seen = new Set<number>();
    const onStack = new Set<number>();
    let ok = true;
    const visit = (n: Bit) => {
      if (n < 2 || seen.has(n) || !ok) return;
      if (onStack.has(n)) {
        ok = false;
        return;
      }
      const c = logicCell(n);
      if (n !== root && (!c || sinkSet.has(n))) {
        seen.add(n);
        support.push(n);
        return;
      }
      if (!c) {
        ok = false;
        return;
      }
      onStack.add(n);
      c.ins.forEach(visit);
      onStack.delete(n);
      seen.add(n);
      if (c.kind !== 'const') cone.push(c);
    };
    visit(root);
    const k = support.length;
    if (!ok || k === 0 || k > 6 || cone.length <= 1) continue;
    const pos = new Map(support.map((n, j) => [n, j]));
    const ones: number[] = [];
    const zeros: number[] = [];
    for (let row = 0; row < 1 << k; row++) {
      const memo = new Map<number, number>();
      const val = (n: Bit): number => {
        if (n === 0 || n === 1) return n;
        if (n === Z) return 0;
        const j = pos.get(n);
        if (j !== undefined) return (row >> (k - 1 - j)) & 1;
        const hit = memo.get(n);
        if (hit !== undefined) return hit;
        const c = logicCell(n)!;
        const a = c.ins.map(val);
        const and = a.every((x) => x === 1) ? 1 : 0;
        const or = a.some((x) => x === 1) ? 1 : 0;
        const xor = a.reduce((s, x) => s ^ x, 0);
        const v: Record<CombKind, number> = {
          const: c.value ?? 0,
          not: 1 - a[0],
          buf: a[0],
          and,
          nand: 1 - and,
          or,
          nor: 1 - or,
          xor,
          xnor: 1 - xor,
          mux: a[2] ? a[1] : a[0],
          tri: a[0]
        };
        memo.set(n, v[c.kind]);
        return v[c.kind];
      };
      (val(root) ? ones : zeros).push(row);
    }
    const plain: Cand = { root, cone, support, imps: minimize(k, ones), inverted: false };
    const inv: Cand = { root, cone, support, imps: minimize(k, zeros), inverted: true };
    cands.push(cost([inv]) < cost([plain]) ? inv : plain);
  }

  // Outputs whose logic overlaps are decided together (a case statement is one mux tree).
  const group = cands.map((_, i) => i);
  const findG = (i: number): number => (group[i] === i ? i : (group[i] = findG(group[i])));
  const owner = new Map<Cell, number>();
  cands.forEach((c, i) =>
    c.cone.forEach((cell) => {
      const o = owner.get(cell);
      if (o === undefined) owner.set(cell, i);
      else group[findG(i)] = findG(o);
    })
  );
  const groups = new Map<number, Cand[]>();
  cands.forEach((c, i) => {
    const g = findG(i);
    const l = groups.get(g);
    if (l) l.push(c);
    else groups.set(g, [c]);
  });
  const chosen: Cand[] = [];
  for (const cs of groups.values()) {
    if (cost(cs) < freed(cs)) chosen.push(...cs);
    else for (const c of cs) if (cost([c]) < freed([c])) chosen.push(c);
  }

  const removed = new Set<Cell>();
  const added: Cell[] = [];
  const products = new Map<string, number>();
  const lit = (x: number, neg: boolean): Bit => {
    if (!neg) return x;
    let n = notOf.get(x);
    if (n === undefined) {
      n = nl.net();
      added.push({ kind: 'not', ins: [x], out: n });
      notOf.set(x, n);
    }
    return n;
  };
  for (const c of chosen) {
    const { root, imps, inverted, support } = c;
    removed.add(logicCell(root)!);
    if (imps.length === 0 || (imps.length === 1 && literals(imps[0], support.length).length === 0)) {
      added.push({ kind: 'const', ins: [], out: root, value: (imps.length === 0) === inverted ? 1 : 0 });
      continue;
    }
    const term = (imp: Implicant, out: number | null): Bit => {
      const ls = literals(imp, support.length).map((l) => lit(support[l.v], l.neg));
      if (ls.length === 1 && out === null) return ls[0];
      const key = litKey(c, imp);
      const have = products.get(key);
      if (have !== undefined && out === null) return have;
      if (have !== undefined || ls.length === 1) {
        added.push({ kind: 'buf', ins: [have ?? ls[0]], out: out! });
        return out!;
      }
      const net = out ?? nl.net();
      added.push({ kind: 'and', ins: ls, out: net });
      products.set(key, net);
      return net;
    };
    if (imps.length === 1 && !inverted) {
      term(imps[0], root);
      continue;
    }
    let level = imps.map((imp) => term(imp, null));
    if (level.length === 1) {
      added.push({ kind: 'not', ins: level, out: root });
      continue;
    }
    while (level.length > 8) {
      const next: Bit[] = [];
      for (let i = 0; i < level.length; i += 8) {
        const chunk = level.slice(i, i + 8);
        if (chunk.length === 1) next.push(chunk[0]);
        else {
          const out = nl.net();
          added.push({ kind: 'or', ins: chunk, out });
          next.push(out);
        }
      }
      level = next;
    }
    added.push({ kind: inverted ? 'nor' : 'or', ins: level, out: root });
  }
  return [...comb.filter((c) => !removed.has(c)), ...added];
}

function remap(s: SeqCell, f: (b: Bit) => Bit): SeqCell {
  switch (s.kind) {
    case 'dff':
      return { ...s, d: f(s.d), c: f(s.c), clr: f(s.clr), q: s.q === null ? null : f(s.q), nq: s.nq === null ? null : f(s.nq) };
    case 'reg':
      return { ...s, d: s.d.map(f), c: f(s.c), en: f(s.en), clr: f(s.clr), q: s.q.map(f) };
    case 'rom':
      return { ...s, a: s.a.map(f), d: s.d.map(f) };
    case 'ram':
      return { ...s, a: s.a.map(f), i: s.i.map(f), we: f(s.we), c: f(s.c), o: s.o.map(f) };
    case 'term':
      return { ...s, d: s.d.map(f), we: f(s.we), c: f(s.c) };
    case 'kbd':
      return { ...s, ack: f(s.ack), c: f(s.c), d: s.d.map(f), rdy: f(s.rdy) };
    case 'chip':
      return { ...s, ins: s.ins.map((x) => x.map(f)), outs: s.outs.map((x) => x.map(f)) };
  }
}

function buildCircuit(
  m: ModuleNet,
  project: Project,
  circuitId: string,
  circuitName: string,
  top: { tb: TbInfo | null } | null,
  chipIds: Map<ModuleNet, string>,
  stats: ImportStats
): Circuit {
  const nl = m.nl;
  const f = (b: Bit): Bit => (b === Z ? Z : nl.find(b));
  let comb: Cell[] = nl.cells.map((c) => ({ ...c, ins: c.ins.map(f), out: f(c.out) }));
  let seq: SeqCell[] = nl.seq.map((s) => remap(s, f));
  const ports = m.ports.map((p) => ({ ...p, nets: p.nets.map(f) }));

  // Top level: a keyboard is four ports named X_data[8], X_ready, X_ack and X_clk.
  const consumed = new Set<string>();
  if (top) {
    for (const p of ports) {
      if (p.dir !== 'input' || p.width !== 8 || !p.name.endsWith('_data')) continue;
      const base = p.name.slice(0, -5);
      const get = (suffix: string, dir: 'input' | 'output') => ports.find((x) => x.name === base + suffix && x.dir === dir && x.width === 1);
      const ready = get('_ready', 'input');
      const ack = get('_ack', 'output');
      const clk = get('_clk', 'output');
      if (!ready || !ack || !clk) continue;
      seq.push({ kind: 'kbd', ack: ack.nets[0], c: clk.nets[0], d: p.nets, rdy: ready.nets[0] });
      for (const x of [p, ready, ack, clk]) consumed.add(x.name);
    }
  }
  // NOT of a flip-flop's output: use the flip-flop's other output instead of a gate.
  {
    const ffByOut = new Map<number, Extract<SeqCell, { kind: 'dff' }>>();
    for (const s of seq) if (s.kind === 'dff') for (const n of [s.q, s.nq]) if (n !== null) ffByOut.set(n, s);
    const alias = new Map<number, number>();
    const outs = new Map<number, number>();
    for (const c of comb) outs.set(c.out, (outs.get(c.out) ?? 0) + 1);
    comb = comb.filter((c) => {
      const ff = c.kind === 'not' && outs.get(c.out) === 1 ? ffByOut.get(c.ins[0]) : undefined;
      if (!ff) return true;
      if (ff.q === c.ins[0] && ff.nq === null) ff.nq = c.out;
      else if (ff.nq === c.ins[0] && ff.q === null) ff.q = c.out;
      else alias.set(c.out, ff.q === c.ins[0] ? ff.nq! : ff.q!);
      return false;
    });
    if (alias.size) {
      const a = (b: Bit) => alias.get(b) ?? b;
      comb.forEach((c) => (c.ins = c.ins.map(a)));
      seq = seq.map((s) => remap(s, a));
      ports.forEach((p) => (p.nets = p.nets.map(a)));
    }
  }
  comb = minimizeCones(m, nl, comb, seq, ports, f);
  const inPorts = ports.filter((p) => p.dir === 'input' && !consumed.has(p.name));
  const outPorts = ports.filter((p) => p.dir === 'output' && !consumed.has(p.name));

  // Remove logic that no output depends on.
  const buildDrivers = () => {
    const d = new Map<number, (Cell | SeqCell | 'port')[]>();
    const add = (n: Bit, x: Cell | SeqCell | 'port') => {
      if (n < 2) return;
      const l = d.get(n);
      if (l) l.push(x);
      else d.set(n, [x]);
    };
    comb.forEach((c) => add(c.out, c));
    seq.forEach((s) => seqOuts(s).forEach((n) => add(n, s)));
    inPorts.forEach((p) => p.nets.forEach((n) => add(n, 'port')));
    return d;
  };
  let drivers = buildDrivers();
  const liveNets = new Set<number>();
  const liveCells = new Set<Cell | SeqCell>();
  const stack: Bit[] = outPorts.flatMap((p) => p.nets);
  const markCell = (x: Cell | SeqCell) => {
    if (liveCells.has(x)) return;
    liveCells.add(x);
    stack.push(...(isComb(x) ? x.ins : seqIns(x)));
  };
  for (const s of seq) if (s.kind === 'term' || s.kind === 'kbd' || (s.kind === 'chip' && s.mod.sideEffects)) markCell(s);
  while (stack.length) {
    const n = stack.pop()!;
    if (n < 2 || liveNets.has(n)) continue;
    liveNets.add(n);
    for (const d of drivers.get(n) ?? []) if (d !== 'port') markCell(d);
  }
  comb = comb.filter((c) => liveCells.has(c));
  seq = seq.filter((s) => liveCells.has(s));

  const countReaders = () => {
    const r = new Map<number, number>();
    const use = (n: Bit) => n >= 2 && r.set(n, (r.get(n) ?? 0) + 1);
    comb.forEach((c) => c.ins.forEach(use));
    seq.forEach((s) => seqIns(s).forEach(use));
    outPorts.forEach((p) => p.nets.forEach(use));
    return r;
  };

  // Merge chains of 2-input gates into gates with up to 8 inputs, and NOT after AND/OR/XOR into NAND/NOR/XNOR.
  {
    let readers = countReaders();
    drivers = buildDrivers();
    const dead = new Set<Cell>();
    const single = (n: Bit): Cell | null => {
      const d = drivers.get(n);
      return d && d.length === 1 && isComb(d[0]) && !dead.has(d[0]) && readers.get(n) === 1 ? d[0] : null;
    };
    for (const c of comb) {
      if (dead.has(c) || (c.kind !== 'and' && c.kind !== 'or' && c.kind !== 'xor')) continue;
      for (let changed = true; changed; ) {
        changed = false;
        for (let i = 0; i < c.ins.length; i++) {
          const d = single(c.ins[i]);
          if (!d || d === c || d.kind !== c.kind || c.ins.length - 1 + d.ins.length > 8) continue;
          c.ins.splice(i, 1, ...d.ins);
          dead.add(d);
          changed = true;
          break;
        }
      }
    }
    readers = countReaders();
    for (const c of comb) {
      if (dead.has(c) || c.kind !== 'not') continue;
      const d = single(c.ins[0]);
      if (!d || (d.kind !== 'and' && d.kind !== 'or' && d.kind !== 'xor')) continue;
      c.kind = d.kind === 'and' ? 'nand' : d.kind === 'or' ? 'nor' : 'xnor';
      c.ins = d.ins;
      dead.add(d);
    }
    comb = comb.filter((c) => !dead.has(c));
    for (const c of comb) {
      if (c.kind === 'and' || c.kind === 'or' || c.kind === 'nand' || c.kind === 'nor') c.ins = [...new Set(c.ins)];
      if (c.ins.length === 1 && c.kind !== 'not' && c.kind !== 'buf') c.kind = c.kind === 'nand' || c.kind === 'nor' || c.kind === 'xnor' ? 'not' : 'buf';
    }
  }
  drivers = buildDrivers();
  const readers = countReaders();
  const combDriver = (n: Bit): Cell | null => {
    const d = drivers.get(n);
    return d && d.length === 1 && isComb(d[0]) ? d[0] : null;
  };
  const inlined = new Set<number>();
  for (const c of comb) if (readers.get(c.out) === 1 && combDriver(c.out) === c) inlined.add(c.out);
  // Never inline around a loop.
  {
    const state = new Map<number, 1 | 2>();
    const visit = (n: number) => {
      state.set(n, 1);
      for (const x of combDriver(n)!.ins) {
        if (!inlined.has(x)) continue;
        const s = state.get(x);
        if (s === 1) inlined.delete(x);
        else if (s === undefined) visit(x);
      }
      state.set(n, 2);
    };
    for (const n of [...inlined]) if (!state.has(n)) visit(n);
  }

  // Labels: signal names first (inputs, outputs, then other signals), then t1, t2, ...
  const labels = new Map<number, string>();
  const used = new Set<string>();
  const sigList = [...m.sigs.values()].sort((a, b) => {
    const rank = (s: Sig) => (s.dir === 'input' ? 0 : s.dir === 'output' ? 1 : s.kind === 'reg' ? 2 : 3);
    return rank(a) - rank(b);
  });
  for (const s of sigList) {
    s.nets.forEach((n, i) => {
      const r = f(n);
      const label = s.width === 1 ? s.name : `${s.name}[${s.msb >= s.lsb ? s.lsb + i : s.lsb - i}]`;
      used.add(label);
      if (r >= 2 && !labels.has(r)) labels.set(r, label);
    });
  }
  // A memory's data outputs are called mem.q[k].
  {
    const offset = new Map<string, number>();
    for (const s of seq) {
      if (s.kind !== 'rom' && s.kind !== 'ram') continue;
      const outs = s.kind === 'rom' ? s.d : s.o;
      const lo = offset.get(s.name) ?? 0;
      offset.set(s.name, lo + outs.length);
      outs.forEach((n, k) => {
        const l = `${s.name}.q[${lo + k}]`;
        if (n >= 2 && !labels.has(n) && !used.has(l)) {
          labels.set(n, l);
          used.add(l);
        }
      });
    }
  }
  let gen = 0;
  /**
   * A gate over named signals is named by its expression: "a[0]^b[0]". A product of bits
   * of one signal reads like a row of a truth table: ~count[3] & count[2] & count[0] is
   * "count=01-1".
   */
  const exprName = (d: Cell): string | null => {
    const op = d.kind === 'and' ? '&' : d.kind === 'or' ? '|' : d.kind === 'xor' ? '^' : null;
    if (!op) return null;
    const names = d.ins.map((n) => (n >= 2 ? labels.get(n) : undefined));
    if (names.some((x) => x === undefined || !/^~?[A-Za-z_][\w$]*(\[\d+\])?$/.test(x))) return null;
    const m1 = names.map((x) => /^(~?)([A-Za-z_][\w$]*)(?:\[(\d+)\])?$/.exec(x!)!);
    const sig = m.sigs.get(m1[0][2]);
    if (op === '&' && sig && sig.width > 1 && m1.every((x) => x[2] === m1[0][2] && x[3] !== undefined)) {
      const bits = new Map(m1.map((x) => [+x[3], x[1] ? '0' : '1']));
      const idx = Array.from({ length: sig.width }, (_, i) => (sig.msb >= sig.lsb ? sig.msb - i : sig.msb + i));
      return `${sig.name}=${idx.map((i) => bits.get(i) ?? '-').join('')}`;
    }
    const s = names.join(op);
    return s.length <= 20 ? s : null;
  };
  const label = (n: number): string => {
    let l = labels.get(n);
    if (l) return l;
    // An inverted signal is called ~name.
    const d = combDriver(n);
    const src = d?.kind === 'not' && d.ins[0] >= 2 ? d.ins[0] : null;
    const inv = src !== null && (labels.has(src) || combDriver(src)?.kind !== 'not') ? `~${label(src)}` : null;
    const prod = d ? exprName(d) : null;
    if (inv && !used.has(inv)) l = inv;
    else if (prod && !used.has(prod)) l = prod;
    else
      do l = `t${++gen}`;
      while (used.has(l));
    used.add(l);
    labels.set(n, l);
    return l;
  };

  // Drawing pieces.
  const inTree = (b: Bit): Laid | null => {
    if (b === Z) return null;
    if (b < 2) return constSrc(b as 0 | 1);
    if (inlined.has(b)) return cellNode(combDriver(b)!);
    return tunnelSrc(label(b));
  };
  const cellNode = (c: Cell): Laid => {
    switch (c.kind) {
      case 'const':
        return constSrc(c.value!);
      case 'mux':
        return partNode(project, 'mux', {}, [
          ['a', inTree(c.ins[0])],
          ['b', inTree(c.ins[1])],
          ['s', inTree(c.ins[2])]
        ], [], 'o');
      case 'tri':
        return partNode(project, 'tri', {}, [
          ['i', inTree(c.ins[0])],
          ['en', inTree(c.ins[1])]
        ], [], 'o');
      case 'not':
      case 'buf':
        return partNode(project, c.kind, {}, [['i0', inTree(c.ins[0])]], [], 'o');
      default:
        return partNode(project, c.kind, { n: c.ins.length }, c.ins.map((x, i): [string, Laid | null] => [`i${i}`, inTree(x)]), [], 'o');
    }
  };
  const busIn = (bits: Bit[]): Laid | null => {
    const kids = bits.map((x, i): [string, Laid | null] => [`b${i}`, inTree(x)]);
    if (kids.every((k) => !k[1])) return null;
    return partNode(project, 'split', { dbits: bits.length, rot: 2 }, kids, [], 'bus');
  };
  const outTree = (n: Bit | null): Laid | null => (n !== null && n >= 2 && (readers.get(n) ?? 0) > 0 ? tunnelDst(label(n)) : null);
  const busOut = (nets: number[]): Laid | null => {
    const kids = nets.map((x, i): [string, Laid | null] => [`b${i}`, outTree(x)]);
    if (kids.every((k) => !k[1])) return null;
    return partNode(project, 'split', { dbits: nets.length }, [], kids, 'bus');
  };
  const opt = (b: Bit, none: Bit) => (b === none ? null : inTree(b));

  // Rank (left-to-right order) of named nets: inputs and storage outputs are 0.
  const rankMemo = new Map<number, number>();
  const visiting = new Set<number>();
  const coneRank = (c: Cell): number => Math.max(0, ...c.ins.map((x) => (x >= 2 && inlined.has(x) ? coneRank(combDriver(x)!) : rankNet(x))));
  const rankNet = (n: Bit): number => {
    if (n < 2) return 0;
    const memo = rankMemo.get(n);
    if (memo !== undefined) return memo;
    const drv = (drivers.get(n) ?? []).filter(isComb);
    if (!drv.length || visiting.has(n)) return 0;
    visiting.add(n);
    const r = 1 + Math.max(...drv.map(coneRank));
    visiting.delete(n);
    rankMemo.set(n, r);
    return r;
  };
  const inputsRank = (bits: Bit[]) => 1 + Math.max(0, ...bits.map((x) => (x >= 2 && inlined.has(x) ? coneRank(combDriver(x)!) : rankNet(x))));

  const blocks: { laid: Laid; rank: number }[] = [];
  const inBlocks: Laid[] = [];
  const outBlocks: Laid[] = [];
  const tb = top?.tb ?? null;
  for (const p of inPorts) {
    for (const ch of portChunks(p)) {
      const nets = p.nets.slice(ch.lo, ch.lo + ch.n);
      const v = tb?.values.get(p.name);
      if (p.width === 1) {
        const clock = top && (m.clockPorts.has(p.name) || /^(clk|clock)$/i.test(p.name));
        const kind = !top ? 'in' : clock ? 'clock' : 'in';
        const extra = kind === 'clock' ? { period: tb?.periods.get(p.name) ?? 1 } : v ? { value: Number(v & 1n) as 0 | 1 } : {};
        inBlocks.push(partNode(project, kind, { id: ch.id, label: ch.label, ...extra }, [], [['o', outTree(nets[0])]], null));
      } else {
        const num = v === undefined ? {} : { num: Number((v >> BigInt(ch.lo)) & ((1n << BigInt(ch.n)) - 1n)) };
        inBlocks.push(partNode(project, 'bin', { id: ch.id, label: ch.label, dbits: ch.n, ...num }, [], [['o', ch.n === 1 ? outTree(nets[0]) : busOut(nets)]], null));
      }
    }
  }
  for (const p of outPorts) {
    // Top level: a 7-bit output called seg…/disp… drives a seven-segment display (bit 0 = a),
    // a 4-bit output called hex… a hexadecimal display.
    if (top && p.width === 7 && /seg|disp/i.test(p.name)) {
      const pins = 'abcdefg'.split('').map((s, i): [string, Laid | null] => [s, inTree(p.nets[i])]);
      outBlocks.push(partNode(project, 'seg7', { id: `P_${p.name}`, label: p.name }, pins, [], null));
      continue;
    }
    if (top && p.width === 4 && /^hex/i.test(p.name)) {
      const pins = p.nets.map((n, i): [string, Laid | null] => [`d${i}`, inTree(n)]);
      outBlocks.push(partNode(project, 'hex', { id: `P_${p.name}`, label: p.name }, pins, [], null));
      continue;
    }
    for (const ch of portChunks(p)) {
      const nets = p.nets.slice(ch.lo, ch.lo + ch.n);
      if (p.width === 1) outBlocks.push(partNode(project, 'out', { id: ch.id, label: ch.label }, [['i', inTree(nets[0])]], [], null));
      else outBlocks.push(partNode(project, 'num', { id: ch.id, label: ch.label, dbits: ch.n }, [['i', ch.n === 1 ? inTree(nets[0]) : busIn(nets)]], [], null));
    }
  }
  for (const s of seq) {
    switch (s.kind) {
      case 'dff':
        stats.flipflops++;
        blocks.push({
          rank: inputsRank([s.d]),
          laid: partNode(
            project,
            'dff',
            { label: s.name },
            [
              ['d', inTree(s.d)],
              ['c', inTree(s.c)],
              ['clr', opt(s.clr, 0)]
            ],
            [
              ['q', outTree(s.q)],
              ['nq', outTree(s.nq)]
            ],
            null
          )
        });
        break;
      case 'reg':
        stats.flipflops += s.q.length;
        blocks.push({
          rank: inputsRank(s.d),
          laid: partNode(
            project,
            'reg',
            { label: s.name, dbits: s.q.length },
            [...s.d.map((x, i): [string, Laid | null] => [`d${i}`, inTree(x)]), ['c', inTree(s.c)], ['en', opt(s.en, 1)], ['clr', opt(s.clr, 0)]],
            s.q.map((x, i): [string, Laid | null] => [`q${i}`, outTree(x)]),
            null
          )
        });
        break;
      case 'rom':
        stats.memories++;
        blocks.push({
          rank: inputsRank(s.a),
          laid: partNode(
            project,
            'rom',
            { label: s.name, abits: s.a.length, dbits: s.d.length, data: s.data },
            s.a.map((x, i): [string, Laid | null] => [`a${i}`, inTree(x)]),
            s.d.map((x, i): [string, Laid | null] => [`d${i}`, outTree(x)]),
            null
          )
        });
        break;
      case 'ram':
        stats.memories++;
        blocks.push({
          rank: inputsRank([...s.a, ...s.i]),
          laid: partNode(
            project,
            'ram',
            { label: s.name, abits: s.a.length, dbits: s.o.length },
            [
              ...s.a.map((x, i): [string, Laid | null] => [`a${i}`, inTree(x)]),
              ...s.i.map((x, i): [string, Laid | null] => [`i${i}`, inTree(x)]),
              ['we', inTree(s.we)],
              ['c', inTree(s.c)]
            ],
            s.o.map((x, i): [string, Laid | null] => [`o${i}`, outTree(x)]),
            null
          )
        });
        break;
      case 'term':
        blocks.push({
          rank: inputsRank(s.d),
          laid: partNode(
            project,
            'term',
            {},
            [
              ['d', busIn(s.d)],
              ['we', inTree(s.we)],
              ['c', inTree(s.c)]
            ],
            [],
            null
          )
        });
        break;
      case 'kbd':
        blocks.push({
          rank: inputsRank([s.ack]),
          laid: partNode(
            project,
            'kbd',
            {},
            [
              ['ack', inTree(s.ack)],
              ['c', inTree(s.c)]
            ],
            [
              ['d', busOut(s.d)],
              ['rdy', outTree(s.rdy)]
            ],
            null
          )
        });
        break;
      case 'chip': {
        stats.chips++;
        const ins: [string, Laid | null][] = [];
        const outs: [string, Laid | null][] = [];
        s.mod.ports.forEach((p) => {
          const k = (p.dir === 'input' ? s.mod.ports.filter((x) => x.dir === 'input') : s.mod.ports.filter((x) => x.dir === 'output')).indexOf(p);
          for (const ch of portChunks(p)) {
            if (p.dir === 'input') {
              const bits = s.ins[k].slice(ch.lo, ch.lo + ch.n);
              ins.push([ch.id, ch.n === 1 && p.width === 1 ? inTree(bits[0]) : busIn(bits)]);
            } else {
              const nets = s.outs[k].slice(ch.lo, ch.lo + ch.n);
              outs.push([ch.id, ch.n === 1 && p.width === 1 ? outTree(nets[0]) : busOut(nets)]);
            }
          }
        });
        blocks.push({ rank: inputsRank(s.ins.flat()), laid: partNode(project, 'chip', { chip: chipIds.get(s.mod)!, label: s.inst }, ins, outs, null) });
        break;
      }
    }
  }
  // Logic between named signals: one tree per driver, ending in the signal's label.
  const roots = [...new Set(comb.map((c) => c.out))].filter((n) => !inlined.has(n) && (readers.get(n) ?? 0) > 0);
  roots.sort((a, b) => label(a).localeCompare(label(b), 'en', { numeric: true }));
  for (const n of roots) {
    for (const c of comb.filter((x) => x.out === n)) {
      blocks.push({ rank: rankNet(n), laid: partNode(project, 'tunnel', { label: label(n) }, [['p', cellNode(c)]], [], null) });
    }
  }
  stats.gates += comb.filter((c) => c.kind !== 'const').length;

  // Pack into columns: inputs, then blocks by rank, then outputs.
  const area = [...blocks.map((b) => b.laid), ...inBlocks, ...outBlocks].reduce((s, l) => s + (l.w + 6) * (l.h + 2), 0);
  const H = Math.max(30, Math.ceil(Math.sqrt(area) * 0.9), ...blocks.map((b) => b.laid.h));
  const columns: Laid[][] = [];
  if (inBlocks.length) columns.push(inBlocks);
  let col: Laid[] = [];
  let colH = 0;
  for (const bl of blocks.map((b, i) => ({ ...b, i })).sort((a, b) => a.rank - b.rank || a.i - b.i)) {
    if (col.length && colH + bl.laid.h > H) {
      columns.push(col);
      col = [];
      colH = 0;
    }
    col.push(bl.laid);
    colH += bl.laid.h + 2;
  }
  if (col.length) columns.push(col);
  if (outBlocks.length) columns.push(outBlocks);
  const b = new CircuitBuilder(circuitId, circuitName, { project, prefix: 'p' });
  let x = 0;
  for (const c of columns) {
    let y = 0;
    for (const l of c) {
      l.place(b, x, y);
      y += l.h + 2;
    }
    x += Math.max(...c.map((l) => l.w)) + 6;
  }
  return b.build();
}

// ---------------------------------------------------------------------------
// Entry point

export interface ImportResult {
  project: Project;
  /** Name of the module that became the main circuit. */
  top: string;
  /** Testbench module the switch values and clock periods were read from. */
  testbench: string | null;
  warnings: string[];
  stats: ImportStats;
}

function readTestbench(tb: ModuleAst, top: ModuleAst): TbInfo {
  const info: TbInfo = { values: new Map(), periods: new Map() };
  const inst = tb.instances.find((i) => i.module === top.name);
  if (!inst) return info;
  const portOf = new Map<string, string>();
  inst.conns.forEach((c, i) => {
    const port = c.port ?? top.ports[i];
    if (port && c.expr?.t === 'id') portOf.set(c.expr.name, port);
  });
  for (const d of tb.decls) {
    const port = portOf.get(d.name);
    if (port && d.init?.t === 'num') info.values.set(port, BigInt(`0b${d.init.bits.replace(/[xz]/g, '0')}`));
  }
  for (const a of tb.always) {
    const body = a.body;
    if (!a.sens || a.sens.length || body.t !== 'timing' || body.delay === null) continue;
    const s = body.body;
    if (s.t !== 'assign' || s.lhs.t !== 'id') continue;
    const port = portOf.get(s.lhs.name);
    if (port && s.rhs.t === 'unary' && (s.rhs.op === '~' || s.rhs.op === '!')) info.periods.set(port, Math.max(1, Math.round(body.delay)));
  }
  return info;
}

/** Synthesize Verilog source into a project. Throws VerilogError (with a line number) on errors. */
export function importVerilog(src: string, opts: { top?: string } = {}): ImportResult {
  const asts = parseVerilog(src);
  if (!asts.length) fail('没有找到 module', 1);
  const byName = new Map(asts.map((a) => [a.name, a]));
  const instantiated = new Set(asts.flatMap((a) => a.instances.map((i) => i.module)));
  let topAst: ModuleAst;
  const lib = new Lib(byName);
  if (opts.top) topAst = byName.get(opts.top) ?? fail(`找不到模块 ${opts.top}`, 1);
  else {
    const roots = asts.filter((a) => !instantiated.has(a.name));
    const designs = roots.filter((a) => a.ports.length > 0);
    if (designs.length) {
      topAst = designs[designs.length - 1];
      if (designs.length > 1) lib.warn(`有好几个顶层模块，用了最后一个：${topAst.name}`);
    } else {
      const tb = roots[roots.length - 1] ?? asts[asts.length - 1];
      const inst = tb.instances.find((i) => byName.has(i.module));
      if (!inst) return fail('没有找到可以综合的模块（只有测试平台？）', tb.line);
      topAst = byName.get(inst.module)!;
    }
  }
  const tbAst = asts.find((a) => a.ports.length === 0 && a !== topAst && a.instances.some((i) => i.module === topAst.name)) ?? null;
  const topNet = lib.get(topAst.name, new Map(), topAst.line);

  const project: Project = { version: 1, main: { id: 'main', name: topAst.name, parts: [], wires: [] }, chips: [] };
  const stats: ImportStats = { gates: 0, flipflops: 0, memories: 0, chips: 0 };
  const chipIds = new Map<ModuleNet, string>();
  const takenIds = new Set<string>(['main']);
  for (const m of lib.done.values()) {
    if (m === topNet) continue;
    let id = `v_${m.name}`;
    for (let k = 2; takenIds.has(id); k++) id = `v_${m.name}_${k}`;
    takenIds.add(id);
    chipIds.set(m, id);
    project.chips.push(buildCircuit(m, project, id, m.key, null, chipIds, stats));
  }
  project.main = buildCircuit(topNet, project, 'main', topAst.name, { tb: tbAst ? readTestbench(tbAst, topAst) : null }, chipIds, stats);
  return { project, top: topAst.name, testbench: tbAst?.name ?? null, warnings: lib.warnings, stats };
}
