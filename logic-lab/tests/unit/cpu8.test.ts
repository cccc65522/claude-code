import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../../src/engine/compile.ts';
import { AsmError, assemble, controlChip, cpu8Project, disassemble, emulate, OPS, SAMPLE_PROGRAMS, type Program } from '../../src/engine/cpu8.ts';
import { Simulator } from '../../src/engine/sim.ts';

test('assembler: labels, constants, number formats, listing', () => {
  const p = assemble(`; comment
x = 3
start:  LDI 0x0F     # hex
        ADDI 0b101
        ST x
        JNZ start
        HLT`);
  assert.deepEqual(p.op, [OPS.LDI.code, OPS.ADDI.code, OPS.ST.code, OPS.JNZ.code, OPS.HLT.code]);
  assert.deepEqual(p.arg, [15, 5, 3, 0, 0]);
  assert.deepEqual(p.lines, [3, 4, 5, 6, 7]);
  assert.equal(p.labels.start, 0);
  assert.equal(disassemble(OPS.ADDI.code, 5), 'ADDI 5');
  assert.equal(assemble('SUBI -1').arg[0], 255, 'negative immediates wrap');
});

test('assembler: errors name the line and the problem', () => {
  const err = (src: string) => {
    try {
      assemble(src);
    } catch (e) {
      assert.ok(e instanceof AsmError);
      return e;
    }
    assert.fail(src);
  };
  assert.match(err('FOO 1').message, /不认识的指令/);
  assert.equal(err('NOP\nLDI').line, 2);
  assert.match(err('LDI').message, /需要一个操作数/);
  assert.match(err('OUT 3').message, /不带操作数/);
  assert.match(err('LD 16').message, /0–15/);
  assert.match(err('JMP 64').message, /0–63/);
  assert.match(err('JMP nowhere').message, /不认识“nowhere”/);
  assert.match(err('a: NOP\na: NOP').message, /重复/);
  assert.match(err(Array(65).fill('NOP').join('\n')).message, /最多 64/);
});

test('reference model runs the sample programs', () => {
  const expect: Record<string, number[]> = {
    fibtext: [],
    hello: [],
    fib: [0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233],
    countdown: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    multiply: [42],
    sum: [10, 19, 27, 34, 40, 45, 49, 52, 54, 55]
  };
  for (const s of SAMPLE_PROGRAMS.filter((x) => !x.interactive)) {
    const p = assemble(s.src);
    const r = emulate(p.op, p.arg);
    assert.ok(r.halted, s.id);
    assert.deepEqual(r.outputs, expect[s.id], s.id);
  }
});

/** Run the gate-level CPU until it halts, recording the output register after every OUT. */
function runCircuit(program: Program, maxCycles = 2000, keys = '') {
  const project = cpu8Project(program);
  const nl = compile(project);
  assert.deepEqual(nl.errors, []);
  const sim = new Simulator(nl);
  if (keys) sim.typeKeys('kbd', keys);
  sim.settle();
  const bus = (id: string, w: number) => sim.busValue(id, 'i', w).reduce<number>((s, v, i) => s + (v << i), 0);
  const outputs: number[] = [];
  let cycles = 0;
  while (cycles < maxCycles && sim.pinValue('halted', 'i') !== 1) {
    const pc = bus('showPc', 6);
    // One clock cycle (period 1: rises on the first tick, falls on the second).
    assert.equal(sim.tick().stable, true);
    assert.equal(sim.tick().stable, true);
    if (program.op[pc] === OPS.OUT.code) outputs.push(bus('showOut', 8));
    cycles++;
  }
  return { outputs, cycles, halted: sim.pinValue('halted', 'i') === 1, a: bus('showA', 8), text: sim.terminalText('tty'), sim, nl };
}

test('gate-level CPU runs every sample program exactly like the reference model', () => {
  for (const s of SAMPLE_PROGRAMS.filter((x) => !x.interactive)) {
    const program = assemble(s.src);
    const want = emulate(program.op, program.arg);
    const got = runCircuit(program);
    assert.ok(got.halted, `${s.id} halts`);
    assert.deepEqual(got.outputs, want.outputs, s.id);
    assert.equal(got.cycles, want.steps, `${s.id}: one instruction per clock cycle`);
    assert.equal(got.a, want.a, `${s.id}: final accumulator`);
    assert.equal(got.text, want.text, `${s.id}: terminal`);
  }
});

test('gate-level CPU: subtraction wraps, conditional jumps both ways, RAM read and write', () => {
  const program = assemble(`
        LDI 3
        SUBI 5        ; 3 - 5 = 254
        OUT
        ST 14
        LDI 0
        JZ zero
        OUT           ; skipped
zero:   LD 14
        ADD 14        ; 254 + 254 = 252 (mod 256)
        OUT
        JNZ end
        OUT           ; skipped
end:    HLT`);
  const want = emulate(program.op, program.arg);
  assert.deepEqual(want.outputs, [254, 252]);
  const got = runCircuit(program);
  assert.deepEqual(got.outputs, want.outputs);
});

test('the CPU is really made of gates, and the control unit decodes every opcode', () => {
  const project = cpu8Project();
  const nl = compile(project);
  const gates = nl.comps.filter((c) => ['and', 'or', 'not', 'xor', 'nand', 'nor', 'xnor'].includes(c.kind)).length;
  assert.ok(gates >= 100, `${gates} gates`);

  // Simulate the control unit chip on its own for every opcode, with A = 0 and A ≠ 0.
  const ctrl = controlChip();
  const ctl = new Simulator(compile({ ...project, chips: [ctrl] }, ctrl.id));
  const out = (label: string) => ctl.pinValue(ctrl.parts.find((x) => x.kind === 'out' && x.label === label)!.id, 'i');
  const want = (op: number, zero: boolean, carry: boolean) => ({
    imm: op >= 1 && op <= 3,
    useSum: [2, 3, 5, 6].includes(op),
    sub: op === 3 || op === 6,
    aLoad: op >= 1 && op <= 6,
    ramWE: op === 7,
    outLoad: op === 8,
    putChar: op === 14,
    jump: op === 9 || (op === 10 && zero) || (op === 11 && !zero) || (op === 12 && carry) || (op === 13 && !carry),
    run: op !== 15,
    halt: op === 15
  });
  const carryIn = ctrl.parts.find((x) => x.kind === 'in' && x.label === 'C')!.id;
  for (let op = 0; op < 16; op++) {
    for (const a of [0, 1, 128, 255]) {
      for (const c of [0, 1] as const) {
        ctl.setInput('op', op);
        ctl.setInput('A', a);
        ctl.setInput(carryIn, c);
        ctl.settle();
        for (const [sig, v] of Object.entries(want(op, a === 0, c === 1))) assert.equal(out(sig), v ? 1 : 0, `op ${op} A ${a} C ${c} ${sig}`);
      }
    }
  }
});

test('assembler: character literals, PRINT strings, comments after strings', () => {
  const p = assemble(`LDI 'A'   ; letter
        LDI ' '
        LDI '\\n'
        PRINT "HI; #1"   ; the ; and # inside the string stay`);
  assert.deepEqual(p.arg.slice(0, 3), [65, 32, 10]);
  assert.equal(p.op.length, 3 + 2 * 6);
  assert.deepEqual(p.arg.filter((_, i) => i >= 3 && i % 2 === 1), [...'HI; #1'].map((c) => c.charCodeAt(0)));
  assert.ok(p.lines.slice(3).every((l) => l === 4), 'all expanded instructions point at the PRINT line');
  assert.throws(() => assemble('PRINT "你好"'), /英文字符/);
  assert.throws(() => assemble('PRINT hello'), /双引号/);
});

test('carry flag: set by add/subtract only; JC/JNC compare numbers', () => {
  const program = assemble(`
        LDI 200
        ADDI 100      ; 300 overflows: carry = 1
        JC over
        HLT
over:   OUT           ; 44
        LDI 5
        SUBI 7        ; 5 < 7: borrow, carry = 0
        LDI 9         ; loads don't change the flag
        JNC less
        HLT
less:   OUT           ; 9
        SUBI 9        ; 9 ≥ 9: carry = 1
        JC ge
        HLT
ge:     PRINT "OK"
        HLT`);
  const want = emulate(program.op, program.arg);
  assert.deepEqual(want.outputs, [44, 9]);
  assert.equal(want.text, 'OK');
  const got = runCircuit(program);
  assert.deepEqual(got.outputs, want.outputs);
  assert.equal(got.text, 'OK');
});

test('the gate-level CPU prints the Fibonacci numbers in decimal on its terminal', () => {
  const program = assemble(SAMPLE_PROGRAMS.find((s) => s.id === 'fibtext')!.src);
  assert.ok(program.op.length <= 64, `${program.op.length} instructions`);
  const want = emulate(program.op, program.arg, 5000);
  assert.equal(want.text, '0 1 1 2 3 5 8 13 21 34 55 89 144 233 ');
  const got = runCircuit(program, 5000);
  assert.ok(got.halted);
  assert.equal(got.text, want.text);
  assert.equal(got.cycles, want.steps);
});

test('memory-mapped keyboard: the gate-level calculator and echo answer typed keys like the model', () => {
  const adder = assemble(SAMPLE_PROGRAMS.find((x) => x.id === 'adder')!.src);
  for (const [keys, text] of [['34', '3+4=7\n'], ['95', '9+5=14\n'], ['0012', '0+0=0\n1+2=3\n']]) {
    const want = emulate(adder.op, adder.arg, 400, keys);
    assert.equal(want.text, text, `model: ${keys}`);
    const got = runCircuit(adder, 400, keys);
    assert.equal(got.text, text, `circuit: ${keys}`);
  }
  const echo = assemble(SAMPLE_PROGRAMS.find((x) => x.id === 'echo')!.src);
  const got = runCircuit(echo, 200, 'HI THERE');
  assert.equal(got.text, 'HI THERE');
  assert.equal(got.sim.keysWaiting('kbd'), '', 'every key was read exactly once');
  // Writing to address 15 still goes to RAM; only reads come from the keyboard.
  const io = assemble('LDI 7\nST KEY\nLD KEY\nOUT\nHLT');
  assert.deepEqual(emulate(io.op, io.arg, 100, 'A').outputs, [65]);
  assert.deepEqual(runCircuit(io, 100, 'A').outputs, [65]);
});
