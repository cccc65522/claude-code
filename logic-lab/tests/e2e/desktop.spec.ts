import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickPart, dragWire, fresh, newBlank, openExample, partByLabel, partIds, pinCenter, readout, wireCount } from './helpers.ts';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => {
    throw e;
  });
});

test('first visit shows the half adder, and it works', async ({ page }) => {
  await fresh(page);
  const a = await partByLabel(page, 'in', 'A');
  const b = await partByLabel(page, 'in', 'B');
  const s = await partByLabel(page, 'out', 'S');
  const c = await partByLabel(page, 'out', 'C');
  await expect(readout(page, s)).toHaveText('0');
  await clickPart(page, a);
  await expect(readout(page, s)).toHaveText('1');
  await expect(readout(page, c)).toHaveText('0');
  await clickPart(page, b);
  await expect(readout(page, s)).toHaveText('0');
  await expect(readout(page, c)).toHaveText('1');
});

test('build an XOR-driven LED from scratch: place, wire by dragging, wire by tapping, toggle', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await expect(page.locator('.canvas .part')).toHaveCount(0);
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="xor"]').click();
  await page.locator('.palette-item[data-kind="led"]').click();
  const [a, b] = await partIds(page, 'in');
  const [x] = await partIds(page, 'xor');
  const [led] = await partIds(page, 'led');
  // New input pins get the next free name.
  await expect(page.locator(`.canvas [data-part="${a}"] .part-label`)).toHaveText('A');
  await expect(page.locator(`.canvas [data-part="${b}"] .part-label`)).toHaveText('B');

  await dragWire(page, [a, 'o'], [x, 'i0']);
  await dragWire(page, [b, 'o'], [x, 'i1']);
  expect(await wireCount(page)).toBe(2);
  // Tap-tap wiring: click a pin, then another.
  const p = await pinCenter(page, x, 'o');
  const q = await pinCenter(page, led, 'i');
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.pin.active')).toHaveCount(1);
  await page.mouse.click(q.x, q.y);
  expect(await wireCount(page)).toBe(3);

  const ledCircle = page.locator(`.canvas [data-part="${led}"] circle.led`);
  await expect(ledCircle).toHaveClass(/v0/);
  await clickPart(page, a);
  await expect(ledCircle).toHaveClass(/v1/);
  await clickPart(page, b);
  await expect(ledCircle).toHaveClass(/v0/);
  // Duplicate wires are refused.
  await dragWire(page, [a, 'o'], [x, 'i0']);
  await expect(page.getByTestId('toast')).toContainText('已经连上');
  expect(await wireCount(page)).toBe(3);
});

test('dragging parts, undo/redo, rotate, delete and copy/paste with the keyboard', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="and"]').click();
  const [g] = await partIds(page, 'and');
  const part = page.locator(`.canvas [data-part="${g}"]`);
  const before = await part.getAttribute('transform');
  const box = (await part.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 6 });
  await page.mouse.up();
  const after = await part.getAttribute('transform');
  expect(after).not.toBe(before);
  await page.keyboard.press('Control+z');
  await expect(part).toHaveAttribute('transform', before!);
  await page.keyboard.press('Control+y');
  await expect(part).toHaveAttribute('transform', after!);

  await clickPart(page, g);
  await page.keyboard.press('r');
  await expect(part.locator('g[transform*="rotate(90)"]')).toHaveCount(1);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.locator('.canvas .part.kind-and')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(page.locator('.canvas .part.kind-and')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.canvas .part.kind-and')).toHaveCount(2);
});

test('inspector: gate input count, labels, constants', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="or"]').click();
  await expect(page.getByTestId('input-count')).toHaveText('2');
  await page.getByRole('button', { name: '增加输入' }).click();
  await page.getByRole('button', { name: '增加输入' }).click();
  await expect(page.getByTestId('input-count')).toHaveText('4');
  const [g] = await partIds(page, 'or');
  await expect(page.locator(`[data-pin="${g}:i3"]`)).toHaveCount(1);
  await page.locator('.field input').fill('总开关');
  await page.locator('.field input').press('Enter');
  await expect(page.locator(`.canvas [data-part="${g}"] .part-label`)).toHaveText('总开关');
});

test('expression → circuit → truth table with minimised expression and K-map', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.getByTestId('file-menu').click();
  await page.getByRole('menuitem', { name: '由表达式或真值表生成电路…' }).click();
  await page.getByTestId('expr-input').fill('Y = A B');
  await expect(page.getByRole('alert')).toContainText('缺少运算符');
  await page.getByTestId('expr-input').fill("Y = A & B | A & C | B & C | A & B & C'");
  await page.getByTestId('expr-insert').click();
  await expect(page.locator('.canvas .part.kind-in')).toHaveCount(3);
  await page.getByRole('tab', { name: '真值表' }).click();
  const rows = page.getByTestId('truth-table').locator('tbody tr');
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(3).locator('td').last()).toHaveText('1');
  await expect(rows.nth(4).locator('td').last()).toHaveText('0');
  // The redundant term is gone: majority = AB + AC + BC.
  await expect(page.getByTestId('min-exprs')).toContainText('Y = A·B + A·C + B·C');
  await expect(page.locator('.kmap td.v1')).toHaveCount(4);
  await page.locator('.expr .term').first().hover();
  await expect(page.locator('.kmap td.hit')).toHaveCount(2);
  // Build the minimal version as a chip.
  await page.getByRole('button', { name: '生成最简电路' }).click();
  await expect(page.locator('.palette .chip-item')).toHaveCount(1);
});

test('chips: open the 4-bit adder, add numbers, go inside a chip and back', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'adder4');
  for (const label of ['A0', 'A1', 'A3', 'B0', 'B3']) await clickPart(page, await partByLabel(page, 'in', label));
  // 11 + 9 = 20 = 0x14: display shows 4, carry lit.
  await expect(page.locator('.canvas .hex-digit')).toHaveText('4');
  await expect(page.locator('.canvas .part.kind-led circle.led')).toHaveClass(/v1/);
  const chip = page.locator('.canvas .part.kind-chip').first();
  await chip.dblclick();
  await expect(page.getByTestId('breadcrumb')).toContainText('全加器');
  await expect(page.locator('.canvas .part.kind-xor')).toHaveCount(2);
  await page.getByRole('tab', { name: '真值表' }).click();
  await expect(page.getByTestId('truth-table').locator('tbody tr')).toHaveCount(8);
  await page.getByTestId('breadcrumb').getByRole('button', { name: '主电路' }).click();
  await expect(page.locator('.canvas .part.kind-chip')).toHaveCount(4);
  // The chip list knows where the chip is used, and refuses to delete it.
  await page.getByRole('tab', { name: '芯片' }).click();
  await expect(page.locator('.chip-list li')).toContainText('用在：4 位加法器');
  await expect(page.locator('.chip-list li').getByRole('button', { name: '删除' })).toBeDisabled();
});

test('a chip edited inside updates every instance', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.getByRole('tab', { name: '芯片' }).click();
  await page.getByRole('button', { name: '＋ 新建芯片' }).click();
  await expect(page.getByTestId('breadcrumb')).toBeVisible();
  // The new chip has inputs A, B and output Y; wire A straight to Y.
  const a = await partByLabel(page, 'in', 'A');
  const y = await partByLabel(page, 'out', 'Y');
  await dragWire(page, [a, 'o'], [y, 'i']);
  await page.getByTestId('breadcrumb').getByRole('button', { name: '← 返回' }).click();
  await page.locator('.palette .chip-item').click();
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="out"]').click();
  const [chip] = await partIds(page, 'chip');
  const [inp] = await partIds(page, 'in');
  const [out] = await partIds(page, 'out');
  const chipPins = await page.locator(`[data-pin^="${chip}:"]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-pin')!));
  expect(chipPins).toHaveLength(3);
  await dragWire(page, [inp, 'o'], chipPins[0].split(':') as [string, string]);
  await dragWire(page, chipPins[2].split(':') as [string, string], [out, 'i']);
  await clickPart(page, inp);
  await expect(readout(page, out)).toHaveText('1');
});

test('challenge mode: solve the first level, earn stars, move on', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('levels-mode').click();
  await expect(page.getByTestId('level-card')).toContainText('第一根导线');
  // Only text is allowed in the palette for this level.
  await expect(page.locator('.palette-item[data-kind="and"]')).toHaveCount(0);
  await page.getByTestId('check').click();
  await expect(page.getByTestId('check-result')).toContainText('应为');
  await dragWire(page, ['in_A', 'o'], ['out_Y', 'i']);
  await page.getByTestId('check').click();
  await expect(page.getByTestId('check-result')).toContainText('通过');
  await expect(page.getByTestId('check-result').locator('.stars .on')).toHaveCount(3);
  // Locked pins can't be deleted.
  await clickPart(page, 'in_A');
  await page.keyboard.press('Delete');
  await expect(page.locator('.canvas [data-part="in_A"]')).toHaveCount(1);
  await page.getByRole('button', { name: /下一关/ }).click();
  await expect(page.getByTestId('level-card')).toContainText('与非门做非门');
  await expect(page.locator('.palette-item[data-kind="nand"]')).toHaveCount(1);
  await expect(page.locator('.palette-item[data-kind="not"]')).toHaveCount(0);
  // Solve it with one NAND.
  await page.locator('.palette-item[data-kind="nand"]').click();
  const [n] = await partIds(page, 'nand');
  await dragWire(page, ['in_A', 'o'], [n, 'i0']);
  await dragWire(page, ['in_A', 'o'], [n, 'i1']);
  await dragWire(page, [n, 'o'], ['out_Y', 'i']);
  await page.getByTestId('check').click();
  await expect(page.getByTestId('check-result')).toContainText('达到最少');
  // Progress survives a reload, and the level list shows it.
  await page.reload();
  await expect(page.locator('[data-level="not-from-nand"] .stars .on')).toHaveCount(3);
  await expect(page.locator('[data-level="wire"] .stars .on')).toHaveCount(3);
});

test('clock, counter and waveform', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'counter4');
  await page.getByTestId('wave-toggle').click();
  await expect(page.getByTestId('waveform')).toContainText('CLK');
  await expect(page.locator('.canvas .hex-digit')).toHaveText('0');
  for (let i = 0; i < 6; i++) await page.getByTestId('step').click();
  await expect(page.locator('.canvas .hex-digit')).toHaveText('3');
  await expect(page.getByTestId('status')).toContainText('第 6 拍');
  // The recorded waveform as a VCD file (1 tick = 1000ps): at tick 5 the clock rises and Q0 turns on (count 3).
  const download = page.waitForEvent('download');
  await page.getByTestId('wave-vcd').click();
  const vcd = readFileSync((await (await download).path())!, 'utf8');
  expect(vcd).toContain('$var wire 1 ! CLK $end\n$var wire 1 " Q0 $end');
  expect(vcd).toContain('#5000\n1!\n1"\n#6000\n0!\n');
  await page.getByTestId('run').click();
  await expect(page.locator('.canvas .hex-digit')).not.toHaveText('3', { timeout: 5000 });
  await page.getByTestId('run').click();
  await expect(page.getByTestId('waveform').locator('.wave-row')).toHaveCount(5);
  await page.getByRole('button', { name: /复位/ }).click();
  await expect(page.locator('.canvas .hex-digit')).toHaveText('0');
});

test('step-by-step propagation reveals the glitch; oscillation is reported', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'hazard');
  await page.getByTestId('step-mode').check();
  const a = await partByLabel(page, 'in', 'A');
  await clickPart(page, a);
  // Wait for the propagation animation to finish and look for the 1-delay pulse on Y.
  await expect(page.getByTestId('status')).not.toContainText('信号传播中', { timeout: 5000 });
  const glitch = await page.evaluate(() => {
    const m = (globalThis as unknown as { mendao: { simctl: { samples: { v: Record<string, number> }[]; signals: { id: string; label: string }[] } } }).mendao;
    const y = m.simctl.signals.find((s) => s.label === 'Y')!.id;
    return m.simctl.samples.map((s) => s.v[y]);
  });
  expect(glitch).toContain(1);
  expect(glitch[glitch.length - 1]).toBe(0);
  await page.getByTestId('step-mode').uncheck();

  await openExample(page, 'ring');
  await expect(page.getByTestId('osc-warning')).toHaveCount(0);
  await clickPart(page, await partByLabel(page, 'in', 'EN'));
  await expect(page.getByTestId('osc-warning')).toBeVisible();
  // The wires that keep changing are marked.
  expect(await page.locator('.wire.osc').count()).toBeGreaterThanOrEqual(3);
});

test('tri-state bus shows high impedance and short circuits', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'tristate');
  const bus = page.locator('.canvas .part.kind-led circle.led');
  await expect(bus).toHaveClass(/v1/);
  await clickPart(page, await partByLabel(page, 'in', 'EN1'));
  await expect(bus).toHaveClass(/vz/);
  await clickPart(page, await partByLabel(page, 'in', 'EN2'));
  await expect(bus).toHaveClass(/v0/);
  await clickPart(page, await partByLabel(page, 'in', 'EN1'));
  await expect(bus).toHaveClass(/ve/);
  await expect(page.locator('.wire.ve').first()).toBeVisible();
});

test('the circuit and input values survive a reload', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'sr-latch');
  await newBlank(page);
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="out"]').click();
  const [i] = await partIds(page, 'in');
  const [o] = await partIds(page, 'out');
  await dragWire(page, [i, 'o'], [o, 'i']);
  await clickPart(page, i);
  await expect(readout(page, o)).toHaveText('1');
  await page.waitForTimeout(600); // autosave debounce
  await page.reload();
  await expect(readout(page, o)).toHaveText('1');
  expect(await wireCount(page)).toBe(1);
});

test('share link opens the same circuit elsewhere; export downloads a file', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fresh(page);
  await openExample(page, 'decimal');
  await page.getByTestId('file-menu').click();
  await page.getByRole('menuitem', { name: '复制分享链接' }).click();
  await expect(page.getByTestId('toast')).toContainText('分享链接已复制');
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('#c=z');
  const other = await browser.newPage();
  await other.goto(url);
  await expect(other.getByTestId('toast')).toContainText('已打开分享的电路');
  await expect(other.locator('.canvas .part.kind-seg7')).toHaveCount(1);
  await expect(other.locator('.palette .chip-item')).toHaveCount(1);
  await other.close();

  await page.getByTestId('file-menu').click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '导出文件' }).click();
  const file = await download;
  // (Headless Chromium drops non-ASCII download names, so check the content.)
  const json = JSON.parse(readFileSync((await file.path())!, 'utf8'));
  expect(json.app).toBe('mendao');
  expect(json.main.name).toBe('十进制计数器');
  expect(json.chips).toHaveLength(1);
});

test('dark theme and help dialog', async ({ page }) => {
  await fresh(page);
  await page.getByRole('button', { name: '切换深浅色' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(13, 19, 27)');
  await page.getByRole('button', { name: '使用说明' }).click();
  await expect(page.getByRole('dialog')).toContainText('快捷键');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a wire bend can be dragged and reset by double-click', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="led"]').click();
  const [i] = await partIds(page, 'in');
  const [l] = await partIds(page, 'led');
  // Move the LED down so the wire has a vertical middle segment.
  await clickPart(page, l);
  for (let k = 0; k < 6; k++) await page.keyboard.press('ArrowDown');
  await dragWire(page, [i, 'o'], [l, 'i']);
  const line = page.locator('.wire-line').first();
  const d0 = await line.getAttribute('d');
  // Screen position of the middle of the wire (which lies on its middle segment).
  const middle = () =>
    line.evaluate((el) => {
      const path = el as SVGPathElement;
      const pt = path.getPointAtLength(path.getTotalLength() / 2);
      const m = path.getScreenCTM()!;
      return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f };
    });
  const m0 = await middle();
  await page.mouse.move(m0.x, m0.y);
  await page.mouse.down();
  await page.mouse.move(m0.x + 40, m0.y + 40, { steps: 5 });
  await page.mouse.up();
  const d1 = await line.getAttribute('d');
  expect(d1).not.toBe(d0);
  const m1 = await middle();
  await page.mouse.dblclick(m1.x, m1.y);
  await expect(line).toHaveAttribute('d', d0!);
});

test('package a selection as a chip with Ctrl+G; the circuit keeps working', async ({ page }) => {
  await fresh(page);
  const a = await partByLabel(page, 'in', 'A');
  const b = await partByLabel(page, 'in', 'B');
  const s = await partByLabel(page, 'out', 'S');
  const c = await partByLabel(page, 'out', 'C');
  await page.locator('.canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await expect(page.getByTestId('toast')).toContainText('2 个输入、2 个输出');
  await expect(page.locator('.canvas .part.kind-xor')).toHaveCount(0);
  await expect(page.locator('.canvas .part.kind-chip')).toHaveCount(1);
  // The chip's pins are named after the switches and outputs they connect to.
  await expect(page.locator('.canvas .part.kind-chip .pin-label')).toHaveText(['A', 'B', 'S', 'C']);
  await clickPart(page, a);
  await clickPart(page, b);
  await expect(readout(page, s)).toHaveText('0');
  await expect(readout(page, c)).toHaveText('1');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.canvas .part.kind-xor')).toHaveCount(1);
});

test('truth table designer builds the circuit for a table', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.getByTestId('file-menu').click();
  await page.getByRole('menuitem', { name: '由表达式或真值表生成电路…' }).click();
  await page.getByTestId('mode-table').click();
  await page.getByTestId('tt-inputs').fill('P Q');
  await page.getByTestId('tt-outputs').fill('F');
  // F = 1 for rows 01 and 10 (XOR), don't care for 11.
  await page.locator('[data-cell="F:1"]').click();
  await page.locator('[data-cell="F:2"]').click();
  await page.locator('[data-cell="F:3"]').click();
  await page.locator('[data-cell="F:3"]').click();
  await expect(page.locator('[data-cell="F:3"]')).toHaveText('×');
  await expect(page.getByTestId('tt-equations')).toHaveText('F = P | Q');
  await page.getByTestId('tt-inputs').fill('P P');
  await expect(page.getByRole('alert')).toContainText('重复');
  await page.getByTestId('tt-inputs').fill('P Q');
  await page.getByTestId('expr-insert').click();
  await page.getByRole('tab', { name: '真值表' }).click();
  const rows = page.getByTestId('truth-table').locator('tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0).locator('td').last()).toHaveText('0');
  await expect(rows.nth(1).locator('td').last()).toHaveText('1');
});

test('a new wire dropped onto an existing wire joins its signal; probes show in the waveform', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="led"]').click();
  await page.locator('.palette-item[data-kind="out"]').click();
  const [i] = await partIds(page, 'in');
  const [l] = await partIds(page, 'led');
  const [o] = await partIds(page, 'out');
  await dragWire(page, [i, 'o'], [l, 'i']);
  // Drag from the output pin's input onto the middle of the existing wire.
  const line = page.locator('.wire-line').first();
  const mid = await line.evaluate((el) => {
    const path = el as SVGPathElement;
    const pt = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM()!;
    return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f };
  });
  const start = await pinCenter(page, o, 'i');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(mid.x, mid.y, { steps: 6 });
  await page.mouse.up();
  expect(await wireCount(page)).toBe(2);
  await clickPart(page, i);
  await expect(readout(page, o)).toHaveText('1');
  // Probe the first wire.
  await page.mouse.click(mid.x, mid.y);
  await page.getByTestId('probe').click();
  await expect(page.getByTestId('waveform').locator('.wave-row.kind-probe')).toHaveCount(1);
});

test('keyboard keys toggle inputs', async ({ page }) => {
  await fresh(page);
  const a = await partByLabel(page, 'in', 'A');
  const s = await partByLabel(page, 'out', 'S');
  await clickPart(page, a);
  await clickPart(page, a); // back to 0, and selected
  const field = page.locator('.field', { hasText: '键盘按键' }).locator('input');
  await field.fill('1');
  await field.press('Enter');
  await expect(page.locator(`.canvas [data-part="${a}"] .key-badge`)).toHaveText('1');
  await page.locator('.canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('1');
  await expect(readout(page, s)).toHaveText('1');
  await page.keyboard.press('1');
  await expect(readout(page, s)).toHaveText('0');
});

test('new challenge: four-way multiplexer from three 2:1 muxes', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('levels-mode').click();
  await page.locator('[data-level="mux4"]').click();
  await expect(page.getByTestId('level-card')).toContainText('四选一');
  for (let k = 0; k < 3; k++) await page.locator('.palette-item[data-kind="mux"]').click();
  const [m0, m1, m] = await partIds(page, 'mux');
  await dragWire(page, ['in_D0', 'o'], [m0, 'a']);
  await dragWire(page, ['in_D1', 'o'], [m0, 'b']);
  await dragWire(page, ['in_S0', 'o'], [m0, 's']);
  await dragWire(page, ['in_D2', 'o'], [m1, 'a']);
  await dragWire(page, ['in_D3', 'o'], [m1, 'b']);
  await dragWire(page, ['in_S0', 'o'], [m1, 's']);
  await dragWire(page, [m0, 'o'], [m, 'a']);
  await dragWire(page, [m1, 'o'], [m, 'b']);
  await dragWire(page, ['in_S1', 'o'], [m, 's']);
  await dragWire(page, [m, 'o'], ['out_Y', 'i']);
  await page.getByTestId('check').click();
  await expect(page.getByTestId('check-result')).toContainText('达到最少');
});

test('the built app is installable: manifest and service worker', async ({ page }) => {
  await fresh(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.short_name).toBe('门道');
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), { timeout: 10000 }).toBe(1);
});

test('works offline after a single visit', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await context.setOffline(false);
});

test('state diagram of the traffic light follows the running machine', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'traffic');
  await page.locator('.tabs').getByRole('tab', { name: '真值表' }).click();
  await page.getByTestId('fsm-tab').click();
  await expect(page.getByTestId('state-table').locator('tbody tr')).toHaveCount(8);
  await expect(page.locator('.fsm-node')).toHaveCount(8);
  await expect(page.locator('.fsm-node.current')).toHaveAttribute('data-state', '000');
  // CLK flips every 2 ticks: one full cycle is 4 ticks.
  for (let i = 0; i < 4; i++) await page.getByTestId('step').click();
  await expect(page.locator('.fsm-node.current')).toHaveAttribute('data-state', '001');
  await expect(page.locator('.canvas .part.kind-led circle.led-green')).toHaveClass(/v1/);
  for (let i = 0; i < 12; i++) await page.getByTestId('step').click();
  await expect(page.locator('.fsm-node.current')).toHaveAttribute('data-state', '100');
  await expect(page.locator('.canvas .part.kind-led circle.led-amber')).toHaveClass(/v1/);
});

test('memories: edit ROM contents, place a RAM and a register', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'rom7');
  const segs = page.locator('.canvas .part.kind-seg7 polygon.segment.lit');
  await expect(segs).toHaveCount(6); // "0"
  await clickPart(page, 'rom');
  const data = page.locator('#rom-data');
  await expect(data).toHaveValue(/^3F 06 5B/);
  await data.fill((await data.inputValue()).replace(/^3F/, '7F'));
  await data.blur();
  await expect(segs).toHaveCount(7); // address 0 now shows "8"
  await data.fill('ZZ');
  await data.blur();
  await expect(page.getByTestId('toast')).toContainText('不对');

  await newBlank(page);
  await page.locator('.palette-item[data-kind="ram"]').click();
  await expect(page.getByTestId('ram-view').locator('span')).toHaveCount(16);
  await page.getByRole('button', { name: '减少地址位数' }).click();
  await expect(page.getByTestId('ram-view').locator('span')).toHaveCount(8);
  await page.locator('.palette-item[data-kind="reg"]').click();
  const [reg] = await partIds(page, 'reg');
  await expect(page.locator(`[data-pin="${reg}:q3"]`)).toHaveCount(1);
  await page.getByRole('button', { name: '增加数据位数' }).click();
  await expect(page.locator(`[data-pin="${reg}:q4"]`)).toHaveCount(1);
});

test('export the circuit as SVG and PNG images', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('file-menu').click();
  let download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '导出图片（SVG）' }).click();
  const svg = readFileSync((await (await download).path())!, 'utf8');
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox=/);
  expect(svg).toContain('kind-xor');
  expect(svg).toContain('--w1:');
  expect(svg).not.toContain('class="pin-hit"'); // interaction layers are stripped
  await page.getByTestId('file-menu').click();
  download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '导出图片（PNG）' }).click();
  const png = readFileSync((await (await download).path())!);
  expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  expect(png.readUInt32BE(16)).toBeGreaterThan(400); // width
});

test('tunnels with the same name are connected without a wire', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="in"]').click();
  await page.locator('.palette-item[data-kind="tunnel"]').click();
  await page.locator('.palette-item[data-kind="tunnel"]').click();
  await page.locator('.palette-item[data-kind="led"]').click();
  const [i] = await partIds(page, 'in');
  const [t1, t2] = await partIds(page, 'tunnel');
  const [l] = await partIds(page, 'led');
  await dragWire(page, [i, 'o'], [t1, 'p']);
  await dragWire(page, [t2, 'p'], [l, 'i']);
  const led = page.locator(`.canvas [data-part="${l}"] circle.led`);
  await clickPart(page, i);
  await expect(led).toHaveClass(/v1/); // both tunnels start out named N1
  await clickPart(page, t2);
  const name = page.locator('.field', { hasText: '名字' }).locator('input');
  await name.fill('别的');
  await name.press('Enter');
  await expect(page.locator(`.canvas [data-part="${t2}"] .tunnel-text`)).toHaveText('别的');
  await expect(led).toHaveClass(/vz/);
});

test('looking inside a chip instance shows its live signals', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'adder4');
  await clickPart(page, await partByLabel(page, 'in', 'A1'));
  // Open the second full adder (bit 1) from the inspector.
  await clickPart(page, 'F1');
  await page.getByTestId('view-instance').click();
  const crumb = page.getByTestId('breadcrumb');
  await expect(crumb).toContainText('全加器');
  await expect(crumb).toHaveClass(/live/);
  // Inside: A = 1, B = 0, Cin = 0 → S = 1, Cout = 0.
  await expect(readout(page, 'A')).toHaveText('1');
  await expect(readout(page, 'S')).toHaveText('1');
  await expect(readout(page, 'Co')).toHaveText('0');
  // Interface pins can't be toggled from inside: their value comes from outside.
  await clickPart(page, 'B');
  await expect(readout(page, 'B')).toHaveText('0');
  // Back out, change an input, double-click straight into the same instance.
  await crumb.getByRole('button', { name: '主电路' }).click();
  await clickPart(page, await partByLabel(page, 'in', 'B1'));
  await page.locator('.canvas [data-part="F1"]').dblclick();
  await expect(readout(page, 'S')).toHaveText('0');
  await expect(readout(page, 'Co')).toHaveText('1');
  // The standalone editor is still available from the chips tab.
  await crumb.getByRole('button', { name: '← 返回上一层' }).click();
  await expect(page.getByTestId('breadcrumb')).toHaveCount(0);
});

test('buses: number inputs, splitters and a number display', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'adder-bus');
  const shown = page.locator('.canvas [data-part="S"] .num-hex');
  await expect(shown).toHaveText('8'); // 5 + 3
  await clickPart(page, 'A'); // click counts up: 6 + 3
  await expect(shown).toHaveText('9');
  await expect(page.locator('.canvas .wire.bus .bus-label').first()).toBeVisible();
  // Type a value in the inspector: 0xF + 3 = 18 = 0x12.
  const field = page.locator('#bin-value');
  await field.fill('0xF');
  await field.press('Enter');
  await expect(shown).toHaveText('12');
  await expect(page.locator('.canvas [data-part="S"] .num-dec')).toHaveText('18');
  await field.fill('99');
  await field.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('0 到 15');
  // Shift+click counts down.
  await page.locator('.canvas [data-part="B"]').click({ modifiers: ['Shift'] });
  await expect(shown).toHaveText('11');

  // A bus can't be wired straight to a 1-bit pin.
  await newBlank(page);
  await page.locator('.palette-item[data-kind="bin"]').click();
  await page.locator('.palette-item[data-kind="led"]').click();
  const [n] = await partIds(page, 'bin');
  const [l] = await partIds(page, 'led');
  await dragWire(page, [n, 'o'], [l, 'i']);
  await expect(page.getByTestId('toast')).toContainText('位宽不同');
  expect(await wireCount(page)).toBe(0);
});

test('memories with bus pins, bus rows in the waveform, bus-width tunnels', async ({ page }) => {
  await fresh(page);
  await newBlank(page);
  await page.locator('.palette-item[data-kind="rom"]').click();
  const [rom] = await partIds(page, 'rom');
  await expect(page.locator(`[data-pin="${rom}:a0"]`)).toHaveCount(1);
  await page.getByTestId('bus-pins').check();
  await expect(page.locator(`[data-pin="${rom}:a0"]`)).toHaveCount(0);
  await expect(page.locator(`[data-pin="${rom}:a"]`)).toHaveCount(1);
  await page.locator('.palette-item[data-kind="bin"]').click();
  await page.locator('.palette-item[data-kind="num"]').click();
  const [n] = await partIds(page, 'bin');
  const [show] = await partIds(page, 'num');
  await dragWire(page, [n, 'o'], [rom, 'a']);
  await dragWire(page, [rom, 'd'], [show, 'i']);
  // The default ROM holds 0, 1, 2 … so it echoes the address.
  await clickPart(page, n);
  await clickPart(page, n);
  await clickPart(page, n);
  await expect(page.locator(`.canvas [data-part="${show}"] .num-hex`)).toHaveText('3');
  await page.getByTestId('wave-toggle').click();
  const busRows = page.getByTestId('waveform').locator('.wave-row.bus');
  await expect(busRows).toHaveCount(2);
  await expect(busRows.first().locator('.wave-bus').last()).toContainText('3');

  // A 4-bit tunnel pair carries the bus across.
  await page.locator('.palette-item[data-kind="tunnel"]').click();
  await page.getByRole('button', { name: '增加位宽' }).click();
  await page.getByRole('button', { name: '增加位宽' }).click();
  await page.getByRole('button', { name: '增加位宽' }).click();
  const [t] = await partIds(page, 'tunnel');
  await expect(page.locator(`.canvas [data-part="${t}"] .tunnel.bus`)).toHaveCount(1);
  await dragWire(page, [rom, 'd'], [t, 'p']);
  expect(await wireCount(page)).toBe(3);
});

test('the critical path of the 4-bit adder runs through the carry chain', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'adder4');
  await page.locator('.canvas').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('.stats')).toContainText('9 级');
  await page.getByTestId('critical').click();
  // All four full adders are on it (the carry ripples through every one).
  await expect(page.locator('.canvas .part.kind-chip.critical')).toHaveCount(4);
  expect(await page.locator('.canvas .wire.critical').count()).toBeGreaterThanOrEqual(4);
  await page.getByTestId('critical').click();
  await expect(page.locator('.canvas .critical')).toHaveCount(0);
});

test('a chip with bus pins, its live inside and its truth table', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'bus-chip');
  await expect(page.locator('.canvas [data-part="XY"] .num-hex')).toHaveText('D'); // 9 + 4
  await expect(page.locator('.canvas [data-part="XZ"] .num-hex')).toHaveText('15'); // 9 + 12 = 0x15
  // The chip's bus pins are drawn as buses.
  // X, Y, Z, three pins on each chip, two displays.
  await expect(page.locator('.canvas .pin.bus.connected')).toHaveCount(3 + 3 + 3 + 2);
  await page.locator('.canvas [data-part="add2"]').dblclick();
  await expect(page.getByTestId('breadcrumb')).toContainText('4 位加法器');
  // Inside: the number inputs show what arrives from outside, and clicking them does nothing.
  await expect(page.locator('.canvas [data-part="A"] .word-text')).toHaveText('9');
  await expect(page.locator('.canvas [data-part="B"] .word-text')).toHaveText('C');
  await page.locator('.canvas [data-part="A"]').click();
  await expect(page.locator('.canvas [data-part="A"] .word-text')).toHaveText('9');
  await expect(page.locator('.canvas [data-part="S"] .num-hex')).toHaveText('15');
  await page.locator('.tabs').getByRole('tab', { name: '真值表' }).click();
  await expect(page.getByTestId('truth-table').locator('thead th').first()).toHaveText('A3');
  await expect(page.getByTestId('truth-table').locator('tbody tr')).toHaveCount(256);
});

test('门道-8: write a program in assembly, load it into the ROMs, run it on the gates', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'cpu8');
  await clickPart(page, 'opRom');
  await page.getByTestId('open-asm').click();
  const src = page.getByTestId('asm-src');
  await expect(src).toHaveValue(/斐波那契/); // the ROMs hold the Fibonacci-on-the-terminal sample
  await expect(page.getByTestId('asm-term')).toContainText('0 1 1 2 3 5 8 13 21 34 55 89 144 233');
  // A typo is reported with its line.
  await src.fill('LDI 3\nFOO\nHLT');
  await expect(page.getByTestId('asm-error')).toContainText('第 2 行');
  await expect(page.getByTestId('asm-load')).toBeDisabled();
  // Our own program: 5 + 7 − 2, output, stop.
  await src.fill('LDI 5\nADDI 7\nSUBI 2\nOUT\nHLT');
  await expect(page.getByTestId('asm-listing').locator('tbody tr')).toHaveCount(5);
  await expect(page.getByTestId('asm-expect')).toContainText('依次输出 10');
  await page.getByTestId('asm-load').click();
  await expect(page.getByTestId('toast')).toContainText('已写入 5 条指令');
  const out = page.locator('.canvas [data-part="showOut"] .num-hex');
  const halted = page.locator('.canvas [data-part="halted"] circle.led');
  await expect(out).toHaveText('0');
  for (let i = 0; i < 10; i++) await page.getByTestId('step').click(); // 5 instructions × 2 ticks
  await expect(out).toHaveText('A'); // 10
  await expect(page.locator('.canvas [data-part="showOut"] .num-dec')).toHaveText('10');
  await expect(halted).toHaveClass(/v1/);
  // The sample buttons load the other programs; the countdown runs to 0 and stops.
  await page.getByTestId('file-menu').click();
  await page.getByRole('menuitem', { name: '写程序（门道-8 汇编）…' }).click();
  await page.locator('[data-sample="countdown"]').click();
  await page.getByTestId('asm-load').click();
  await page.getByTestId('run').click();
  await page.locator('.speed').selectOption('64');
  await expect(halted).toHaveClass(/v1/, { timeout: 10000 });
  await expect(page.locator('.canvas [data-part="showOut"] .num-dec')).toHaveText('0');
});

test('门道-8 prints the Fibonacci numbers on its terminal, computed by the gates', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'cpu8');
  await page.locator('.speed').selectOption('2048');
  await page.getByTestId('run').click();
  await expect(page.locator('.canvas [data-part="halted"] circle.led')).toHaveClass(/v1/, { timeout: 20000 });
  const screen = await page.locator('.canvas [data-part="tty"] .term-text').allTextContents();
  expect(screen.join('').replace('▌', '')).toBe('0 1 1 2 3 5 8 13 21 34 55 89 144 233 ');
  // Pause the clock (it keeps ticking after HLT), then load "Hello, world" and run it too.
  await page.getByTestId('run').click();
  await expect(page.getByTestId('run')).toContainText('运行');
  await clickPart(page, 'argRom');
  await page.getByTestId('open-asm').click();
  await page.locator('[data-sample="hello"]').click();
  await expect(page.getByTestId('asm-term')).toContainText('HELLO, WORLD!');
  await page.getByTestId('asm-load').click();
  await expect(page.locator('.canvas [data-part="tty"] .term-text')).toHaveCount(1); // cleared by the reset
  await page.getByTestId('run').click();
  await expect(page.locator('.canvas [data-part="halted"] circle.led')).toHaveClass(/v1/, { timeout: 20000 });
  const hello = await page.locator('.canvas [data-part="tty"] .term-text').allTextContents();
  expect(hello.map((l) => l.replace('▌', ''))).toEqual(['HELLO, WORLD!', 'MENDAO-8 :)']);
});

test('门道-8 debugger: step instructions, watch registers and RAM, stop at a breakpoint', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'cpu8');
  await page.locator('.tabs').getByRole('tab', { name: 'CPU' }).click();
  const panel = page.getByTestId('cpu-panel');
  await expect(page.getByTestId('reg-pc')).toHaveText('00');
  // The listing shows the program's own source, with the current line marked.
  await expect(panel.locator('.cpu-line.current')).toContainText('LDI 0');
  for (let i = 0; i < 4; i++) await page.getByTestId('cpu-step').click(); // LDI 0, ST a, LDI 1, ST b
  await expect(page.getByTestId('reg-pc')).toHaveText('04');
  await expect(page.getByTestId('reg-a')).toHaveText('01');
  await expect(page.getByTestId('cpu-ram').locator('b').nth(1)).toHaveText('01'); // b = 1 in RAM[1]
  // Breakpoint on the instruction that prints the ones digit.
  const onesPut = panel.locator('.cpu-line', { hasText: '个位' });
  await onesPut.click();
  await expect(onesPut).toHaveClass(/bp/);
  await page.locator('.speed').selectOption('512'); // a breakpoint stops on the exact tick at any speed
  await page.getByTestId('cpu-run').click();
  await expect(page.getByTestId('cpu-status')).toContainText('停在断点');
  await expect(onesPut).toHaveClass(/current/);
  await expect(page.getByTestId('reg-a')).toHaveText('30'); // '0', about to be printed
  await page.getByTestId('cpu-run').click();
  await expect(page.getByTestId('reg-a')).toHaveText('31', { timeout: 10000 }); // next number: '1'
  await expect(page.getByTestId('cpu-status')).toContainText('停在断点');
  // Remove the breakpoint and let it finish.
  await onesPut.click();
  await page.getByTestId('cpu-run').click();
  await expect(page.getByTestId('cpu-status')).toHaveText('已停机', { timeout: 20000 });
});

test('门道-8 with a keyboard: type two digits and the gate-level CPU prints their sum', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'cpu8');
  await page.locator('.tabs').getByRole('tab', { name: 'CPU' }).click();
  await page.getByTestId('cpu-panel').getByRole('button', { name: '写程序…' }).click();
  await page.locator('[data-sample="adder"]').click();
  await page.getByTestId('asm-load').click();
  await page.locator('.speed').selectOption('512');
  await page.getByTestId('cpu-run').click();
  const keys = page.getByTestId('cpu-panel').getByTestId('kbd-input');
  await keys.press('3');
  await keys.press('4');
  const screen = page.locator('.canvas [data-part="tty"] .term-text');
  await expect(screen.first()).toHaveText('3+4=7');
  await keys.press('9');
  await keys.press('5');
  await expect(screen.nth(1)).toHaveText('9+5=14');
  // The keyboard part shows its queue; typing several keys before they are read queues them.
  await page.getByTestId('cpu-run').click(); // pause
  await keys.press('1');
  await keys.press('2');
  await expect(page.getByTestId('cpu-panel').locator('.kbd-input .tip')).toContainText('12');
  await expect(page.locator('.canvas [data-part="kbd"] .kbd-count')).toHaveText('2 个键');
  await page.getByTestId('cpu-run').click();
  await expect(screen.nth(2)).toHaveText('1+2=3');
  await expect(page.locator('.canvas [data-part="kbd"] .kbd-count')).toHaveText('空');
});

test('export Verilog: the CPU as modules plus a testbench', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'cpu8');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog').click();
  const code = page.getByTestId('verilog-code');
  await expect(code).toContainText('module top (');
  await expect(code).toContainText('module ALU (');
  await expect(code).toContainText('always @(posedge CLK) if (ALOAD) acc <= R;');
  await expect(page.getByTestId('verilog-warning')).toHaveCount(0);

  // Testbench options: stops on the halt light by default; ticks and typed keys go into the code.
  await page.getByTestId('verilog-tab-tb').click();
  await expect(page.getByTestId('verilog-stop')).toHaveValue('halted');
  await expect(code).toContainText('always @(posedge halted) begin');
  await page.getByTestId('verilog-ticks').fill('5000');
  await expect(code).toContainText('#5000;');
  await page.getByTestId('verilog-keys').fill('34');
  await expect(code).toContainText('localparam [8*2-1:0] KEYS = "34";');

  const download = page.waitForEvent('download');
  await page.getByTestId('verilog-save').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('top.v');
  const v = readFileSync((await file.path())!, 'utf8');
  expect(v).toContain('`timescale 1ns / 1ps');
  expect(v.match(/^module /gm)).toHaveLength(6);
  expect(v.trimEnd().endsWith('endmodule')).toBe(true);
});

test('export Verilog: a combinational circuit gets a truth-table testbench', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog').click();
  const code = page.getByTestId('verilog-code');
  await expect(code).toContainText('assign S = A ^ B;');
  await page.getByTestId('verilog-tab-tb').click();
  await expect(page.locator('.verilog-opts')).toContainText('打印真值表');
  await expect(code).toContainText('{A, B} = tb_i;');
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);
});

test('Verilog import: errors point at their line, the module becomes a working circuit, undo brings the old one back', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog-import').click();
  // The first sample is ready to build.
  await expect(page.getByTestId('vimport-summary')).toContainText('顶层 counter7');
  const src = page.getByTestId('vimport-source');
  await src.fill('module m (input a, input b, output y);\n  assign y = a & ~b\nendmodule');
  await expect(page.getByTestId('vimport-error')).toContainText('第 3 行：这里应该是 “;”');
  await expect(page.getByTestId('vimport-build')).toBeDisabled();
  await expect(page.locator('.vedit-gutter .err')).toHaveText('3');
  await src.fill('module m (input a, input b, output y);\n  assign y = a & ~b;\nendmodule');
  await expect(page.getByTestId('vimport-summary')).toContainText('2 个门');
  await page.getByTestId('vimport-build').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText('已从 Verilog 生成“m”');

  const y = readout(page, 'P_y');
  await expect(y).toHaveText('0');
  await clickPart(page, 'P_a');
  await expect(y).toHaveText('1');
  await clickPart(page, 'P_b');
  await expect(y).toHaveText('0');

  await page.keyboard.press('Control+z');
  await expect(page.locator('.canvas [data-part="P_y"]')).toHaveCount(0);
  await expect(page.locator('.canvas .part.kind-xor')).toHaveCount(1); // the half adder again
});

test('Verilog import samples: a counter on a 7-segment display and a terminal that prints', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog-import').click();
  await page.getByTestId('vimport-sample').selectOption('counter7');
  await page.getByTestId('vimport-build').click();
  await expect(page.locator('.canvas .part.kind-seg7')).toHaveCount(1);
  // Minimized decoder: product terms are named like truth-table rows.
  await expect(page.locator('.canvas .part.kind-tunnel text', { hasText: /^count=[01-]{4}$/ }).first()).toBeVisible();
  const count = page.locator('.canvas [data-part="P_count"] .num-hex');
  await expect(count).toHaveText('0');
  // Each step is half a clock period: six steps, three rising edges.
  for (let i = 0; i < 6; i++) await page.getByTestId('step').click();
  await expect(count).toHaveText('3');

  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog-import').click();
  // The editor keeps the last source; pick another sample.
  await page.getByTestId('vimport-sample').selectOption('hello');
  await expect(page.getByTestId('vimport-summary')).toContainText('1 个存储器');
  await page.getByTestId('vimport-build').click();
  await page.locator('.speed').selectOption('64');
  await page.getByTestId('run').click();
  await expect(page.locator('.canvas [data-part="P_done"] text.io-text')).toHaveText('1', { timeout: 15000 });
  const screen = await page.locator('.canvas .part.kind-term .term-text').allTextContents();
  expect(screen.join('').replace('▌', '')).toBe('Hello, Verilog!');
});

test('equivalence check: the half adder against a Verilog spec, a counterexample replayed on the circuit', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('open-equiv').click();
  const src = page.getByTestId('equiv-source');
  const template = await src.inputValue();
  expect(template).toContain('module spec (');
  expect(template).toContain('output C');
  const body = (code: string) => template.replace(/ {2}\/\/ 组合逻辑.*\n/, `${code}\n`);
  await src.fill(body('  assign S = A ^ B;\n  assign C = A & B;'));
  await page.getByTestId('equiv-run').click();
  const report = page.getByTestId('equiv-report');
  await expect(report).toHaveAttribute('data-verdict', 'equivalent');
  await expect(report).toContainText('对全部 4 种输入组合，S、C 都一样');

  // A missing semicolon on line 9 is reported where the next statement starts.
  await src.fill(body('  assign S = A ^ B\n  assign C = A & B;'));
  await page.getByTestId('equiv-run').click();
  await expect(page.getByTestId('equiv-error')).toContainText('第 10 行');

  await src.fill(body('  assign S = A | B;\n  assign C = A & B;'));
  await page.getByTestId('equiv-run').click();
  await expect(report).toHaveAttribute('data-verdict', 'different');
  await expect(report).toContainText('第 1 拍时 S 不同');
  await expect(report.locator('td.diff')).toHaveText('0 ≠ 1');
  await page.getByTestId('equiv-replay').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const a = await partByLabel(page, 'in', 'A');
  const b = await partByLabel(page, 'in', 'B');
  await expect(readout(page, a)).toHaveText('1');
  await expect(readout(page, b)).toHaveText('1');
  await expect(readout(page, await partByLabel(page, 'out', 'S'))).toHaveText('0');
  await expect(page.getByTestId('toast')).toContainText('第 1 拍时 S 和参照不同');
});

test('equivalence check: the traffic light is proven to be its three-line spec; a wrong spec fails at cycle 4', async ({ page }) => {
  await fresh(page);
  await openExample(page, 'traffic');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-equiv').click();
  const src = page.getByTestId('equiv-source');
  await page.getByRole('button', { name: '按端口生成模板' }).click();
  const template = await src.inputValue();
  expect(template).toMatch(/output red, +\/\/ 红/);
  const spec = (green: string) =>
    template
      .replace(/ {2}output (\w+)/g, '  output reg $1')
      .replace(/ {2}\/\/ 组合逻辑.*\n {2}\/\/ 时序逻辑.*\n/, `  reg [2:0] t;\n  always @(posedge CLK) t <= t + 1;\n  always @* begin green = ${green}; amber = t == 4; red = t > 4; end\n`);
  await src.fill(spec('t < 4'));
  await page.getByTestId('equiv-run').click();
  const report = page.getByTestId('equiv-report');
  await expect(report).toHaveAttribute('data-verdict', 'equivalent', { timeout: 15000 });
  await expect(report).toContainText('只能到达 8 种状态');

  await src.fill(spec('t < 3'));
  await page.getByTestId('equiv-run').click();
  await expect(report).toHaveAttribute('data-verdict', 'different', { timeout: 15000 });
  await expect(report).toContainText('第 4 拍时 绿 不同');
  await expect(report.locator('tbody tr')).toHaveCount(4);
  await page.keyboard.press('Escape');

  // The import dialog can hand its code to the check instead of replacing the circuit.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-verilog-import').click();
  await page.getByTestId('vimport-source').fill(spec('t <= 3'));
  await page.getByTestId('vimport-compare').click();
  await expect(page.getByTestId('equiv-source')).toHaveValue(/green = t <= 3/);
  await page.getByTestId('equiv-run').click();
  await expect(page.getByTestId('equiv-report')).toHaveAttribute('data-verdict', 'equivalent', { timeout: 15000 });
});
