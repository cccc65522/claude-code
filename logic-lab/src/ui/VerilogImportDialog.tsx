// "从 Verilog 生成电路": a small Verilog editor (highlighting, line numbers, error marker)
// that synthesizes the code as you type and replaces the project with the result.
import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { toVerilog } from '../engine/verilog.ts';
import { importVerilog, VerilogError, type ImportResult } from '../engine/vimport.ts';
import { VERILOG_SAMPLES } from '../engine/vsamples.ts';
import { loadProject, simRoot, store, toast, useEditor } from '../store/store.ts';
import { Modal } from './Dialogs.tsx';
import { highlightVerilog } from './VerilogDialog.tsx';

const close = () => store.set({ dialog: null });
const SAVED = 'logic-lab:verilog-source';

function savedSource(): string {
  try {
    return localStorage.getItem(SAVED) ?? VERILOG_SAMPLES[0].src;
  } catch {
    return VERILOG_SAMPLES[0].src;
  }
}

type Outcome = { ok: ImportResult } | { error: string; line: number };

function synthesize(src: string): Outcome {
  try {
    return { ok: importVerilog(src) };
  } catch (e) {
    if (e instanceof VerilogError) return { error: e.message, line: e.line };
    return { error: `内部错误：${(e as Error).message}`, line: 0 };
  }
}

export function VerilogImportDialog() {
  const project = useEditor((s) => s.project);
  const root = useEditor((s) => simRoot(s));
  const [src, setSrc] = useState(savedSource);
  const [sample, setSample] = useState('');
  const deferred = useDeferredValue(src);
  const outcome = useMemo(() => synthesize(deferred), [deferred]);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lines = src.split('\n').length;
  const errLine = 'error' in outcome && deferred === src ? outcome.line : 0;
  const highlighted = useMemo(() => highlightVerilog(src), [src]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED, src);
    } catch {
      // Private mode: the text is simply not remembered.
    }
  }, [src]);

  const pick = (id: string) => {
    setSample(id);
    if (id === 'current') setSrc(toVerilog(project, root).code);
    else {
      const s = VERILOG_SAMPLES.find((x) => x.id === id);
      if (s) setSrc(s.src);
    }
    area.current?.scrollTo(0, 0);
  };
  const goToLine = (line: number) => {
    const ta = area.current;
    if (!ta || line < 1) return;
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    const start = starts[line - 1] ?? 0;
    const end = (starts[line] ?? src.length + 1) - 1;
    ta.focus();
    ta.setSelectionRange(start, end);
    ta.closest('.vedit')?.scrollTo({ top: Math.max(0, (line - 4) * 18) });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const ta = e.currentTarget;
    ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    setSrc(ta.value);
  };
  const build = () => {
    if (!('ok' in outcome) || deferred !== src) return;
    const r = outcome.ok;
    loadProject(r.project, `已从 Verilog 生成“${r.top}”（可以撤销）`);
    close();
  };

  const summary = 'ok' in outcome ? outcome.ok : null;
  return (
    <Modal title="从 Verilog 生成电路" onClose={close} wide className="verilog-modal vimport-modal">
      <p className="tip">
        写一段 Verilog，门道把它<b>综合</b>成门、触发器、寄存器和存储器，再自动摆好。每个 module 变成一个芯片，最后一个（没有被别人实例化的）module 是顶层，它的端口变成开关、时钟和显示。
      </p>
      <div className="row verilog-opts">
        <label>
          示例
          <select value={sample} onChange={(e) => pick(e.target.value)} data-testid="vimport-sample">
            <option value="" disabled>
              选一个…
            </option>
            {VERILOG_SAMPLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="current">当前电路导出的 Verilog</option>
          </select>
        </label>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          打开 .v 文件…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".v,.sv,.vh,.txt,text/plain"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            if (f.size > 500_000) return toast('文件太大了', 'error');
            setSrc(await f.text());
            setSample('');
          }}
        />
        <details className="vimport-help">
          <summary>支持哪些写法？</summary>
          <ul>
            <li>
              <code>module</code>（可带 <code>parameter</code>）、<code>input</code> / <code>output</code>、<code>wire</code> / <code>reg</code> / <code>integer</code>、<code>localparam</code>
            </li>
            <li>
              <code>assign</code>；<code>always @*</code> 组合逻辑；<code>always @(posedge clk [or posedge rst])</code> 时序逻辑，支持异步复位
            </li>
            <li>
              <code>if</code> / <code>case</code> / <code>casez</code> / 循环次数固定的 <code>for</code>；<code>=</code> 和 <code>&lt;=</code>
            </li>
            <li>
              运算：位运算、归约、<code>+ - *</code>、比较、移位、<code>?:</code>（<code>1'bz</code> 变成三态门）、拼接与重复、位选和段选
            </li>
            <li>
              存储器 <code>reg [7:0] m [0:15]</code>：只读的变 ROM（内容写在 <code>initial</code> 里），单端口读写的变 RAM，其余变寄存器堆
            </li>
            <li>
              模块实例、门原语（<code>and</code>、<code>bufif1</code> …）、<code>$write("%c", x)</code> 变终端；测试平台里的开关初值和时钟周期也会读进来
            </li>
            <li>名字带 seg / disp 的 7 位输出变数码管，hex 开头的 4 位输出变十六进制显示</li>
          </ul>
        </details>
      </div>
      <div className="vedit" data-testid="vimport-editor">
        <div className="vedit-gutter" aria-hidden="true">
          {Array.from({ length: lines }, (_, i) => (
            <div key={i} className={i + 1 === errLine ? 'err' : undefined}>
              {i + 1}
            </div>
          ))}
        </div>
        <div className="vedit-code">
          {errLine > 0 && <div className="vedit-errline" style={{ top: `calc(8px + ${errLine - 1} * 1.45em)` }} />}
          <pre aria-hidden="true">
            {highlighted}
            {'\n'}
          </pre>
          <textarea
            ref={area}
            value={src}
            onChange={(e) => {
              setSrc(e.target.value);
              setSample('');
            }}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            aria-label="Verilog 代码"
            data-testid="vimport-source"
          />
        </div>
      </div>
      {'error' in outcome ? (
        <p className="tip warn vimport-status" data-testid="vimport-error">
          {outcome.line > 0 ? (
            <button className="linklike" onClick={() => goToLine(outcome.line)}>
              第 {outcome.line} 行
            </button>
          ) : null}
          {outcome.line > 0 ? '：' : ''}
          {outcome.error}
        </p>
      ) : (
        summary && (
          <p className="tip vimport-status" data-testid="vimport-summary">
            顶层 <code>{summary.top}</code>：{summary.stats.gates} 个门、{summary.stats.flipflops} 位触发器
            {summary.stats.memories ? `、${summary.stats.memories} 个存储器` : ''}
            {summary.project.chips.length ? `、${summary.project.chips.length} 种芯片（${summary.stats.chips} 个实例）` : ''}
            {summary.testbench ? `；从测试平台 ${summary.testbench} 读了开关和时钟` : ''}
          </p>
        )
      )}
      {summary?.warnings.map((w) => (
        <p key={w} className="tip warn" data-testid="vimport-warning">
          {w}
        </p>
      ))}
      <div className="row end">
        <span className="tip grow">生成的电路会替换当前电路，可以用“撤销”回来。</span>
        <button className="btn" onClick={close}>
          取消
        </button>
        <button className="btn primary" onClick={build} disabled={!summary || deferred !== src} data-testid="vimport-build">
          生成电路
        </button>
      </div>
    </Modal>
  );
}
