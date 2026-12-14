// "导出 Verilog": the current circuit as Verilog modules plus a testbench, with light
// syntax colouring, a few testbench options, copy and download.
import { useMemo, useState, type ReactNode } from 'react';
import { findCircuit } from '../engine/compile.ts';
import { toVerilog, type VerilogPort } from '../engine/verilog.ts';
import { simctl } from '../store/simctl.ts';
import { simRoot, store, toast, useEditor, withInputValues } from '../store/store.ts';
import { Modal } from './Dialogs.tsx';
import { download } from './exportImage.ts';

const close = () => store.set({ dialog: null });

const TOKEN =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*")|(\b\d+'[sS]?[bhdoBHDO][0-9a-fA-FxzXZ_?]+|'[sS]?[bhdoBHDO][0-9a-fA-FxzXZ_?]+|\b\d+(?:\.\d+)?\b|#[0-9.]+\b|`\w+)|(\$\w+)|\b(module|endmodule|input|output|inout|wire|reg|integer|parameter|localparam|assign|always|initial|begin|end|if|else|case|casez|casex|endcase|default|posedge|negedge|or|for|repeat|while|signed)\b/g;

/** Verilog with comments, strings, numbers, system tasks and keywords wrapped in spans. */
export function highlightVerilog(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of code.matchAll(TOKEN)) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const cls = m[1] ? 'v-com' : m[2] ? 'v-str' : m[3] ? 'v-num' : m[4] ? 'v-sys' : 'v-kw';
    out.push(
      <span key={k++} className={cls}>
        {m[0]}
      </span>
    );
    last = m.index + m[0].length;
  }
  out.push(code.slice(last));
  return out;
}

/** A one-bit output that looks like a "halted" light, to stop the testbench on. */
const looksLikeHalt = (p: VerilogPort) => p.dir === 'output' && p.width === 1 && /停机|halt|done|完成/i.test(`${p.part?.label ?? ''} ${p.part?.id ?? ''}`);

export function VerilogDialog() {
  const project = useEditor((s) => s.project);
  const root = useEditor((s) => simRoot(s));
  const [tab, setTab] = useState<'design' | 'tb'>('design');
  const [ticks, setTicks] = useState(2000);
  const [stop, setStop] = useState<string | null>(null); // null: automatic
  const [keys, setKeys] = useState('');
  // Switches as they are set now, so the testbench starts from the same inputs.
  const base = useMemo(() => withInputValues(project, root, simctl.inputValues()), [project, root]);
  const plain = useMemo(() => toVerilog(base, root), [base, root]);
  const stopChoices = plain.ports.filter((p) => p.dir === 'output' && p.width === 1 && p.role !== 'kbd-ack' && p.role !== 'kbd-clock');
  const stopOn = stop ?? plain.ports.find(looksLikeHalt)?.part?.id ?? '';
  const result = useMemo(() => toVerilog(base, root, { ticks, stopOn: stopOn || undefined, keys }), [base, root, ticks, stopOn, keys]);
  const hasClock = result.ports.some((p) => p.role === 'clock');
  const hasKbd = result.ports.some((p) => p.role === 'kbd-data');
  const name = findCircuit(project, root)?.name || '电路';
  const files = { design: `${result.top}.v`, tb: `${result.top}_tb.v` };
  const code = tab === 'design' ? result.code : result.testbench;
  const modules = (result.code.match(/^module /gm) ?? []).length;
  const lines = (s: string) => s.split('\n').length - 1;
  const highlighted = useMemo(() => highlightVerilog(code), [code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`已复制 ${files[tab]}`, 'ok');
    } catch {
      toast('浏览器不让复制，可以用下载', 'error');
    }
  };
  const save = (which: 'design' | 'tb') => download(new Blob([which === 'design' ? result.code : result.testbench], { type: 'text/plain' }), files[which]);

  return (
    <Modal title="导出 Verilog" onClose={close} wide className="verilog-modal">
      <p className="tip">
        把“{name}”写成 Verilog（硬件描述语言）：每个芯片一个 module，<code>{result.top}</code> 是顶层，共 {modules} 个 module。可以在 Icarus Verilog
        等仿真器里运行，也可以交给 FPGA 工具综合。
      </p>
      {result.warnings.map((w) => (
        <p key={w} className="tip warn" data-testid="verilog-warning">
          {w}
        </p>
      ))}
      <div className="row">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'design'} className={tab === 'design' ? 'on' : ''} onClick={() => setTab('design')} data-testid="verilog-tab-design">
            设计 {files.design}（{lines(result.code)} 行）
          </button>
          <button role="tab" aria-selected={tab === 'tb'} className={tab === 'tb' ? 'on' : ''} onClick={() => setTab('tb')} data-testid="verilog-tab-tb">
            测试平台 {files.tb}
          </button>
        </div>
      </div>
      {tab === 'tb' && (
        <div className="row verilog-opts">
          {result.exhaustive ? (
            <span className="tip">组合电路：测试平台把全部输入组合走一遍，打印真值表。</span>
          ) : (
            <>
              {hasClock && (
                <label>
                  最多运行
                  <input type="number" min={1} max={1000000} value={ticks} onChange={(e) => setTicks(Math.max(1, Math.min(1_000_000, Math.round(Number(e.target.value)) || 1)))} data-testid="verilog-ticks" />
                  tick
                </label>
              )}
              {stopChoices.length > 0 && (
                <label>
                  遇到
                  <select value={stopOn} onChange={(e) => setStop(e.target.value)} data-testid="verilog-stop">
                    <option value="">（不提前停）</option>
                    {stopChoices.map((p) => (
                      <option key={p.part!.id} value={p.part!.id}>
                        {p.name}
                        {p.note ? `（${p.note}）` : ''}
                      </option>
                    ))}
                  </select>
                  变为 1 就停
                </label>
              )}
              {hasKbd && (
                <label>
                  键盘依次输入
                  <input type="text" value={keys} onChange={(e) => setKeys(e.target.value)} placeholder="例如 34" spellCheck={false} data-testid="verilog-keys" />
                </label>
              )}
            </>
          )}
        </div>
      )}
      <pre className="code verilog" data-testid="verilog-code" tabIndex={0}>
        {highlighted}
      </pre>
      <div className="row end">
        <span className="tip grow">
          运行：<code>iverilog -o sim {files.design} {files.tb} &amp;&amp; vvp sim</code>
        </span>
        <button className="btn" onClick={copy}>
          复制
        </button>
        <button className="btn" onClick={() => save('tb')} data-testid="verilog-save-tb">
          下载 {files.tb}
        </button>
        <button className="btn primary" onClick={() => save('design')} data-testid="verilog-save">
          下载 {files.design}
        </button>
      </div>
    </Modal>
  );
}
