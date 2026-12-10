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
    fib: [0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233],
    countdown: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    multiply: [42],
    sum: [10, 19, 27, 34, 40, 45, 49, 52, 54, 55]
  };
  for (const s of SAMPLE_PROGRAMS) {
    const p = assemble(s.src);
    const r = emulate(p.op, p.arg);
    assert.ok(r.halted, s.id);
    assert.deepEqual(r.outputs, expect[s.id], s.id);
  }
});

/** Run the gate-level CPU until it halts, recording the output register after every OUT. */
function runCircuit(program: Program, maxCycles = 600) {
  const project = cpu8Project(program);
  const nl = compile(project);
  assert.deepEqual(nl.errors, []);
  const sim = new Simulator(nl);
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
  return { outputs, cycles, halted: sim.pinValue('halted', 'i') === 1, a: bus('showA', 8), sim, nl };
}

test('gate-level CPU runs every sample program exactly like the reference model', () => {
  for (const s of SAMPLE_PROGRAMS) {
    const program = assemble(s.src);
    const want = emulate(program.op, program.arg);
    const got = runCircuit(program);
    assert.ok(got.halted, `${s.id} halts`);
    assert.deepEqual(got.outputs, want.outputs, s.id);
    assert.equal(got.cycles, want.steps, `${s.id}: one instruction per clock cycle`);
    assert.equal(got.a, want.a, `${s.id}: final accumulator`);
  }
});

test('gate-level CPU: subtraction wraps, conditional jumps both ways, RAM keeps 16 bytes', () => {
  const program = assemble(`
        LDI 3
        SUBI 5        ; 3 - 5 = 254
        OUT
        ST 15
        LDI 0
        JZ zero
        OUT           ; skipped
zero:   LD 15
        ADD 15        ; 254 + 254 = 252 (mod 256)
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
  const want = (op: number, zero: boolean) => ({
    imm: op >= 1 && op <= 3,
    useSum: [2, 3, 5, 6].includes(op),
    sub: op === 3 || op === 6,
    aLoad: op >= 1 && op <= 6,
    ramWE: op === 7,
    outLoad: op === 8,
    jump: op === 9 || (op === 10 && zero) || (op === 11 && !zero),
    run: op !== 15,
    halt: op === 15
  });
  for (let op = 0; op < 16; op++) {
    for (const a of [0, 1, 128, 255]) {
      ctl.setInput('op', op);
      ctl.setInput('A', a);
      ctl.settle();
      for (const [sig, v] of Object.entries(want(op, a === 0))) assert.equal(out(sig), v ? 1 : 0, `op ${op} A ${a} ${sig}`);
    }
  }
});
