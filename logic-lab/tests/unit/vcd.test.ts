import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WaveSample, WaveSignal } from '../../src/store/simctl.ts';
import { toVCD } from '../../src/store/vcd.ts';

test('waveforms as a VCD file', () => {
  const signals: WaveSignal[] = [
    { id: 'clk', label: 'CLK', kind: 'clock', pin: 'o' },
    { id: 'n', label: '计 数', kind: 'num', pin: 'i', width: 4 }
  ];
  const samples: WaveSample[] = [
    { t: 0, d: 0, v: { clk: 0 }, n: { n: 0 } },
    { t: 1, d: 0, v: { clk: 1 }, n: { n: 5 } },
    { t: 1, d: 0, v: { clk: 1 }, n: { n: 6 } }, // same tick: 1ps later
    { t: 2, d: 0, v: { clk: 2 }, n: { n: -1 } }
  ];
  const vcd = toVCD(signals, samples, 'my circuit');
  assert.match(vcd, /\$timescale 1ps \$end/);
  assert.match(vcd, /\$scope module my_circuit \$end/);
  assert.match(vcd, /\$var wire 1 ! CLK \$end/);
  assert.match(vcd, /\$var wire 4 " 计_数 \[3:0\] \$end/);
  const body = vcd.slice(vcd.indexOf('$enddefinitions $end'));
  assert.equal(
    body,
    ['$enddefinitions $end', '#0', '$dumpvars', '0!', 'b0 "', '$end', '#1000', '1!', 'b101 "', '#1001', 'b110 "', '#2000', 'x!', 'bxxxx "', '#3000', ''].join('\n')
  );
  assert.equal(toVCD(signals, []).endsWith('$enddefinitions $end\n'), true);
});
