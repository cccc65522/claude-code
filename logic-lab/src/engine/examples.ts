// Built-in example projects.
import { CircuitBuilder, emptyProject } from './builder.ts';
import { cpu8Project } from './cpu8.ts';
import { parseEquations, synthesize } from './expr.ts';
import { minimize, sopToText } from './qm.ts';
import type { Circuit, Project } from './types.ts';

export interface Example {
  id: string;
  title: string;
  desc: string;
  build: () => Project;
}

function project(main: Circuit, chips: Circuit[] = []): Project {
  const p = emptyProject();
  p.main = { ...main, id: 'main' };
  p.chips = chips;
  return p;
}

function halfAdder(): Project {
  const b = new CircuitBuilder('main', '半加器');
  b.add('text', 0, -6, { text: '半加器：S 是 A、B 的异或，C 是 A、B 的与。\n点击左边的输入引脚切换 0/1。' });
  b.add('in', 0, 1, { id: 'A', label: 'A' });
  b.add('in', 0, 9, { id: 'B', label: 'B' });
  b.add('xor', 8, 1, { id: 'x' });
  b.add('and', 8, 8, { id: 'a' });
  b.add('out', 18, 2, { id: 'S', label: 'S' });
  b.add('out', 18, 9, { id: 'C', label: 'C' });
  b.wire('A', 'x.i0').wire('B', 'x.i1').wire('A', 'a.i0').wire('B', 'a.i1').wire('x', 'S.i').wire('a', 'C.i');
  return project(b.build());
}

export function fullAdderChip(): Circuit {
  const b = new CircuitBuilder('fa', '全加器');
  b.add('text', 0, -4, { text: '全加器芯片的内部。左边的输入引脚、右边的输出引脚就是芯片的接口。' });
  b.add('in', 0, 1, { id: 'A', label: 'A' });
  b.add('in', 0, 5, { id: 'B', label: 'B' });
  b.add('in', 0, 11, { id: 'Ci', label: 'Cin' });
  b.add('xor', 6, 1, { id: 'x1' });
  b.add('xor', 14, 3, { id: 'x2' });
  b.add('and', 14, 9, { id: 'a2' });
  b.add('and', 14, 15, { id: 'a1' });
  b.add('or', 22, 11, { id: 'o1' });
  b.add('out', 30, 4, { id: 'S', label: 'S' });
  b.add('out', 30, 12, { id: 'Co', label: 'Cout' });
  b.wire('A', 'x1.i0').wire('B', 'x1.i1').wire('x1', 'x2.i0').wire('Ci', 'x2.i1').wire('x2', 'S.i');
  b.wire('x1', 'a2.i0').wire('Ci', 'a2.i1').wire('A', 'a1.i0').wire('B', 'a1.i1');
  b.wire('a2', 'o1.i0').wire('a1', 'o1.i1').wire('o1', 'Co.i');
  return b.build();
}

function adder4(): Project {
  const fa = fullAdderChip();
  const p = emptyProject();
  p.chips = [fa];
  const b = new CircuitBuilder('main', '4 位加法器', { project: p });
  b.add('text', 0, -6, { text: '4 位行波进位加法器：四个“全加器”芯片串起来。双击芯片（或在属性里点“查看内部”）进入芯片。' });
  for (let i = 0; i < 4; i++) {
    const y = i * 10;
    b.add('in', 0, y, { id: `A${i}`, label: `A${i}` });
    b.add('in', 4, y + 2, { id: `B${i}`, label: `B${i}` });
    b.add('chip', 14, y, { id: `F${i}`, chip: 'fa' });
  }
  b.add('const', 8, 4, { id: 'zero', value: 0 });
  for (let i = 0; i < 4; i++) b.wire(`A${i}`, `F${i}.A`).wire(`B${i}`, `F${i}.B`);
  b.wire('zero', 'F0.Ci');
  for (let i = 0; i < 3; i++) b.wire(`F${i}.Co`, `F${i + 1}.Ci`);
  b.add('hex', 32, 0, { id: 'sum', label: '和' });
  // Stagger the vertical runs so the four sum wires don't overlap.
  for (let i = 0; i < 4; i++) b.wire(`F${i}.S`, `sum.d${i}`, i === 0 ? undefined : 24 + 2 * i);
  b.add('led', 32, 32, { id: 'cout', label: '进位', color: 'amber' });
  b.wire('F3.Co', 'cout.i');
  p.main = b.build();
  return p;
}

function adderBus(): Project {
  const fa = fullAdderChip();
  const p = emptyProject();
  p.chips = [fa];
  const b = new CircuitBuilder('main', '4 位加法器（总线版）', { project: p });
  b.add('text', 0, -7, { text: '用总线代替一根根导线：两个“数值输入”各是一根 4 位总线，分线器把它拆成 4 根线送进全加器，\n再把 4 位和与进位合成一根 5 位总线送到“数值显示”。点一下数值输入就加 1，也可以在属性里直接输入数值。' });
  b.add('bin', 0, 2, { id: 'A', label: 'A', dbits: 4, num: 5 });
  b.add('bin', 0, 12, { id: 'B', label: 'B', dbits: 4, num: 3 });
  b.add('split', 8, 2, { id: 'sA', dbits: 4 });
  b.add('split', 8, 12, { id: 'sB', dbits: 4 });
  b.add('const', 14, -2, { id: 'zero', value: 0 });
  for (let i = 0; i < 4; i++) b.add('chip', 18, i * 9, { id: `F${i}`, chip: 'fa' });
  b.add('split', 36, 8, { id: 'sS', dbits: 5, rot: 2 });
  b.add('num', 42, 12, { id: 'S', label: 'A+B', dbits: 5 });
  b.wire('A.o', 'sA.bus').wire('B.o', 'sB.bus').wire('zero', 'F0.Ci');
  // Each bit wire gets its own vertical run, ordered so that runs cross but never overlap.
  const bendA = [15, 14.5, 14, 13.5];
  const bendB = [15.5, 16, 17, 16.5];
  const bendS = [33.5, 32, 30, 34.5];
  for (let i = 0; i < 4; i++) b.wire(`sA.b${i}`, `F${i}.A`, bendA[i]).wire(`sB.b${i}`, `F${i}.B`, bendB[i]).wire(`F${i}.S`, `sS.b${i}`, bendS[i]);
  for (let i = 0; i < 3; i++) b.wire(`F${i}.Co`, `F${i + 1}.Ci`);
  b.wire('F3.Co', 'sS.b4', 29).wire('sS.bus', 'S.i');
  p.main = b.build();
  return p;
}

function busChip(): Project {
  // The bus adder above becomes a chip: its number inputs A, B and its number display
  // "A+B" turn into 4-bit input pins and a 5-bit output pin.
  const inner = adderBus();
  const add4: Circuit = { ...inner.main, id: 'add4', name: '4 位加法器', parts: inner.main.parts.filter((x) => x.kind !== 'text') };
  const p = emptyProject();
  p.chips = [...inner.chips, add4];
  const b = new CircuitBuilder('main', '总线接口的芯片', { project: p });
  b.add('text', 0, -7, { text: '芯片里的“数值输入”“数值显示”就是芯片的总线引脚：这个 4 位加法器芯片有两根 4 位输入总线、\n一根 5 位输出总线。同一个芯片用了两次，分别算 X+Y 和 X+Z。双击芯片可以实时查看内部。' });
  // X, Y, Z sit level with the pins they feed; X's two branches share one trunk.
  b.add('bin', 0, 0, { id: 'X', label: 'X', dbits: 4, num: 9 });
  b.add('bin', 0, 6, { id: 'Y', label: 'Y', dbits: 4, num: 4 });
  b.add('bin', 0, 16, { id: 'Z', label: 'Z', dbits: 4, num: 12 });
  b.add('chip', 10, 0, { id: 'add1', chip: 'add4' });
  b.add('chip', 10, 14, { id: 'add2', chip: 'add4' });
  b.add('num', 24, 0, { id: 'XY', label: 'X+Y', dbits: 5 });
  b.add('num', 24, 14, { id: 'XZ', label: 'X+Z', dbits: 5 });
  b.wire('X.o', 'add1.A').wire('Y.o', 'add1.B', 8).wire('X.o', 'add2.A', 6).wire('Z.o', 'add2.B');
  b.wire('add1.S', 'XY.i').wire('add2.S', 'XZ.i');
  p.main = b.build();
  return p;
}

function srLatch(): Project {
  const b = new CircuitBuilder('main', 'SR 锁存器');
  b.add('text', 0, -9, { text: '两个或非门交叉耦合：按一下 S 置 1，\n按一下 R 清 0，松开后状态保持。\n两个都按住再同时松开，理想电路会振荡\n（状态栏会提示）。' });
  b.add('button', 0, 1, { id: 'S', label: 'S' });
  b.add('button', 0, 11, { id: 'R', label: 'R' });
  b.add('nor', 8, 1, { id: 'n1' });
  b.add('nor', 8, 9, { id: 'n2' });
  b.add('led', 20, 2, { id: 'nq', label: 'Q̄', color: 'blue' });
  b.add('led', 20, 9, { id: 'q', label: 'Q' });
  b.wire('S', 'n1.i0').wire('n2', 'n1.i1').wire('n1', 'n2.i0').wire('R', 'n2.i1');
  b.wire('n1', 'nq.i').wire('n2', 'q.i');
  return project(b.build());
}

function counter4(): Project {
  const b = new CircuitBuilder('main', '4 位计数器');
  b.add('text', 0, -6, { text: '异步（行波）计数器：每个 T 触发器在前一级 Q̄ 的上升沿翻转。点“运行”让时钟跑起来，下方波形图会记录信号。' });
  b.add('clock', 0, 5, { id: 'clk', label: 'CLK', period: 1 });
  b.add('const', 0, 0, { id: 'one', value: 1 });
  for (let i = 0; i < 4; i++) b.add('tff', 6 + i * 10, 0, { id: `T${i}` });
  b.wire('clk', 'T0.c');
  for (let i = 0; i < 4; i++) b.wire('one', `T${i}.t`);
  for (let i = 1; i < 4; i++) b.wire(`T${i - 1}.nq`, `T${i}.c`);
  b.add('hex', 48, 10, { id: 'h', label: '计数' });
  for (let i = 0; i < 4; i++) b.wire(`T${i}.q`, `h.d${i}`);
  for (let i = 0; i < 4; i++) {
    b.add('out', 12 + i * 10, 12, { id: `Q${i}`, label: `Q${i}`, rot: 1 });
    b.wire(`T${i}.q`, `Q${i}.i`);
  }
  return project(b.build());
}

const SEGMENTS: Record<string, number[]> = {
  a: [0, 2, 3, 5, 6, 7, 8, 9],
  b: [0, 1, 2, 3, 4, 7, 8, 9],
  c: [0, 1, 3, 4, 5, 6, 7, 8, 9],
  d: [0, 2, 3, 5, 6, 8, 9],
  e: [0, 2, 6, 8],
  f: [0, 4, 5, 6, 8, 9],
  g: [2, 3, 4, 5, 6, 8, 9]
};

/** BCD → seven-segment decoder, minimised by Quine–McCluskey (codes 10–15 are don't-cares). */
export function bcdDecoderChip(): Circuit {
  const names = ['D3', 'D2', 'D1', 'D0'];
  const dc = [10, 11, 12, 13, 14, 15];
  const src = Object.entries(SEGMENTS)
    .map(([seg, ones]) => `${seg} = ${sopToText(minimize(4, ones, dc), 4, names)}`)
    .join('\n');
  const { circuit } = synthesize(parseEquations(src), {
    inputOrder: names,
    maxFanIn: 4,
    circuitId: 'bcd7',
    circuitName: 'BCD 七段译码器',
    idPrefix: 'd'
  });
  circuit.parts.push({ id: 'note', kind: 'text', x: 0, y: -5, rot: 0, text: '由真值表经 Quine–McCluskey 化简后自动生成（10–15 视为无关项）。' });
  return circuit;
}

function decimalCounter(): Project {
  const dec = bcdDecoderChip();
  const p = emptyProject();
  p.chips = [dec];
  const b = new CircuitBuilder('main', '十进制计数器', { project: p });
  b.add('text', 0, -6, { text: '计数到 10（二进制 1010）时与门立刻把四个触发器清零，所以只显示 0–9。\n七段译码器是一个自动生成的芯片。' });
  b.add('clock', 0, 5, { id: 'clk', label: 'CLK', period: 2 });
  b.add('const', 0, 0, { id: 'one', value: 1 });
  for (let i = 0; i < 4; i++) b.add('tff', 6 + i * 10, 0, { id: `T${i}` });
  b.wire('clk', 'T0.c');
  for (let i = 0; i < 4; i++) b.wire('one', `T${i}.t`);
  for (let i = 1; i < 4; i++) b.wire(`T${i - 1}.nq`, `T${i}.c`);
  b.add('and', 30, 12, { id: 'ten' });
  b.wire('T3.q', 'ten.i0').wire('T1.q', 'ten.i1');
  for (let i = 0; i < 4; i++) b.wire('ten', `T${i}.clr`);
  b.add('chip', 50, 0, { id: 'dec', chip: 'bcd7' });
  for (let i = 0; i < 4; i++) b.wire(`T${i}.q`, `dec.${dec.parts.find((x) => x.kind === 'in' && x.label === `D${i}`)!.id}`);
  b.add('seg7', 66, 0, { id: 'disp' });
  for (const seg of 'abcdefg') b.wire(`dec.${dec.parts.find((x) => x.kind === 'out' && x.label === seg)!.id}`, `disp.${seg}`);
  p.main = b.build();
  return p;
}

/** Next-state and output logic of the traffic light, generated from equations. */
export function trafficLogicChip(): Circuit {
  const src = [
    'D2 = Q2 ^ (Q1 & Q0)',
    'D1 = Q1 ^ Q0',
    'D0 = !Q0',
    '绿 = !Q2',
    '黄 = Q2 & !Q1 & !Q0',
    '红 = Q2 & (Q1 | Q0)'
  ].join('\n');
  const { circuit } = synthesize(parseEquations(src), { inputOrder: ['Q2', 'Q1', 'Q0'], circuitId: 'traffic', circuitName: '交通灯逻辑', idPrefix: 't' });
  circuit.parts.push({ id: 'note', kind: 'text', x: 0, y: -6, rot: 0, text: '状态 0–3 绿灯，4 黄灯，5–7 红灯；\nD 是下一个状态。由表达式自动生成。' });
  return circuit;
}

function trafficLight(): Project {
  const logic = trafficLogicChip();
  const p = emptyProject();
  p.chips = [logic];
  const b = new CircuitBuilder('main', '交通灯', { project: p });
  b.add('text', 0, -7, { text: '有限状态机：三个 D 触发器保存状态（0–7），芯片根据当前状态算出下一个状态和三盏灯。\n点“运行”：绿灯 4 拍 → 黄灯 1 拍 → 红灯 3 拍，循环。' });
  const pin = (label: string, kind: 'in' | 'out') => logic.parts.find((x) => x.kind === kind && x.label === label)!.id;
  b.add('chip', 14, 0, { id: 'L', chip: 'traffic' });
  // Flip-flops staggered so their feedback wires don't share a vertical run.
  ['2', '1', '0'].forEach((k, i) => b.add('dff', 32 + 3 * i, i * 8, { id: `F${k}`, label: `Q${k}` }));
  b.add('clock', 22, 24, { id: 'clk', label: 'CLK', period: 2 });
  for (const k of ['2', '1', '0']) b.wire('clk', `F${k}.c`);
  b.wire(`L.${pin('D2', 'out')}`, 'F2.d');
  b.wire(`L.${pin('D1', 'out')}`, 'F1.d', 29);
  b.wire(`L.${pin('D0', 'out')}`, 'F0.d', 27);
  ['2', '1', '0'].forEach((k, i) => b.wire(`F${k}.q`, `L.${pin(`Q${k}`, 'in')}`, -2 - i));
  b.add('led', 52, 0, { id: 'red', label: '红', color: 'red' });
  b.add('led', 52, 4, { id: 'amber', label: '黄', color: 'amber' });
  b.add('led', 52, 8, { id: 'green', label: '绿', color: 'green' });
  b.wire(`L.${pin('红', 'out')}`, 'red.i').wire(`L.${pin('黄', 'out')}`, 'amber.i').wire(`L.${pin('绿', 'out')}`, 'green.i');
  p.main = b.build();
  return p;
}

/** Seven-segment patterns for 0–F: bit 0 = segment a … bit 6 = segment g. */
export const HEX_SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

function romDisplay(): Project {
  const b = new CircuitBuilder('main', 'ROM 查表');
  b.add('text', 0, -7, { text: '用 ROM 当译码器：计数器给出地址，ROM 里存着 0–F 每个数字的七段字形（第 0 位是 a 段）。\n选中 ROM 可以在属性里改内容，比如把某个数字换成别的图案。' });
  b.add('clock', 0, 5, { id: 'clk', label: 'CLK', period: 2 });
  b.add('const', 0, 0, { id: 'one', value: 1 });
  for (let i = 0; i < 4; i++) b.add('tff', 6 + i * 8, 0, { id: `T${i}` });
  b.wire('clk', 'T0.c');
  for (let i = 0; i < 4; i++) b.wire('one', `T${i}.t`);
  for (let i = 1; i < 4; i++) b.wire(`T${i - 1}.nq`, `T${i}.c`);
  b.add('rom', 42, 10, { id: 'rom', abits: 4, dbits: 7, data: HEX_SEGMENTS });
  for (let i = 0; i < 4; i++) b.wire(`T${i}.q`, `rom.a${i}`);
  b.add('seg7', 56, 10, { id: 'disp' });
  'abcdefg'.split('').forEach((s, i) => b.wire(`rom.d${i}`, `disp.${s}`));
  return project(b.build());
}

/**
 * ALU of the tiny CPU, generated from equations: op 00 = keep A, 01 = B (load),
 * 10 = A + B (ripple carry written out; shared subexpressions are built once), 11 = A xor B.
 */
export function aluChip(): Circuit {
  const carry: string[] = ['0'];
  for (let i = 1; i < 4; i++) carry.push(`(a${i - 1} & b${i - 1} | (a${i - 1} ^ b${i - 1}) & ${carry[i - 1]})`);
  carry[1] = '(a0 & b0)';
  const sum = (i: number) => (i === 0 ? 'a0 ^ b0' : `a${i} ^ b${i} ^ ${carry[i]}`);
  const src = [3, 2, 1, 0]
    .map((i) => `r${i} = !op1 & !op0 & a${i} | !op1 & op0 & b${i} | op1 & !op0 & (${sum(i)}) | op1 & op0 & (a${i} ^ b${i})`)
    .join('\n');
  const { circuit } = synthesize(parseEquations(src), {
    inputOrder: ['op1', 'op0', 'a3', 'a2', 'a1', 'a0', 'b3', 'b2', 'b1', 'b0'],
    circuitId: 'alu',
    circuitName: 'ALU',
    idPrefix: 'u'
  });
  circuit.parts.push({ id: 'note', kind: 'text', x: 0, y: -5, rot: 0, text: 'op=00 保持 A，01 输出 B，10 输出 A+B，11 输出 A⊕B。由表达式自动生成。' });
  return circuit;
}

/** Program of the tiny CPU: (op << 4) | operand. */
export const CPU_PROGRAM = [0x11, 0x21, 0x22, 0x24, 0x27, 0x35, 0x26, 0x00, 0x19, 0x3f, 0x29, 0, 0, 0, 0, 0];

function tinyCpu(): Project {
  const alu = aluChip();
  const p = emptyProject();
  p.chips = [alu];
  const b = new CircuitBuilder('main', '简易 CPU', { project: p });
  b.add('text', 0, -9, {
    text: '一台 4 位累加器 CPU：PC（四个 T 触发器）每拍加一，从 ROM 取出指令，ALU 算出结果，时钟上升沿存进累加器 ACC。\n指令 = 操作码×16 + 操作数：1x 载入 x，2x 加 x，3x 异或 x，00 空操作。程序：载入 1，加 1，加 2，加 4，加 7，异或 5，加 6……\n点“单拍”一步步看 ACC 的变化，或者选中 ROM 改程序。'
  });
  const pin = (label: string) => alu.parts.find((x) => (x.kind === 'in' || x.kind === 'out') && x.label === label)!.id;
  b.add('const', 0, 0, { id: 'one', value: 1 });
  b.add('clock', 0, 26, { id: 'clk', label: 'CLK', period: 2 });
  for (let i = 0; i < 4; i++) b.add('tff', 6 + i * 8, 0, { id: `PC${i}` });
  for (let i = 0; i < 4; i++) b.wire('one', `PC${i}.t`);
  b.wire('clk', 'PC0.c');
  for (let i = 1; i < 4; i++) b.wire(`PC${i - 1}.nq`, `PC${i}.c`);
  b.add('hex', 42, 0, { id: 'pcHex', label: 'PC' });
  for (let i = 0; i < 4; i++) b.wire(`PC${i}.q`, `pcHex.d${i}`);
  b.add('rom', 42, 12, { id: 'rom', label: '程序', abits: 4, dbits: 6, data: CPU_PROGRAM });
  for (let i = 0; i < 4; i++) b.wire(`PC${i}.q`, `rom.a${i}`);
  b.add('chip', 56, 10, { id: 'alu', chip: 'alu' });
  for (let i = 0; i < 4; i++) b.wire(`rom.d${i}`, `alu.${pin(`b${i}`)}`);
  b.wire('rom.d4', `alu.${pin('op0')}`).wire('rom.d5', `alu.${pin('op1')}`);
  b.add('reg', 74, 10, { id: 'acc', label: 'ACC' });
  for (let i = 0; i < 4; i++) b.wire(`alu.${pin(`r${i}`)}`, `acc.d${i}`);
  b.wire('clk', 'acc.c');
  for (let i = 0; i < 4; i++) b.wire(`acc.q${i}`, `alu.${pin(`a${i}`)}`, 32 + i);
  b.add('hex', 86, 9, { id: 'accHex', label: 'ACC' });
  for (let i = 0; i < 4; i++) b.wire(`acc.q${i}`, `accHex.d${i}`);
  p.main = b.build();
  return p;
}

function tristateBus(): Project {
  const b = new CircuitBuilder('main', '三态总线');
  b.add('text', 0, -9, { text: '两个三态门共用一根总线。\n只打开一个使能端 EN 时，总线上是它的数据；\n都关上时总线悬空（Z，虚线）；\n都打开且数据不同时短路（E，红色）。' });
  b.add('in', 0, 1, { id: 'D1', label: 'D1', value: 1 });
  b.add('in', 0, 6, { id: 'E1', label: 'EN1', value: 1 });
  b.add('in', 0, 13, { id: 'D2', label: 'D2' });
  b.add('in', 0, 18, { id: 'E2', label: 'EN2' });
  b.add('tri', 8, 0, { id: 't1' });
  b.add('tri', 8, 12, { id: 't2' });
  b.add('led', 22, 7, { id: 'bus', label: '总线' });
  b.wire('D1', 't1.i').wire('E1', 't1.en').wire('D2', 't2.i').wire('E2', 't2.en').wire('t1', 'bus.i').wire('t2', 'bus.i');
  return project(b.build());
}

function ringOscillator(): Project {
  const b = new CircuitBuilder('main', '环形振荡器');
  b.add('text', 0, -6, { text: '奇数个反相器首尾相接，没有稳定状态。打开 EN，电路就会振荡，\n仿真器检测到后会在状态栏提示，并把一直在变的导线标出来。' });
  b.add('in', 0, 1, { id: 'en', label: 'EN' });
  b.add('nand', 6, 1, { id: 'g0' });
  b.add('not', 14, 2, { id: 'g1' });
  b.add('not', 20, 2, { id: 'g2' });
  b.add('led', 28, 2, { id: 'l' });
  b.wire('en', 'g0.i0').wire('g0', 'g1.i0').wire('g1', 'g2.i0').wire('g2', 'g0.i1').wire('g2', 'l.i');
  return project(b.build());
}

function hazard(): Project {
  const b = new CircuitBuilder('main', '竞争冒险');
  b.add('text', 0, -10, { text: 'Y = A·¬A 理论上永远是 0，但非门有延迟：\nA 从 0 变 1 的瞬间，与门两个输入都是 1，\n输出会出现一个短暂的“毛刺”。\n打开工具栏的“逐级传播”再拨动 A 就能看到，\n波形图里也有。' });
  b.add('in', 0, 1, { id: 'A', label: 'A' });
  b.add('not', 6, 5, { id: 'n' });
  b.add('and', 14, 1, { id: 'g' });
  b.add('out', 22, 2, { id: 'Y', label: 'Y' });
  b.wire('A', 'g.i0').wire('A', 'n.i0').wire('n', 'g.i1').wire('g', 'Y.i');
  return project(b.build());
}

export const EXAMPLES: Example[] = [
  { id: 'half-adder', title: '半加器', desc: '异或门和与门：最简单的加法电路', build: halfAdder },
  { id: 'adder4', title: '4 位加法器', desc: '自定义芯片：四个全加器串成行波进位加法器', build: adder4 },
  { id: 'adder-bus', title: '4 位加法器（总线版）', desc: '数值输入、分线器、数值显示：用总线连线', build: adderBus },
  { id: 'bus-chip', title: '总线接口的芯片', desc: '芯片的引脚也可以是总线：同一个加法器芯片用两次', build: busChip },
  { id: 'sr-latch', title: 'SR 锁存器', desc: '交叉耦合的或非门，电路有了记忆', build: srLatch },
  { id: 'counter4', title: '4 位计数器', desc: 'T 触发器 + 时钟 + 十六进制显示 + 波形图', build: counter4 },
  { id: 'decimal', title: '十进制计数器', desc: '异步清零 + 自动生成的 BCD 七段译码器', build: decimalCounter },
  { id: 'rom7', title: 'ROM 查表显示', desc: 'ROM 存着 0–F 的七段字形，计数器扫过地址', build: romDisplay },
  { id: 'cpu', title: '简易 CPU', desc: 'PC + 程序 ROM + 自动生成的 ALU + 累加器寄存器', build: tinyCpu },
  { id: 'cpu8', title: '门道-8 处理器', desc: '8 位 CPU：程序 ROM、控制器、ALU、累加器、内存，可以用汇编写程序', build: () => cpu8Project() },
  { id: 'traffic', title: '交通灯状态机', desc: '三个 D 触发器 + 由表达式生成的状态转移逻辑', build: trafficLight },
  { id: 'tristate', title: '三态总线', desc: '高阻态 Z 与短路 E', build: tristateBus },
  { id: 'ring', title: '环形振荡器', desc: '没有稳定状态的电路，演示振荡检测', build: ringOscillator },
  { id: 'hazard', title: '竞争冒险', desc: '门延迟造成的毛刺，用“逐级传播”观察', build: hazard }
];
