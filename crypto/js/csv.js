// CSV import and export of transactions. The file opens in Excel and Numbers (UTF-8 with BOM),
// and the importer also reads what Excel saves back (quoted fields, CRLF, either type names).

import { TYPES, validateTx } from './ledger.js';
import { fmtDateTime, fromLocalInput, parseNum } from './format.js';

export const HEADER = ['时间', '类型', '币种ID', '代码', '名称', '数量', '单价', '手续费', '货币', '备注'];

// Text that a spreadsheet would run as a formula gets a leading apostrophe (removed again on import).
const FORMULA = /^[=+\-@\t]/;
function field(v) {
  let s = String(v ?? '');
  if (typeof v === 'string' && FORMULA.test(s) && isNaN(Number(s))) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const unguard = s => (/^'[=+\-@\t]/.test(s) ? s.slice(1) : s);

export function toCSV(txs) {
  const lines = [HEADER.join(',')];
  for (const t of txs) {
    lines.push([
      fmtDateTime(t.time), TYPES[t.type], t.coin, (t.symbol || '').toUpperCase(), t.name,
      t.qty, t.price, t.fee || 0, (t.currency || '').toUpperCase(), t.note || ''
    ].map(field).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(f => f.trim() !== ''));
}

const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).flatMap(([k, v]) => [[k, k], [v, k]]));

// Returns { txs, errors }: rows that do not make a valid transaction are reported by line number.
export function importCSV(text, { defaultCurrency = 'cny' } = {}) {
  const rows = parseCSV(text);
  const txs = [], errors = [];
  if (!rows.length) return { txs, errors: ['文件是空的'] };
  const head = rows[0].map(h => h.trim());
  const col = name => head.indexOf(name);
  if (col('币种ID') < 0 || col('数量') < 0) return { txs, errors: ['第一行要是表头，至少包含“币种ID”和“数量”两列（可以先导出一份看看格式）'] };
  rows.slice(1).forEach((r, i) => {
    const get = name => (col(name) >= 0 ? unguard((r[col(name)] ?? '').trim()) : '');
    const typeRaw = get('类型') || '买入';
    const tx = {
      coin: get('币种ID').toLowerCase(),
      symbol: get('代码').toLowerCase() || get('币种ID').toLowerCase(),
      name: get('名称') || get('代码') || get('币种ID'),
      type: TYPE_NAMES[typeRaw] || TYPE_NAMES[typeRaw.toLowerCase()],
      qty: parseNum(get('数量')),
      price: get('单价') === '' ? 0 : parseNum(get('单价')),
      fee: get('手续费') === '' ? 0 : parseNum(get('手续费')),
      currency: (get('货币') || defaultCurrency).toLowerCase(),
      time: fromLocalInput(get('时间')),
      note: get('备注')
    };
    const problems = validateTx(tx);
    if (problems.length) errors.push(`第 ${i + 2} 行：${problems.join('，')}`);
    else txs.push(tx);
  });
  return { txs, errors };
}
