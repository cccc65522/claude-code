// 门道-8: an 8-bit accumulator processor built entirely from the simulator's own parts,
// with an assembler and a reference model in software to check the circuit against.
//
// Instruction word: 4-bit opcode (ROM "opRom") + 8-bit operand (ROM "argRom"), both
// addressed by the 6-bit program counter, so a program has up to 64 instructions.
// Data memory: 16 bytes of RAM, addressed by the low 4 bits of the operand.
import { CircuitBuilder, emptyProject } from './builder.ts';
import { parseEquations, synthesize, tableToEquations, type Cell } from './expr.ts';
import { partSpec, placedPins } from './parts.ts';
import type { Simulator } from './sim.ts';
import type { Circuit, Part, PinRef, Project, Rot } from './types.ts';

// ---------------------------------------------------------------------------
// Instruction set

export interface OpInfo {
  code: number;
  /** What the operand is: none, an 8-bit number, a RAM address (0–15) or a program address (0–63). */
  operand: 'none' | 'imm' | 'mem' | 'addr';
  desc: string;
}

export const OPS: Record<string, OpInfo> = {
  NOP: { code: 0, operand: 'none', desc: '什么也不做' },
  LDI: { code: 1, operand: 'imm', desc: 'A ← k' },
  ADDI: { code: 2, operand: 'imm', desc: 'A ← A + k' },
  SUBI: { code: 3, operand: 'imm', desc: 'A ← A − k' },
  LD: { code: 4, operand: 'mem', desc: 'A ← 内存[m]（m = 15 即 KEY 时读键盘：取走下一个按键，没有按键读到 0）' },
  ADD: { code: 5, operand: 'mem', desc: 'A ← A + 内存[m]' },
  SUB: { code: 6, operand: 'mem', desc: 'A ← A − 内存[m]' },
  ST: { code: 7, operand: 'mem', desc: '内存[m] ← A' },
  OUT: { code: 8, operand: 'none', desc: '把 A 送到输出' },
  JMP: { code: 9, operand: 'addr', desc: '跳到 t' },
  JZ: { code: 10, operand: 'addr', desc: 'A = 0 时跳到 t' },
  JNZ: { code: 11, operand: 'addr', desc: 'A ≠ 0 时跳到 t' },
  JC: { code: 12, operand: 'addr', desc: '有进位时跳到 t（减法后表示“够减”，即 A ≥ k）' },
  JNC: { code: 13, operand: 'addr', desc: '没有进位时跳到 t（减法后表示 A < k）' },
  PUT: { code: 14, operand: 'none', desc: '把 A 当作字符写到终端' },
  HLT: { code: 15, operand: 'none', desc: '停机' }
};

export const PROGRAM_SIZE = 64;
/** Reading this RAM address reads (and consumes) the next key from the keyboard. */
export const KEY_ADDRESS = 15;
export const RAM_SIZE = 16;

export interface Program {
  op: number[];
  arg: number[];
  /** Source line of each instruction (1-based), for listings. */
  lines: number[];
  labels: Record<string, number>;
}

export class AsmError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

/**
 * Assemble source text. One instruction per line, with optional `label:` in front and
 * comments after `;` or `#`. Numbers are decimal, 0x hex or 0b binary; operands of jumps
 * may be labels, and any operand may be a label or `name = value` constant.
 */
export function assemble(src: string): Program {
  const lines = src.split('\n');
  const labels: Record<string, number> = {};
  // Address 15 is the keyboard (memory-mapped input).
  const consts: Record<string, number> = { KEY: KEY_ADDRESS };
  const pending: { line: number; mnemonic: string; operand: string | null }[] = [];
  const parseNumber = (t: string): number | null => {
    const ch = t.match(/^'(\\n|\\\\|\\'|[\x20-\x7e])'$/);
    if (ch) return ch[1] === '\\n' ? 10 : ch[1].length === 2 ? ch[1].charCodeAt(1) : ch[1].charCodeAt(0);
    if (/^-?\d+$/.test(t)) return parseInt(t, 10);
    if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
    if (/^0b[01]+$/i.test(t)) return parseInt(t.slice(2), 2);
    return null;
  };
  lines.forEach((raw, i) => {
    const line = i + 1;
    // Strip a comment, but not a ';' or '#' inside a quoted string or character.
    let text = raw.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|[;#].*$/g, (_m, quoted) => quoted ?? '').trim();
    if (!text) return;
    const constant = text.match(/^([A-Za-z_一-鿿][\w一-鿿]*)\s*=\s*(\S+)$/);
    if (constant) {
      const v = parseNumber(constant[2]);
      if (v === null) throw new AsmError(`“${constant[2]}”不是数字`, line);
      consts[constant[1]] = v;
      return;
    }
    const label = text.match(/^([A-Za-z_一-鿿][\w一-鿿]*)\s*:/);
    if (label) {
      if (label[1] in labels) throw new AsmError(`标签“${label[1]}”重复定义`, line);
      labels[label[1]] = pending.length;
      text = text.slice(label[0].length).trim();
      if (!text) return;
    }
    // PRINT "text" expands to LDI c / PUT for every character.
    const print = text.match(/^PRINT\s+"((?:[^"\\]|\\.)*)"$/i);
    if (print) {
      const chars = print[1].replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
      for (const c of chars) {
        const code = c.charCodeAt(0);
        if (code !== 10 && (code < 32 || code > 126)) throw new AsmError(`终端只能显示英文字符，不能打印“${c}”`, line);
        pending.push({ line, mnemonic: 'LDI', operand: String(code) });
        pending.push({ line, mnemonic: 'PUT', operand: null });
      }
      return;
    }
    if (/^PRINT\b/i.test(text)) throw new AsmError('PRINT 后面要跟一个用双引号括起来的字符串', line);
    const parts = text.match(/^(\S+)(?:\s+(.+?))?$/)!;
    const operand = parts[2]?.trim() ?? null;
    if (operand !== null && /\s/.test(operand) && !/^'.'$/.test(operand)) throw new AsmError('一行只能写一条指令', line);
    pending.push({ line, mnemonic: parts[1].toUpperCase(), operand });
  });
  if (pending.length > PROGRAM_SIZE) throw new AsmError(`程序有 ${pending.length} 条指令，最多 ${PROGRAM_SIZE} 条`, pending[PROGRAM_SIZE].line);
  const op: number[] = [];
  const arg: number[] = [];
  for (const p of pending) {
    const info = OPS[p.mnemonic];
    if (!info) throw new AsmError(`不认识的指令“${p.mnemonic}”（可用：${Object.keys(OPS).join(' ')}）`, p.line);
    let value = 0;
    if (info.operand === 'none') {
      if (p.operand !== null) throw new AsmError(`${p.mnemonic} 不带操作数`, p.line);
    } else {
      if (p.operand === null) throw new AsmError(`${p.mnemonic} 需要一个操作数`, p.line);
      const v = parseNumber(p.operand) ?? labels[p.operand] ?? consts[p.operand];
      if (v === undefined) throw new AsmError(`不认识“${p.operand}”：不是数字，也不是标签或常量`, p.line);
      const limit = info.operand === 'imm' ? [-128, 255] : info.operand === 'mem' ? [0, RAM_SIZE - 1] : [0, PROGRAM_SIZE - 1];
      if (v < limit[0] || v > limit[1])
        throw new AsmError(`${p.mnemonic} 的操作数要在 ${limit[0]}–${limit[1]} 之间（${info.operand === 'mem' ? '内存地址' : info.operand === 'addr' ? '程序地址' : '8 位数'}）`, p.line);
      value = v & 0xff;
    }
    op.push(info.code);
    arg.push(value);
  }
  return { op, arg, lines: pending.map((p) => p.line), labels };
}

export function disassemble(op: number, arg: number): string {
  const name = Object.keys(OPS).find((k) => OPS[k].code === op) ?? 'NOP';
  return OPS[name].operand === 'none' ? name : `${name} ${arg}`;
}

// ---------------------------------------------------------------------------
// Reference model

export interface RunResult {
  outputs: number[];
  /** What was printed on the terminal. */
  text: string;
  halted: boolean;
  steps: number;
  a: number;
  pc: number;
  ram: number[];
}

/** Run a program instruction by instruction, exactly as the circuit should. */
export function emulate(op: readonly number[], arg: readonly number[], maxSteps = 2000, input = ''): RunResult {
  const keys = [...input].map((c) => (c === '\n' ? 10 : c.charCodeAt(0)));
  // Memory reads: address 15 takes the next key instead.
  const read = (k: number) => ((k & 15) === KEY_ADDRESS ? (keys.shift() ?? 0) : ram[k & 15]);
  let pc = 0;
  let a = 0;
  let carry = 0;
  const ram = new Array(RAM_SIZE).fill(0);
  const outputs: number[] = [];
  let text = '';
  let steps = 0;
  // Addition and subtraction set the carry flag; subtraction is A + ~B + 1, so carry = "no borrow" = A ≥ B.
  const add = (b: number) => {
    const s = a + b;
    carry = s > 0xff ? 1 : 0;
    a = s & 0xff;
  };
  const sub = (b: number) => {
    carry = a >= b ? 1 : 0;
    a = (a - b) & 0xff;
  };
  const done = (halted: boolean) => ({ outputs, text, halted, steps, a, pc, ram });
  for (; steps < maxSteps; steps++) {
    const o = op[pc] ?? 0;
    const k = arg[pc] ?? 0;
    let next = (pc + 1) % PROGRAM_SIZE;
    switch (o) {
      case 1: a = k; break;
      case 2: add(k); break;
      case 3: sub(k); break;
      case 4: a = read(k); break;
      case 5: add(read(k)); break;
      case 6: sub(read(k)); break;
      case 7: ram[k & 15] = a; break;
      case 8: outputs.push(a); break;
      case 9: next = k & 63; break;
      case 10: if (a === 0) next = k & 63; break;
      case 11: if (a !== 0) next = k & 63; break;
      case 12: if (carry) next = k & 63; break;
      case 13: if (!carry) next = k & 63; break;
      case 14:
        if (a === 12) text = '';
        else if (a === 8) text = text.slice(0, -1);
        else text += a === 10 || (a >= 32 && a < 127) ? String.fromCharCode(a) : '?';
        break;
      case 15: return done(true);
    }
    pc = next;
  }
  return done(false);
}

/** `interactive` programs wait for keys and never halt on their own. */
export const SAMPLE_PROGRAMS: { id: string; title: string; src: string; interactive?: boolean }[] = [
  {
    id: 'fibtext',
    title: '在终端上打印斐波那契数列',
    src: `; 算出斐波那契数列，并把每个数转成十进制打印到终端上：
; 0 1 1 2 3 5 8 13 21 34 55 89 144 233
; 没有除法：用“够减就减”数出百位和十位，用进位标志判断够不够减。
a = 0
b = 1
x = 2          ; 正在转换的数
h = 3          ; 百位
t = 4          ; 十位
u = 5          ; 临时
        LDI 0
        ST a
        LDI 1
        ST b
loop:   LD a
        ST x
        LDI 0
        ST h
hund:   LD x
        SUBI 100
        JNC tens0       ; 不够减：百位数完了
        ST x
        LD h
        ADDI 1
        ST h
        JMP hund
tens0:  LDI 0
        ST t
ten:    LD x
        SUBI 10
        JNC show        ; 不够减：十位数完了
        ST x
        LD t
        ADDI 1
        ST t
        JMP ten
show:   LD h
        JZ skiph
        ADDI '0'
        PUT             ; 百位（不是 0 才打）
skiph:  LD h
        ADD t
        JZ skipt
        LD t
        ADDI '0'
        PUT             ; 十位（前面有数字才打）
skipt:  LD x
        ADDI '0'
        PUT             ; 个位
        LDI ' '
        PUT
        LD a
        SUBI 233
        JZ done
        LD a
        ADD b
        ST u
        LD b
        ST a
        LD u
        ST b
        JMP loop
done:   HLT`
  },
  {
    id: 'adder',
    title: '键盘计算器',
    interactive: true,
    src: `; 在键盘上打两个数字（0–9），终端上显示它们的和，例如 3+4=7
; 读地址 KEY（15）就是读键盘：没有按键时读到 0
a = 0
b = 1
s = 2
k1:     LD KEY
        JZ k1           ; 等第一个按键
        PUT
        SUBI '0'
        ST a
        LDI '+'
        PUT
k2:     LD KEY
        JZ k2           ; 等第二个按键
        PUT
        SUBI '0'
        ST b
        LDI '='
        PUT
        LD a
        ADD b
        ST s
        SUBI 10
        JNC ones        ; 和小于 10
        ST s            ; 减掉 10，先打一个 1
        LDI '1'
        PUT
ones:   LD s
        ADDI '0'
        PUT
        LDI '\\n'
        PUT
        JMP k1`
  },
  {
    id: 'echo',
    title: '键盘回显',
    interactive: true,
    src: `; 把键盘上打的字原样显示到终端上
loop:   LD KEY
        JZ loop         ; 没有按键就再读
        PUT
        JMP loop`
  },
  {
    id: 'hello',
    title: 'Hello, world',
    src: `; PRINT 会展开成一串 LDI 字符 / PUT
        PRINT "HELLO, WORLD!\\n"
        PRINT "MENDAO-8 :)"
        HLT`
  },
  {
    id: 'fib',
    title: '斐波那契数列',
    src: `; 斐波那契数列：0 1 1 2 3 5 8 … 233，然后停机
a = 0          ; 内存地址 0 存 a
b = 1          ; 内存地址 1 存 b
t = 2          ; 内存地址 2 存临时值
        LDI 0
        ST a
        LDI 1
        ST b
loop:   LD a
        OUT             ; 输出 a
        SUBI 233
        JZ done         ; a 到 233 就停
        LD a
        ADD b
        ST t            ; t = a + b
        LD b
        ST a            ; a = b
        LD t
        ST b            ; b = t
        JMP loop
done:   HLT`
  },
  {
    id: 'countdown',
    title: '倒计时',
    src: `; 从 10 数到 0
        LDI 10
loop:   OUT
        SUBI 1
        JNZ loop
        OUT
        HLT`
  },
  {
    id: 'multiply',
    title: '乘法 6 × 7',
    src: `; 没有乘法指令：把 6 连加 7 次
p = 0          ; 积
n = 1          ; 还要加几次
        LDI 0
        ST p
        LDI 7
        ST n
loop:   LD p
        ADDI 6
        ST p
        LD n
        SUBI 1
        ST n
        JNZ loop
        LD p
        OUT             ; 42
        HLT`
  },
  {
    id: 'sum',
    title: '1 加到 10',
    src: `; 1 + 2 + … + 10，每加一次输出一次部分和
s = 0
i = 1
        LDI 0
        ST s
        LDI 10
        ST i
loop:   LD s
        ADD i
        ST s
        OUT
        LD i
        SUBI 1
        ST i
        JNZ loop
        HLT`
  }
];

// ---------------------------------------------------------------------------
// The circuit

const bits = (name: string, w: number) => Array.from({ length: w }, (_, i) => `${name}${i}`);

/**
 * Build a chip from equations over single bits, then give it bus pins: each bus input
 * is a number input feeding a splitter, each bus output a splitter feeding a number display.
 */
function busChip(
  id: string,
  name: string,
  src: string,
  inputs: { name: string; width: number }[],
  outputs: { name: string; width: number }[]
): Circuit {
  const order = inputs.flatMap((i) => (i.width === 1 ? [i.name] : bits(i.name, i.width)));
  const { circuit } = synthesize(parseEquations(src), { inputOrder: order, maxFanIn: 4, circuitId: id, circuitName: name, idPrefix: `${id}_` });
  const parts = circuit.parts;
  const wires = circuit.wires;
  const byLabel = (kind: 'in' | 'out', label: string) => parts.find((p) => p.kind === kind && p.label === label);
  const retarget = (from: string, to: PinRef) => {
    for (const w of wires) {
      if (w.a.part === from) w.a = to;
      if (w.b.part === from) w.b = to;
    }
  };
  const remove = new Set<string>();
  for (const i of inputs) {
    if (i.width === 1) continue;
    const first = byLabel('in', `${i.name}0`)!;
    const split = `${i.name}_split`;
    parts.push({ id: i.name, kind: 'bin', x: first.x - 12, y: first.y, rot: 0, label: i.name, dbits: i.width });
    parts.push({ id: split, kind: 'split', x: first.x - 6, y: first.y, rot: 0, dbits: i.width });
    wires.push({ id: `${split}_w`, a: { part: i.name, pin: 'o' }, b: { part: split, pin: 'bus' } });
    bits(i.name, i.width).forEach((b, k) => {
      const p = byLabel('in', b)!;
      retarget(p.id, { part: split, pin: `b${k}` });
      remove.add(p.id);
    });
  }
  for (const o of outputs) {
    if (o.width === 1) continue;
    const first = byLabel('out', `${o.name}0`)!;
    const merge = `${o.name}_merge`;
    parts.push({ id: merge, kind: 'split', x: first.x, y: first.y, rot: 2, dbits: o.width });
    parts.push({ id: o.name, kind: 'num', x: first.x + 6, y: first.y + o.width - 1, rot: 0, label: o.name, dbits: o.width });
    wires.push({ id: `${merge}_w`, a: { part: merge, pin: 'bus' }, b: { part: o.name, pin: 'i' } });
    bits(o.name, o.width).forEach((b, k) => {
      const p = byLabel('out', b)!;
      retarget(p.id, { part: merge, pin: `b${k}` });
      remove.add(p.id);
    });
  }
  return { ...circuit, parts: parts.filter((p) => !remove.has(p.id)), wires };
}

/** Control unit: opcode and accumulator in, control signals out (from a truth table). */
export function controlChip(): Circuit {
  const names = ['op3', 'op2', 'op1', 'op0', 'Z', 'C'];
  const signals: Record<string, (op: number, z: number, c: number) => boolean> = {
    imm: (o) => o >= 1 && o <= 3,
    useSum: (o) => [2, 3, 5, 6].includes(o),
    sub: (o) => o === 3 || o === 6,
    aLoad: (o) => o >= 1 && o <= 6,
    ramWE: (o) => o === 7,
    outLoad: (o) => o === 8,
    putChar: (o) => o === 14,
    memRead: (o) => o >= 4 && o <= 6,
    jump: (o, z, c) => o === 9 || (o === 10 && z === 1) || (o === 11 && z === 0) || (o === 12 && c === 1) || (o === 13 && c === 0),
    run: (o) => o !== 15,
    halt: (o) => o === 15
  };
  const outputs = Object.entries(signals).map(([name, f]) => ({
    name,
    values: Array.from({ length: 64 }, (_, r): Cell => (f(r >> 2, (r >> 1) & 1, r & 1) ? 1 : 0))
  }));
  // Z (accumulator is zero) is computed inside the chip from the A bus.
  const zero = `(!(${bits('A', 8).join(' | ')}))`;
  const src = tableToEquations(names, outputs).replace(/\bZ\b/g, zero);
  return busChip('cpu8_ctrl', '控制器', src, [{ name: 'op', width: 4 }, { name: 'A', width: 8 }, { name: 'C', width: 1 }], outputs.map((o) => ({ name: o.name, width: 1 })));
}

/** ALU: R = B, or A + B, or A − B (two's complement: A + ~B + 1). */
export function aluChip(): Circuit {
  const lines: string[] = [];
  const bx = (i: number) => `(B${i} ^ sub)`;
  let carry = 'sub';
  for (let i = 0; i < 8; i++) {
    const s = `(A${i} ^ ${bx(i)} ^ ${carry})`;
    lines.push(`R${i} = useSum & ${s} | !useSum & B${i}`);
    carry = `(A${i} & ${bx(i)} | (A${i} ^ ${bx(i)}) & ${carry})`;
  }
  lines.push(`co = ${carry}`);
  return busChip('cpu8_alu', 'ALU', lines.join('\n'), [{ name: 'useSum', width: 1 }, { name: 'sub', width: 1 }, { name: 'A', width: 8 }, { name: 'B', width: 8 }], [{ name: 'R', width: 8 }, { name: 'co', width: 1 }]);
}

/** Operand selector: the immediate operand or the RAM word. */
export function muxChip(): Circuit {
  const src = Array.from({ length: 8 }, (_, i) => `R${i} = imm & K${i} | !imm & M${i}`).join('\n');
  return busChip('cpu8_mux', '操作数选择', src, [{ name: 'imm', width: 1 }, { name: 'K', width: 8 }, { name: 'M', width: 8 }], [{ name: 'R', width: 8 }]);
}

/** Next program counter: PC + 1, or the jump target. */
export function nextPcChip(): Circuit {
  const lines: string[] = [];
  for (let i = 0; i < 6; i++) {
    const carry = i === 0 ? '1' : bits('P', i).join(' & ');
    lines.push(`N${i} = jump & T${i} | !jump & (P${i} ^ ${carry})`);
  }
  return busChip('cpu8_npc', '下一条地址', lines.join('\n'), [{ name: 'jump', width: 1 }, { name: 'P', width: 6 }, { name: 'T', width: 8 }], [{ name: 'N', width: 6 }]);
}

/** Memory-mapped input: address 15 reads the keyboard; a read there acknowledges the key. */
export function ioChip(): Circuit {
  const sel = bits('ad', 4).join(' & ');
  const lines = Array.from({ length: 8 }, (_, i) => `R${i} = ${sel} & K${i} | !(${sel}) & M${i}`);
  lines.push(`ack = memRead & ${sel}`);
  return busChip('cpu8_io', '输入输出', lines.join('\n'), [{ name: 'memRead', width: 1 }, { name: 'ad', width: 4 }, { name: 'M', width: 8 }, { name: 'K', width: 8 }], [{ name: 'R', width: 8 }, { name: 'ack', width: 1 }]);
}

export const CPU_CHIP_IDS = ['cpu8_ctrl', 'cpu8_alu', 'cpu8_mux', 'cpu8_npc', 'cpu8_io'];

/** The whole processor, loaded with a program. Every connection is a named label (tunnel). */
export function cpu8Project(code: string | Program = SAMPLE_PROGRAMS[0].src): Project {
  const program = typeof code === 'string' ? assemble(code) : code;
  const source = typeof code === 'string' ? code : undefined;
  const p = emptyProject();
  p.chips = [controlChip(), aluChip(), muxChip(), nextPcChip(), ioChip()];
  const b = new CircuitBuilder('main', '门道-8 处理器', { project: p, prefix: 'm' });
  const pinOf = (id: string, pin: string) => {
    const part = b.parts.find((x) => x.id === id)!;
    return placedPins(part, partSpec(part, p)).find((x) => x.name === pin)!;
  };
  // A label (tunnel) right next to a pin, facing it, joined by a short wire.
  let t = 0;
  const net = (id: string, pin: string, name: string, width = 1) => {
    const at = pinOf(id, pin);
    const tunnel: Part = { id: `t${++t}`, kind: 'tunnel', x: 0, y: 0, rot: 0, label: name, ...(width > 1 ? { dbits: width } : {}) };
    const w = partSpec(tunnel).w;
    const place: Record<string, [number, number, Rot]> = {
      E: [at.wx + 2, at.wy - 1, 0],
      W: [at.wx - 2 - w, at.wy - 1, 2],
      S: [at.wx - 1, at.wy + 2, 1],
      N: [at.wx - 1, at.wy - 2 - w, 3]
    };
    [tunnel.x, tunnel.y, tunnel.rot] = place[at.wside];
    b.parts.push(tunnel);
    b.wire(`${id}.${pin}`, `${tunnel.id}.p`);
  };
  const chipPin = (chip: string, label: string) => {
    const def = p.chips.find((c) => c.id === chip)!;
    return def.parts.find((x) => (x.kind === 'in' || x.kind === 'out' || x.kind === 'bin' || x.kind === 'num') && x.label === label)!.id;
  };

  b.add('text', 0, -12, {
    text: '门道-8：一台用逻辑门搭出来的 8 位处理器。每个时钟周期执行一条指令：PC 从两个 ROM 取出操作码和操作数，\n控制器译码，ALU 计算，结果在时钟上升沿写进累加器 A / 内存 / 输出寄存器。所有连线都用同名标签连接。\n选中“操作码”或“操作数”ROM，点“用汇编写程序”就能写自己的程序。双击任何一个芯片可以看里面的门。'
  });
  // Clock and program counter.
  b.add('clock', -6, 2, { id: 'clk', label: 'CLK', period: 1 });
  net('clk', 'o', 'CLK');
  b.add('reg', 14, 0, { id: 'pc', label: 'PC', dbits: 6, bus: true });
  net('pc', 'd', 'NPC', 6);
  net('pc', 'c', 'CLK');
  net('pc', 'en', 'RUN');
  net('pc', 'q', 'PC', 6);
  // Program memory.
  const op = Array.from({ length: PROGRAM_SIZE }, (_, i) => program.op[i] ?? 0);
  const arg = Array.from({ length: PROGRAM_SIZE }, (_, i) => program.arg[i] ?? 0);
  // The assembly source is kept on the opcode ROM so the debugger can show it.
  b.add('rom', 14, 12, { id: 'opRom', label: '操作码', abits: 6, dbits: 4, data: op, bus: true, ...(source ? { text: source } : {}) });
  net('opRom', 'a', 'PC', 6);
  net('opRom', 'd', 'OP', 4);
  b.add('rom', 14, 22, { id: 'argRom', label: '操作数', abits: 6, dbits: 8, data: arg, bus: true });
  net('argRom', 'a', 'PC', 6);
  net('argRom', 'd', 'ARG', 8);
  // Next PC.
  b.add('chip', 14, 32, { id: 'npc', chip: 'cpu8_npc' });
  net('npc', chipPin('cpu8_npc', 'jump'), 'JUMP');
  net('npc', chipPin('cpu8_npc', 'P'), 'PC', 6);
  net('npc', chipPin('cpu8_npc', 'T'), 'ARG', 8);
  net('npc', chipPin('cpu8_npc', 'N'), 'NPC', 6);

  // Control unit.
  b.add('chip', 44, 0, { id: 'ctrl', chip: 'cpu8_ctrl' });
  net('ctrl', chipPin('cpu8_ctrl', 'op'), 'OP', 4);
  net('ctrl', chipPin('cpu8_ctrl', 'A'), 'A', 8);
  net('ctrl', chipPin('cpu8_ctrl', 'C'), 'CF');
  const signalNet: Record<string, string> = { imm: 'IMM', useSum: 'SUM', sub: 'SUB', aLoad: 'ALOAD', ramWE: 'WE', outLoad: 'OUTLD', putChar: 'PUT', memRead: 'MEMRD', jump: 'JUMP', run: 'RUN', halt: 'HALT' };
  for (const [sig, n] of Object.entries(signalNet)) net('ctrl', chipPin('cpu8_ctrl', sig), n);

  // Data memory: address is the low 4 bits of the operand.
  b.add('split', 44, 24, { id: 'argBits', dbits: 8 });
  b.add('split', 50, 24, { id: 'addr', dbits: 4, rot: 2 });
  net('argBits', 'bus', 'ARG', 8);
  for (let i = 0; i < 4; i++) b.wire(`argBits.b${i}`, `addr.b${i}`);
  net('addr', 'bus', 'ADDR', 4);
  b.add('ram', 46, 36, { id: 'ram', label: '内存', abits: 4, dbits: 8, bus: true });
  net('ram', 'a', 'ADDR', 4);
  net('ram', 'i', 'A', 8);
  net('ram', 'we', 'WE');
  net('ram', 'c', 'CLK');
  net('ram', 'o', 'RAMO', 8);
  // Address 15 is the keyboard: the I/O chip picks the key instead of the RAM word there.
  b.add('chip', 44, 50, { id: 'io', chip: 'cpu8_io' });
  net('io', chipPin('cpu8_io', 'memRead'), 'MEMRD');
  net('io', chipPin('cpu8_io', 'ad'), 'ADDR', 4);
  net('io', chipPin('cpu8_io', 'M'), 'RAMO', 8);
  net('io', chipPin('cpu8_io', 'K'), 'KEY', 8);
  net('io', chipPin('cpu8_io', 'R'), 'MEM', 8);
  net('io', chipPin('cpu8_io', 'ack'), 'KACK');

  // Operand selection and ALU.
  b.add('chip', 82, 0, { id: 'mux', chip: 'cpu8_mux' });
  net('mux', chipPin('cpu8_mux', 'imm'), 'IMM');
  net('mux', chipPin('cpu8_mux', 'K'), 'ARG', 8);
  net('mux', chipPin('cpu8_mux', 'M'), 'MEM', 8);
  net('mux', chipPin('cpu8_mux', 'R'), 'B', 8);
  b.add('chip', 82, 14, { id: 'alu', chip: 'cpu8_alu' });
  net('alu', chipPin('cpu8_alu', 'useSum'), 'SUM');
  net('alu', chipPin('cpu8_alu', 'sub'), 'SUB');
  net('alu', chipPin('cpu8_alu', 'A'), 'A', 8);
  net('alu', chipPin('cpu8_alu', 'B'), 'B', 8);
  net('alu', chipPin('cpu8_alu', 'R'), 'R', 8);
  net('alu', chipPin('cpu8_alu', 'co'), 'CO');
  // Carry flag: loaded from the ALU's carry out whenever an add or subtract runs.
  b.add('reg', 84, 58, { id: 'carry', label: '进位 C', dbits: 1 });
  net('carry', 'd0', 'CO');
  net('carry', 'c', 'CLK');
  net('carry', 'en', 'SUM');
  net('carry', 'q0', 'CF');

  // Accumulator and output register.
  b.add('reg', 84, 34, { id: 'acc', label: 'A', dbits: 8, bus: true });
  net('acc', 'd', 'R', 8);
  net('acc', 'c', 'CLK');
  net('acc', 'en', 'ALOAD');
  net('acc', 'q', 'A', 8);
  b.add('reg', 84, 46, { id: 'out', label: 'OUT', dbits: 8, bus: true });
  net('out', 'd', 'A', 8);
  net('out', 'c', 'CLK');
  net('out', 'en', 'OUTLD');
  net('out', 'q', 'Y', 8);

  // Displays.
  b.add('num', 116, 0, { id: 'showPc', label: 'PC', dbits: 6 });
  net('showPc', 'i', 'PC', 6);
  b.add('num', 116, 6, { id: 'showA', label: 'A', dbits: 8 });
  net('showA', 'i', 'A', 8);
  b.add('num', 116, 12, { id: 'showOut', label: '输出', dbits: 8 });
  net('showOut', 'i', 'Y', 8);
  b.add('led', 118, 18, { id: 'halted', label: '停机', color: 'red' });
  net('halted', 'i', 'HALT');
  // Text terminal: PUT writes A as a character.
  b.add('term', 112, 26, { id: 'tty', label: '终端' });
  net('tty', 'd', 'A', 8);
  net('tty', 'we', 'PUT');
  net('tty', 'c', 'CLK');
  // Keyboard: type into it (select it, or use the CPU tab); programs read it at address 15.
  b.add('kbd', 114, 46, { id: 'kbd', label: '键盘' });
  net('kbd', 'ack', 'KACK');
  net('kbd', 'c', 'CLK');
  net('kbd', 'd', 'KEY', 8);

  p.main = b.build();
  return p;
}

// ---------------------------------------------------------------------------
// Reading the running circuit (for the debugger)

export interface CpuState {
  pc: number | null;
  a: number | null;
  carry: number | null;
  out: number | null;
  ram: (number | null)[];
}

/** Registers and memory of a 门道-8 in a running simulation (null where a bit is unknown). */
export function readCpu(sim: Simulator): CpuState {
  const word = (bits: ArrayLike<number> | undefined, from = 0, width = bits?.length ?? 0): number | null => {
    if (!bits) return null;
    let v = 0;
    for (let i = 0; i < width; i++) {
      const b = bits[from + i];
      if (b > 1) return null;
      v |= b << i;
    }
    return v;
  };
  const ram = sim.memory('ram');
  return {
    pc: word(sim.memory('pc')),
    a: word(sim.memory('acc')),
    carry: word(sim.memory('carry')),
    out: word(sim.memory('out')),
    ram: Array.from({ length: RAM_SIZE }, (_, i) => word(ram, i * 8, 8))
  };
}

/** The source to show for what is in the ROMs: the saved source if it still matches, else null. */
export function savedSource(op: readonly number[], arg: readonly number[], source: string | undefined): Program | null {
  if (!source) return null;
  try {
    const p = assemble(source);
    for (let i = 0; i < PROGRAM_SIZE; i++) if ((op[i] ?? 0) !== (p.op[i] ?? 0) || (arg[i] ?? 0) !== (p.arg[i] ?? 0)) return null;
    return p;
  } catch {
    return null;
  }
}
