import assert from 'node:assert/strict';
import { test } from 'node:test';
import { truthTable } from '../../src/engine/analyze.ts';
import { compile, findCircuit } from '../../src/engine/compile.ts';
import { EXAMPLES } from '../../src/engine/examples.ts';
import { chipInterface, partSpec } from '../../src/engine/parts.ts';
import { emptyProject } from '../../src/engine/builder.ts';
import { PackageError, packageParts } from '../../src/engine/package.ts';
import { Simulator } from '../../src/engine/sim.ts';
import type { Project } from '../../src/engine/types.ts';

let n = 0;
const newId = (prefix: string) => `${prefix}_t${++n}`;
const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const rows = (p: Project, c = 'main') => {
  const r = truthTable(p, c);
  assert.ok(r.ok);
  return r.ok ? r.table.rows.map((x) => x.join('')) : [];
};

test('packaging the gates of the half adder keeps its behaviour and names the pins', () => {
  const p = example('half-adder');
  const before = rows(p);
  const ids = p.main.parts.map((x) => x.id); // everything: switches and lamps stay outside
  const res = packageParts(p, 'main', ids, { chipId: 'ha', name: '半加器', newId });
  assert.equal(res.inputs, 2);
  assert.equal(res.outputs, 2);
  const chip = res.project.chips.find((c) => c.id === 'ha')!;
  const { inputs, outputs } = chipInterface(chip);
  assert.deepEqual(inputs.map((x) => x.label), ['A', 'B']);
  assert.deepEqual(outputs.map((x) => x.label), ['S', 'C']);
  assert.deepEqual(res.project.main.parts.filter((x) => x.kind === 'chip').map((x) => x.id), [res.instanceId]);
  assert.equal(res.project.main.parts.filter((x) => x.kind === 'xor' || x.kind === 'and').length, 0);
  assert.deepEqual(compile(res.project).errors, []);
  assert.deepEqual(rows(res.project), before);
  assert.deepEqual(rows(res.project, 'ha'), before, 'the chip on its own is a half adder too');
});

test('fan-in and fan-out across the boundary share one interface pin', () => {
  const p = example('half-adder');
  // A feeds both gates: one chip input for A, one for B.
  const gates = p.main.parts.filter((x) => x.kind === 'xor' || x.kind === 'and').map((x) => x.id);
  const res = packageParts(p, 'main', gates, { chipId: 'g', name: 'g', newId });
  const chip = res.project.chips.find((c) => c.id === 'g')!;
  assert.equal(chipInterface(chip).inputs.length, 2);
  // One output driving two lamps → one chip output.
  const q = example('sr-latch');
  const nor = q.main.parts.filter((x) => x.kind === 'nor').map((x) => x.id);
  const r2 = packageParts(q, 'main', [nor[0]], { chipId: 'n', name: 'n', newId });
  // n1 has inputs S and n2's output, and drives the Q̄ lamp and n2.
  assert.equal(r2.inputs, 2);
  assert.equal(r2.outputs, 1);
  const sim = new Simulator(compile(r2.project));
  sim.settle();
  sim.setInput('S', 1);
  sim.settle();
  assert.equal(sim.pinValue('q', 'i'), 1, 'latch still sets through the chip boundary');
  sim.setInput('S', 0);
  sim.settle();
  assert.equal(sim.pinValue('q', 'i'), 1, 'and holds');
});

test('sequential logic: a packaged decimal counter still counts 0–9', () => {
  const p = example('decimal');
  const logic = p.main.parts.filter((x) => x.kind === 'tff' || x.kind === 'and' || x.kind === 'const').map((x) => x.id);
  const res = packageParts(p, 'main', logic, { chipId: 'cnt', name: '十进制计数', newId });
  assert.equal(res.inputs, 1, 'only the clock goes in');
  assert.equal(res.outputs, 4, 'four counter bits come out');
  const sim = new Simulator(compile(res.project));
  sim.settle();
  const digits = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];
  const seen: number[] = [];
  for (let i = 0; i < 48; i++) {
    sim.tick();
    const d = digits.indexOf('abcdefg'.split('').map((s) => sim.pinValue('disp', s)).join(''));
    if (seen[seen.length - 1] !== d) seen.push(d);
  }
  assert.deepEqual(seen.slice(0, 11), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0]);
});

test('packaging inside a chip definition (nested chips)', () => {
  const p = example('adder4');
  const fa = findCircuit(p, 'fa')!;
  const carry = fa.parts.filter((x) => x.id === 'a1' || x.id === 'a2' || x.id === 'o1').map((x) => x.id);
  const res = packageParts(p, 'fa', carry, { chipId: 'carry', name: '进位', newId });
  assert.equal(res.inputs, 4, 'A, B, Cin and A⊕B');
  assert.equal(res.outputs, 1);
  const sim = new Simulator(compile(res.project));
  for (let a = 0; a < 16; a += 3)
    for (let b = 0; b < 16; b += 5) {
      for (let i = 0; i < 4; i++) {
        sim.setInput(`A${i}`, ((a >> i) & 1) as 0 | 1);
        sim.setInput(`B${i}`, ((b >> i) & 1) as 0 | 1);
      }
      sim.settle();
      const sum = [0, 1, 2, 3].reduce((s, i) => s + (sim.pinValue('sum', `d${i}`) << i), 0) + (sim.pinValue('cout', 'i') << 4);
      assert.equal(sum, a + b);
    }
});

test('nothing to package', () => {
  const p = example('half-adder');
  const switches = p.main.parts.filter((x) => x.kind === 'in').map((x) => x.id);
  assert.throws(() => packageParts(p, 'main', switches, { chipId: 'x', name: 'x', newId }), PackageError);
});


test('chips with bus pins: number inputs/displays inside become bus pins outside', () => {
  const p = EXAMPLES.find((e) => e.id === 'bus-chip')!.build();
  const nl = compile(p);
  assert.deepEqual(nl.errors, []);
  const inst = p.main.parts.find((x) => x.id === 'add1')!;
  assert.deepEqual(
    partSpec(inst, p).pins.map((s) => [s.label, s.width ?? 1]),
    [['A', 4], ['B', 4], ['A+B', 5]]
  );
  const sim = new Simulator(nl);
  const read = (id: string) => sim.busValue(id, 'i', 5).reduce<number>((s, v, i) => s + (v << i), 0);
  sim.settle();
  assert.equal(read('XY'), 13);
  assert.equal(read('XZ'), 21);
  sim.setInput('X', 15);
  sim.settle();
  assert.equal(read('XY'), 19);
  // Live values inside an instance, through its path.
  assert.equal(sim.busValue('add2/S', 'i', 5).reduce<number>((s, v, i) => s + (v << i), 0), 27);
});

test('truth tables list a bus bit by bit, most significant bit first', () => {
  const p = EXAMPLES.find((e) => e.id === 'bus-chip')!.build();
  // Two 4-bit inputs = 8 input bits = 256 rows; the 5-bit sum is listed bit by bit.
  const res = truthTable(p, 'add4');
  assert.ok(res.ok);
  if (!res.ok) return;
  assert.deepEqual(res.table.inputs.map((s) => s.label), ['A3', 'A2', 'A1', 'A0', 'B3', 'B2', 'B1', 'B0']);
  assert.deepEqual(res.table.outputs.map((s) => s.label), ['A+B4', 'A+B3', 'A+B2', 'A+B1', 'A+B0']);
  res.table.rows.forEach((row, r) => {
    const sum = (r >> 4) + (r & 15);
    assert.equal(row.map(String).join(''), sum.toString(2).padStart(5, '0'), `row ${r}`);
  });
});

test('packaging across bus wires gives the chip bus pins of the same width', () => {
  const p = emptyProject();
  p.main = {
    id: 'main',
    name: 'm',
    parts: [
      { id: 'addr', kind: 'bin', x: 0, y: 0, rot: 0, dbits: 3, num: 5 },
      { id: 'rom', kind: 'rom', x: 6, y: 0, rot: 0, abits: 3, dbits: 4, data: [1, 2, 3, 4, 5, 6, 7, 8], bus: true },
      { id: 'out', kind: 'num', x: 16, y: 0, rot: 0, dbits: 4 }
    ],
    wires: [
      { id: 'w1', a: { part: 'addr', pin: 'o' }, b: { part: 'rom', pin: 'a' } },
      { id: 'w2', a: { part: 'rom', pin: 'd' }, b: { part: 'out', pin: 'i' } }
    ]
  };
  const res = packageParts(p, 'main', ['rom'], { chipId: 'lut', name: '查表', newId });
  const chip = res.project.chips.find((c) => c.id === 'lut')!;
  const { inputs, outputs } = chipInterface(chip);
  assert.deepEqual(inputs.map((x) => [x.kind, x.dbits]), [['bin', 3]]);
  assert.deepEqual(outputs.map((x) => [x.kind, x.dbits]), [['num', 4]]);
  const nl = compile(res.project);
  assert.deepEqual(nl.errors, []);
  const sim = new Simulator(nl);
  sim.settle();
  assert.equal(sim.busValue('out', 'i', 4).reduce<number>((s, v, i) => s + (v << i), 0), 6);
});
