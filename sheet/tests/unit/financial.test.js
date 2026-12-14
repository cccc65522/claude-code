import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book, val } from './helpers.js';
import { exportXlsx, importXlsx } from '../../js/io/xlsx.js';
import { Workbook } from '../../js/engine/workbook.js';

// Expected values are the worked examples in Excel's documentation for each function (rounded
// as printed there, hence the tolerance), plus a few computed by hand.
function check(cases, cells = {}, tol = 0.005) {
  const wb = book({ ...cells, ...Object.fromEntries(cases.map(([f], i) => [`Z${i + 1}`, '=' + f])) });
  cases.forEach(([f, expected], i) => {
    const got = val(wb, `Z${i + 1}`);
    if (typeof expected === 'number') {
      assert.equal(typeof got, 'number', `${f}: expected ${expected}, got ${got}`);
      assert.ok(Math.abs(got - expected) <= tol, `${f}: expected ${expected}, got ${got}`);
    } else {
      assert.deepEqual(got, expected, f);
    }
  });
  return wb;
}

test('loan payments: PMT, IPMT, PPMT', () => {
  check([
    ['PMT(8%/12, 10, 10000)', -1037.03],
    ['PMT(8%/12, 10, 10000, 0, 1)', -1030.16],
    ['PMT(6%/12, 18*12, 0, 50000)', -129.08],
    ['PMT(4.9%/12, 360, 1000000)', -5307.27], // a 30-year mortgage of 1,000,000 at 4.9%
    ['PMT(0, 10, 1000)', -100],
    ['PMT(0.05, 0, 1000)', '#NUM!'],
    ['PMT(0, 0, 1000)', '#DIV/0!'],
    ['IPMT(10%/12, 1, 36, 8000)', -66.67],
    ['IPMT(10%, 3, 3, 8000)', -292.45],
    ['IPMT(10%, 1, 3, 8000, 0, 1)', 0], // paid at the start: no interest has accrued yet
    ['IPMT(10%, 4, 3, 8000)', '#NUM!'],
    ['IPMT(10%, 0, 3, 8000)', '#NUM!'],
    ['PPMT(10%/12, 1, 24, 2000)', -75.62],
    ['PPMT(8%, 10, 10, 200000)', -27598.05],
    ['PPMT(10%, 2, 3, 8000) + IPMT(10%, 2, 3, 8000)', -3216.92] // the two parts make the payment
  ]);
});

test('every period of a loan splits into interest and principal that add up', () => {
  const cells = {};
  for (let p = 1; p <= 12; p++) {
    cells[`A${p}`] = `=IPMT(6%/12, ${p}, 12, 10000, 0, 1)`;
    cells[`B${p}`] = `=PPMT(6%/12, ${p}, 12, 10000, 0, 1)`;
  }
  const wb = check([
    ['SUM(B1:B12)', -10000], // the principal is fully repaid
    ['SUM(A1:B12) - 12*PMT(6%/12, 12, 10000, 0, 1)', 0], // and each period pays the same total
    ['CUMPRINC(6%/12, 12, 10000, 1, 12, 1)', -10000],
    ['CUMIPMT(6%/12, 12, 10000, 1, 12, 1) - SUM(A1:A12)', 0]
  ], cells, 0.01);
  assert.ok(Math.abs(val(wb, 'A1')) < 1e-9);
});

test('cumulative interest and principal: CUMIPMT, CUMPRINC', () => {
  check([
    ['CUMIPMT(9%/12, 30*12, 125000, 13, 24, 0)', -11135.23],
    ['CUMIPMT(9%/12, 30*12, 125000, 1, 1, 0)', -937.5],
    ['CUMPRINC(9%/12, 30*12, 125000, 13, 24, 0)', -934.11],
    ['CUMPRINC(9%/12, 30*12, 125000, 1, 1, 0)', -68.28],
    ['CUMIPMT(9%/12, 360, 125000, 13.9, 24.2, 0)', -11135.23], // periods are truncated
    ['CUMIPMT(9%/12, 360, 125000, 1, 1, 2)', '#NUM!'], // type must be 0 or 1
    ['CUMIPMT(9%/12, 360, 125000, 0, 1, 0)', '#NUM!'],
    ['CUMIPMT(9%/12, 360, 125000, 5, 4, 0)', '#NUM!'],
    ['CUMIPMT(9%/12, 360, 125000, 1, 361, 0)', '#NUM!'],
    ['CUMIPMT(0, 360, 125000, 1, 1, 0)', '#NUM!'],
    ['CUMPRINC(9%/12, 360, -125000, 1, 1, 0)', '#NUM!']
  ]);
});

test('time value of money: FV, PV, NPER, RATE', () => {
  check([
    ['FV(6%/12, 10, -200, -500, 1)', 2581.40],
    ['FV(12%/12, 12, -1000)', 12682.50],
    ['FV(11%/12, 35, -2000, , 1)', 82846.25],
    ['FV(0, 12, -100, -1000)', 2200],
    ['PV(8%/12, 12*20, 500, , 0)', -59777.15],
    ['PV(0, 10, -100)', 1000],
    ['NPER(12%/12, -100, -1000, 10000, 1)', 59.67],
    ['NPER(1%, -100, -1000, 10000)', 60.08],
    ['NPER(1%, -100, -1000)', -9.58],
    ['NPER(0, -100, 1000)', 10],
    ['NPER(1%, -5, 1000)', '#NUM!'], // paying less than the interest never pays off the loan
    ['RATE(4*12, -200, 8000)', 0.0077015],
    ['RATE(4*12, -200, 8000)*12', 0.0924177],
    ['RATE(360, PMT(4.9%/12, 360, 1000000), 1000000)*12', 0.049],
    ['RATE(10, -100, 1000)', 0], // a zero rate is found exactly
    ['RATE(360, -5307.27, 1000000, 0, 0, 4.9%/12)*12', 0.049],
    ['RATE(10, 100, 1000)', '#NUM!'], // money only comes in: no rate makes it balance
    ['RATE(0, -100, 1000)', '#NUM!']
  ], {}, 0.0051);
});

test('net present value and internal rate of return: NPV, IRR', () => {
  const flows = { A1: '-70000', A2: '12000', A3: '15000', A4: '18000', A5: '21000', A6: '26000', A7: 'n/a', A8: '' };
  check([
    ['NPV(10%, -10000, 3000, 4200, 6800)', 1188.44],
    ['NPV(8%, 8000, 9200, 10000, 12000, 14500) - 40000', 1922.06],
    ['NPV(10%, A2:A6, 5000) + A1', -4361.04] // text and blanks in ranges are skipped
  ], { A1: '-30000', A2: '8000', A3: 'x', A4: '', A5: '9000', A6: '10000' });
  check([
    ['NPV(-1, 100)', '#DIV/0!'],
    ['NPV(10%, "abc")', '#VALUE!'],
    ['IRR(A1:A5)', -0.021245],
    ['IRR(A1:A6)', 0.086631], // text and blanks in the range are skipped
    ['IRR(A1:A8)', 0.086631],
    ['IRR(A1:A3, -10%)', -0.443507],
    ['IRR({-100, 110})', 0.1],
    ['IRR({-1000000000, 1100000000}, 10%)', 0.1], // starting right on the answer, with big amounts
    ['IRR({-0.001, 0.0011})', 0.1], // and with tiny ones
    ['IRR({100, 110})', '#NUM!'], // needs money both out and in
    ['IRR(1/0)', '#DIV/0!'],
    ['NPV(IRR(A1:A6), A2:A6) + A1', 0]
  ], flows, 0.000001);
});

test('cash flows on real dates: XNPV, XIRR', () => {
  const cells = {
    A1: '-10000', B1: '2008-01-01',
    A2: '2750', B2: '2008-03-01',
    A3: '4250', B3: '2008-10-30',
    A4: '3250', B4: '2009-02-15',
    A5: '2750', B5: '2009-04-01',
    C1: '2008-01-01', C2: '2008-03-01', C3: '2007-12-01'
  };
  check([
    ['XNPV(9%, A1:A5, B1:B5)', 2086.647602],
    ['XIRR(A1:A5, B1:B5)', 0.373362535],
    ['XNPV(XIRR(A1:A5, B1:B5), A1:A5, B1:B5)', 0],
    ['XIRR({-1000, 1100}, {"2026-01-01", "2027-01-01"})', 0.1], // date text works too
    ['XNPV(9%, A1:A5, B1:B4)', '#NUM!'], // lengths differ
    ['XNPV(9%, A1:A3, C1:C3)', '#NUM!'], // a date before the first one
    ['XIRR(A2:A5, B2:B5)', '#NUM!'], // all positive
    ['XNPV(9%, {1, "x"}, {40000, 40001})', '#VALUE!']
  ], cells, 0.000001);
});

test('interest rate conversion and depreciation: EFFECT, NOMINAL, SLN', () => {
  check([
    ['EFFECT(5.25%, 4)', 0.0535427],
    ['EFFECT(5.25%, 4.9)', 0.0535427], // periods per year are truncated
    ['NOMINAL(5.3543%, 4)', 0.0525003],
    ['NOMINAL(EFFECT(3.6%, 12), 12)', 0.036],
    ['EFFECT(0, 4)', '#NUM!'],
    ['NOMINAL(5%, 0)', '#NUM!'],
    ['SLN(30000, 7500, 10)', 2250],
    ['SLN(30000, 7500, 0)', '#DIV/0!']
  ], {}, 0.0000001);
});

test('payments show as money and rates as percentages, also in exported .xlsx files', async () => {
  const wb = book({
    A1: '=PMT(4.9%/12, 360, 1000000)',
    A2: '=RATE(48, -200, 8000)',
    A3: '=IRR({-100, 110})',
    A4: '=DATE(2026, 1, 1)',
    A5: '=PMT(4.9%/12, 360, 1000000)*2', // not just the call: no automatic format
    A6: '=SUM(1, 2)'
  });
  const id = wb.sheets[0].id;
  const fmt = r => wb.effectiveFormat(id, r, 0);
  assert.equal(fmt(0), '¥#,##0.00;[Red]-¥#,##0.00');
  assert.equal(wb.getDisplay(id, 0, 0).text, '-¥5,307.27');
  assert.equal(wb.getDisplay(id, 1, 0).text, '0.77%');
  assert.equal(wb.getDisplay(id, 2, 0).text, '10.00%');
  assert.equal(fmt(4), 'General');

  // Excel shows only what the file says, so the format a formula shows here goes into the file.
  const back = Workbook.fromJSON(await importXlsx(await exportXlsx(wb)));
  const saved = r => back.getCell(back.sheets[0].id, r, 0)?.style?.numFmt || 'General';
  assert.equal(saved(0), '¥#,##0.00;[Red]-¥#,##0.00');
  assert.equal(saved(1), '0.00%');
  assert.equal(saved(3), 'yyyy-mm-dd');
  assert.equal(saved(4), 'General');
  assert.equal(saved(5), 'General');
  assert.equal(back.getDisplay(back.sheets[0].id, 0, 0).text, '-¥5,307.27');
});

// Seeded random round trips (a scaled-down version of the fuzzing the solver was developed
// against): PMT from a loan, then RATE, NPER and PV from that payment must give the loan back,
// and IRR/XIRR must zero the present value. Covers high rates over many periods, where Newton's
// method alone overshoots, and returns near -100%.
test('rates, periods and present values round-trip on random loans and cash flows', async () => {
  const { FUNCTIONS } = await import('../../js/engine/functions.js');
  const { ArrayValue } = await import('../../js/engine/values.js');
  const call = (n, ...a) => { try { return FUNCTIONS[n].fn(a, {}); } catch (e) { return e.code; } };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const rate = [0, rnd() * 0.02, rnd() * 0.3][i % 3], nper = 2 + Math.floor(rnd() * 400);
    const pv = 1000 + Math.round(rnd() * 2e6), fv = i % 4 ? 0 : -Math.round(rnd() * 1e5), type = i % 2;
    const pmt = call('PMT', rate, nper, pv, fv, type);
    const r = call('RATE', nper, pmt, pv, fv, type);
    assert.ok(Math.abs(r - rate) < 1e-7, `RATE(${nper}, ${pmt}, ${pv}, ${fv}, ${type}) = ${r}, want ${rate}`);
    assert.ok(Math.abs(call('PV', rate, nper, pmt, fv, type) - pv) < 1e-6 * pv, 'PV');
    if ((1 + rate) ** nper < 1e8) { // beyond that, payment ≈ interest and no precision is left
      assert.ok(Math.abs(call('NPER', rate, pmt, pv, fv, type) - nper) < 1e-6 * nper, 'NPER');
    }
  }
  for (let i = 0; i < 300; i++) {
    const len = 2 + Math.floor(rnd() * 12);
    const flows = [-(1 + rnd() * 1e5)], days = [45000];
    for (let k = 1; k < len; k++) { flows.push((rnd() - 0.25) * 3e4); days.push(days[k - 1] + Math.floor(rnd() * 120)); }
    const tot = flows.reduce((a, v) => a + Math.abs(v), 0);
    const irr = call('IRR', new ArrayValue([flows]));
    if (typeof irr === 'number') {
      const npv = flows.reduce((a, v, k) => a + v / (1 + irr) ** k, 0);
      assert.ok(Math.abs(npv) < 1e-8 * tot, `IRR ${irr} leaves ${npv}`);
    }
    const xirr = call('XIRR', new ArrayValue([flows]), new ArrayValue([days]));
    const f = q => flows.reduce((a, v, k) => a + v / (1 + q) ** ((days[k] - days[0]) / 365), 0);
    if (typeof xirr === 'number') {
      const d = Math.max(1e-12, (1 + xirr) * 1e-6); // near -100% the curve is too steep for a residual test
      assert.ok(Math.abs(f(xirr)) < 1e-8 * tot || Math.sign(f(xirr - d)) !== Math.sign(f(xirr + d)), `XIRR ${xirr}`);
    } else {
      // No answer must mean no root: the present value keeps one sign from just above -100% up.
      const signs = [1e-12, 1e-9, 1e-6, 1e-3, 0.1, 0.5, 1, 1.5, 2, 5, 11, 101].map(x => f(x - 1)).filter(Number.isFinite).map(Math.sign);
      assert.ok(signs.every(x => x === signs[0]), `XIRR missed a root: ${flows.map(Math.round)} on days ${days}`);
    }
  }
});
