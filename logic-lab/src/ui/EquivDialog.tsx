// "等价检查": prove that the circuit on screen behaves like a reference (a Verilog
// specification or a chip), or show the shortest input sequence where they differ and
// replay it on the circuit.
import { useEffect, useRef, useState } from 'react';
import { findCircuit } from '../engine/compile.ts';
import type { Design, EquivReport, TraceRow } from '../engine/equiv.ts';
import type { EquivRequest, EquivResponse } from '../engine/equivWorker.ts';
import type { Project } from '../engine/types.ts';
import { MAIN_ID } from '../engine/types.ts';
import { toVerilog } from '../engine/verilog.ts';
import { simRoot, store, toast, useEditor } from '../store/store.ts';
import { simctl } from '../store/simctl.ts';
import { Modal } from './Dialogs.tsx';
import { EQUIV_SOURCE, goToLine, VerilogEditor } from './VerilogEditor.tsx';

const close = () => store.set({ dialog: null });

function circuitName(project: Project, id: string): string {
  return id === MAIN_ID ? '主电路' : `芯片“${findCircuit(project, id)?.name ?? id}”`;
}

/** A Verilog module with the circuit's ports, to fill in. */
function template(project: Project, id: string): string {
  const r = toVerilog(project, id);
  const ports = r.ports.filter((p) => !p.role.startsWith('kbd'));
  const lines = ports.map((p, i) => {
    const decl = `  ${p.dir} ${p.width > 1 ? `[${p.width - 1}:0] ` : ''}${p.name}${i < ports.length - 1 ? ',' : ''}`;
    return p.note ? `${decl.padEnd(24)} // ${p.note}` : decl;
  });
  return `// 用 Verilog 写出${circuitName(project, id)}应该做什么，然后点“检查”。
// 端口和电路上的开关、显示按名字对应；名字对不上的按从上到下的顺序对应。
module spec (
${lines.join('\n')}
);
  // 组合逻辑，例如：assign S = A ^ B;
  // 时序逻辑：把 output 改成 output reg，再写 always @(posedge clk) ...

endmodule
`;
}

function savedSource(project: Project, id: string): string {
  try {
    return localStorage.getItem(EQUIV_SOURCE) ?? template(project, id);
  } catch {
    return template(project, id);
  }
}

const show = (bits: string) => (bits.length > 4 && /^[01]+$/.test(bits) ? `${bits} (${parseInt(bits, 2)})` : bits);

export function EquivDialog() {
  const project = useEditor((s) => s.project);
  const editing = useEditor((s) => s.editing);
  const live = useEditor((s) => simRoot(s) !== s.editing);
  const chips = project.chips.filter((c) => c.id !== editing);
  const [ref, setRef] = useState('verilog');
  const [src, setSrc] = useState(() => savedSource(project, editing));
  const [running, setRunning] = useState(false);
  const [res, setRes] = useState<EquivResponse | null>(null);
  const worker = useRef<Worker | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const name = circuitName(project, editing);

  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    try {
      localStorage.setItem(EQUIV_SOURCE, src);
    } catch {
      // Not remembered in private mode.
    }
  }, [src]);

  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setRunning(false);
  };
  const run = () => {
    stop();
    const w = new Worker(new URL('../engine/equivWorker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setRunning(true);
    setRes(null);
    const a: Design = { project, circuit: editing, name };
    // The template's port names are the ones Verilog export gives the circuit's labels.
    const rename = Object.fromEntries(
      toVerilog(project, editing)
        .ports.filter((p) => p.part)
        .map((p) => [p.name, p.part!.label?.trim() || p.part!.id])
    );
    const req: EquivRequest =
      ref === 'verilog'
        ? { a, verilog: src, opts: { pairByOrder: true, rename, timeLimit: 10_000 } }
        : { a, b: { project, circuit: ref, name: circuitName(project, ref) }, opts: { pairByOrder: true, timeLimit: 10_000 } };
    w.onmessage = (e: MessageEvent<EquivResponse>) => {
      setRes(e.data);
      stop();
    };
    w.onerror = (e) => {
      setRes({ error: `检查时出错：${e.message}` });
      stop();
    };
    w.postMessage(req);
  };

  const replay = (r: EquivReport) => {
    const c = findCircuit(project, editing)!;
    const inputs = c.parts.filter((p) => p.kind === 'in' || p.kind === 'button' || p.kind === 'bin');
    const idOf = (label: string) => inputs.find((p) => (p.label?.trim() || p.id) === label)?.id;
    const rows = r.trace!.map((t) => Object.fromEntries(Object.entries(t.inputs).flatMap(([l, v]) => (idOf(l) ? [[idOf(l)!, v]] : []))));
    const clock = c.parts.find((p) => p.kind === 'clock');
    simctl.replay(rows, clock ? 2 * Math.max(1, Math.round(clock.period ?? 1)) : 0);
    store.set({ dialog: null, waveOpen: true });
    toast(`已重现：第 ${rows.length} 拍时 ${r.mismatch!.join('、')} 和参照不同（波形图里是整个过程）`);
  };

  const errLine = res && 'error' in res && res.verilog && ref === 'verilog' ? (res.line ?? 0) : 0;
  return (
    <Modal title="等价检查" onClose={close} wide className="verilog-modal equiv-modal">
      <p className="tip">
        证明{name}和参照在<b>任何输入序列</b>下输出都一样：两个电路从上电开始并排运行，用二元决策图（BDD）一次考虑所有输入，走遍所有能到达的状态。不一样时，给出最短的反例，并且可以在电路上重现。
      </p>
      <div className="row verilog-opts">
        <label>
          参照
          <select value={ref} onChange={(e) => setRef(e.target.value)} data-testid="equiv-ref">
            <option value="verilog">Verilog 写的规格</option>
            {chips.map((c) => (
              <option key={c.id} value={c.id}>
                芯片“{c.name}”
              </option>
            ))}
          </select>
        </label>
        {ref === 'verilog' && (
          <button className="btn" onClick={() => setSrc(template(project, editing))} title="按当前电路的端口重新生成一个空的 module">
            按端口生成模板
          </button>
        )}
      </div>
      {ref === 'verilog' && <VerilogEditor value={src} onChange={setSrc} errLine={errLine} textareaRef={area} testId="equiv-source" editorTestId="equiv-editor" />}
      <div className="row end">
        <span className="tip grow">只能比较 0/1 的同步电路：不能有三态门、锁存器、终端和键盘。</span>
        {running ? (
          <button className="btn" onClick={stop} data-testid="equiv-stop">
            停止
          </button>
        ) : null}
        <button className="btn primary" onClick={run} disabled={running} data-testid="equiv-run">
          {running ? '正在检查…' : '检查'}
        </button>
      </div>
      {res && 'error' in res && (
        <p className="tip warn" data-testid="equiv-error">
          {res.verilog && res.line ? (
            <>
              <button className="linklike" onClick={() => goToLine(area.current, res.line!)}>
                第 {res.line} 行
              </button>
              ：
            </>
          ) : null}
          {res.error}
        </p>
      )}
      {res && 'report' in res && <Report r={res.report} a={name} b={res.bName} onReplay={live ? null : () => replay(res.report)} />}
    </Modal>
  );
}

function Report({ r, a, b, onReplay }: { r: EquivReport; a: string; b: string; onReplay: (() => void) | null }) {
  const inBits = r.inputs.reduce((s, p) => s + p.width, 0);
  const sequential = r.stateBits[0] + r.stateBits[1] > 0;
  const fmt = (n: number) => (n >= 1e15 ? n.toExponential(2) : n.toLocaleString('zh-CN'));
  return (
    <div className="equiv-report" data-testid="equiv-report" data-verdict={r.verdict}>
      {r.verdict === 'equivalent' && (
        <>
          <div className="equiv-verdict ok">✓ 等价</div>
          <p>
            {sequential ? (
              <>
                从上电（触发器全为 0）开始，两个电路合在一起只能到达 <b>{fmt(r.states ?? 0)}</b> 种状态；在每一种状态下，对全部 {fmt(2 ** inBits)} 种输入，
                {r.outputs.map((p) => p.label).join('、')} 都一样。所以不管输入怎样变化，都分不出这两个电路。
              </>
            ) : (
              <>
                对全部 <b>{fmt(2 ** inBits)}</b> 种输入组合，{r.outputs.map((p) => p.label).join('、')} 都一样。
              </>
            )}
          </p>
        </>
      )}
      {r.verdict === 'different' && r.trace && (
        <>
          <div className="equiv-verdict bad">✗ 不等价</div>
          <p>
            从上电开始，按下表每拍给一次输入，第 <b>{r.trace.length}</b> 拍时 <b>{r.mismatch!.join('、')}</b> 不同。这是最短的反例：更早的每一拍两边都一样。
          </p>
          <Trace r={r} rows={r.trace} a={a} b={b} />
          {onReplay && (
            <button className="btn" onClick={onReplay} data-testid="equiv-replay">
              在电路上重现
            </button>
          )}
        </>
      )}
      {r.verdict === 'unknown' && (
        <>
          <div className="equiv-verdict unknown">? 没有结论</div>
          <p>
            {r.reason}。{r.depth > 0 ? `前 ${r.depth} 拍之内没有发现不同。` : ''}
          </p>
        </>
      )}
      <p className="tip">
        {r.paired.length > 0 && <>名字不同、按顺序对应的端口：{r.paired.map(([x, y]) => `${x} ↔ ${y}`).join('，')}。</>}
        {r.onlyA.length > 0 && <>只有{a}有：{r.onlyA.join('、')}。</>}
        {r.onlyB.length > 0 && <>只有{b}有：{r.onlyB.join('、')}。</>}
        状态位 {r.stateBits[0]} + {r.stateBits[1]}，检查了 {r.depth} 拍，BDD 结点 {fmt(r.nodes)} 个，用时 {r.ms} 毫秒。
      </p>
    </div>
  );
}

function Trace({ r, rows, a, b }: { r: EquivReport; rows: TraceRow[]; a: string; b: string }) {
  return (
    <div className="equiv-trace">
      <table>
        <thead>
          <tr>
            <th>拍</th>
            {r.inputs.map((p) => (
              <th key={p.label} className="in">
                {p.label}
              </th>
            ))}
            {r.outputs.map((p) => (
              <th key={p.label}>{p.other ? `${p.label} / ${p.other}` : p.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              {r.inputs.map((p) => (
                <td key={p.label} className="in">
                  {row.inputs[p.label]}
                </td>
              ))}
              {r.outputs.map((p) => {
                const x = row.a[p.label];
                const y = row.b[p.other ?? p.label];
                return x === y ? (
                  <td key={p.label}>{show(x)}</td>
                ) : (
                  <td key={p.label} className="diff" title={`${a}：${x}，${b}：${y}`}>
                    {show(x)} ≠ {show(y)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="tip">不同的格子里，左边是{a}，右边是{b}。</p>
    </div>
  );
}
