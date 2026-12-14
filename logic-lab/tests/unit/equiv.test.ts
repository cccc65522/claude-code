// Equivalence checking: the BDD package, the Boolean model of a circuit (checked against the
// simulator), proofs, and counterexamples (shortest, and reproduced on the simulator).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bdd, BddLimitError } from '../../src/engine/bdd.ts';
import { compile } from '../../src/engine/compile.ts';
import { checkEquivalence, EquivError, runModel, runSimulator, type Design } from '../../src/engine/equiv.ts';
import { EXAMPLES } from '../../src/engine/examples.ts';
import type { PartKind, Project } from '../../src/engine/types.ts';
import { toVerilog } from '../../src/engine/verilog.ts';
import { importVerilog } from '../../src/engine/vimport.ts';

const SUPPORTED = ['half-adder', 'adder4', 'adder-bus', 'bus-chip', 'counter4', 'decimal', 'rom7', 'cpu', 'traffic', 'hazard'];
const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const design = (project: Project, name = 'x', circuit?: string): Design => ({ project, name, circuit });
const verilog = (src: string, name = 'Verilog') => design(importVerilog(src).project, name);

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;

test('BDDs are canonical: equal functions are equal nodes', () => {
  const b = new Bdd();
  const [x, y, z] = [0, 1, 2].map((v) => b.variable(v));
  assert.equal(b.and(x, y), b.and(y, x));
  assert.equal(b.not(b.and(x, y)), b.or(b.not(x), b.not(y)));
  assert.equal(b.xor(b.xor(x, y), y), x);
  assert.equal(b.or(b.and(x, y), b.and(x, b.not(y))), x);
  assert.equal(b.and(x, b.not(x)), 0);
  // Majority: 4 of the 8 assignments.
  const maj = b.orAll([b.and(x, y), b.and(y, z), b.and(x, z)]);
  assert.equal(b.satCount(maj, 3), 4);
  assert.equal(b.satCount(1, 3), 8);
  // ∃y. maj = x ∨ z; andExists is ∃ of the conjunction.
  assert.equal(b.exists(maj, b.cube([1])), b.or(x, z));
  assert.equal(b.andExists(maj, b.not(z), b.cube([1, 2])), b.exists(b.and(maj, b.not(z)), b.cube([1, 2])));
  // Renaming keeps the function's shape.
  const w = b.variable(3);
  assert.equal(b.rename(b.and(x, z), new Map([[2, 3]])), b.and(x, w));
  const sat = b.satOne(b.and(x, b.not(z)))!;
  assert.equal(b.evaluate(b.and(x, b.not(z)), (v) => sat.get(v) ?? 0), 1);
  assert.equal(b.satOne(0), null);
  // The node limit is enforced.
  const small = new Bdd(40);
  assert.throws(() => small.andAll(Array.from({ length: 20 }, (_, i) => small.xor(small.variable(i), small.variable(i + 20)))), BddLimitError);
});

test('the Boolean model of every supported example matches the simulator cycle by cycle', () => {
  for (const id of SUPPORTED) {
    const project = example(id);
    const inputs = compile(project).comps.filter((c) => c.root && (c.kind === 'in' || c.kind === 'button' || c.kind === 'bin'));
    // Rare resets for a while (so counters get far), then anything goes.
    const seq = Array.from({ length: 300 }, (_, t) =>
      Object.fromEntries(inputs.map((c) => [c.part.label?.trim() || c.part.id, c.kind === 'bin' || rnd() < (t < 150 ? 0.08 : 0.5) ? Math.floor(rnd() * (1 << c.outs.length)) : 0]))
    );
    assert.deepEqual(runModel(design(project), seq), runSimulator(design(project), seq), id);
  }
});

test('every example is proven equivalent to its Verilog export imported back', () => {
  for (const id of SUPPORTED) {
    const project = example(id);
    const v = toVerilog(project, 'main', { ticks: 50 });
    const back = importVerilog(v.code + '\n' + v.testbench).project;
    const rename = Object.fromEntries(v.ports.filter((p) => p.part).map((p) => [p.name, p.part!.label?.trim() || p.part!.id]));
    const r = checkEquivalence(design(project, '原电路'), design(back, '导入'), { rename });
    assert.equal(r.verdict, 'equivalent', `${id}: ${r.reason ?? JSON.stringify(r.trace)}`);
    assert.deepEqual(r.onlyA, [], id);
    assert.deepEqual(r.onlyB, [], id);
  }
  // The decimal counter has exactly ten reachable states, the 4-bit counter sixteen.
  const states = (id: string) => {
    const p = example(id);
    return checkEquivalence(design(p), design(p)).states;
  };
  assert.equal(states('decimal'), 10);
  assert.equal(states('counter4'), 16);
});

test('a changed gate is found, with an input sequence that shows it on the simulator', () => {
  const swap: Partial<Record<PartKind, PartKind>> = { and: 'or', or: 'and', xor: 'xnor', xnor: 'xor', nand: 'nor', nor: 'nand' };
  let mutants = 0;
  for (const id of SUPPORTED) {
    const base = example(id);
    const gates = [base.main, ...base.chips].flatMap((c) => c.parts.filter((p) => swap[p.kind]).map((p) => [c.id, p.id] as const));
    for (const [cid, pid] of gates.slice(0, 5)) {
      const mutant = example(id);
      const part = [mutant.main, ...mutant.chips].find((c) => c.id === cid)!.parts.find((p) => p.id === pid)!;
      part.kind = swap[part.kind]!;
      const r = checkEquivalence(design(base, '原'), design(mutant, '改'));
      assert.equal(r.verdict, 'different', `${id}/${pid}`);
      const last = r.trace!.at(-1)!;
      assert.ok(r.mismatch!.length > 0 && r.mismatch!.every((o) => last.a[o] !== last.b[o]), `${id}/${pid}`);
      // Shortest: the designs agree on every earlier cycle.
      for (const row of r.trace!.slice(0, -1)) assert.deepEqual(row.a, row.b, `${id}/${pid}`);
      mutants++;
    }
  }
  assert.ok(mutants >= 30, `${mutants} mutants`);
});

test('a counter that wraps one step late differs after exactly 11 cycles', () => {
  const good = `module c(input clk, input rst, output reg [3:0] n);
  always @(posedge clk or posedge rst) if (rst) n <= 0; else if (n == 9) n <= 0; else n <= n + 1;
endmodule`;
  const r = checkEquivalence(verilog(good, '对'), verilog(good.replace('n == 9', 'n == 10'), '错'));
  assert.equal(r.verdict, 'different');
  assert.equal(r.trace!.length, 11);
  assert.deepEqual(r.mismatch, ['n']);
  assert.deepEqual(r.trace!.at(-1)!.a, { n: '0000' });
  assert.deepEqual(r.trace!.at(-1)!.b, { n: '1010' });
  // Written differently, still the same machine.
  const same = checkEquivalence(verilog(good), verilog(good.replace('n + 1', '4\'d1 + n').replace('if (rst) n <= 0;', 'if (rst) n <= 4\'b0000;')));
  assert.equal(same.verdict, 'equivalent');
  assert.equal(same.states, 10);
});

test('a chip is checked against a Verilog specification', () => {
  const adder = example('adder4');
  const fa = checkEquivalence(design(adder, '全加器', 'fa'), verilog('module fa(input A, input B, input Cin, output S, output Cout);\n  assign {Cout, S} = A + B + Cin;\nendmodule'));
  assert.equal(fa.verdict, 'equivalent');
  assert.deepEqual(
    fa.inputs.map((p) => p.label),
    ['A', 'B', 'Cin']
  );

  // The BCD decoder of the decimal counter against a case statement with one wrong glyph.
  const glyphs = ['0111111', '0000110', '1011011', '1001111', '1100110', '1101101', '1111101', '0000111', '1111111', '1101111'];
  const spec = (gs: string[]) => `module bcd7(input D3, input D2, input D1, input D0, output a, output b, output c, output d, output e, output f, output g);
  reg [6:0] s;
  always @* case ({D3, D2, D1, D0})
${gs.map((x, i) => `    4'd${i}: s = 7'b${x};`).join('\n')}
    default: s = 7'b0000000;
  endcase
  assign {g, f, e, d, c, b, a} = s;
endmodule`;
  const decimal = example('decimal');
  const ok = checkEquivalence(design(decimal, '译码器', 'bcd7'), verilog(spec(glyphs)));
  // The decoder only has to be right for 0–9: 10–15 may differ.
  if (ok.verdict === 'different') assert.ok(ok.trace![0].inputs.D3 === 1 && (ok.trace![0].inputs.D2 === 1 || ok.trace![0].inputs.D1 === 1), JSON.stringify(ok.trace));
  const wrong = glyphs.slice();
  wrong[7] = '0100111'; // a 7 with a stray segment f
  const r = checkEquivalence(design(decimal, '译码器', 'bcd7'), verilog(spec(wrong)));
  assert.equal(r.verdict, 'different');
  const row = r.trace![0];
  const n = row.inputs.D3 * 8 + row.inputs.D2 * 4 + row.inputs.D1 * 2 + row.inputs.D0;
  assert.ok(n === 7 || n >= 10, `input ${n}`);
});

test('ports are matched by name, then by order; problems are explained', () => {
  const xorA = verilog('module a(input x, input y, output z);\n  assign z = x ^ y;\nendmodule', 'A');
  const xorB = verilog('module b(input p, input q, output r);\n  assign r = (p | q) & ~(p & q);\nendmodule', 'B');
  assert.throws(() => checkEquivalence(xorA, xorB), (e: Error) => e instanceof EquivError && /没有同名的输出/.test(e.message));
  const r = checkEquivalence(xorA, xorB, { pairByOrder: true });
  assert.equal(r.verdict, 'equivalent');
  assert.deepEqual(r.paired, [
    ['x', 'p'],
    ['y', 'q'],
    ['z', 'r']
  ]);
  assert.equal(checkEquivalence(xorA, xorB, { rename: { p: 'x', q: 'y', r: 'z' } }).verdict, 'equivalent');
  // An input only one side has is still a free input: the other side must not care.
  const withEn = verilog('module a(input x, input y, input en, output z);\n  assign z = en ? x ^ y : x ^ y;\nendmodule');
  const r2 = checkEquivalence(xorA, withEn);
  assert.equal(r2.verdict, 'equivalent');
  assert.deepEqual(r2.onlyB, ['en']);
  assert.throws(
    () => checkEquivalence(xorA, verilog('module w(input [1:0] x, input y, output z);\n  assign z = x[0] ^ y;\nendmodule')),
    /位宽不同/
  );
  const unsupported = (id: string, re: RegExp) => assert.throws(() => checkEquivalence(design(example(id)), design(example(id))), re, id);
  unsupported('sr-latch', /反馈回路/);
  unsupported('tristate', /三态/);
  unsupported('cpu8', /终端/);
});

test('a register file and a RAM written by the inputs', () => {
  const rf = `module rf(input clk, input we, input [1:0] wa, input [1:0] ra, input [2:0] d, output [2:0] q);
  reg [2:0] m [0:3];
  always @(posedge clk) if (we) m[wa] <= d;
  assign q = m[ra];
endmodule`;
  // The same memory, with the write written as a case statement.
  const rf2 = `module rf(input clk, input we, input [1:0] wa, input [1:0] ra, input [2:0] d, output [2:0] q);
  reg [2:0] r0, r1, r2, r3;
  always @(posedge clk) if (we) case (wa) 0: r0 <= d; 1: r1 <= d; 2: r2 <= d; default: r3 <= d; endcase
  assign q = ra == 0 ? r0 : ra == 1 ? r1 : ra == 2 ? r2 : r3;
endmodule`;
  const r = checkEquivalence(verilog(rf), verilog(rf2));
  assert.equal(r.verdict, 'equivalent');
  assert.equal(r.states, 2 ** 12);
  // A write to slot 3 that also clobbers slot 2 shows up after a write and a read: two cycles.
  const bug = checkEquivalence(verilog(rf), verilog(rf2.replace('default: r3 <= d;', 'default: begin r2 <= d; r3 <= d; end')));
  assert.equal(bug.verdict, 'different');
  assert.equal(bug.trace!.length, 2);
  assert.equal(bug.trace![0].inputs.we, 1);
  assert.equal(bug.trace![0].inputs.wa, 3);
  assert.equal(bug.trace![1].inputs.ra, 2);
  // A register that is never written floats: the check says so instead of guessing.
  assert.throws(() => checkEquivalence(verilog(rf), verilog(rf2.replace('default: r3 <= d;', ''))), /没有接上/);
});
