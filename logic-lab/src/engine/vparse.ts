// Verilog parser: a practical subset of Verilog-2001, enough for hand-written RTL
// (assign, always, if/case, module instances, memories) and for testbenches, whose
// simulation-only constructs (delays, events, system tasks) are parsed and later ignored.

export class VerilogError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

// ---------------------------------------------------------------------------
// Lexer

export type TokKind = 'id' | 'sys' | 'num' | 'real' | 'str' | 'op' | 'eof';
export interface Tok {
  k: TokKind;
  v: string;
  line: number;
}

const OPS = [
  '<<<', '>>>', '===', '!==',
  '==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '~&', '~|', '~^', '^~', '+:', '-:', '**', '(*', '*)',
  '+', '-', '*', '/', '%', '<', '>', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}', '#', '@', '='
];

export function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  const macros = new Map<string, Tok[]>();
  let line = 1;
  let i = 0;
  const n = src.length;
  const push = (k: TokKind, v: string) => toks.push({ k, v, line });
  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f') {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new VerilogError('注释 /* 没有结束', line);
      for (let k = i; k < end; k++) if (src[k] === '\n') line++;
      i = end + 2;
      continue;
    }
    if (c === '`') {
      const m = /^`([A-Za-z_]\w*)/.exec(src.slice(i));
      if (!m) throw new VerilogError('“`”后面应该是编译指令', line);
      const name = m[1];
      i += m[0].length;
      const restOfLine = () => {
        let j = i;
        while (j < n && src[j] !== '\n') j++;
        const text = src.slice(i, j);
        i = j;
        return text;
      };
      if (name === 'define') {
        const text = restOfLine().trim();
        const d = /^([A-Za-z_]\w*)\s*(.*)$/.exec(text);
        if (!d) throw new VerilogError('`define 后面要写宏的名字', line);
        if (d[2].startsWith('(') && /^\(/.test(text.slice(d[1].length))) throw new VerilogError('不支持带参数的宏', line);
        macros.set(
          d[1],
          lex(d[2]).filter((t) => t.k !== 'eof').map((t) => ({ ...t, line }))
        );
      } else if (['timescale', 'default_nettype', 'resetall', 'celldefine', 'endcelldefine'].includes(name)) {
        restOfLine();
      } else if (macros.has(name)) {
        for (const t of macros.get(name)!) toks.push({ ...t, line });
      } else if (name === 'include' || name === 'ifdef' || name === 'ifndef') {
        throw new VerilogError(`不支持编译指令 \`${name}`, line);
      } else {
        throw new VerilogError(`没有定义的宏 \`${name}`, line);
      }
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < n && src[j] !== '"') {
        if (src[j] === '\n') throw new VerilogError('字符串没有结束', line);
        if (src[j] === '\\' && j + 1 < n) {
          const e = src[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
        } else s += src[j++];
      }
      if (j >= n) throw new VerilogError('字符串没有结束', line);
      push('str', s);
      i = j + 1;
      continue;
    }
    // Numbers: 12, 4'b1010, 'hFF, 8 'd 255, 1.5
    const num = /^(\d[\d_]*)?\s*'\s*[sS]?([bBoOdDhH])\s*([0-9a-fA-FxXzZ?_]+)/.exec(src.slice(i));
    if (num && (num[1] !== undefined || src[i] === "'")) {
      push('num', `${num[1] ? num[1].replace(/_/g, '') : ''}'${num[2].toLowerCase()}${num[3].replace(/_/g, '').toLowerCase()}`);
      i += num[0].length;
      continue;
    }
    const real = /^\d[\d_]*\.\d[\d_]*/.exec(src.slice(i));
    if (real) {
      push('real', real[0].replace(/_/g, ''));
      i += real[0].length;
      continue;
    }
    const dec = /^\d[\d_]*/.exec(src.slice(i));
    if (dec) {
      push('num', dec[0].replace(/_/g, ''));
      i += dec[0].length;
      continue;
    }
    const id = /^[A-Za-z_][\w$]*/.exec(src.slice(i));
    if (id) {
      push('id', id[0]);
      i += id[0].length;
      continue;
    }
    if (c === '\\') {
      // Escaped identifier: up to the next white space.
      let j = i + 1;
      while (j < n && !/\s/.test(src[j])) j++;
      push('id', src.slice(i + 1, j));
      i = j;
      continue;
    }
    const sys = /^\$[A-Za-z_]\w*/.exec(src.slice(i));
    if (sys) {
      push('sys', sys[0]);
      i += sys[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      if (op === '(*') {
        // Attribute: skip it.
        const end = src.indexOf('*)', i);
        if (end < 0) throw new VerilogError('(* 没有结束', line);
        i = end + 2;
        continue;
      }
      push('op', op);
      i += op.length;
      continue;
    }
    throw new VerilogError(`不认识的字符“${c}”`, line);
  }
  push('eof', '');
  return toks;
}

// ---------------------------------------------------------------------------
// AST

export type Expr =
  | { t: 'id'; name: string; line: number }
  | { t: 'num'; width: number | null; bits: string; line: number } // bits: MSB first, chars 0 1 x z
  | { t: 'str'; value: string; line: number }
  | { t: 'index'; base: Expr; index: Expr; line: number }
  | { t: 'range'; base: Expr; msb: Expr; lsb: Expr; line: number }
  | { t: 'indexed'; base: Expr; start: Expr; width: Expr; down: boolean; line: number }
  | { t: 'concat'; parts: Expr[]; line: number }
  | { t: 'repl'; count: Expr; parts: Expr[]; line: number }
  | { t: 'unary'; op: string; a: Expr; line: number }
  | { t: 'binary'; op: string; a: Expr; b: Expr; line: number }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr; line: number }
  | { t: 'call'; name: string; args: Expr[]; line: number };

export type Stmt =
  | { t: 'block'; body: Stmt[]; line: number }
  | { t: 'if'; c: Expr; a: Stmt; b: Stmt | null; line: number }
  | { t: 'case'; kind: 'case' | 'casez' | 'casex'; e: Expr; items: { labels: Expr[] | null; body: Stmt }[]; line: number }
  | { t: 'assign'; lhs: Expr; rhs: Expr; blocking: boolean; line: number }
  | { t: 'for'; init: Stmt; cond: Expr; step: Stmt; body: Stmt; line: number }
  | { t: 'loop'; kind: 'forever' | 'repeat' | 'while'; e: Expr | null; body: Stmt; line: number }
  | { t: 'task'; name: string; args: Expr[]; line: number }
  | { t: 'timing'; body: Stmt; delay: number | null; line: number } // #delay / @event / wait: simulation only
  | { t: 'empty'; line: number };

export interface Range {
  msb: Expr;
  lsb: Expr;
}

export interface Decl {
  name: string;
  kind: 'input' | 'output' | 'inout' | 'wire' | 'reg' | 'integer';
  /** For ports: declared as reg (output reg). */
  isReg: boolean;
  range: Range | null;
  /** Memory dimension ([0:15]). */
  dims: Range | null;
  init: Expr | null;
  line: number;
}

export interface Sensitivity {
  edge: 'posedge' | 'negedge' | null;
  signal: Expr | null; // null: @* (or a plain list, which counts as combinational)
}

export interface Instance {
  module: string;
  name: string;
  params: Expr[] | { name: string; value: Expr }[];
  conns: { port: string | null; expr: Expr | null }[];
  line: number;
}

export interface ModuleAst {
  name: string;
  line: number;
  /** Port names in header order. */
  ports: string[];
  decls: Decl[];
  params: { name: string; value: Expr; local: boolean; line: number }[];
  assigns: { lhs: Expr; rhs: Expr; line: number }[];
  always: { sens: Sensitivity[] | null; body: Stmt; line: number }[]; // null sens: "always" with no event (testbench clocks)
  initials: { body: Stmt; line: number }[];
  instances: Instance[];
  gates: { kind: string; name: string | null; terms: Expr[]; line: number }[];
}

const GATE_PRIMS = new Set(['and', 'or', 'nand', 'nor', 'xor', 'xnor', 'not', 'buf', 'bufif0', 'bufif1', 'notif0', 'notif1']);

/** Parse a number token into width and MSB-first bit characters. */
export function parseNumber(v: string, line: number): { width: number | null; bits: string } {
  const q = v.indexOf("'");
  if (q < 0) {
    const n = BigInt(v);
    return { width: null, bits: n.toString(2) };
  }
  const width = q > 0 ? Number(v.slice(0, q)) : null;
  const base = v[q + 1];
  const digits = v.slice(q + 2).replace(/\?/g, 'z');
  let bits = '';
  if (base === 'd') {
    if (/[xz]/.test(digits)) bits = (digits[0] === 'x' ? 'x' : 'z').repeat(width ?? 32);
    else bits = BigInt(digits).toString(2);
  } else {
    const per = base === 'b' ? 1 : base === 'o' ? 3 : 4;
    for (const d of digits) {
      if (d === 'x' || d === 'z') bits += d.repeat(per);
      else {
        const val = parseInt(d, per === 1 ? 2 : per === 3 ? 8 : 16);
        if (Number.isNaN(val) || val >= 1 << per) throw new VerilogError(`数字 ${v} 写得不对`, line);
        bits += val.toString(2).padStart(per, '0');
      }
    }
  }
  if (width !== null) {
    if (!(width >= 1 && width <= 4096)) throw new VerilogError(`位宽 ${width} 不合理`, line);
    if (bits.length > width) bits = bits.slice(bits.length - width);
    else {
      const fill = bits[0] === 'x' || bits[0] === 'z' ? bits[0] : '0';
      bits = fill.repeat(width - bits.length) + bits;
    }
  }
  return { width, bits: bits || '0' };
}

// ---------------------------------------------------------------------------
// Parser

export function parseVerilog(src: string): ModuleAst[] {
  const toks = lex(src);
  let p = 0;
  const peek = (o = 0) => toks[Math.min(p + o, toks.length - 1)];
  const next = () => toks[p++];
  const is = (v: string, o = 0) => {
    const t = peek(o);
    return (t.k === 'op' || t.k === 'id') && t.v === v;
  };
  const accept = (v: string) => {
    if (is(v)) {
      p++;
      return true;
    }
    return false;
  };
  const describe = (t: Tok) => (t.k === 'eof' ? '文件结尾' : `“${t.v}”`);
  const expect = (v: string, what = `“${v}”`) => {
    if (!accept(v)) throw new VerilogError(`这里应该是 ${what}，却是 ${describe(peek())}`, peek().line);
  };
  const ident = (what = '名字') => {
    const t = next();
    if (t.k !== 'id') throw new VerilogError(`这里应该是${what}，却是 ${describe(t)}`, t.line);
    return t.v;
  };

  // --- Expressions (Verilog precedence, lowest first) ---
  const BIN: string[][] = [
    ['||'],
    ['&&'],
    ['|', '~|'],
    ['^', '~^', '^~'],
    ['&', '~&'],
    ['==', '!=', '===', '!=='],
    ['<', '<=', '>', '>='],
    ['<<', '>>', '<<<', '>>>'],
    ['+', '-'],
    ['*', '/', '%'],
    ['**']
  ];
  const expr = (): Expr => {
    const c = binary(0);
    if (is('?')) {
      const line = next().line;
      const a = expr();
      expect(':');
      const b = expr();
      return { t: 'cond', c, a, b, line };
    }
    return c;
  };
  const binary = (level: number): Expr => {
    if (level >= BIN.length) return unary();
    let a = binary(level + 1);
    while (peek().k === 'op' && BIN[level].includes(peek().v)) {
      const t = next();
      const b = binary(level + 1);
      a = { t: 'binary', op: t.v === '^~' ? '~^' : t.v, a, b, line: t.line };
    }
    return a;
  };
  const unary = (): Expr => {
    const t = peek();
    if (t.k === 'op' && ['~', '!', '-', '+', '&', '|', '^', '~&', '~|', '~^', '^~'].includes(t.v)) {
      next();
      return { t: 'unary', op: t.v === '^~' ? '~^' : t.v, a: unary(), line: t.line };
    }
    return postfix(primary());
  };
  const postfix = (base: Expr): Expr => {
    while (is('[')) {
      const line = next().line;
      const i = expr();
      if (accept(':')) {
        const lsb = expr();
        expect(']');
        base = { t: 'range', base, msb: i, lsb, line };
      } else if (is('+:') || is('-:')) {
        const down = next().v === '-:';
        const width = expr();
        expect(']');
        base = { t: 'indexed', base, start: i, width, down, line };
      } else {
        expect(']');
        base = { t: 'index', base, index: i, line };
      }
    }
    return base;
  };
  const primary = (): Expr => {
    const t = next();
    if (t.k === 'num') {
      // A size followed by a based number written separately ("8 'hFF") is lexed as one token already.
      const { width, bits } = parseNumber(t.v, t.line);
      return { t: 'num', width, bits, line: t.line };
    }
    if (t.k === 'real') throw new VerilogError(`实数 ${t.v} 只能用在延迟里`, t.line);
    if (t.k === 'str') return { t: 'str', value: t.v, line: t.line };
    if (t.k === 'id') return { t: 'id', name: t.v, line: t.line };
    if (t.k === 'sys') {
      const args: Expr[] = [];
      if (accept('(')) {
        if (!is(')'))
          do args.push(expr());
          while (accept(','));
        expect(')');
      }
      return { t: 'call', name: t.v, args, line: t.line };
    }
    if (t.k === 'op' && t.v === '(') {
      const e = expr();
      expect(')');
      return e;
    }
    if (t.k === 'op' && t.v === '{') {
      const first = expr();
      if (is('{')) {
        // Replication {n{a, b}}
        next();
        const parts: Expr[] = [];
        do parts.push(expr());
        while (accept(','));
        expect('}');
        expect('}');
        return { t: 'repl', count: first, parts, line: t.line };
      }
      const parts = [first];
      while (accept(',')) parts.push(expr());
      expect('}');
      return { t: 'concat', parts, line: t.line };
    }
    throw new VerilogError(`这里应该是表达式，却是 ${describe(t)}`, t.line);
  };

  // --- Statements ---
  const delayValue = (): number | null => {
    // #5, #0.5, #(expr), #`DELAY (already expanded). Returns the delay when it is a plain number.
    if (accept('(')) {
      expr();
      expect(')');
      return null;
    }
    const t = next();
    if (t.k !== 'num' && t.k !== 'real' && t.k !== 'id') throw new VerilogError('# 后面应该是延迟时间', t.line);
    return /^\d+(\.\d+)?$/.test(t.v) ? Number(t.v) : null;
  };
  const eventControl = (): Sensitivity[] | null => {
    // after "@"
    if (accept('*')) return null;
    expect('(');
    if (accept('*')) {
      expect(')');
      return null;
    }
    const list: Sensitivity[] = [];
    do {
      let edge: Sensitivity['edge'] = null;
      if (is('posedge') || is('negedge')) edge = next().v as 'posedge' | 'negedge';
      list.push({ edge, signal: expr() });
    } while (accept('or') || accept(','));
    expect(')');
    return list;
  };
  const lvalueAssign = (blockingOnly = false): Stmt => {
    const line = peek().line;
    const lhs = postfix(primary());
    let blocking = true;
    if (accept('<=')) {
      if (blockingOnly) throw new VerilogError('这里只能用 =', line);
      blocking = false;
    } else expect('=', '“=” 或 “<=”');
    if (accept('#')) delayValue();
    const rhs = expr();
    return { t: 'assign', lhs, rhs, blocking, line };
  };
  const stmt = (): Stmt => {
    const t = peek();
    const line = t.line;
    if (accept(';')) return { t: 'empty', line };
    if (accept('begin')) {
      if (accept(':')) ident();
      const body: Stmt[] = [];
      while (!is('end')) {
        if (peek().k === 'eof') throw new VerilogError('begin 没有对应的 end', line);
        body.push(stmt());
      }
      next();
      return { t: 'block', body, line };
    }
    if (accept('if')) {
      expect('(');
      const c = expr();
      expect(')');
      const a = stmt();
      const b = accept('else') ? stmt() : null;
      return { t: 'if', c, a, b, line };
    }
    if (is('case') || is('casez') || is('casex')) {
      const kind = next().v as 'case' | 'casez' | 'casex';
      expect('(');
      const e = expr();
      expect(')');
      const items: { labels: Expr[] | null; body: Stmt }[] = [];
      while (!accept('endcase')) {
        if (peek().k === 'eof') throw new VerilogError('case 没有对应的 endcase', line);
        let labels: Expr[] | null = null;
        if (accept('default')) accept(':');
        else {
          labels = [];
          do labels.push(expr());
          while (accept(','));
          expect(':');
        }
        items.push({ labels, body: stmt() });
      }
      return { t: 'case', kind, e, items, line };
    }
    if (accept('for')) {
      expect('(');
      const init = lvalueAssign(true);
      expect(';');
      const cond = expr();
      expect(';');
      const step = lvalueAssign(true);
      expect(')');
      return { t: 'for', init, cond, step, body: stmt(), line };
    }
    if (is('forever') || is('repeat') || is('while')) {
      const kind = next().v as 'forever' | 'repeat' | 'while';
      let e: Expr | null = null;
      if (kind !== 'forever') {
        expect('(');
        e = expr();
        expect(')');
      }
      return { t: 'loop', kind, e, body: stmt(), line };
    }
    if (accept('#')) {
      const delay = delayValue();
      return { t: 'timing', body: stmt(), delay, line };
    }
    if (accept('@')) {
      eventControl();
      return { t: 'timing', body: stmt(), delay: null, line };
    }
    if (accept('wait')) {
      expect('(');
      expr();
      expect(')');
      return { t: 'timing', body: stmt(), delay: null, line };
    }
    if (t.k === 'sys') {
      next();
      const args: Expr[] = [];
      if (accept('(')) {
        if (!is(')'))
          do args.push(is(',') ? { t: 'str', value: '', line } : expr());
          while (accept(','));
        expect(')');
      }
      expect(';');
      return { t: 'task', name: t.v, args, line };
    }
    if (is('disable') || is('fork') || is('assign') || is('deassign') || is('force') || is('release'))
      throw new VerilogError(`不支持语句 ${peek().v}`, line);
    const s = lvalueAssign();
    expect(';');
    return s;
  };

  // --- Module items ---
  const range = (): Range | null => {
    if (!accept('[')) return null;
    const msb = expr();
    expect(':');
    const lsb = expr();
    expect(']');
    return { msb, lsb };
  };
  const modules: ModuleAst[] = [];
  const moduleBody = (m: ModuleAst) => {
    const declare = (kind: Decl['kind'], isReg: boolean, r: Range | null, allowInit: boolean, allowDims: boolean) => {
      do {
        const line = peek().line;
        const name = ident('信号名');
        const dims = allowDims ? range() : null;
        let init: Expr | null = null;
        if (accept('=')) {
          if (!allowInit) throw new VerilogError('这里不能赋初值', line);
          init = expr();
        }
        m.decls.push({ name, kind, isReg, range: r, dims, init, line });
      } while (accept(',') && !is('input') && !is('output') && !is('inout'));
    };
    const portDecl = (dir: 'input' | 'output' | 'inout') => {
      let isReg = false;
      if (accept('reg') || accept('logic')) isReg = true;
      else accept('wire');
      accept('signed');
      const r = range();
      declare(dir, isReg, r, dir === 'output', false);
    };
    while (!accept('endmodule')) {
      const t = peek();
      const line = t.line;
      if (t.k === 'eof') throw new VerilogError(`module ${m.name} 没有 endmodule`, m.line);
      if (is('input') || is('output') || is('inout')) {
        portDecl(next().v as 'input' | 'output' | 'inout');
        expect(';');
      } else if (is('wire') || is('reg') || is('logic') || is('integer') || is('tri')) {
        const kw = next().v;
        accept('signed');
        const r = kw === 'integer' ? null : range();
        declare(kw === 'integer' ? 'integer' : kw === 'reg' || kw === 'logic' ? 'reg' : 'wire', kw === 'reg' || kw === 'logic', r, true, true);
        expect(';');
      } else if (is('parameter') || is('localparam')) {
        const local = next().v === 'localparam';
        accept('integer');
        accept('signed');
        range();
        do {
          const pl = peek().line;
          const name = ident('参数名');
          expect('=');
          m.params.push({ name, value: expr(), local, line: pl });
        } while (accept(','));
        expect(';');
      } else if (accept('assign')) {
        if (accept('#')) delayValue();
        do {
          const al = peek().line;
          const lhs = postfix(primary());
          expect('=');
          m.assigns.push({ lhs, rhs: expr(), line: al });
        } while (accept(','));
        expect(';');
      } else if (accept('always') || accept('always_ff') || accept('always_comb')) {
        let sens: Sensitivity[] | null = [];
        if (accept('@')) sens = eventControl();
        else if (toks[p - 1].v === 'always_comb') sens = null;
        else if (is('#')) sens = [{ edge: null, signal: null }]; // "always #1 clk = ~clk": testbench clock
        m.always.push({ sens: sens && sens.length === 1 && sens[0].signal === null ? [] : sens, body: stmt(), line });
      } else if (accept('initial')) {
        m.initials.push({ body: stmt(), line });
      } else if (t.k === 'id' && GATE_PRIMS.has(t.v)) {
        next();
        if (accept('#')) delayValue();
        do {
          const gl = peek().line;
          const name = peek().k === 'id' ? next().v : null;
          expect('(');
          const terms: Expr[] = [];
          do terms.push(expr());
          while (accept(','));
          expect(')');
          m.gates.push({ kind: t.v, name, terms, line: gl });
        } while (accept(','));
        expect(';');
      } else if (is('genvar') || is('generate') || is('function') || is('task') || is('specify') || is('defparam')) {
        throw new VerilogError(`不支持 ${t.v}`, line);
      } else if (t.k === 'id') {
        // Module instance: Name [#(params)] inst (conns) [, inst2 (conns)];
        const module = next().v;
        let params: Instance['params'] = [];
        if (accept('#')) {
          expect('(');
          if (is('.')) {
            const named: { name: string; value: Expr }[] = [];
            do {
              expect('.');
              const name = ident('参数名');
              expect('(');
              named.push({ name, value: expr() });
              expect(')');
            } while (accept(','));
            params = named;
          } else {
            const pos: Expr[] = [];
            do pos.push(expr());
            while (accept(','));
            params = pos;
          }
          expect(')');
        }
        do {
          const il = peek().line;
          const name = ident('实例名');
          if (is('[')) throw new VerilogError('不支持实例数组', il);
          expect('(');
          const conns: Instance['conns'] = [];
          if (!is(')')) {
            do {
              if (accept('.')) {
                const port = ident('端口名');
                expect('(');
                const e = is(')') ? null : expr();
                expect(')');
                conns.push({ port, expr: e });
              } else conns.push({ port: null, expr: is(',') || is(')') ? null : expr() });
            } while (accept(','));
          }
          expect(')');
          m.instances.push({ module, name, params, conns, line: il });
        } while (accept(','));
        expect(';');
      } else {
        throw new VerilogError(`这里应该是声明、assign、always 或模块实例，却是 ${describe(t)}`, line);
      }
    }
  };

  while (peek().k !== 'eof') {
    const line = peek().line;
    if (!accept('module') && !accept('macromodule')) throw new VerilogError(`这里应该是 module，却是 ${describe(peek())}`, line);
    const name = ident('模块名');
    if (modules.some((m) => m.name === name)) throw new VerilogError(`module ${name} 重复定义`, line);
    const m: ModuleAst = { name, line, ports: [], decls: [], params: [], assigns: [], always: [], initials: [], instances: [], gates: [] };
    if (accept('#')) {
      expect('(');
      do {
        accept('parameter');
        accept('integer');
        range();
        const pl = peek().line;
        const pname = ident('参数名');
        expect('=');
        m.params.push({ name: pname, value: expr(), local: false, line: pl });
      } while (accept(','));
      expect(')');
    }
    if (accept('(')) {
      if (!is(')')) {
        if (is('input') || is('output') || is('inout')) {
          // ANSI style: declarations in the header.
          while (is('input') || is('output') || is('inout')) {
            const dir = next().v as 'input' | 'output' | 'inout';
            let isReg = false;
            if (accept('reg') || accept('logic')) isReg = true;
            else accept('wire');
            accept('signed');
            const r = range();
            do {
              const dl = peek().line;
              const pname = ident('端口名');
              let init: Expr | null = null;
              if (accept('=')) init = expr();
              m.ports.push(pname);
              m.decls.push({ name: pname, kind: dir, isReg, range: r, dims: null, init, line: dl });
            } while (accept(',') && !is('input') && !is('output') && !is('inout'));
          }
        } else {
          do m.ports.push(ident('端口名'));
          while (accept(','));
        }
      }
      expect(')');
    }
    expect(';');
    moduleBody(m);
    modules.push(m);
  }
  return modules;
}
