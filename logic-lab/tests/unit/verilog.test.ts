// Verilog export. The structural tests always run; the cross-checks run the exported
// code in Icarus Verilog (when `iverilog` is installed) and compare it with 门道's own
// simulator: truth tables, tick-by-tick outputs and the 门道-8 terminal.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compile } from '../../src/engine/compile.ts';
import { assemble, cpu8Project, emulate, SAMPLE_PROGRAMS } from '../../src/engine/cpu8.ts';
import { EXAMPLES } from '../../src/engine/examples.ts';
import { Simulator } from '../../src/engine/sim.ts';
import type { Project } from '../../src/engine/types.ts';
import type { Val } from '../../src/engine/values.ts';
import { identifier, toVerilog, type VerilogOptions, type VerilogPort } from '../../src/engine/verilog.ts';

const hasIverilog = spawnSync('iverilog', ['-V']).status === 0;
const needsIverilog = { skip: hasIverilog ? false : 'iverilog is not installed' };

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();

/** Compile and run the export with Icarus Verilog; returns stdout and the compiler's warnings. */
function runIverilog(project: Project, opts: VerilogOptions = {}): { out: string; warnings: string; code: string } {
  const r = toVerilog(project, 'main', opts);
  const dir = mkdtempSync(join(tmpdir(), 'mendao-v-'));
  try {
    writeFileSync(join(dir, `${r.top}.v`), r.code);
    writeFileSync(join(dir, `${r.top}_tb.v`), r.testbench);
    const c = spawnSync('iverilog', ['-Wall', '-o', 'sim', `${r.top}.v`, `${r.top}_tb.v`], { cwd: dir });
    assert.equal(c.status, 0, `iverilog failed:\n${c.stderr}\n${r.code}`);
    const out = execFileSync('vvp', ['-n', 'sim'], { cwd: dir, timeout: 30_000 }).toString();
    return { out, warnings: c.stderr.toString(), code: r.code };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('labels become identifiers', () => {
  assert.equal(identifier('进位 C'), 'C');
  assert.equal(identifier('Q̄'), 'Q_n');
  assert.equal(identifier('2x'), '_2x');
  assert.equal(identifier('a-b.c'), 'a_b_c');
  assert.equal(identifier('停机'), null);
  assert.equal(identifier(undefined), null);
});

test('modules read like the drawing', () => {
  const half = toVerilog(example('half-adder'));
  assert.match(half.code, /module top \(\n {2}input {2}wire A,\n {2}input {2}wire B,\n {2}output wire S,\n {2}output wire C\n\);/);
  assert.match(half.code, /assign S = A \^ B;/);
  assert.match(half.code, /assign C = A & B;/);
  assert.ok(half.exhaustive);

  // One module per chip, chips before the circuits that use them.
  const adder = toVerilog(example('adder4'));
  assert.ok(adder.code.indexOf('module fa') < adder.code.indexOf('module top'));
  assert.match(adder.code, /fa u_F0 \(\.A\(A0\), \.B\(B0\), \.Cin\([^)]*\), \.S\(sum\[0\]\)/);

  // Named tunnels become vectors; registers and memories keep their names.
  const cpu = toVerilog(cpu8Project());
  assert.match(cpu.code, /wire \[3:0\] ADDR;/);
  assert.match(cpu.code, /reg \[7:0\] acc = 8'h0;/);
  assert.match(cpu.code, /always @\(posedge CLK\) if \(ALOAD\) acc <= R;/);
  assert.match(cpu.code, /reg \[3:0\] opRom \[0:63\];/);
  assert.match(cpu.code, /\$write\("%c", A\)/);
  assert.deepEqual(
    cpu.ports.map((p) => `${p.dir} ${p.name}${p.width > 1 ? `[${p.width}]` : ''}`),
    ['input CLK', 'input kbd_data[8]', 'input kbd_ready', 'output kbd_ack', 'output kbd_clk', 'output PC[6]', 'output A[8]', 'output showOut[8]', 'output halted']
  );
  assert.deepEqual(cpu.warnings, []);
});

test('feedback loops get a gate delay', () => {
  const ring = toVerilog(example('ring'));
  assert.match(ring.code, /assign `DELAY /);
  assert.ok(ring.warnings.some((w) => w.includes('反馈回路')));
  assert.doesNotMatch(toVerilog(example('adder4')).code, /DELAY/);
  assert.match(toVerilog(example('decimal')).code, /assign `DELAY ten = T3 & T1;/);
});

test('every example compiles in Icarus Verilog without warnings', needsIverilog, () => {
  for (const ex of EXAMPLES) {
    const { warnings } = runIverilog(ex.build(), { ticks: 20 });
    assert.equal(warnings.trim(), '', ex.id);
  }
});

/** A port's value in 门道's simulator, written the way the testbench prints it (%b, or %d when wide). */
function simPort(sim: Simulator, p: VerilogPort, binary = false): string {
  const part = p.part!;
  const bits: Val[] =
    part.kind === 'num'
      ? sim.busValue(part.id, 'i', p.width)
      : part.kind === 'hex'
        ? [0, 1, 2, 3].map((i) => sim.pinValue(part.id, `d${i}`))
        : part.kind === 'seg7'
          ? 'abcdefg'.split('').map((s) => sim.pinValue(part.id, s))
          : [sim.pinValue(part.id, 'i')];
  if (bits.some((b) => b > 1)) return 'x';
  const n = bits.reduce<number>((s, b, i) => s + (b << i), 0);
  return p.width > 4 && !binary ? String(n) : n.toString(2).padStart(p.width, '0');
}

test('combinational examples: Icarus prints the same truth table as 门道', needsIverilog, () => {
  let checked = 0;
  for (const ex of EXAMPLES) {
    const project = ex.build();
    const r = toVerilog(project);
    if (!r.exhaustive) continue;
    const rows = runIverilog(project)
      .out.split('\n')
      .filter((l) => /^[01xz ]+\|/.test(l));
    const inputs = r.ports.filter((p) => p.role === 'switch' || p.role === 'number');
    const shown = r.ports.filter((p) => p.role === 'out' || p.role === 'display');
    const nbits = inputs.reduce((s, p) => s + p.width, 0);
    assert.equal(rows.length, 1 << nbits, ex.id);
    // 门道: the same input combinations, first input most significant.
    const sim = new Simulator(compile(project));
    rows.forEach((line, row) => {
      sim.reset();
      let shift = nbits;
      for (const p of inputs) {
        shift -= p.width;
        sim.setInput(p.part!.id, (row >> shift) & ((1 << p.width) - 1));
      }
      const stable = sim.settle().stable;
      const got = line.split('|')[1].trim().split(/\s+/);
      shown.forEach((p, k) => {
        const expect = simPort(sim, p, true);
        if (stable && expect !== 'x') assert.equal(got[k], expect, `${ex.id} row ${row}: ${p.name}`);
      });
    });
    checked++;
  }
  assert.ok(checked >= 6, `only ${checked} examples checked`);
});

test('clocked examples: Icarus matches 门道 tick by tick', needsIverilog, () => {
  const TICKS = 120;
  let checked = 0;
  for (const ex of EXAMPLES) {
    const project = ex.build();
    const r = toVerilog(project, 'main', { ticks: TICKS });
    if (r.exhaustive || r.code.includes('$write') || !r.ports.some((p) => p.role === 'clock')) continue;
    // Verilog: the value of each output at each tick, from the $monitor lines.
    const seen: Record<string, string>[] = [];
    let last: Record<string, string> = {};
    const lines = runIverilog(project, { ticks: TICKS }).out.split('\n');
    for (const l of lines) {
      const m = /^(\d+): (.*)$/.exec(l);
      if (!m) continue;
      const t = Number(m[1]);
      while (seen.length < t) seen.push(last);
      last = Object.fromEntries([...m[2].matchAll(/(\w+)=\s*(\S+)/g)].map((x) => [x[1], x[2]]));
    }
    while (seen.length <= TICKS) seen.push(last);
    // 门道.
    const sim = new Simulator(compile(project));
    sim.settle();
    const shown = r.ports.filter((p) => p.role === 'out' || p.role === 'display');
    for (let t = 0; t <= TICKS; t++) {
      if (t > 0) sim.tick();
      for (const p of shown) {
        const expect = simPort(sim, p);
        if (expect === 'x') continue;
        assert.equal(seen[t][p.name], expect, `${ex.id}: ${p.name} at tick ${t}`);
      }
    }
    checked++;
  }
  assert.ok(checked >= 4, `only ${checked} examples checked`);
});

test('门道-8: every sample program prints the same in Icarus Verilog', needsIverilog, () => {
  const inputs: Record<string, string> = { adder: '3497', echo: 'hi\n' };
  for (const s of SAMPLE_PROGRAMS) {
    const prog = assemble(s.src);
    const keys = inputs[s.id] ?? '';
    const expect = emulate(prog.op, prog.arg, 4000, keys);
    assert.ok(expect.halted || s.interactive, s.id);
    const { out } = runIverilog(cpu8Project(prog), { ticks: 2 * 4000, stopOn: 'halted', keys });
    const printed = out.split('\n').slice(1).join('\n'); // first line: VCD notice
    assert.ok(printed.startsWith(expect.text), `${s.id}: expected ${JSON.stringify(expect.text)}, got ${JSON.stringify(printed)}`);
    if (expect.halted) assert.match(printed, /halted = 1/, s.id);
  }
});
