import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book, val } from './helpers.js';
import { parseAddress } from '../../js/engine/address.js';

// Lookups and criteria functions share an index per range within one recalculation
// (functions.js, "per-recalculation indexes"). These tests check that the index is really
// shared and that it never changes a result: `indexes: false` gives the plain scan to compare.

function set(wb, cells) {
  const sheetId = wb.sheets[0].id;
  wb.setCells(Object.entries(cells).map(([a, input]) => {
    const p = parseAddress(a);
    return { sheetId, r: p.row, c: p.col, input };
  }));
}

test('one index per range per recalculation, rebuilt after an edit', () => {
  const cells = {};
  for (let r = 1; r <= 300; r++) {
    cells[`A${r}`] = `k${r}`;
    cells[`B${r}`] = String(r * 10);
    cells[`D${r}`] = `=VLOOKUP("k${301 - r}",$A$1:$B$300,2,FALSE)`;
  }
  const wb = book(cells);
  assert.equal(wb.stats.indexBuilds, 1);
  assert.equal(val(wb, 'D1'), 3000);
  assert.equal(val(wb, 'D300'), 10);

  set(wb, { A300: 'renamed' }); // D1 looked up k300
  assert.equal(val(wb, 'D1'), '#N/A');
  assert.equal(wb.stats.indexBuilds, 2);
  set(wb, { B299: '5' }); // D2 looks up k299
  assert.equal(val(wb, 'D2'), 5);
});

test('equals criteria use the index; other criteria and extra conditions still apply', () => {
  const cells = {
    A1: '苹果', A2: '香蕉', A3: '苹果', A4: "'10", A5: '10', A6: 'Apple', A7: '', A8: '苹果',
    B1: '1', B2: '2', B3: '3', B4: '4', B5: '5', B6: '6', B7: '7', B8: '8',
    C1: '9', C2: '9', C3: '1', C4: '9', C5: '9', C6: '9', C7: '9', C8: '9',
    E1: '=SUMIF(A1:A8,"苹果",B1:B8)',
    E2: '=COUNTIF(A1:A8,10)',          // the number 10 and the text "10"
    E3: '=COUNTIF(A1:A8,"apple")',     // case-insensitive
    E4: '=SUMIFS(B1:B8,A1:A8,"苹果",C1:C8,">5")',
    E5: '=COUNTIF(A1:A8,"苹*")',       // wildcard: plain scan
    E6: '=COUNTIF(A1:A8,"")',          // blanks: plain scan
    E7: '=AVERAGEIF(A1:A8,"=苹果",B1:B8)'
  };
  const wb = book(cells);
  assert.deepEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'].map(a => val(wb, a)), [12, 2, 1, 9, 3, 1, 4]);
  assert.ok(wb.stats.indexBuilds >= 1);
});

test('text keys fold case exactly like the wildcard regex and valuesEqual', () => {
  // ς and σ match case-insensitively in a regex (both fold to Σ) but differ in toLowerCase;
  // the Kelvin sign is the other way round. Results must not depend on the index.
  const cells = { A1: 'ς', A2: 'σ', A3: 'Σ', A4: 'K', A5: 'k', A6: 'K',
    C1: '=COUNTIF(A1:A6,"σ")', C2: '=COUNTIF(A1:A6,"k")', C3: '=MATCH("σ",A1:A6,0)', C4: '=MATCH("K",A1:A6,0)',
    C5: '=XLOOKUP("K",A1:A6,A1:A6,"none",0,-1)' };
  const a = book(cells), b = book(cells, { indexes: false });
  for (const ref of ['C1', 'C2', 'C3', 'C4', 'C5']) assert.deepEqual(val(a, ref), val(b, ref), ref);
  assert.equal(val(a, 'C1'), 3);
  assert.equal(val(a, 'C2'), 2);
});

test('random sheets give the same results with and without indexes, also after edits', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const int = n => Math.floor(rnd() * n);
  const KEYS = ['苹果', 'apple', 'Apple', 'k1', 'K1', "'10", '10', '="3"', 'ς', 'σ', 'K', 'k', 'a*b', 'a~b', 'TRUE', '=1/0', '2026-01-05', '', '=UPPER("k1")'];
  const CRITS = ['"苹果"', '"apple"', '10', '"10"', '"=10"', '">5"', '"<>apple"', '"a*"', '"a~*b"', '""', '"<>"', 'TRUE', '"2026-01-05"', '"σ"', '"k"', 'A2'];
  const LOOK = ['"苹果"', '"apple"', '"k1"', '10', '"10"', 'TRUE', '"a*"', 'A3', '""', 'Z99', '"σ"', '"K"'];
  const formula = n => {
    const R = `$A$1:$A$${n}`, T = `$A$1:$C$${n}`, B = `$B$1:$B$${n}`;
    return pick([
      `=VLOOKUP(${pick(LOOK)},${T},${1 + int(3)},FALSE)`,
      `=MATCH(${pick(LOOK)},${R},0)`,
      `=XLOOKUP(${pick(LOOK)},${R},${B},"none",${pick(['0', '2', '1'])},${pick(['1', '-1'])})`,
      `=HLOOKUP(${pick(LOOK)},$A$1:$F$2,2,FALSE)`,
      `=COUNTIF(${R},${pick(CRITS)})`,
      `=SUMIF(${R},${pick(CRITS)},${B})`,
      `=SUMIFS(${B},${R},${pick(CRITS)},$C$1:$C$${n},">2")`,
      `=COUNTIFS(${R},${pick(CRITS)},${B},"<5")`
    ]);
  };
  const keyInput = () => (rnd() < 0.8 ? pick(KEYS) : String(int(12)));
  let compared = 0;
  for (let trial = 0; trial < 40; trial++) {
    const n = 3 + int(15);
    const cells = {};
    for (let r = 1; r <= n; r++) {
      cells[`A${r}`] = keyInput();
      cells[`B${r}`] = String(int(10));
      cells[`C${r}`] = rnd() < 0.1 ? formula(n) : String(int(6)); // formulas inside the ranges too
    }
    for (let r = 1; r <= 12; r++) cells[`${pick(['E', 'F', 'G'])}${r}`] = formula(n);
    const a = book(cells), b = book(cells, { indexes: false });
    for (let step = 0; step < 4; step++) {
      for (let r = 1; r <= Math.max(n, 12); r++) {
        for (const c of 'ABCDEFG') {
          assert.deepEqual(val(a, `${c}${r}`), val(b, `${c}${r}`), `trial ${trial} step ${step} ${c}${r}: ${a.getInput(a.sheets[0].id, r - 1, 'ABCDEFG'.indexOf(c))}`);
          compared++;
        }
      }
      const edit = {};
      for (let e = 0; e < 3; e++) edit[`${pick(['A', 'B', 'C'])}${1 + int(n)}`] = rnd() < 0.6 ? keyInput() : String(int(10));
      set(a, edit);
      set(b, edit);
    }
  }
  assert.ok(compared > 5000);
});

test('a range read only once or twice in a pass is scanned, not indexed', () => {
  const cells = { A1: 'a', A2: 'b', A3: 'a', B1: '=COUNTIF(A1:A3,"a")', B2: '=SUMIF(A1:A3,"b",A1:A3)' };
  const wb = book(cells);
  assert.equal(val(wb, 'B1'), 2);
  assert.equal(wb.stats.indexBuilds, 0);
  set(wb, { B3: '=COUNTIF(A1:A3,"b")', B4: '=COUNTIF(A1:A3,"c")' });
  assert.equal(val(wb, 'B3'), 1);
  // B1 and B2 were not recalculated by that edit (they don't depend on B3:B4): still two reads.
  set(wb, { A3: 'b' }); // now all four read A1:A3 in one pass
  assert.equal(val(wb, 'B3'), 2);
  assert.equal(wb.stats.indexBuilds, 1);
});
