// Verilog export: turns a circuit (and every chip it uses, one module each) into
// synthesizable Verilog-2001, plus a testbench that runs it in any Verilog simulator.
//
// Within one circuit, nets are found the same way the netlist compiler finds them
// (union-find over pin bits, with tunnels and splitters as pure wiring), but chips are
// not inlined: each chip instance becomes a module instance. Every net gets one "home"
// name; ports and named tunnels win, so the code reads like the drawing.
import { bitKeys, findCircuit } from './compile.ts';
import { chipInterface, clampInputs, interfaceWidth, memBits, partSpec, pinWidth } from './parts.ts';
import type { Circuit, Part, Project } from './types.ts';
import { MAIN_ID } from './types.ts';

export interface VerilogOptions {
  /** Testbench: stop after this many ticks (clocked designs). */
  ticks?: number;
  /** Testbench: id of a one-bit output part (top level); the run stops when it turns 1. */
  stopOn?: string;
  /** Testbench: characters the keyboard model types, in order. */
  keys?: string;
}

export interface VerilogPort {
  name: string;
  dir: 'input' | 'output';
  width: number;
  /** Part this port stands for (top level), for the testbench. */
  part?: Part;
  role: 'switch' | 'number' | 'button' | 'clock' | 'out' | 'display' | 'kbd-data' | 'kbd-ready' | 'kbd-ack' | 'kbd-clock';
  /** Original (non-ASCII) label, kept as a comment. */
  note?: string;
}

export interface VerilogResult {
  /** All modules, chips first, the top module last. */
  code: string;
  testbench: string;
  top: string;
  ports: VerilogPort[];
  /** Testbench prints a truth table (combinational, few inputs) instead of running a clock. */
  exhaustive: boolean;
  warnings: string[];
}

const KEYWORDS = new Set(
  (
    'always and assign automatic begin buf bufif0 bufif1 case casex casez cell cmos config deassign default defparam design disable ' +
    'edge else end endcase endconfig endfunction endgenerate endmodule endprimitive endspecify endtable endtask event for force forever ' +
    'fork function generate genvar highz0 highz1 if ifnone incdir include initial inout input instance integer join large liblist library ' +
    'localparam macromodule medium module nand negedge nmos nor noshowcancelled not notif0 notif1 or output parameter pmos posedge ' +
    'primitive pull0 pull1 pulldown pullup pulsestyle_onevent pulsestyle_ondetect rcmos real realtime reg release repeat rnmos rpmos ' +
    'rtran rtranif0 rtranif1 scalared showcancelled signed small specify specparam strong0 strong1 supply0 supply1 table task time tran ' +
    'tranif0 tranif1 tri tri0 tri1 triand trior trireg unsigned use uwire vectored wait wand weak0 weak1 while wire wor xnor xor ' +
    // SystemVerilog, so the output also compiles as .sv
    'bit byte logic int shortint longint string do break continue return interface package import export class extends final ' +
    'priority unique alias assert assume cover property sequence program bind const enum struct union typedef var void type ' +
    'dut KEYS NKEYS'
  ).split(' ')
);

/** ASCII residue of a label as an identifier ("进位 C" → "C"), or null if nothing usable is left. */
export function identifier(label: string | undefined): string | null {
  let t = (label ?? '')
    .trim()
    .replace(/[\u0304\u0305]/g, '_n') // Q̄ → Q_n
    .replace(/[\s\-./:]+/g, '_')
    .replace(/[^A-Za-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (!t) return null;
  if (/^[0-9]/.test(t)) t = `_${t}`;
  return t.slice(0, 40);
}

/** Part ids made by the editor are random; ids chosen by hand (examples, built-in projects) read well. */
function meaningfulId(id: string): string | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id) || id.length > 24) return null;
  if (/^[a-z]+[0-9a-z]{9}$/.test(id) && /\d/.test(id)) return null; // editor ids: prefix + time + counter + random
  if (/^[a-z]\d+$/.test(id)) return null; // p12, w3 …
  return id;
}

class Names {
  private used = new Set<string>();
  /** First free name among the candidates, else the first valid candidate (or the fallback) with a number. */
  take(candidates: (string | null | undefined)[], fallback: string, numbered = false): string {
    const valid = candidates.filter((c): c is string => !!c);
    const free = (c: string) => !this.used.has(c) && !KEYWORDS.has(c);
    let name = valid.find(free) ?? (!valid.length && !numbered && free(fallback) ? fallback : undefined);
    if (name === undefined) {
      const base = valid[0] ?? fallback;
      const sep = valid.length || /\d$/.test(base) ? '_' : '';
      for (let i = 1; !name; i++) if (free(`${base}${sep}${i}`)) name = `${base}${sep}${i}`;
    }
    this.used.add(name);
    return name;
  }
}

/** Where a net lives: a scalar name, or one bit of a vector. */
interface Home {
  name: string;
  bit: number | null;
  /** Width of the vector `name` (1 for a scalar). */
  width: number;
  kind: 'input' | 'output' | 'wire' | 'reg';
}

const homeText = (h: Home) => (h.bit === null ? h.name : `${h.name}[${h.bit}]`);

/** Verilog expression for a list of homes given least significant first: "a", "x[3:0]", "{a, x[2]}" … */
function concat(homes: (Home | string)[]): string {
  if (homes.length === 0) return "1'b0";
  const parts: string[] = [];
  // Walk from the most significant bit down, merging runs of consecutive bits of one vector.
  let i = homes.length - 1;
  while (i >= 0) {
    const h = homes[i];
    if (typeof h === 'string' || h.bit === null) {
      parts.push(typeof h === 'string' ? h : h.name);
      i--;
      continue;
    }
    let j = i;
    while (j - 1 >= 0) {
      const n = homes[j - 1];
      if (typeof n === 'string' || n.name !== h.name || n.bit !== (homes[j] as Home).bit! - 1) break;
      j--;
    }
    const hi = h.bit;
    const lo = (homes[j] as Home).bit!;
    parts.push(hi === lo ? `${h.name}[${hi}]` : hi === h.width - 1 && lo === 0 ? h.name : `${h.name}[${hi}:${lo}]`);
    i = j - 1;
  }
  return parts.length === 1 ? parts[0] : `{${parts.join(', ')}}`;
}

/** “label” for a comment, unless the label just repeats the kind of part. */
const named = (p: Part) => (p.label?.trim() && !['终端', '键盘', 'ROM', 'RAM', '寄存器'].includes(p.label.trim()) ? `“${p.label.trim()}”` : '');
const range = (w: number) => (w > 1 ? `[${w - 1}:0] ` : '');
const literal = (w: number, v: number) => (w <= 4 ? `${w}'b${v.toString(2).padStart(w, '0')}` : `${w}'h${v.toString(16).toUpperCase()}`);

class UnionFind {
  parent: number[] = [];
  make(): number {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
  }
  find(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]];
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

interface ModuleInfo {
  name: string;
  /** Interface part id → port. */
  ports: VerilogPort[];
  portOf: Map<string, VerilogPort>;
  /** Interface part ids of input ports that reach a clock or clear pin inside. */
  clockPorts: Set<string>;
}

/** Ports of a chip module: its interface, top to bottom. */
function chipPorts(def: Circuit, names: Names): { ports: VerilogPort[]; portOf: Map<string, VerilogPort> } {
  const { inputs, outputs } = chipInterface(def);
  const ports: VerilogPort[] = [];
  const portOf = new Map<string, VerilogPort>();
  const add = (p: Part, i: number, dir: 'input' | 'output') => {
    const base = dir === 'input' ? 'in' : 'out';
    const name = names.take([identifier(p.label), meaningfulId(p.id)], `${base}${i + 1}`);
    const port: VerilogPort = {
      name,
      dir,
      width: interfaceWidth(p),
      part: p,
      role: dir === 'input' ? (p.kind === 'bin' ? 'number' : 'switch') : 'out',
      ...(p.label && identifier(p.label) !== p.label.trim() ? { note: p.label.trim() } : {})
    };
    ports.push(port);
    portOf.set(p.id, port);
  };
  inputs.forEach((p, i) => add(p, i, 'input'));
  outputs.forEach((p, i) => add(p, i, 'output'));
  return { ports, portOf };
}

/** Export `rootId` (the main circuit by default) and the chips it uses. */
export function toVerilog(project: Project, rootId: string = MAIN_ID, opts: VerilogOptions = {}): VerilogResult {
  const warnings: string[] = [];
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };
  const root = findCircuit(project, rootId);
  if (!root) return { code: '', testbench: '', top: '', ports: [], exhaustive: false, warnings: ['找不到电路'] };
  const chipById = new Map(project.chips.map((c) => [c.id, c]));

  // Modules in dependency order: a chip before every circuit that uses it.
  const order: Circuit[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (c: Circuit) => {
    state.set(c.id, 'visiting');
    for (const p of c.parts) {
      if (p.kind !== 'chip') continue;
      const def = p.chip ? chipById.get(p.chip) : undefined;
      if (!def) warn(`找不到芯片“${p.label ?? p.chip}”，这个实例没有导出`);
      else if (state.get(def.id) === 'visiting') warn(`芯片“${def.name}”包含了自己，没有导出`);
      else if (!state.has(def.id)) visit(def);
    }
    state.set(c.id, 'done');
    order.push(c);
  };
  visit(root);

  // Module names.
  const moduleNames = new Names();
  const modules = new Map<string, ModuleInfo>();
  for (const c of order) {
    const isTop = c.id === root.id;
    const name = isTop && rootId === MAIN_ID ? moduleNames.take(['top'], 'top') : moduleNames.take([identifier(c.name), meaningfulId(c.id)], 'chip', true);
    modules.set(c.id, { name, ports: [], portOf: new Map(), clockPorts: new Set() });
  }

  // Synchronous designs export as plain zero-delay RTL. An asynchronous one (feedback
  // loops, or clock/clear signals made by gates) depends on gates taking time, so then
  // every gate gets a tiny delay, as each gate takes one step in 门道's simulator.
  const emitAll = (delayMode: boolean) => {
    const texts: string[] = [];
    let hasTerminal = false;
    let hasLoops = false;
    let async = false;
    for (const c of order) {
      const r = emitModule(project, c, modules.get(c.id)!, modules, c.id === root.id && rootId === MAIN_ID, delayMode, warn);
      hasTerminal ||= r.hasTerminal;
      hasLoops ||= r.hasLoops;
      async ||= r.async;
      texts.push(r.text);
    }
    return { texts, hasTerminal, hasLoops, async };
  };
  let pass = emitAll(false);
  const delayMode = pass.hasLoops || pass.async;
  if (delayMode) {
    pass = emitAll(true);
    warn(
      pass.hasLoops
        ? '电路里有反馈回路（锁存器或振荡器），所以每个门都带 1ps 的延迟（`DELAY），和门道里“一级门走一步”一样；综合时延迟会被忽略'
        : '有时钟或清零信号经过了逻辑门（异步设计），所以每个门都带 1ps 的延迟（`DELAY），和门道里“一级门走一步”一样；综合时延迟会被忽略'
    );
  }
  const { texts, hasTerminal } = pass;
  const topPorts = modules.get(root.id)!.ports;
  const top = modules.get(root.id)!.name;
  const header = [
    `// ${root.name || '电路'}：由“门道”导出的 Verilog-2001。`,
    `// 每个芯片是一个 module，${top} 是顶层。一个“门道” tick 是 1ns。`,
    `// 触发器、寄存器和存储器上电为 0，与门道里一样。`,
    hasTerminal ? '// 终端用 $write 打印字符，只在仿真里有效（综合时会被忽略）。' : '',
    delayMode ? '// 这是异步电路：结果取决于门的先后，所以每个门带 1ps 延迟，和门道里“一级门走一步”一样。综合时延迟会被忽略。' : '',
    '`timescale 1ns / 1ps',
    delayMode ? '`define DELAY #0.001' : '',
    ''
  ].filter((l, i, a) => l || i === a.length - 1);
  const tb = testbench(top, topPorts, opts, hasTerminal);
  return { code: `${header.join('\n')}\n${texts.join('\n')}`, testbench: tb.text, top, ports: topPorts, exhaustive: tb.exhaustive, warnings };
}

interface EmitResult {
  text: string;
  hasTerminal: boolean;
  hasLoops: boolean;
  /** A clock or clear pin is driven by a gate (or by a chip's output). */
  async: boolean;
}

function emitModule(
  project: Project,
  circuit: Circuit,
  info: ModuleInfo,
  modules: Map<string, ModuleInfo>,
  topLevel: boolean,
  delayMode: boolean,
  warn: (w: string) => void
): EmitResult {
  const names = new Names();
  const chipById = new Map(project.chips.map((c) => [c.id, c]));
  const where = topLevel ? '' : `芯片“${circuit.name}”里`;

  // --- Nets -----------------------------------------------------------------
  const uf = new UnionFind();
  const keyIndex = new Map<string, number>();
  const node = (key: string) => {
    let i = keyIndex.get(key);
    if (i === undefined) keyIndex.set(key, (i = uf.make()));
    return i;
  };
  const pinBits = (partId: string, pin: string, width: number) => bitKeys(`${partId}:${pin}`, width).map(node);
  const partById = new Map(circuit.parts.map((p) => [p.id, p]));
  const specOf = new Map(circuit.parts.map((p) => [p.id, partSpec(p, project)]));
  const tunnels = new Map<string, { part: Part; bits: number[] }>();
  for (const part of circuit.parts) {
    const spec = specOf.get(part.id)!;
    for (const s of spec.pins) pinBits(part.id, s.name, pinWidth(s));
    if (part.kind === 'split') spec.pins.forEach((s, i) => i > 0 && uf.union(node(`${part.id}:bus#${i - 1}`), node(`${part.id}:${s.name}`)));
    if (part.kind === 'tunnel') {
      const bits = pinBits(part.id, 'p', pinWidth(spec.pins[0]));
      const name = part.label?.trim();
      if (!name) continue;
      const first = tunnels.get(name);
      if (!first) tunnels.set(name, { part, bits });
      else if (first.bits.length !== bits.length) warn(`${where}同名标签“${name}”位宽不同，没有接通`);
      else first.bits.forEach((b, i) => uf.union(b, bits[i]));
    }
  }
  for (const w of circuit.wires) {
    const sa = partById.get(w.a.part) && specOf.get(w.a.part)!.pins.find((s) => s.name === w.a.pin);
    const sb = partById.get(w.b.part) && specOf.get(w.b.part)!.pins.find((s) => s.name === w.b.pin);
    if (!sa || !sb) continue;
    if (pinWidth(sa) !== pinWidth(sb)) {
      warn(`${where}有连线两端位宽不同，没有接通`);
      continue;
    }
    const a = pinBits(w.a.part, w.a.pin, pinWidth(sa));
    const b = pinBits(w.b.part, w.b.pin, pinWidth(sb));
    a.forEach((x, i) => uf.union(x, b[i]));
  }
  const netIds = new Map<number, number>();
  const net = (partId: string, pin: string, width = 1): number[] =>
    pinBits(partId, pin, width).map((i) => {
      const r = uf.find(i);
      let n = netIds.get(r);
      if (n === undefined) netIds.set(r, (n = netIds.size));
      return n;
    });
  const pinNets = (part: Part, pin: string) => {
    const s = specOf.get(part.id)!.pins.find((p) => p.name === pin)!;
    return net(part.id, pin, pinWidth(s));
  };
  /** Nets of every pin bit with direction `dir`, in spec order. */
  const dirNets = (part: Part, dir: 'in' | 'out') => specOf.get(part.id)!.pins.filter((s) => s.dir === dir).flatMap((s) => net(part.id, s.name, pinWidth(s)));

  // --- What each part is ----------------------------------------------------
  type Role = 'in-port' | 'out-port' | 'logic' | 'state' | 'instance' | 'terminal' | 'skip';
  const isIface = (p: Part) => p.kind === 'in' || p.kind === 'bin' || p.kind === 'out' || p.kind === 'num';
  const roleOf = (p: Part): Role => {
    switch (p.kind) {
      case 'text':
      case 'tunnel':
      case 'split':
        return 'skip';
      case 'in':
      case 'bin':
        return 'in-port';
      case 'out':
      case 'num':
        return 'out-port';
      case 'button':
      case 'clock':
        return topLevel ? 'in-port' : 'logic';
      case 'led':
      case 'hex':
      case 'seg7':
        return topLevel ? 'out-port' : 'skip';
      case 'kbd':
        return topLevel ? 'in-port' : 'logic';
      case 'term':
        return 'terminal';
      case 'chip':
        return 'instance';
      case 'dff':
      case 'tff':
      case 'jkff':
      case 'reg':
      case 'ram':
      case 'rom':
        return 'state';
      default:
        return 'logic';
    }
  };
  // Parts in a stable, readable order: top to bottom, left to right.
  const parts = [...circuit.parts].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));

  // --- Ports ----------------------------------------------------------------
  const ports: VerilogPort[] = [];
  const portBits = new Map<VerilogPort, number[]>();
  if (topLevel) {
    // The interface in chip order (matches truth tables), then the other devices.
    const { inputs, outputs } = chipInterface(circuit);
    const ordered = [...inputs, ...parts.filter((p) => roleOf(p) === 'in-port' && !isIface(p)), ...outputs, ...parts.filter((p) => roleOf(p) === 'out-port' && !isIface(p))];
    const counters = new Map<string, number>();
    const next = (base: string) => {
      const n = (counters.get(base) ?? 0) + 1;
      counters.set(base, n);
      return `${base}${n}`;
    };
    const add = (port: Omit<VerilogPort, 'name'>, candidates: (string | null)[], fallback: string, nets: number[]) => {
      const p = port.part!;
      const name = names.take(candidates, fallback);
      const full: VerilogPort = { ...port, name, ...(p.label && identifier(p.label) !== p.label.trim() ? { note: p.label.trim() } : {}) };
      ports.push(full);
      portBits.set(full, nets);
    };
    for (const p of ordered) {
      const cands = [identifier(p.label), meaningfulId(p.id)];
      switch (p.kind) {
        case 'in':
          add({ dir: 'input', width: 1, part: p, role: 'switch' }, cands, next('in'), pinNets(p, 'o'));
          break;
        case 'bin':
          add({ dir: 'input', width: memBits(p).d, part: p, role: 'number' }, cands, next('in'), pinNets(p, 'o'));
          break;
        case 'button':
          add({ dir: 'input', width: 1, part: p, role: 'button' }, cands, next('btn'), pinNets(p, 'o'));
          break;
        case 'clock': {
          const fallback = counters.has('clk') ? next('clk') : (counters.set('clk', 1), 'clk');
          add({ dir: 'input', width: 1, part: p, role: 'clock' }, cands, fallback, pinNets(p, 'o'));
          break;
        }
        case 'kbd': {
          const base = names.take([identifier(p.label), meaningfulId(p.id)], next('kbd'));
          add({ dir: 'input', width: 8, part: p, role: 'kbd-data' }, [`${base}_data`], `${base}_data`, pinNets(p, 'd'));
          add({ dir: 'input', width: 1, part: p, role: 'kbd-ready' }, [`${base}_ready`], `${base}_ready`, pinNets(p, 'rdy'));
          add({ dir: 'output', width: 1, part: p, role: 'kbd-ack' }, [`${base}_ack`], `${base}_ack`, pinNets(p, 'ack'));
          add({ dir: 'output', width: 1, part: p, role: 'kbd-clock' }, [`${base}_clk`], `${base}_clk`, pinNets(p, 'c'));
          break;
        }
        case 'out':
          add({ dir: 'output', width: 1, part: p, role: 'out' }, cands, next('out'), pinNets(p, 'i'));
          break;
        case 'num':
          add({ dir: 'output', width: memBits(p).d, part: p, role: 'out' }, cands, next('out'), pinNets(p, 'i'));
          break;
        case 'led':
          add({ dir: 'output', width: 1, part: p, role: 'display' }, cands, next('led'), pinNets(p, 'i'));
          break;
        case 'hex':
          add({ dir: 'output', width: 4, part: p, role: 'display' }, cands, next('hex'), [0, 1, 2, 3].flatMap((i) => pinNets(p, `d${i}`)));
          break;
        case 'seg7':
          add({ dir: 'output', width: 7, part: p, role: 'display' }, cands, next('seg'), 'abcdefg'.split('').flatMap((s) => pinNets(p, s)));
          break;
      }
    }
  } else {
    const { ports: ps, portOf } = chipPorts(circuit, names);
    for (const port of ps) {
      ports.push(port);
      portBits.set(port, pinNets(port.part!, port.dir === 'input' ? 'o' : 'i'));
    }
    info.portOf = portOf;
  }
  info.ports = ports;

  // --- Drivers and readers --------------------------------------------------
  const drivers = new Map<number, number>();
  const readers = new Map<number, number>();
  const bump = (m: Map<number, number>, n: number) => m.set(n, (m.get(n) ?? 0) + 1);
  for (const port of ports) for (const n of portBits.get(port)!) bump(port.dir === 'input' ? drivers : readers, n);
  for (const p of parts) {
    const role = roleOf(p);
    if (role === 'skip' || role === 'in-port' || role === 'out-port') continue;
    if (role === 'instance') {
      const def = p.chip ? chipById.get(p.chip) : undefined;
      if (!def || !modules.has(def.id)) continue;
    }
    for (const n of dirNets(p, 'out')) bump(drivers, n);
    for (const n of dirNets(p, 'in')) bump(readers, n);
  }
  const driven = (n: number) => (drivers.get(n) ?? 0) > 0;
  const read = (n: number) => (readers.get(n) ?? 0) > 0;
  /** Worth computing: something reads it, it is shared with another driver, or it is a port. */
  const used = (n: number) => read(n) || (drivers.get(n) ?? 0) > 1 || ports.some((p) => p.dir === 'output' && portBits.get(p)!.includes(n));

  // --- Homes ----------------------------------------------------------------
  const home = new Map<number, Home>();
  const decls: { name: string; width: number; kind: 'wire' | 'reg' }[] = [];
  // 1. Input ports, then output ports.
  for (const dir of ['input', 'output'] as const)
    for (const port of ports.filter((p) => p.dir === dir))
      portBits.get(port)!.forEach((n, i) => {
        if (!home.has(n)) home.set(n, { name: port.name, bit: port.width > 1 ? i : null, width: port.width, kind: dir });
      });
  // 2. Named tunnels, as one vector each when none of their bits has a home yet.
  for (const [label, t] of [...tunnels].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const bits = net(t.part.id, 'p', t.bits.length);
    if (bits.some((n) => home.has(n)) || !bits.some((n) => driven(n) || read(n))) continue;
    const name = names.take([identifier(label)], 'bus', true);
    decls.push({ name, width: bits.length, kind: 'wire' });
    bits.forEach((n, i) => home.set(n, { name, bit: bits.length > 1 ? i : null, width: bits.length, kind: 'wire' }));
  }
  // 3. State: the storage of a flip-flop or register is a reg named after the part.
  const stateName = new Map<string, string>();
  for (const p of parts) {
    if (roleOf(p) !== 'state' && roleOf(p) !== 'terminal' && !(p.kind === 'kbd' && !topLevel)) continue;
    const base = { dff: 'ff', tff: 'ff', jkff: 'ff', reg: 'r', ram: 'ram', rom: 'rom', term: 'term', kbd: 'kbd' }[p.kind as 'dff'] ?? 'x';
    stateName.set(p.id, names.take([identifier(p.label), meaningfulId(p.id)], base, true));
  }
  // Outputs of flip-flops and registers that drive a net alone are that reg itself.
  const nqName = new Map<string, string>();
  for (const p of parts) {
    if (p.kind !== 'dff' && p.kind !== 'tff' && p.kind !== 'jkff' && p.kind !== 'reg') continue;
    const name = stateName.get(p.id)!;
    const q = p.kind === 'reg' ? (p.bus ? pinNets(p, 'q') : Array.from({ length: memBits(p).d }, (_, i) => pinNets(p, `q${i}`)[0])) : pinNets(p, 'q');
    const width = q.length;
    q.forEach((n, i) => {
      if (!home.has(n) && drivers.get(n) === 1) home.set(n, { name, bit: width > 1 ? i : null, width, kind: 'reg' });
    });
    if (p.kind === 'reg') continue;
    const [nq] = pinNets(p, 'nq');
    if (!used(nq)) continue;
    const qn = names.take([`${name}_n`], `${name}_n`);
    nqName.set(p.id, qn);
    if (!home.has(nq) && drivers.get(nq) === 1) home.set(nq, { name: qn, bit: null, width: 1, kind: 'reg' });
  }
  // 4. Bus outputs of memories and chip instances: one vector per pin.
  const aliases: [Home, Home][] = [];
  const vectorOf = new Map<string, string>();
  let instCount = 0;
  const instName = new Map<string, string>();
  for (const p of parts) {
    if (roleOf(p) === 'instance') instName.set(p.id, names.take([identifier(p.label) && `u_${identifier(p.label)}`, meaningfulId(p.id) && `u_${p.id}`], `u${++instCount}`));
  }
  for (const p of parts) {
    const role = roleOf(p);
    if (role !== 'state' && role !== 'instance') continue;
    const prefix = role === 'instance' ? instName.get(p.id)! : stateName.get(p.id)!;
    for (const s of specOf.get(p.id)!.pins) {
      if (s.dir !== 'out') continue;
      const bits = net(p.id, s.name, pinWidth(s));
      // Skip pins nobody reads, and pins whose bits all have a name already.
      if (!bits.some(read) || bits.every((n) => home.has(n)) || (bits.length === 1 && home.has(bits[0]))) continue;
      let pinName = s.name;
      if (role === 'instance') {
        const def = chipById.get(p.chip!);
        const port = def && modules.get(def.id)?.portOf.get(s.name);
        pinName = port?.name ?? s.name;
      }
      const name = names.take([`${prefix}_${pinName}`], `${prefix}_${pinName}`);
      decls.push({ name, width: bits.length, kind: 'wire' });
      vectorOf.set(bits.join(','), name);
      // Bits named elsewhere (say the low half goes to a named tunnel) are copied in, so the vector is whole.
      bits.forEach((n, i) => {
        const h: Home = { name, bit: bits.length > 1 ? i : null, width: bits.length, kind: 'wire' };
        if (home.has(n)) aliases.push([h, home.get(n)!]);
        else home.set(n, h);
      });
    }
  }
  // 5. Outputs of gates: by label (or a hand-picked id); everything else is numbered when first used.
  const scalar = (n: number, candidates: (string | null)[] = []) => {
    if (home.has(n)) return;
    const name = names.take(candidates, 'n', candidates.every((c) => !c));
    decls.push({ name, width: 1, kind: 'wire' });
    home.set(n, { name, bit: null, width: 1, kind: 'wire' });
  };
  for (const p of parts) {
    const role = roleOf(p);
    if (role === 'skip' || role === 'in-port' || role === 'out-port') continue;
    if (role !== 'instance') for (const n of dirNets(p, 'out')) if (used(n)) scalar(n, [identifier(p.label), meaningfulId(p.id)]);
  }
  /** Home of a net; nets first mentioned here (unconnected inputs, spare chip outputs) get a numbered wire. */
  const ref = (n: number): Home => {
    if (!home.has(n)) scalar(n);
    return home.get(n)!;
  };
  /** Expression reading these nets: a whole vector by name where one matches exactly. */
  const rv = (nets: number[]) => (nets.length > 1 && vectorOf.get(nets.join(','))) || concat(nets.map(ref));
  /** Assignment target for these nets: always their homes. */
  const lv = (nets: number[]) => concat(nets.map(ref));
  /** An optional input pin: its default when nothing drives it. */
  const opt = (nets: number[], dflt: string) => (nets.every((n) => !driven(n)) ? dflt : rv(nets));

  // --- Is it asynchronous? -----------------------------------------------------
  const logicKinds = new Set(['buf', 'not', 'and', 'nand', 'or', 'nor', 'xor', 'xnor', 'tri', 'mux']);
  const gates = parts.filter((p) => logicKinds.has(p.kind));
  // Feedback loops through gates (latches, oscillators).
  let hasLoops = false;
  {
    const succ = new Map<number, number[]>();
    for (const g of gates) for (const i of dirNets(g, 'in')) for (const o of dirNets(g, 'out')) succ.set(i, [...(succ.get(i) ?? []), o]);
    const scc = stronglyConnected(netIds.size, (n) => succ.get(n) ?? []);
    hasLoops = gates.some((g) => {
      const outs = dirNets(g, 'out');
      return dirNets(g, 'in').some((i) => outs.some((o) => scc[i] === scc[o]));
    });
  }
  // Clock and clear pins, here and (through their ports) inside chips.
  const clockNets = new Set<number>();
  const edgePins: Partial<Record<string, string[]>> = { dff: ['c', 'clr'], tff: ['c', 'clr'], jkff: ['c', 'clr'], reg: ['c', 'clr'], ram: ['c'], term: ['c', 'clr'] };
  const gateDriven = new Set<number>(gates.flatMap((g) => dirNets(g, 'out')));
  for (const p of parts) {
    for (const pin of edgePins[p.kind] ?? []) for (const x of pinNets(p, pin)) clockNets.add(x);
    if (p.kind !== 'chip') continue;
    const mod = p.chip ? modules.get(p.chip) : undefined;
    if (!mod) continue;
    for (const id of mod.clockPorts) for (const x of net(p.id, id, mod.portOf.get(id)?.width ?? 1)) clockNets.add(x);
    for (const x of dirNets(p, 'out')) gateDriven.add(x);
  }
  const async = [...clockNets].some((x) => gateDriven.has(x));
  if (!topLevel) info.clockPorts = new Set(ports.filter((p) => p.dir === 'input' && portBits.get(p)!.some((x) => clockNets.has(x))).map((p) => p.part!.id));
  let delay = '';

  // --- Body -----------------------------------------------------------------
  const body: string[] = [];
  const line = (s = '') => body.push(s ? `  ${s}` : '');
  /** Regs and memories are declared at the top of the module, before anything reads them. */
  const regLines: string[] = [];
  const declare = (s: string) => regLines.push(`  ${s}`);
  /** Drive nets from an expression, skipping outputs nobody reads. */
  const drive = (nets: number[], expr: string, mask = nets.map(() => true)) => {
    const wanted = nets.map((n, i) => mask[i] && used(n));
    if (!wanted.some(Boolean)) return;
    for (const n of nets) if (home.get(n)?.kind === 'input') warn(`${where}有元件的输出接在了输入引脚上`);
    if (wanted.every(Boolean)) {
      line(`assign ${delay}${lv(nets)} = ${expr};`);
      return;
    }
    // Only some bits are used: select them from a name (a reg, a memory word) or a temporary.
    let src = expr;
    if (!/^[A-Za-z_]\w*(\[[^\]]*\])?$/.test(expr)) {
      src = names.take([], 't', true);
      line(`wire ${range(nets.length)}${src} = ${expr};`);
    }
    nets.forEach((n, i) => wanted[i] && line(`assign ${homeText(ref(n))} = ${src}[${i}];`));
  };
  const gateOps: Record<string, [string, boolean]> = { and: ['&', false], nand: ['&', true], or: ['|', false], nor: ['|', true], xor: ['^', false], xnor: ['^', true] };
  let hasTerminal = false;
  for (const p of parts) {
    const role = roleOf(p);
    if (role === 'skip' || role === 'in-port' || role === 'out-port') continue;
    const n = (pin: string) => pinNets(p, pin);
    delay = delayMode && logicKinds.has(p.kind) ? '`DELAY ' : '';
    const busOrBits = (pin: string, count: number) => (p.bus ? n(pin) : Array.from({ length: count }, (_, i) => n(`${pin}${i}`)[0]));
    switch (p.kind) {
      case 'const':
        drive(n('o'), p.value === 1 ? "1'b1" : "1'b0");
        break;
      case 'button':
      case 'clock':
        warn(`${where}的${p.kind === 'clock' ? '时钟' : '按钮'}不能放进 Verilog 模块，按 0 处理（把它放到顶层电路）`);
        drive(n('o'), "1'b0");
        break;
      case 'kbd':
        warn(`${where}的键盘不能放进 Verilog 模块，按“没有按键”处理（把它放到顶层电路）`);
        drive(n('d'), "8'h00");
        drive(n('rdy'), "1'b0");
        break;
      case 'buf':
        drive(n('o'), rv(n('i0')));
        break;
      case 'not':
        drive(n('o'), `~${rv(n('i0'))}`);
        break;
      case 'and':
      case 'nand':
      case 'or':
      case 'nor':
      case 'xor':
      case 'xnor': {
        const [op, inv] = gateOps[p.kind];
        const ins = Array.from({ length: clampInputs(p.n) }, (_, i) => rv(n(`i${i}`)));
        const e = ins.join(` ${op} `);
        drive(n('o'), inv ? `~(${e})` : e);
        break;
      }
      case 'tri':
        drive(n('o'), `${rv(n('en'))} ? ${rv(n('i'))} : 1'bz`);
        break;
      case 'mux':
        drive(n('o'), `${rv(n('s'))} ? ${rv(n('b'))} : ${rv(n('a'))}`);
        break;
      case 'dff':
      case 'tff':
      case 'jkff': {
        const q = stateName.get(p.id)!;
        const clr = opt(n('clr'), '');
        const next =
          p.kind === 'dff'
            ? `${q} <= ${rv(n('d'))};`
            : p.kind === 'tff'
              ? `${q} <= ${q} ^ ${rv(n('t'))};`
              : `case ({${rv(n('j'))}, ${rv(n('k'))}}) 2'b01: ${q} <= 1'b0; 2'b10: ${q} <= 1'b1; 2'b11: ${q} <= ~${q}; default: ; endcase`;
        line(`// ${p.kind === 'dff' ? 'D' : p.kind === 'tff' ? 'T' : 'JK'} 触发器${named(p)}`);
        declare(`reg ${q} = 1'b0;`);
        if (clr) line(`always @(posedge ${rv(n('c'))} or posedge ${clr}) if (${clr}) ${q} <= 1'b0; else ${next}`);
        else line(`always @(posedge ${rv(n('c'))}) ${next}`);
        const qNets = n('q');
        drive(qNets, q, qNets.map((x) => home.get(x)?.name !== q));
        const nqNets = n('nq');
        if (nqNets.some(used)) {
          // Q̄ as a reg that starts at 1: a wire "~q" would go x → 1 at power-on, which
          // Verilog counts as a rising edge (in 门道 it is not one).
          const qn = nqName.get(p.id)!;
          declare(`reg ${qn} = 1'b1;`);
          line(`always @* ${qn} = ~${q};`);
          drive(nqNets, qn, nqNets.map((x) => home.get(x)?.name !== qn));
        }
        break;
      }
      case 'reg': {
        const { d } = memBits(p);
        const r = stateName.get(p.id)!;
        const clr = opt(n('clr'), '');
        const en = opt(n('en'), '');
        const din = rv(busOrBits('d', d));
        const load = en ? `if (${en}) ${r} <= ${din};` : `${r} <= ${din};`;
        line(`// ${d} 位寄存器${named(p)}`);
        declare(`reg ${range(d)}${r} = ${literal(d, 0)};`);
        if (clr) line(`always @(posedge ${rv(n('c'))} or posedge ${clr}) if (${clr}) ${r} <= ${literal(d, 0)}; else ${load}`);
        else line(`always @(posedge ${rv(n('c'))}) ${load}`);
        const q = busOrBits('q', d);
        drive(q, r, q.map((x) => home.get(x)?.name !== r));
        break;
      }
      case 'rom': {
        const { a, d } = memBits(p);
        const m = stateName.get(p.id)!;
        const words = 1 << a;
        line(`// ROM${named(p)}：${words} × ${d} 位`);
        declare(`reg ${range(d)}${m} [0:${words - 1}];`);
        line('initial begin');
        const data = Array.from({ length: words }, (_, i) => (p.data?.[i] ?? 0) & ((1 << d) - 1));
        for (let i = 0; i < words; i += 4)
          line(`  ${data
            .slice(i, i + 4)
            .map((v, k) => `${m}[${i + k}] = ${literal(d, v)};`)
            .join(' ')}`);
        line('end');
        drive(busOrBits('d', d), `${m}[${rv(busOrBits('a', a))}]`);
        break;
      }
      case 'ram': {
        const { a, d } = memBits(p);
        const m = stateName.get(p.id)!;
        const words = 1 << a;
        const addr = rv(busOrBits('a', a));
        line(`// RAM${named(p)}：${words} × ${d} 位，时钟上升沿写入，读出不受时钟控制`);
        declare(`reg ${range(d)}${m} [0:${words - 1}];`);
        const it = names.take([`${m}_i`], 'i');
        declare(`integer ${it};`);
        line(`initial for (${it} = 0; ${it} < ${words}; ${it} = ${it} + 1) ${m}[${it}] = ${literal(d, 0)};`);
        const we = opt(n('we'), '');
        if (we) line(`always @(posedge ${rv(n('c'))}) if (${we}) ${m}[${addr}] <= ${rv(busOrBits('i', d))};`);
        drive(busOrBits('o', d), `${m}[${addr}]`);
        break;
      }
      case 'term': {
        hasTerminal = true;
        const we = opt(n('we'), '');
        line(`// 终端${named(p)}：仿真时把写入的字符打印出来`);
        line('// synthesis translate_off');
        if (we) line(`always @(posedge ${rv(n('c'))}) if (${we} === 1'b1) $write("%c", ${rv(n('d'))});`);
        line('// synthesis translate_on');
        break;
      }
      case 'chip': {
        const def = p.chip ? chipById.get(p.chip) : undefined;
        const mod = def && modules.get(def.id);
        if (!def || !mod) break;
        const conns = mod.ports.map((port) => {
          const nets = net(p.id, port.part!.id, port.width);
          if (port.dir === 'input') return `.${port.name}(${rv(nets)})`;
          return `.${port.name}(${nets.some((x) => used(x)) ? lv(nets) : ''})`;
        });
        line(`${mod.name} ${instName.get(p.id)} (${conns.join(', ')});`);
        break;
      }
    }
  }
  if (aliases.length) line(`assign ${concat(aliases.map(([a]) => a))} = ${concat(aliases.map(([, b]) => b))};`);
  // Output ports that are another net's alias (for example wired straight to an input).
  for (const port of ports) {
    if (port.dir !== 'output') continue;
    const bits = portBits.get(port)!;
    const aliased = bits.map((n, i) => {
      const h = ref(n);
      return h.name !== port.name || h.bit !== (port.width > 1 ? i : null);
    });
    if (!aliased.some(Boolean)) continue;
    if (aliased.every(Boolean)) line(`assign ${port.name} = ${rv(bits)};`);
    else bits.forEach((n, i) => aliased[i] && line(`assign ${port.name}[${i}] = ${homeText(ref(n))};`));
  }
  if (topLevel) {
    const ins = ports.filter((p) => p.dir === 'input');
    const doubled = new Set<number>();
    for (const p of ins) for (const n of portBits.get(p)!) if (ref(n).name !== p.name) doubled.add(n);
    if (doubled.size) warn('有两个输入接在了同一根线上，只导出了其中一个');
  }

  // --- Assemble ---------------------------------------------------------------
  const pad = Math.max(0, ...ports.map((p) => range(p.width).length));
  const nameW = Math.max(0, ...ports.map((p) => p.name.length));
  const portLines = ports.map((p, i) => {
    const comma = i < ports.length - 1 ? ',' : ' ';
    const decl = `${p.dir === 'input' ? 'input ' : 'output'} wire ${range(p.width).padEnd(pad)}${p.name}${comma}`;
    return p.note ? `${decl.padEnd(13 + pad + nameW + 2)} // ${p.note}` : decl;
  });
  const out: string[] = [];
  out.push(`// ${topLevel ? '顶层电路' : '芯片'}“${circuit.name || info.name}”`);
  out.push(ports.length ? `module ${info.name} (\n${portLines.map((l) => `  ${l.trimEnd()}`).join('\n')}\n);` : `module ${info.name};`);
  const wires = decls.filter((d) => d.kind === 'wire');
  const scalars = wires.filter((d) => d.width === 1).map((d) => d.name);
  const vectors = wires.filter((d) => d.width > 1);
  for (const v of vectors) out.push(`  wire ${range(v.width)}${v.name};`);
  for (let i = 0; i < scalars.length; i += 10) out.push(`  wire ${scalars.slice(i, i + 10).join(', ')};`);
  out.push(...regLines);
  if ((wires.length || regLines.length) && body.length) out.push('');
  out.push(...body);
  out.push('endmodule');
  out.push('');
  return { text: out.join('\n'), hasTerminal, hasLoops, async };
}

/** Strongly connected components (Kosaraju, iterative): component number per node. */
function stronglyConnected(count: number, succ: (n: number) => number[]): number[] {
  const order: number[] = [];
  const seen = new Uint8Array(count);
  for (let s = 0; s < count; s++) {
    if (seen[s]) continue;
    const stack: [number, number][] = [[s, 0]];
    seen[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = succ(top[0]);
      if (top[1] < next.length) {
        const m = next[top[1]++];
        if (!seen[m]) {
          seen[m] = 1;
          stack.push([m, 0]);
        }
      } else {
        order.push(top[0]);
        stack.pop();
      }
    }
  }
  const pred = new Map<number, number[]>();
  for (let n = 0; n < count; n++) for (const m of succ(n)) pred.set(m, [...(pred.get(m) ?? []), n]);
  const comp = new Array<number>(count).fill(-1);
  let c = 0;
  for (let k = order.length - 1; k >= 0; k--) {
    const s = order[k];
    if (comp[s] >= 0) continue;
    const stack = [s];
    comp[s] = c;
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of pred.get(n) ?? []) if (comp[m] < 0) {
        comp[m] = c;
        stack.push(m);
      }
    }
    c++;
  }
  return comp;
}

// ---------------------------------------------------------------------------
// Testbench

const MAX_EXHAUSTIVE_BITS = 12;

function vString(s: string): string {
  return `"${[...s]
    .map((ch) => (ch === '\n' ? '\\n' : ch === '\t' ? '\\t' : ch === '"' ? '\\"' : ch === '\\' ? '\\\\' : ch))
    .join('')}"`;
}

function testbench(top: string, ports: VerilogPort[], opts: VerilogOptions, hasTerminal: boolean): { text: string; exhaustive: boolean } {
  const L: string[] = [];
  const tb = `${top}_tb`;
  const ins = ports.filter((p) => p.dir === 'input');
  const outs = ports.filter((p) => p.dir === 'output');
  const clocks = ins.filter((p) => p.role === 'clock');
  const kbd = ports.filter((p) => p.role.startsWith('kbd'));
  const data = ins.filter((p) => p.role === 'switch' || p.role === 'number');
  const shown = outs.filter((p) => p.role === 'out' || p.role === 'display');
  const inBits = data.reduce((s, p) => s + p.width, 0);
  const exhaustive = clocks.length === 0 && kbd.length === 0 && inBits > 0 && inBits <= MAX_EXHAUSTIVE_BITS;
  const ticks = Math.max(1, Math.round(opts.ticks ?? 1000));

  L.push('`timescale 1ns / 1ps');
  L.push(`// ${top} 的测试平台。用 Icarus Verilog 运行：`);
  L.push(`//   iverilog -o sim ${top}.v ${tb}.v && vvp sim`);
  L.push(`// 一个“门道” tick = 1ns。波形写到 ${top}.vcd，可以用 GTKWave 打开。`);
  L.push(`module ${tb};`);
  for (const p of ins) {
    if (p.role === 'kbd-data' || p.role === 'kbd-ready') {
      L.push(`  wire ${range(p.width)}${p.name};`);
      continue;
    }
    const init = p.role === 'switch' ? (p.part?.value === 1 ? 1 : 0) : p.role === 'number' ? (p.part?.num ?? 0) & ((1 << p.width) - 1) : 0;
    L.push(`  reg ${range(p.width)}${p.name} = ${literal(p.width, init)};${p.note ? ` // ${p.note}` : ''}`);
  }
  for (const p of outs) L.push(`  wire ${range(p.width)}${p.name};${p.note ? ` // ${p.note}` : ''}`);
  L.push('');
  L.push(`  ${top} dut (${ports.map((p) => `.${p.name}(${p.name})`).join(', ')});`);
  L.push('');
  for (const c of clocks) {
    const period = Math.max(1, Math.round(c.part?.period ?? 1));
    L.push(`  always #${period} ${c.name} = ~${c.name}; // 每 ${period} tick 翻转一次`);
  }
  if (kbd.length) {
    const keys = [...(opts.keys ?? '')].filter((ch) => ch === '\n' || (ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) < 127)).join('');
    const n = Math.max(1, keys.length);
    const data = kbd.find((p) => p.role === 'kbd-data')!.name;
    const ready = kbd.find((p) => p.role === 'kbd-ready')!.name;
    const ack = kbd.find((p) => p.role === 'kbd-ack')!.name;
    const clk = kbd.find((p) => p.role === 'kbd-clock')!.name;
    L.push('');
    L.push('  // 键盘：依次“按下” KEYS 里的字符；ACK 为 1 时，在键盘时钟的上升沿取走一个');
    L.push(`  localparam [8*${n}-1:0] KEYS = ${keys ? vString(keys) : "8'h00"};`);
    L.push(`  localparam NKEYS = ${keys.length};`);
    L.push('  integer tb_key = 0;');
    L.push(`  assign ${ready} = tb_key < NKEYS;`);
    L.push(`  assign ${data} = ${ready} ? KEYS[8*(${n}-1-tb_key) +: 8] : 8'h00;`);
    L.push(`  always @(posedge ${clk}) if (${ack} === 1'b1 && ${ready}) tb_key <= tb_key + 1;`);
  }
  L.push('');
  L.push('  initial begin');
  L.push(`    $dumpfile("${top}.vcd");`);
  L.push(`    $dumpvars(0, ${tb});`);
  L.push('  end');
  L.push('');
  const fmt = () => '%b';
  if (exhaustive) {
    const head = `${data.map((p) => p.name).join(' ')} | ${shown.map((p) => p.name).join(' ')}`;
    L.push('  // 组合电路：把所有输入组合走一遍，打印真值表（第一个输入是最高位）');
    L.push('  integer tb_i;');
    L.push('  initial begin');
    L.push(`    $display(${vString(head)});`);
    L.push(`    for (tb_i = 0; tb_i < ${1 << inBits}; tb_i = tb_i + 1) begin`);
    // concat() takes bits least significant first; the first input is the most significant.
    const lsbFirst = data
      .flatMap((p) => Array.from({ length: p.width }, (_, i) => ({ name: p.name, bit: p.width > 1 ? p.width - 1 - i : null, width: p.width, kind: 'input' as const })))
      .reverse();
    L.push(`      ${concat(lsbFirst)} = tb_i;`);
    L.push(`      #1 $display("${data.map(fmt).join(' ')} | ${shown.map(fmt).join(' ')}", ${[...data, ...shown].map((p) => p.name).join(', ')});`);
    L.push('    end');
    L.push('    $finish;');
    L.push('  end');
  } else {
    const stop = opts.stopOn ? outs.find((p) => p.part?.id === opts.stopOn && p.width === 1) : undefined;
    if (shown.length && !hasTerminal) {
      L.push('  // 输出一变就打印一行');
      L.push(`  initial $monitor("%0d: ${shown.map((p) => `${p.name}=%${p.width > 4 ? 'd' : 'b'}`).join(' ')}", $time, ${shown.map((p) => p.name).join(', ')});`);
    }
    if (stop) {
      L.push(`  // ${stop.name} 变为 1 就停（半个 tick 后还是 1 才算，信号变化途中的毛刺不算）`);
      L.push('  integer tb_t;');
      L.push(`  always @(posedge ${stop.name}) begin`);
      L.push('    tb_t = $time;');
      L.push('    #0.5;');
      L.push(`    if (${stop.name} === 1'b1) begin`);
      if (hasTerminal) L.push(`      $display("");`);
      L.push(`      $display("${stop.name} = 1，在第 %0d tick 停止", tb_t);`);
      L.push('      $finish;');
      L.push('    end');
      L.push('  end');
    }
    L.push('  initial begin');
    L.push(`    #${ticks};`);
    if (hasTerminal) L.push(`    $display("");`);
    if (shown.length) L.push(`    $display("${ticks} tick 后：${shown.map((p) => `${p.name}=%${p.width > 4 ? 'd' : 'b'}`).join(' ')}", ${shown.map((p) => p.name).join(', ')});`);
    L.push('    $finish;');
    L.push('  end');
  }
  L.push('endmodule');
  L.push('');
  return { text: L.join('\n'), exhaustive };
}
