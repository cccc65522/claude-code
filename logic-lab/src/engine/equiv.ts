// Formal equivalence checking: do two circuits behave the same for every input sequence?
//
// Each circuit becomes a synchronous machine over Boolean functions (BDDs): its state is the
// bits of its flip-flops, registers and RAMs, and one clock cycle is "set the inputs, let the
// circuit settle, read the outputs, rising clock edge". Asynchronous clears are applied
// while settling, exactly like the simulator does. The two machines run side by side from
// their power-on state (everything 0); symbolic breadth-first search visits every reachable
// pair of states and checks that, in each of them, every input gives the same outputs.
// Either all reachable states are visited (proof), or the first difference is found, and
// because the search is breadth-first its input sequence is as short as possible.
// The sequence is then replayed on the real simulator for both circuits.
import { Bdd, BddLimitError } from './bdd.ts';
import { compile, isFatal, type Comp, type Netlist } from './compile.ts';
import { memBits } from './parts.ts';
import { Simulator } from './sim.ts';
import type { Project } from './types.ts';
import { MAIN_ID } from './types.ts';
import type { Val } from './values.ts';

/** One side of the comparison: a circuit of a project (the main circuit or a chip). */
export interface Design {
  project: Project;
  circuit?: string;
  name: string;
}

export interface EquivPort {
  label: string;
  width: number;
  /** The second design's name for this output, when it differs. */
  other?: string;
}

export interface TraceRow {
  inputs: Record<string, number>;
  /** Output values (binary, most significant bit first) of each design. */
  a: Record<string, string>;
  b: Record<string, string>;
}

export interface EquivReport {
  verdict: 'equivalent' | 'different' | 'unknown';
  /** Why the check stopped early (verdict "unknown"). */
  reason?: string;
  inputs: EquivPort[];
  outputs: EquivPort[];
  /** Ports with different names that were paired by their order: [first design, second]. */
  paired: [string, string][];
  /** Ports that only one design has (inputs are still driven; outputs are not compared). */
  onlyA: string[];
  onlyB: string[];
  stateBits: [number, number];
  /** Clock cycles explored: every state reachable in fewer cycles was checked. */
  depth: number;
  /** Reachable pairs of states (when the search finished). */
  states?: number;
  /** Shortest input sequence that tells the designs apart, replayed on the simulator. */
  trace?: TraceRow[];
  /** Outputs that differ in the last row of the trace. */
  mismatch?: string[];
  nodes: number;
  ms: number;
}

/** The circuits can't be compared (an unsupported part, ports that don't match, ...). */
export class EquivError extends Error {}

export interface EquivOptions {
  /** Give up after this many milliseconds (default 5000). */
  timeLimit?: number;
  /** Give up after this many BDD nodes (default 2 million). */
  nodeLimit?: number;
  /** Port names of the second design → the names they match in the first. */
  rename?: Record<string, string>;
  /**
   * Ports whose names have no match are paired in drawing order, when both sides have the
   * same number of them with the same widths.
   */
  pairByOrder?: boolean;
}

// ---------------------------------------------------------------------------
// Reading a netlist

interface Port {
  label: string;
  key: string;
  comp: Comp;
  nets: number[];
}

type ElemKind = 'dff' | 'tff' | 'jkff' | 'reg' | 'ram';

interface Elem {
  comp: Comp;
  kind: ElemKind;
  /** Index of its first bit in the design's state vector. */
  first: number;
  bits: number;
  /** Clocked by nothing, by the clock directly, or by logic of the state (a ripple counter). */
  clock: 'none' | 'direct' | 'derived';
  clockNet: number;
}

interface Side {
  name: string;
  nl: Netlist;
  inputs: Port[];
  outputs: Port[];
  clock: Comp | null;
  elems: Elem[];
  stateBits: number;
  stateNames: string[];
  /** Driver slot → [component index, output index]. */
  slotComp: [number, number][];
}

const what = (c: Comp) => (c.part.label ? `“${c.part.label}”` : '') + KIND_NAME[c.kind];
const KIND_NAME: Record<string, string> = {
  in: '开关',
  button: '按钮',
  bin: '数值输入',
  clock: '时钟',
  out: '输出引脚',
  led: '指示灯',
  num: '数值显示',
  hex: '十六进制显示',
  seg7: '数码管',
  tri: '三态门',
  dff: 'D 触发器',
  tff: 'T 触发器',
  jkff: 'JK 触发器',
  reg: '寄存器',
  rom: 'ROM',
  ram: 'RAM',
  term: '终端',
  kbd: '键盘',
  mux: '选择器'
};

function readSide(d: Design, rename: Record<string, string> = {}): Side {
  const nl = compile(d.project, d.circuit ?? MAIN_ID);
  const fatal = nl.errors.find(isFatal);
  if (fatal) throw new EquivError(`${d.name}：${fatal.message}`);
  const slotComp: [number, number][] = [];
  nl.comps.forEach((c, i) => c.outs.forEach((_, k) => (slotComp[c.outBase + k] = [i, k])));

  const inputs: Port[] = [];
  const outputs: Port[] = [];
  const elems: Elem[] = [];
  const stateNames: string[] = [];
  const clocks = nl.comps.filter((c) => c.kind === 'clock');
  if (clocks.length > 1) throw new EquivError(`${d.name}：有 ${clocks.length} 个时钟，只能比较单时钟的同步电路`);
  const clock = clocks[0] ?? null;
  let stateBits = 0;
  for (const c of nl.comps) {
    if (c.kind === 'term' || c.kind === 'kbd') throw new EquivError(`${d.name}：${what(c)}不能参与等价检查`);
    if (c.kind === 'tri') throw new EquivError(`${d.name}：有三态门，等价检查只支持 0/1 两种值`);
    const label = c.part.label?.trim() || c.part.id;
    const key = (rename[label] ?? label).toLowerCase();
    if (c.root && (c.kind === 'in' || c.kind === 'button' || c.kind === 'bin')) inputs.push({ label, key, comp: c, nets: c.outs });
    if (c.root && (c.kind === 'out' || c.kind === 'led' || c.kind === 'num' || c.kind === 'hex' || c.kind === 'seg7')) outputs.push({ label, key, comp: c, nets: c.ins });
    if (c.kind === 'dff' || c.kind === 'tff' || c.kind === 'jkff' || c.kind === 'reg' || c.kind === 'ram') {
      const { a, d: w } = memBits(c.part);
      const bits = c.kind === 'reg' ? w : c.kind === 'ram' ? (1 << a) * w : 1;
      const clkPin = c.kind === 'jkff' ? 1 : c.kind === 'reg' ? w : c.kind === 'ram' ? a + w + 1 : 1;
      const clkNet = c.ins[clkPin];
      const ds = nl.drivers[clkNet];
      const direct = ds.length === 1 && clock !== null && slotComp[ds[0]][0] === nl.comps.indexOf(clock);
      elems.push({ comp: c, kind: c.kind, first: stateBits, bits, clock: ds.length === 0 ? 'none' : direct ? 'direct' : 'derived', clockNet: clkNet });
      const base = c.part.label?.trim() || c.path;
      for (let k = 0; k < bits; k++) stateNames.push(bits === 1 ? base : `${base}[${k}]`);
      stateBits += bits;
    }
  }
  const dup = (ports: Port[]) => ports.find((p, i) => ports.findIndex((q) => q.key === p.key) !== i);
  const dIn = dup(inputs);
  if (dIn) throw new EquivError(`${d.name}：有两个输入都叫“${dIn.label}”`);
  const dOut = dup(outputs);
  if (dOut) throw new EquivError(`${d.name}：有两个输出都叫“${dOut.label}”`);
  return { name: d.name, nl, inputs, outputs, clock, elems, stateBits, stateNames, slotComp };
}

// ---------------------------------------------------------------------------
// Boolean functions of the nets

class Evaluator {
  private memo = new Map<number, number>();
  private busy = new Set<number>();
  private bdd: Bdd;
  private side: Side;
  /** State bits (BDDs) of this side. */
  private state: number[];
  private input: (port: Port, bit: number) => number;
  /** Evaluating a derived clock: it may only depend on the state. */
  private forClock: Comp | null;
  constructor(bdd: Bdd, side: Side, state: number[], input: (port: Port, bit: number) => number, forClock: Comp | null = null) {
    this.bdd = bdd;
    this.side = side;
    this.state = state;
    this.input = input;
    this.forClock = forClock;
  }

  net(n: number, reader: Comp): number {
    const hit = this.memo.get(n);
    if (hit !== undefined) return hit;
    const { nl } = this.side;
    const ds = nl.drivers[n];
    if (ds.length === 0) {
      const sink = reader.kind === 'out' || reader.kind === 'led' || reader.kind === 'num' || reader.kind === 'hex' || reader.kind === 'seg7';
      throw new EquivError(`${this.side.name}：${what(reader)}${sink ? '没有接上（也可能是没有被赋值）' : '有输入没有接上'}`);
    }
    if (ds.length > 1) throw new EquivError(`${this.side.name}：有几个输出接在了同一根线上`);
    if (this.busy.has(n)) throw new EquivError(`${this.side.name}：有不经过触发器的反馈回路（锁存器或振荡器），只能比较同步电路`);
    this.busy.add(n);
    const [ci, k] = this.side.slotComp[ds[0]];
    const r = this.driven(nl.comps[ci], k);
    this.busy.delete(n);
    this.memo.set(n, r);
    return r;
  }

  /** An optional pin: unconnected means `dflt`. */
  opt(n: number, reader: Comp, dflt: 0 | 1): number {
    return this.side.nl.drivers[n].length === 0 ? dflt : this.net(n, reader);
  }

  private driven(c: Comp, k: number): number {
    const b = this.bdd;
    if (this.forClock && (c.kind === 'in' || c.kind === 'button' || c.kind === 'bin' || c.kind === 'clock'))
      throw new EquivError(`${this.side.name}：${what(this.forClock)}的时钟${c.kind === 'clock' ? '经过了逻辑门' : '来自开关或按钮'}，只能比较同步电路（时钟直接接时钟元件，或者来自别的触发器）`);
    const ins = () => c.ins.map((n) => this.net(n, c));
    switch (c.kind) {
      case 'in':
      case 'button':
      case 'bin': {
        const port = this.side.inputs.find((p) => p.comp === c);
        if (!port) throw new EquivError(`${this.side.name}：芯片里的${what(c)}不能当输入`);
        return this.input(port, k);
      }
      case 'clock':
        return 0;
      case 'const':
        return c.part.value === 1 ? 1 : 0;
      case 'buf':
        return this.net(c.ins[0], c);
      case 'not':
        return b.not(this.net(c.ins[0], c));
      case 'and':
      case 'nand':
      case 'or':
      case 'nor':
      case 'xor':
      case 'xnor': {
        const v = ins();
        const base = c.kind === 'and' || c.kind === 'nand' ? b.andAll(v) : c.kind === 'or' || c.kind === 'nor' ? b.orAll(v) : v.reduce((x, y) => b.xor(x, y), 0);
        return c.kind === 'nand' || c.kind === 'nor' || c.kind === 'xnor' ? b.not(base) : base;
      }
      case 'mux': {
        const [x, y, s] = ins();
        return b.ite(s, y, x);
      }
      case 'dff':
      case 'tff':
      case 'jkff':
      case 'reg': {
        const e = this.side.elems.find((x) => x.comp === c)!;
        const q = this.state[e.first + (c.kind === 'reg' ? k : 0)];
        return c.kind !== 'reg' && k === 1 ? b.not(q) : q;
      }
      case 'rom': {
        const { a } = memBits(c.part);
        const addr = c.ins.slice(0, a).map((n) => this.net(n, c));
        return this.select(addr, (i) => (((c.part.data?.[i] ?? 0) >> k) & 1 ? 1 : 0));
      }
      case 'ram': {
        const { a, d } = memBits(c.part);
        const e = this.side.elems.find((x) => x.comp === c)!;
        const addr = c.ins.slice(0, a).map((n) => this.net(n, c));
        return this.select(addr, (i) => this.state[e.first + i * d + k]);
      }
      default:
        throw new EquivError(`${this.side.name}：${what(c)}不能参与等价检查`);
    }
  }

  /** word(address) as a function of the address bits (least significant first). */
  private select(addr: number[], word: (i: number) => number): number {
    const go = (bit: number, base: number): number => (bit < 0 ? word(base) : this.bdd.ite(addr[bit], go(bit - 1, base | (1 << bit)), go(bit - 1, base)));
    return go(addr.length - 1, 0);
  }
}

interface Cycle {
  /** Outputs (per output port, per bit), read after settling. */
  outputs: Map<string, number[]>;
  /** State after the rising clock edge. */
  next: number[];
  /** State after the inputs settled. */
  settled: number[];
}

/**
 * One clock cycle of a side, symbolically: the new inputs settle (asynchronous clears, and
 * flip-flops clocked by other flip-flops), the outputs are read, then the rising clock edge
 * and everything it sets off.
 */
function cycle(bdd: Bdd, side: Side, state: number[], input: (port: Port, bit: number) => number): Cycle {
  const ev = (s: number[]) => new Evaluator(bdd, side, s, input);
  const clrPin = (e: Elem) => e.comp.ins[e.kind === 'jkff' ? 3 : e.kind === 'reg' ? e.bits + 2 : 2];
  const derived = side.elems.filter((e) => e.clock === 'derived');
  const clockOf = (s: number[]) => {
    return derived.map((e) => new Evaluator(bdd, side, s, input, e.comp).net(e.clockNet, e.comp));
  };
  const limit = side.elems.length + 4;

  /** Asynchronous clears until nothing changes (a clear can only turn bits off). */
  const clear = (s: number[]): number[] => {
    for (let round = 0; ; round++) {
      const e0 = ev(s);
      const next = s.slice();
      for (const e of side.elems) {
        if (e.kind === 'ram') continue;
        const clr = e0.opt(clrPin(e), e.comp, 0);
        if (clr !== 0) for (let k = 0; k < e.bits; k++) next[e.first + k] = bdd.and(s[e.first + k], bdd.not(clr));
      }
      if (next.every((x, i) => x === s[i])) return s;
      if (round > limit) throw new EquivError(`${side.name}：清零信号没有稳定下来`);
      s = next;
    }
  };

  /** Clock the elements where `edge` is 1. */
  const update = (s: number[], elems: Elem[], edge: number[]): number[] => {
    const e0 = ev(s);
    const next = s.slice();
    elems.forEach((e, idx) => {
      const g = edge[idx];
      if (g === 0) return;
      const c = e.comp;
      const q = (k: number) => s[e.first + k];
      if (e.kind === 'ram') {
        const { a, d } = memBits(c.part);
        const we = bdd.and(g, e0.opt(c.ins[a + d], c, 0));
        if (we === 0) return;
        const addr = c.ins.slice(0, a).map((n) => e0.net(n, c));
        const data = c.ins.slice(a, a + d).map((n) => e0.net(n, c));
        for (let w = 0; w < 1 << a; w++) {
          const hit = bdd.and(we, bdd.andAll(addr.map((x, i) => ((w >> i) & 1 ? x : bdd.not(x)))));
          for (let k = 0; k < d; k++) next[e.first + w * d + k] = bdd.ite(hit, data[k], q(w * d + k));
        }
        return;
      }
      const clr = e0.opt(clrPin(e), c, 0);
      for (let k = 0; k < e.bits; k++) {
        let v: number;
        if (e.kind === 'dff') v = e0.net(c.ins[0], c);
        else if (e.kind === 'tff') v = bdd.xor(q(0), e0.net(c.ins[0], c));
        else if (e.kind === 'jkff') {
          const j = e0.net(c.ins[0], c);
          const kk = e0.net(c.ins[2], c);
          v = bdd.ite(j, bdd.ite(kk, bdd.not(q(0)), 1), bdd.ite(kk, 0, q(0)));
        } else v = bdd.ite(e0.opt(c.ins[e.bits + 1], c, 1), e0.net(c.ins[k], c), q(k));
        next[e.first + k] = bdd.ite(g, bdd.and(v, bdd.not(clr)), q(k));
      }
    });
    return next;
  };

  /** Let changes ripple: clears, then flip-flops whose clock (made from the state) rose. */
  const settle = (s: number[], before: number[]): number[] => {
    let prev = clockOf(before);
    for (let round = 0; ; round++) {
      s = clear(s);
      if (derived.length === 0) return s;
      const now = clockOf(s);
      const rise = now.map((c, i) => bdd.and(bdd.not(prev[i]), c));
      prev = now;
      if (rise.every((r) => r === 0)) return s;
      if (round > limit) throw new EquivError(`${side.name}：触发器的时钟互相触发，停不下来`);
      s = update(s, derived, rise);
    }
  };

  const settled = settle(state, state);
  const e1 = ev(settled);
  const outputs = new Map<string, number[]>();
  for (const p of side.outputs) outputs.set(p.key, p.nets.map((n) => e1.net(n, p.comp)));
  const direct = side.elems.filter((e) => e.clock === 'direct');
  const clocked = update(settled, direct, direct.map(() => 1));
  return { outputs, next: settle(clocked, settled), settled };
}

// ---------------------------------------------------------------------------
// The check

export function checkEquivalence(da: Design, db: Design, opts: EquivOptions = {}): EquivReport {
  const t0 = Date.now();
  const A = readSide(da);
  const B = readSide(db, opts.rename);
  const timeLimit = opts.timeLimit ?? 5000;
  const paired: [string, string][] = [];
  if (opts.pairByOrder) {
    const pos = (p: Port) => [p.comp.part.y, p.comp.part.x];
    const byPos = (x: Port, y: Port) => pos(x)[0] - pos(y)[0] || pos(x)[1] - pos(y)[1];
    for (const [pa, pb] of [
      [A.inputs, B.inputs],
      [A.outputs, B.outputs]
    ]) {
      const ua = pa.filter((p) => !pb.some((q) => q.key === p.key)).sort(byPos);
      const ub = pb.filter((p) => !pa.some((q) => q.key === p.key)).sort(byPos);
      if (ua.length === 0 || ua.length !== ub.length || ua.some((p, i) => p.nets.length !== ub[i].nets.length)) continue;
      ub.forEach((q, i) => {
        q.key = ua[i].key;
        paired.push([ua[i].label, q.label]);
      });
    }
  }

  // Ports are matched by name (ignoring case); widths must agree.
  const width = (p: Port) => p.nets.length;
  const inKeys = new Map<string, Port>();
  for (const p of [...A.inputs, ...B.inputs]) {
    const q = inKeys.get(p.key);
    if (q && width(q) !== width(p)) throw new EquivError(`输入“${p.label}”的位宽不同（${width(q)} 位和 ${width(p)} 位）`);
    if (!q) inKeys.set(p.key, p);
  }
  const outsB = new Map(B.outputs.map((p) => [p.key, p]));
  const common = A.outputs.filter((p) => outsB.has(p.key));
  for (const p of common) {
    const q = outsB.get(p.key)!;
    if (width(p) !== width(q)) throw new EquivError(`输出“${p.label}”的位宽不同（${width(p)} 位和 ${width(q)} 位）`);
  }
  if (common.length === 0) throw new EquivError(`两个电路没有同名的输出可以比较（${A.name}：${A.outputs.map((p) => p.label).join('、') || '无'}；${B.name}：${B.outputs.map((p) => p.label).join('、') || '无'}）`);
  const onlyA = [...A.inputs.filter((p) => !B.inputs.some((q) => q.key === p.key)), ...A.outputs.filter((p) => !outsB.has(p.key))].map((p) => p.label);
  const onlyB = [...B.inputs.filter((p) => !A.inputs.some((q) => q.key === p.key)), ...B.outputs.filter((p) => !A.outputs.some((q) => q.key === p.key))].map((p) => p.label);

  // Variable order: input bits interleaved (a0 b0 a1 b1 ...), then state bits, each current
  // bit followed by its next-state copy, the two designs' registers interleaved by name.
  const bdd = new Bdd(opts.nodeLimit);
  const inPorts = [...inKeys.values()].sort((x, y) => x.key.localeCompare(y.key));
  const inVar = new Map<string, number>();
  let nv = 0;
  const maxW = Math.max(0, ...inPorts.map(width));
  for (let k = 0; k < maxW; k++) for (const p of inPorts) if (k < width(p)) inVar.set(`${p.key}#${k}`, nv++);
  const nIn = nv;
  type Bit = { side: 0 | 1; i: number; name: string };
  const bitsA: Bit[] = A.stateNames.map((name, i) => ({ side: 0, i, name }));
  const bitsB: Bit[] = B.stateNames.map((name, i) => ({ side: 1, i, name }));
  const order: Bit[] = [];
  const byName = new Map<string, Bit[]>();
  for (const b of bitsB) byName.set(b.name.toLowerCase(), [...(byName.get(b.name.toLowerCase()) ?? []), b]);
  const placed = new Set<Bit>();
  for (const a of bitsA) {
    order.push(a);
    const twin = byName.get(a.name.toLowerCase())?.find((b) => !placed.has(b));
    if (twin) {
      order.push(twin);
      placed.add(twin);
    }
  }
  for (const b of bitsB) if (!placed.has(b)) order.push(b);
  const curVar: [number[], number[]] = [[], []];
  for (const b of order) {
    curVar[b.side][b.i] = nv;
    nv += 2;
  }
  const nVars = nv;
  const inputFn = (p: Port, k: number) => bdd.variable(inVar.get(`${p.key}#${k}`)!);
  const curA = curVar[0].map((v) => bdd.variable(v));
  const curB = curVar[1].map((v) => bdd.variable(v));

  const report = (r: Partial<EquivReport> & Pick<EquivReport, 'verdict' | 'depth'>): EquivReport => ({
    inputs: inPorts.map((p) => ({ label: p.label, width: width(p) })),
    outputs: common.map((p) => {
      const other = outsB.get(p.key)!.label;
      return { label: p.label, width: width(p), ...(other !== p.label ? { other } : {}) };
    }),
    paired,
    onlyA,
    onlyB,
    stateBits: [A.stateBits, B.stateBits],
    nodes: bdd.size,
    ms: Date.now() - t0,
    ...r
  });

  let depth = 0;
  try {
    const ca = cycle(bdd, A, curA, inputFn);
    const cb = cycle(bdd, B, curB, inputFn);
    const bad = bdd.orAll(common.flatMap((p) => ca.outputs.get(p.key)!.map((f, k) => bdd.xor(f, cb.outputs.get(p.key)![k]))));
    const deltas = [...ca.next.map((f, i) => [curVar[0][i], f] as const), ...cb.next.map((f, i) => [curVar[1][i], f] as const)];
    // Transition relation: next_i ↔ δ_i(current, inputs).
    let trans = 1;
    for (const [v, f] of [...deltas].sort((x, y) => y[0] - x[0])) trans = bdd.and(trans, bdd.xnor(bdd.variable(v + 1), f));
    const quantify = bdd.cube([...Array(nIn).keys(), ...deltas.map(([v]) => v)]);
    const toCurrent = new Map(deltas.map(([v]) => [v + 1, v]));
    const init = bdd.andAll(deltas.map(([v]) => bdd.not(bdd.variable(v))));

    const rings = [init];
    let reached = init;
    for (;;) {
      const frontier = rings[rings.length - 1];
      const hit = bdd.and(frontier, bad);
      if (hit !== 0) {
        const trace = counterexample(bdd, rings, hit, deltas, nIn);
        return finish(report({ verdict: 'different', depth: rings.length }), A, B, trace, inPorts, inVar);
      }
      depth = rings.length;
      if (Date.now() - t0 > timeLimit) return report({ verdict: 'unknown', depth, reason: `超过了 ${Math.round(timeLimit / 1000)} 秒` });
      const img = bdd.rename(bdd.andExists(frontier, trans, quantify), toCurrent);
      const fresh = bdd.and(img, bdd.not(reached));
      if (fresh === 0) {
        const states = bdd.satCount(reached, nVars) / 2 ** (nVars - deltas.length);
        return report({ verdict: 'equivalent', depth, states });
      }
      reached = bdd.or(reached, fresh);
      rings.push(fresh);
      if (bdd.size > bdd.limit / 2) bdd.clearCache();
    }
  } catch (e) {
    if (e instanceof BddLimitError) return report({ verdict: 'unknown', depth, reason: '状态太多，超出了内存限制' });
    throw e;
  }
}

/** Walk back through the rings of the search: inputs of each cycle, from power-on to the difference. */
function counterexample(bdd: Bdd, rings: number[], hit: number, deltas: (readonly [number, number])[], nIn: number): Map<number, 0 | 1>[] {
  const pick = (f: number) => bdd.satOne(f)!;
  const steps: Map<number, 0 | 1>[] = [];
  let here = pick(hit);
  steps.unshift(here);
  for (let j = rings.length - 2; j >= 0; j--) {
    // A state of ring j and inputs that lead to the state we are in.
    const target = deltas.map(([v, f]) => (here.get(v) ? f : bdd.not(f)));
    here = pick(bdd.andAll([rings[j], ...target]));
    steps.unshift(here);
  }
  return steps.map((s) => new Map([...s].filter(([v]) => v < nIn)));
}

/** Turn the variable assignments into input values and replay them on both simulators. */
function finish(r: EquivReport, A: Side, B: Side, steps: Map<number, 0 | 1>[], inPorts: Port[], inVar: Map<string, number>): EquivReport {
  const inputs = steps.map((s) => {
    const row: Record<string, number> = {};
    for (const p of inPorts) row[p.label] = p.nets.reduce((v, _, k) => v | ((s.get(inVar.get(`${p.key}#${k}`)!) ?? 0) << k), 0);
    return row;
  });
  const valueFor = (row: Record<string, number>, p: Port) => row[inPorts.find((q) => q.key === p.key)!.label] ?? 0;
  const run = (side: Side) => replay(side, inputs, valueFor);
  const ra = run(A);
  const rb = run(B);
  const trace = inputs.map((row, i) => ({ inputs: row, a: ra[i], b: rb[i] }));
  const last = trace[trace.length - 1];
  const keyB = new Map(B.outputs.map((p) => [p.key, p.label]));
  const mismatch = A.outputs.filter((p) => keyB.has(p.key) && last.a[p.label] !== last.b[keyB.get(p.key)!]).map((p) => p.label);
  if (mismatch.length === 0) return { ...r, verdict: 'unknown', reason: '找到的反例在仿真里没有重现', trace };
  return { ...r, trace, mismatch };
}

/**
 * Run the Boolean model of a design on concrete inputs (no BDD variables at all), one row of
 * outputs per clock cycle. Used by the tests to check the model against the simulator.
 */
export function runModel(d: Design, inputs: Record<string, number>[]): Record<string, string>[] {
  const side = readSide(d);
  const bdd = new Bdd();
  let state = new Array<number>(side.stateBits).fill(0);
  return inputs.map((row) => {
    const c = cycle(bdd, side, state, (p, k) => ((row[p.label] ?? 0) >> k) & 1);
    state = c.next;
    const out: Record<string, string> = {};
    for (const p of side.outputs) out[p.label] = c.outputs.get(p.key)!.map(String).reverse().join('');
    return out;
  });
}

/** Run a design on the simulator: one row of outputs per clock cycle. */
export function runSimulator(d: Design, inputs: Record<string, number>[]): Record<string, string>[] {
  return replay(readSide(d), inputs, (row, p) => row[p.label] ?? 0);
}

function replay(side: Side, inputs: Record<string, number>[], valueFor: (row: Record<string, number>, p: Port) => number): Record<string, string>[] {
  const sim = new Simulator(side.nl);
  sim.settle();
  const period = Math.max(1, Math.round(side.clock?.part.period ?? 1));
  return inputs.map((row) => {
    for (const p of side.inputs) sim.setInput(p.comp.path, valueFor(row, p));
    sim.settle();
    const out: Record<string, string> = {};
    for (const p of side.outputs) out[p.label] = readPort(sim, p);
    if (side.clock) for (let t = 0; t < 2 * period; t++) sim.tick();
    return out;
  });
}

function readPort(sim: Simulator, p: Port): string {
  const id = p.comp.path;
  const c = p.comp;
  const bits: Val[] =
    c.kind === 'num'
      ? sim.busValue(id, 'i', p.nets.length)
      : c.kind === 'hex'
        ? [0, 1, 2, 3].map((i) => sim.pinValue(id, `d${i}`))
        : c.kind === 'seg7'
          ? 'abcdefg'.split('').map((s) => sim.pinValue(id, s))
          : [sim.pinValue(id, 'i')];
  return bits
    .map((v) => '01xzE'[v])
    .reverse()
    .join('');
}
