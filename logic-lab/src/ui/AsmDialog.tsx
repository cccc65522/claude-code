// Assembler for the 门道-8 processor: write a program, see it assembled and what it
// should output, then load it into the circuit's two program ROMs.
import { useMemo, useState } from 'react';
import { AsmError, assemble, disassemble, emulate, OPS, PROGRAM_SIZE, SAMPLE_PROGRAMS, savedSource } from '../engine/cpu8.ts';
import type { Circuit, Part } from '../engine/types.ts';
import { simctl, useSimVersion } from '../store/simctl.ts';
import { currentCircuit, editCircuit, store, toast } from '../store/store.ts';
import { Modal } from './Dialogs.tsx';

/** The two program ROMs of a 门道-8 in this circuit, if it has one. */
export function cpuRoms(c: Circuit): { op: Part; arg: Part } | null {
  const op = c.parts.find((p) => p.id === 'opRom' && p.kind === 'rom');
  const arg = c.parts.find((p) => p.id === 'argRom' && p.kind === 'rom');
  return op && arg ? { op, arg } : null;
}

/** Source text for what is in the ROMs now: a sample's source if it matches, else a disassembly. */
function currentSource(roms: { op: Part; arg: Part }): string {
  const op = roms.op.data ?? [];
  const arg = roms.arg.data ?? [];
  if (savedSource(op, arg, roms.op.text)) return roms.op.text!;
  for (const s of SAMPLE_PROGRAMS) {
    const p = assemble(s.src);
    if (Array.from({ length: PROGRAM_SIZE }, (_, i) => (op[i] ?? 0) === (p.op[i] ?? 0) && (arg[i] ?? 0) === (p.arg[i] ?? 0)).every(Boolean)) return s.src;
  }
  let last = PROGRAM_SIZE - 1;
  while (last >= 0 && !(op[last] ?? 0) && !(arg[last] ?? 0)) last--;
  return Array.from({ length: last + 1 }, (_, i) => disassemble(op[i] ?? 0, arg[i] ?? 0)).join('\n');
}

const hex = (v: number, n: number) => v.toString(16).toUpperCase().padStart(n, '0');

export function AsmDialog() {
  const roms = cpuRoms(currentCircuit());
  const [src, setSrc] = useState(() => (roms ? currentSource(roms) : SAMPLE_PROGRAMS[0].src));
  const result = useMemo(() => {
    try {
      const program = assemble(src);
      return { ok: true as const, program, run: emulate(program.op, program.arg) };
    } catch (e) {
      if (e instanceof AsmError) return { ok: false as const, line: e.line, error: e.message };
      throw e;
    }
  }, [src]);
  const close = () => store.set({ dialog: null });
  if (!roms) {
    return (
      <Modal title="门道-8 汇编" onClose={close}>
        <p className="tip">当前电路里没有门道-8 处理器（找不到“操作码”和“操作数”两个程序 ROM）。可以先打开示例“门道-8 处理器”。</p>
      </Modal>
    );
  }
  const load = () => {
    if (!result.ok) return;
    const { op, arg } = result.program;
    const fill = (xs: number[]) => Array.from({ length: PROGRAM_SIZE }, (_, i) => xs[i] ?? 0);
    editCircuit((c) => ({
      ...c,
      // The source is kept on the opcode ROM so the debugger (and this dialog) can show it later.
      parts: c.parts.map((p) => (p.id === 'opRom' ? { ...p, data: fill(op), text: src } : p.id === 'argRom' ? { ...p, data: fill(arg) } : p))
    }));
    simctl.reset();
    close();
    toast(`已写入 ${op.length} 条指令并复位，点“运行”或“单拍”开始执行`, 'ok');
  };
  const srcLines = src.split('\n');
  return (
    <Modal title="门道-8 汇编" onClose={close} wide>
      <div className="row">
        <span className="tip">示例：</span>
        {SAMPLE_PROGRAMS.map((s) => (
          <button key={s.id} className="btn small" onClick={() => setSrc(s.src)} data-sample={s.id}>
            {s.title}
          </button>
        ))}
      </div>
      <div className="asm">
        <textarea className="code" value={src} onChange={(e) => setSrc(e.target.value)} rows={16} spellCheck={false} aria-label="汇编程序" data-testid="asm-src" />
        <div className="asm-side">
          {result.ok ? (
            <>
              <table className="asm-listing" data-testid="asm-listing">
                <thead>
                  <tr>
                    <th>地址</th>
                    <th>机器码</th>
                    <th>指令</th>
                  </tr>
                </thead>
                <tbody>
                  {result.program.op.map((o, i) => (
                    <tr key={i}>
                      <td>{hex(i, 2)}</td>
                      <td className="mono">
                        {hex(o, 1)} {hex(result.program.arg[i], 2)}
                      </td>
                      <td className="mono">{srcLines[result.program.lines[i] - 1].replace(/[;#].*$/, '').trim()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="tip warn" role="alert" data-testid="asm-error">
              第 {result.line} 行：{result.error}
            </p>
          )}
        </div>
      </div>
      {result.ok && (
        <p className="tip" data-testid="asm-expect">
          {result.program.op.length} 条指令。软件模拟：
          {result.run.outputs.length ? `依次输出 ${result.run.outputs.join('、')}` : result.run.text ? '' : '没有输出'}
          {result.run.halted ? `${result.run.outputs.length || !result.run.text ? '，' : ''}执行 ${result.run.steps + 1} 条指令后停机。` : `，${result.run.steps} 条指令后还没停机。`}
        </p>
      )}
      {result.ok && result.run.text && (
        <pre className="asm-term" data-testid="asm-term">
          {result.run.text}
        </pre>
      )}
      <details className="asm-ref">
        <summary>指令表（操作码 4 位 + 操作数 8 位；内存 16 字节，程序最多 64 条）</summary>
        <table>
          <tbody>
            {Object.entries(OPS).map(([name, info]) => (
              <tr key={name}>
                <td className="mono">{hex(info.code, 1)}</td>
                <td className="mono">
                  {name}
                  {info.operand === 'imm' ? ' k' : info.operand === 'mem' ? ' m' : info.operand === 'addr' ? ' t' : ''}
                </td>
                <td>{info.desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="tip">写法：每行一条指令，“标签:”放在行首，“; ”后面是注释，“名字 = 数值”定义常量；数可以写成 10、0x0A、0b1010。</p>
      </details>
      <div className="row end">
        <button className="btn primary" disabled={!result.ok} onClick={load} data-testid="asm-load">
          写入 ROM 并复位
        </button>
      </div>
    </Modal>
  );
}

/** A box that sends every key typed into it to a keyboard part (Enter = newline). */
export function KeyboardInput({ path }: { path: string }) {
  useSimVersion();
  const waiting = simctl.sim.keysWaiting(path);
  return (
    <div className="kbd-input">
      <input
        placeholder="点这里，然后打字（回车 = 换行）"
        aria-label="键盘输入"
        data-testid="kbd-input"
        value=""
        onChange={() => undefined}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'Enter') simctl.typeKeys(path, '\n');
          else if (e.key.length === 1 && e.key.charCodeAt(0) < 127) simctl.typeKeys(path, e.key);
          else return;
          e.preventDefault();
        }}
        onPaste={(e) => {
          e.preventDefault();
          simctl.typeKeys(path, e.clipboardData.getData('text').replace(/[^\x20-\x7e\n]/g, ''));
        }}
      />
      <span className="tip">{waiting ? `还没被读走：${JSON.stringify(waiting).slice(1, -1)}` : '缓冲区是空的'}</span>
    </div>
  );
}
