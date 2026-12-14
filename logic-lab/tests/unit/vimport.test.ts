// Verilog import. Two kinds of checks:
// - round trip: every example exported to Verilog and imported again behaves exactly like
//   the original (truth tables, tick-by-tick outputs, the 门道-8 terminal);
// - hand-written RTL: each design runs in Icarus Verilog (when installed) and as an
//   imported circuit in 门道's simulator with the same stimulus; the outputs must agree.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compile } from '../../src/engine/compile.ts';
import { assemble, cpu8Project, emulate, SAMPLE_PROGRAMS } from '../../src/engine/cpu8.ts';
import { EXAMPLES } from '../../src/engine/examples.ts';
import { partBounds } from '../../src/engine/parts.ts';
import { Simulator } from '../../src/engine/sim.ts';
import type { Part, Project } from '../../src/engine/types.ts';
import type { Val } from '../../src/engine/values.ts';
import { toVerilog, type VerilogPort } from '../../src/engine/verilog.ts';
import { importVerilog, VerilogError } from '../../src/engine/vimport.ts';
import { VERILOG_SAMPLES } from '../../src/engine/vsamples.ts';

// Without Icarus Verilog the hand-written designs are still imported and simulated, just not cross-checked.
const hasIverilog = spawnSync('iverilog', ['-V']).status === 0;

const show = (bits: Val[]) => bits.map((b) => '01xzx'[b]).reverse().join('');

/** Bits of an original example's port, MSB first. */
function originalPort(sim: Simulator, p: VerilogPort): string {
  const part = p.part!;
  if (part.kind === 'num') return show(sim.busValue(part.id, 'i', p.width));
  if (part.kind === 'hex') return show([0, 1, 2, 3].map((i) => sim.pinValue(part.id, `d${i}`)));
  if (part.kind === 'seg7') return show('abcdefg'.split('').map((s) => sim.pinValue(part.id, s)));
  return show([sim.pinValue(part.id, 'i')]);
}

/** Bits of an imported design's output port (part P_<name>), MSB first. */
function importedPort(sim: Simulator, project: Project, name: string): string {
  const part = project.main.parts.find((p) => p.id === `P_${name}`)!;
  if (part.kind === 'seg7') return show('abcdefg'.split('').map((s) => sim.pinValue(part.id, s)));
  if (part.kind === 'hex') return show([0, 1, 2, 3].map((i) => sim.pinValue(part.id, `d${i}`)));
  return part.kind === 'num' ? show(sim.busValue(part.id, 'i', part.dbits!)) : show([sim.pinValue(part.id, 'i')]);
}

test('round trip: every example behaves the same after export and import', () => {
  let checks = 0;
  for (const ex of EXAMPLES) {
    const project = ex.build();
    const r = toVerilog(project, 'main', { ticks: 100 });
    const im = importVerilog(`${r.code}\n${r.testbench}`);
    assert.deepEqual(compile(im.project).errors, [], ex.id);
    const a = new Simulator(compile(project));
    const b = new Simulator(compile(im.project));
    const ins = r.ports.filter((p) => p.role === 'switch' || p.role === 'number');
    const outs = r.ports.filter((p) => p.role === 'out' || p.role === 'display');
    const compare = (when: string) => {
      for (const p of outs) {
        const x = originalPort(a, p);
        if (x.includes('x')) continue;
        assert.equal(importedPort(b, im.project, p.name), x, `${ex.id} ${when}: ${p.name}`);
        checks++;
      }
    };
    if (r.exhaustive) {
      const nbits = ins.reduce((s, p) => s + p.width, 0);
      for (let row = 0; row < 1 << nbits; row++) {
        a.reset();
        b.reset();
        let shift = nbits;
        for (const p of ins) {
          shift -= p.width;
          const v = (row >> shift) & ((1 << p.width) - 1);
          a.setInput(p.part!.id, v);
          b.setInput(`P_${p.name}`, v);
        }
        a.settle();
        b.settle();
        compare(`row ${row}`);
      }
    } else if (r.ports.some((p) => p.role === 'clock')) {
      a.settle();
      b.settle();
      for (let t = 0; t <= 200; t++) {
        if (t) {
          a.tick();
          b.tick();
        }
        compare(`tick ${t}`);
      }
    }
  }
  assert.ok(checks > 10_000, `only ${checks} checks`);
});

test('round trip: 门道-8 runs every sample program after export and import', () => {
  const inputs: Record<string, string> = { adder: '3497', echo: 'hi\n' };
  for (const s of SAMPLE_PROGRAMS) {
    const prog = assemble(s.src);
    const keys = inputs[s.id] ?? '';
    const expect = emulate(prog.op, prog.arg, 4000, keys);
    const r = toVerilog(cpu8Project(prog));
    const im = importVerilog(`${r.code}\n${r.testbench}`);
    const part = (kind: Part['kind']) => im.project.main.parts.find((p) => p.kind === kind)!;
    const sim = new Simulator(compile(im.project));
    sim.typeKeys(part('kbd').id, keys);
    sim.settle();
    for (let t = 0; t < 8000 && sim.pinValue('P_halted', 'i') !== 1; t++) sim.tick();
    assert.equal(sim.terminalText(part('term').id), expect.text, s.id);
    if (expect.halted) assert.equal(sim.pinValue('P_halted', 'i'), 1, s.id);
  }
});

test('imported drawings: no overlapping parts, chips in their own circuits', () => {
  for (const ex of EXAMPLES) {
    const r = toVerilog(ex.build());
    const { project } = importVerilog(`${r.code}\n${r.testbench}`);
    for (const c of [project.main, ...project.chips]) {
      const boxes = c.parts.map((p) => partBounds(p, project));
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i], boxes[j]];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          assert.ok(!overlap, `${ex.id}/${c.name}: ${c.parts[i].kind} and ${c.parts[j].kind} overlap`);
        }
    }
  }
  const adder = importVerilog(toVerilog(EXAMPLES.find((e) => e.id === 'adder4')!.build()).code).project;
  assert.deepEqual(
    adder.chips.map((c) => c.name),
    ['fa']
  );
  assert.equal(adder.main.parts.filter((p) => p.kind === 'chip').length, 4);
});

// ---------------------------------------------------------------------------
// Hand-written Verilog

/** Stimulus per tick: input name → value. */
type Stim = (t: number) => Record<string, number>;

/**
 * Run `src` with the given stimulus in Icarus Verilog and, imported, in 门道. Inputs are
 * applied half a tick after each clock edge and outputs sampled a quarter tick later.
 * Returns the rows from 门道 (output values, MSB first, per tick) after checking them
 * against Icarus where it is installed. Bits Icarus prints as x are not compared.
 */
function crossCheck(src: string, ticks: number, stim: Stim): { rows: string[][]; project: Project; warnings: string[] } {
  const im = importVerilog(src);
  const main = im.project.main;
  const width = (p: Part) => (p.kind === 'bin' || p.kind === 'num' ? p.dbits! : p.kind === 'seg7' ? 7 : p.kind === 'hex' ? 4 : 1);
  const inputs = main.parts.filter((p) => p.id.startsWith('P_') && (p.kind === 'in' || p.kind === 'bin' || p.kind === 'clock'));
  const outputs = main.parts.filter((p) => p.id.startsWith('P_') && ['out', 'num', 'seg7', 'hex'].includes(p.kind));
  const clock = inputs.find((p) => p.kind === 'clock');

  const sim = new Simulator(compile(im.project));
  sim.settle();
  const rows: string[][] = [];
  for (let t = 0; t < ticks; t++) {
    for (const [k, v] of Object.entries(stim(t))) assert.ok(sim.setInput(`P_${k}`, v), `no input ${k}`);
    sim.settle();
    rows.push(outputs.map((p) => importedPort(sim, im.project, p.label!)));
    if (clock) sim.tick();
  }

  if (hasIverilog) {
    const range = (w: number) => (w > 1 ? `[${w - 1}:0] ` : '');
    const L = ['`timescale 1ns / 1ps', 'module tb;'];
    for (const p of inputs) L.push(`  reg ${range(width(p))}${p.label} = 0;`);
    for (const p of outputs) L.push(`  wire ${range(width(p))}${p.label};`);
    L.push(`  ${im.top} dut (${[...inputs, ...outputs].map((p) => `.${p.label}(${p.label})`).join(', ')});`);
    if (clock) L.push(`  always #1 ${clock.label} = ~${clock.label};`);
    L.push('  initial begin');
    for (let t = 0; t < ticks; t++) {
      const set = Object.entries(stim(t)).map(([k, v]) => `${k} = ${v};`);
      L.push(`    #0.5${set.length ? ` ${set.join(' ')}` : ';'}`);
      L.push(`    #0.25 $display("${outputs.map(() => '%b').join(' ')}", ${outputs.map((p) => p.label).join(', ')});`);
      L.push('    #0.25;');
    }
    L.push('    $finish;', '  end', 'endmodule');
    const dir = mkdtempSync(join(tmpdir(), 'mendao-vi-'));
    try {
      writeFileSync(join(dir, 'design.v'), src);
      writeFileSync(join(dir, 'tb.v'), L.join('\n'));
      const c = spawnSync('iverilog', ['-o', 'sim', 'design.v', 'tb.v'], { cwd: dir });
      assert.equal(c.status, 0, `iverilog failed:\n${c.stderr}`);
      const lines = execFileSync('vvp', ['-n', 'sim'], { cwd: dir, timeout: 30_000 })
        .toString()
        .split('\n')
        .filter((l) => /^[01xz ]+$/.test(l) && l.trim());
      assert.equal(lines.length, ticks);
      lines.forEach((line, t) => {
        line.split(' ').forEach((want, k) => {
          const got = rows[t][k];
          const ok = [...want].every((ch, i) => ch === 'x' || ch === got[i]);
          assert.ok(ok, `tick ${t}, ${outputs[k].label}: Icarus ${want}, 门道 ${got}`);
        });
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return { rows, project: im.project, warnings: im.warnings };
}

/** Every combination of the inputs, first input most significant. */
const exhaustive =
  (inputs: [string, number][]): Stim =>
  (t) => {
    const out: Record<string, number> = {};
    let shift = inputs.reduce((s, [, w]) => s + w, 0);
    for (const [name, w] of inputs) {
      shift -= w;
      out[name] = (t >> shift) & ((1 << w) - 1);
    }
    return out;
  };

const parts = (p: Project, kind: Part['kind']) => [p.main, ...p.chips].flatMap((c) => c.parts).filter((x) => x.kind === kind);

test('counter with asynchronous reset and enable becomes a register', () => {
  const src = `
module counter #(parameter W = 4) (
  input clk, input rst, input en,
  output reg [W-1:0] q,
  output wrap
);
  always @(posedge clk or posedge rst)
    if (rst) q <= 0;
    else if (en) q <= q + 1'b1;
  assign wrap = en & (&q);
endmodule`;
  const stim = (t: number) => ({ rst: t < 2 || t === 40 ? 1 : 0, en: t % 7 === 3 ? 0 : 1 });
  const { rows, project } = crossCheck(src, 60, stim);
  const reg = parts(project, 'reg');
  assert.equal(reg.length, 1);
  assert.equal(reg[0].label, 'q');
  const wired = (pin: string) => project.main.wires.some((w) => (w.a.part === reg[0].id && w.a.pin === pin) || (w.b.part === reg[0].id && w.b.pin === pin));
  assert.ok(wired('en') && wired('clr'), 'enable and reset use the register pins');
  // JavaScript model: rising edges on odd ticks see the inputs of the tick before; reset acts at once.
  let q = 0;
  rows.forEach((row, t) => {
    if (t % 2 === 1 && stim(t - 1).en && !stim(t - 1).rst) q = (q + 1) & 15;
    if (stim(t).rst) q = 0;
    assert.deepEqual(row, [q.toString(2).padStart(4, '0'), String(stim(t).en & Number(q === 15))], `tick ${t}`);
  });
});

test('combinational ALU with case, arithmetic and comparison', () => {
  const src = `
module alu (input [3:0] a, input [3:0] b, input [1:0] op, output reg [3:0] y, output zero, output lt, output [4:0] sum);
  always @* begin
    case (op)
      2'b00: y = a + b;
      2'b01: y = a - b;
      2'b10: y = a & b;
      default: y = a ^ b;
    endcase
  end
  assign zero = (y == 0);
  assign lt = a < b;
  assign sum = a + b;
endmodule`;
  const { rows } = crossCheck(src, 1024, exhaustive([['a', 4], ['b', 4], ['op', 2]]));
  // Spot check against JavaScript: a = 9, b = 12, op = 1 (subtract).
  const row = rows[(9 << 6) | (12 << 2) | 1];
  assert.deepEqual(row, [((9 - 12) & 15).toString(2).padStart(4, '0'), '0', '1', '10101']);
});

test('state machine with localparams and a synchronous reset', () => {
  const src = `
// Moore machine: found = 1 after the input sequence 1011.
module seqdet (input clk, input rst, input din, output found);
  localparam S0 = 3'd0, S1 = 3'd1, S2 = 3'd2, S3 = 3'd3, S4 = 3'd4;
  reg [2:0] state;
  always @(posedge clk) begin
    if (rst) state <= S0;
    else case (state)
      S0: state <= din ? S1 : S0;
      S1: state <= din ? S1 : S2;
      S2: state <= din ? S3 : S0;
      S3: state <= din ? S4 : S2;
      S4: state <= din ? S1 : S2;
      default: state <= S0;
    endcase
  end
  assign found = (state == S4);
endmodule`;
  const bits = '1011011010110011011';
  const { rows } = crossCheck(src, 2 * bits.length + 4, (t) => ({ rst: t < 2 ? 1 : 0, din: t < 2 ? 0 : Number(bits[((t - 2) >> 1) % bits.length]) }));
  assert.ok(rows.some((r) => r[0] === '1'));
});

test('shift register with an initial value and a feedback tap', () => {
  const src = `
module lfsr (input clk, output reg [7:0] r = 8'h1, output msb);
  always @(posedge clk) r <= {r[6:0], r[7] ^ r[5] ^ r[4] ^ r[3]};
  assign msb = r[7];
endmodule`;
  const { rows } = crossCheck(src, 40, () => ({}));
  // JavaScript model of the same LFSR: a new value on every rising edge (odd ticks).
  let r = 1;
  rows.forEach((row, t) => {
    if (t > 0 && t % 2 === 1) r = ((r << 1) & 255) | (((r >> 7) ^ (r >> 5) ^ (r >> 4) ^ (r >> 3)) & 1);
    assert.equal(row[0], r.toString(2).padStart(8, '0'), `tick ${t}`);
  });
});

test('parameterized modules become one chip per parameter value', () => {
  const src = `
module addn #(parameter N = 2) (input [N-1:0] a, input [N-1:0] b, output [N:0] s);
  assign s = a + b;
endmodule
module two (input [2:0] x, input [2:0] y, input [1:0] z, output [3:0] s3, output [2:0] s2, output [5:0] p);
  addn #(.N(3)) u3 (.a(x), .b(y), .s(s3));
  addn #(2) u2 (z, x[1:0], s2);
  assign p = x * y;
endmodule`;
  const { project } = crossCheck(src, 256, exhaustive([['x', 3], ['y', 3], ['z', 2]]));
  assert.deepEqual(project.chips.map((c) => c.name).sort(), ['addn(N=2)', 'addn(N=3)']);
});

test('memories: register file, RAM and ROM', () => {
  const rf = `
module rf (input clk, input we, input [1:0] wa, input [3:0] wd, input [1:0] ra, input [1:0] rb, output [3:0] qa, output [3:0] qb);
  reg [3:0] m [0:3];
  integer i;
  initial for (i = 0; i < 4; i = i + 1) m[i] = i + 5;
  always @(posedge clk) if (we) m[wa] <= wd;
  assign qa = m[ra];
  assign qb = m[rb];
endmodule`;
  crossCheck(rf, 80, (t) => ({ we: t % 3 === 0 ? 1 : 0, wa: (t >> 2) & 3, wd: (t * 7) & 15, ra: t & 3, rb: (t >> 1) & 3 }));

  const mem = `
module mem (input clk, input we, input [3:0] addr, input [7:0] din, output [7:0] dout, output [3:0] sq);
  reg [7:0] ram [0:15];
  reg [3:0] rom [0:15];
  integer i;
  initial for (i = 0; i < 16; i = i + 1) begin ram[i] = 0; rom[i] = (i * i) % 16; end
  always @(posedge clk) if (we) ram[addr] <= din;
  assign dout = ram[addr];
  assign sq = rom[addr];
endmodule`;
  const { project } = crossCheck(mem, 80, (t) => ({ we: t < 40 ? 1 : 0, addr: (t * 5) & 15, din: (t * 37) & 255 }));
  assert.equal(parts(project, 'ram').length, 1);
  assert.deepEqual(parts(project, 'rom')[0].data, Array.from({ length: 16 }, (_, i) => (i * i) % 16));
});

test('tri-state bus, gate primitives, shifts and a variable bit select', () => {
  const bus = `
module bus (input a, input b, input sa, input sb, output y, output n);
  wire w;
  bufif1 (w, a, sa);
  assign w = sb ? b : 1'bz;
  nand g1 (n, a, b, sa);
  assign y = w;
endmodule`;
  const { project } = crossCheck(bus, 16, exhaustive([['a', 1], ['b', 1], ['sa', 1], ['sb', 1]]));
  assert.equal(parts(project, 'tri').length, 2);
  assert.equal(parts(project, 'nand')[0].n, 3);

  const shifter = `
module shifter (input [7:0] d, input [2:0] s, input dir, output [7:0] y, output bit_s);
  assign y = dir ? d >> s : d << s;
  assign bit_s = d[s];
endmodule`;
  crossCheck(shifter, 4096, exhaustive([['d', 8], ['s', 3], ['dir', 1]]));
});

test('a terminal from $write("%c", ...)', () => {
  const src = `
module hello (input clk, output done);
  reg [2:0] i = 0;
  reg [7:0] text [0:4];
  initial begin
    text[0] = "H"; text[1] = "e"; text[2] = "l"; text[3] = "l"; text[4] = "o";
  end
  always @(posedge clk)
    if (i < 5) begin
      $write("%c", text[i]);
      i <= i + 1;
    end
  assign done = i == 5;
endmodule`;
  const im = importVerilog(src);
  const sim = new Simulator(compile(im.project));
  sim.settle();
  for (let t = 0; t < 30; t++) sim.tick();
  assert.equal(sim.terminalText(parts(im.project, 'term')[0].id), 'Hello');
  assert.equal(sim.pinValue('P_done', 'i'), 1);
});

test('the samples in the import dialog build without warnings and match Icarus', () => {
  const din = 0b1011_0110_1110_1001_1011_0001_0111_0110;
  const stims: Record<string, [number, Stim]> = {
    counter7: [40, (t) => ({ rst: t === 0 || t === 23 ? 1 : 0 })],
    seqdet: [64, (t) => ({ rst: t === 0 || t === 40 ? 1 : 0, din: (din >>> t % 32) & 1 })],
    alu: [1024, exhaustive([['a', 4], ['b', 4], ['op', 2]])],
    lfsr: [300, () => ({})],
    adder: [256, exhaustive([['a', 4], ['b', 4]])]
  };
  for (const s of VERILOG_SAMPLES) {
    if (s.id === 'hello') {
      // $write would interleave with the $display lines, so check the terminal directly.
      const im = importVerilog(s.src);
      assert.deepEqual(im.warnings, []);
      const sim = new Simulator(compile(im.project));
      sim.settle();
      for (let t = 0; t < 60; t++) sim.tick();
      assert.equal(sim.terminalText(parts(im.project, 'term')[0].id), 'Hello, Verilog!');
      continue;
    }
    const [ticks, stim] = stims[s.id];
    assert.ok(stim, `no stimulus for sample ${s.id}`);
    assert.deepEqual(crossCheck(s.src, ticks, stim).warnings, [], s.id);
  }
  // A seven-segment output becomes a display.
  const counter = importVerilog(VERILOG_SAMPLES.find((s) => s.id === 'counter7')!.src);
  assert.equal(parts(counter.project, 'seg7').length, 1);
});

test('small logic is minimized and inverted signals are named ~x', () => {
  const im = importVerilog(VERILOG_SAMPLES.find((s) => s.id === 'counter7')!.src);
  // The case statement is a 4-input decoder: a two-level AND-OR with shared product terms.
  assert.ok(im.stats.gates <= 45, `${im.stats.gates} gates`);
  const labels = new Set(parts(im.project, 'tunnel').map((p) => p.label));
  assert.ok(labels.has('~count[0]'));
  assert.ok([...labels].some((l) => /^count=[01-]{4}$/.test(l!)), 'product terms read like truth-table rows');
  const alu = importVerilog(VERILOG_SAMPLES.find((s) => s.id === 'alu')!.src);
  const aluLabels = new Set(parts(alu.project, 'tunnel').map((p) => p.label));
  assert.ok(aluLabels.has('a[0]^b[0]') && aluLabels.has('op=01'), [...aluLabels].join(' '));
  // XOR-heavy logic stays as XOR gates.
  const adder = importVerilog('module a (input [3:0] x, input [3:0] y, output [3:0] s);\n  assign s = x + y;\nendmodule');
  assert.ok(parts(adder.project, 'xor').length >= 3);
  // A comparison with a constant is one gate.
  const eq = importVerilog('module e (input [5:0] x, output hit);\n  assign hit = x == 6\'d37;\nendmodule');
  assert.equal(eq.stats.gates, 1 + 3, 'one AND and three NOTs');
});

test('warnings and errors point at the line', () => {
  const latch = importVerilog('module l (input en, input d, output reg q);\n  always @* if (en) q = d;\nendmodule');
  assert.ok(latch.warnings.some((w) => w.includes('锁存器') && w.includes('第 2 行')), latch.warnings.join('\n'));

  const error = (src: string) => {
    try {
      importVerilog(src);
    } catch (e) {
      assert.ok(e instanceof VerilogError);
      return `${e.line}: ${e.message}`;
    }
    assert.fail('no error');
  };
  assert.match(error('module m (input a, output y);\n  assign y = a & b;\nendmodule'), /^2: 没有声明 b/);
  assert.match(error('module m (input [3:0] a, input [3:0] b, output [3:0] y);\n\n  assign y = a / b;\nendmodule'), /^3: 除法/);
  assert.match(error('module m (input a, output y)\n  assign y = a;\nendmodule'), /^2: 这里应该是 “;”/);
  assert.match(error('module m (input a, output y);\n  assign y = a;\n'), /endmodule/);
  assert.match(error('module m (input a, output y);\n  sub u (.x(a), .y(y));\nendmodule'), /^2: 找不到模块 sub/);
  const floating = importVerilog('module f (input a, output y);\n  reg r;\n  assign y = a & r;\nendmodule');
  assert.deepEqual(floating.warnings, ['f 第 2 行：r 从来没有被赋值，读到的是悬空的值']);
});
