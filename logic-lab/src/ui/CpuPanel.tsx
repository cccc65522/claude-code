// Debugger for the 门道-8 processor: program listing with the current instruction,
// registers and RAM read live from the gate-level simulation, single-instruction
// stepping and breakpoints.
import { useEffect, useRef, useState } from 'react';
import { disassemble, OPS, readCpu, savedSource } from '../engine/cpu8.ts';
import { simctl, useSimVersion } from '../store/simctl.ts';
import { currentCircuit, store, useEditor } from '../store/store.ts';
import { cpuRoms, KeyboardInput } from './AsmDialog.tsx';

const hex = (v: number | null, n: number) => (v === null ? '?'.repeat(n) : v.toString(16).toUpperCase().padStart(n, '0'));
const bin = (v: number | null, n: number) => (v === null ? '?'.repeat(n) : v.toString(2).padStart(n, '0'));
const MEM_OPS = new Set([OPS.LD.code, OPS.ADD.code, OPS.SUB.code, OPS.ST.code]);

// Breakpoints survive switching tabs (but not reloading the page).
const breakpoints = new Set<number>();

function installBreakpoints(): void {
  if (breakpoints.size === 0) {
    simctl.breakIf = null;
    return;
  }
  // Stop when the program counter arrives at a breakpoint (not while it is still on one).
  let last = readCpu(simctl.sim).pc;
  simctl.breakIf = (sim) => {
    const pc = readCpu(sim).pc;
    const hit = pc !== null && pc !== last && breakpoints.has(pc);
    last = pc;
    return hit;
  };
}

export function CpuPanel() {
  useSimVersion();
  useEditor((s) => s.project);
  const [, redraw] = useState(0);
  const listing = useRef<HTMLDivElement>(null);
  useEffect(() => {
    installBreakpoints();
    return () => {
      simctl.breakIf = null;
    };
  }, []);
  const pcNow = readCpu(simctl.sim).pc;
  // Keep the current instruction in view inside the listing.
  useEffect(() => {
    const box = listing.current;
    const row = box?.querySelector<HTMLElement>('.cpu-line.current');
    if (!box || !row) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 2;
  }, [pcNow]);
  const roms = cpuRoms(currentCircuit());
  if (!roms) return <p className="tip pad">当前电路里没有门道-8 处理器。</p>;
  const op = roms.op.data ?? [];
  const arg = roms.arg.data ?? [];
  const cpu = readCpu(simctl.sim);
  const source = savedSource(op, arg, roms.op.text);
  const srcLines = roms.op.text?.split('\n') ?? [];
  let last = op.length - 1;
  while (last > 0 && !op[last] && !arg[last]) last--;
  const current = cpu.pc ?? -1;
  const halted = current >= 0 && op[current] === OPS.HLT.code;
  const memAt = current >= 0 && MEM_OPS.has(op[current]) ? (arg[current] ?? 0) & 15 : -1;
  const toggle = (addr: number) => {
    if (breakpoints.has(addr)) breakpoints.delete(addr);
    else breakpoints.add(addr);
    installBreakpoints();
    redraw((n) => n + 1);
  };
  const status = halted ? '已停机' : simctl.running ? '运行中' : simctl.stoppedAtBreak ? `停在断点（地址 ${hex(current, 2)}）` : '暂停';

  return (
    <div className="panel-body cpu-panel" data-testid="cpu-panel">
      <div className="panel-head">
        <h2>门道-8 调试器</h2>
        <span className={`badge${halted ? ' warn' : ''}`} data-testid="cpu-status">
          {status}
        </span>
      </div>
      <div className="cpu-regs">
        <div>
          <span>PC</span>
          <b data-testid="reg-pc">{hex(cpu.pc, 2)}</b>
          <i>{cpu.pc ?? '?'}</i>
        </div>
        <div>
          <span>A</span>
          <b data-testid="reg-a">{hex(cpu.a, 2)}</b>
          <i>{cpu.a ?? '?'}</i>
        </div>
        <div>
          <span>C</span>
          <b data-testid="reg-c">{cpu.carry ?? '?'}</b>
          <i>进位</i>
        </div>
        <div>
          <span>OUT</span>
          <b data-testid="reg-out">{hex(cpu.out, 2)}</b>
          <i>{cpu.out ?? '?'}</i>
        </div>
      </div>
      <p className="tip mono">A = {bin(cpu.a, 8)}</p>
      <div className="row">
        <button className="btn primary" onClick={() => simctl.stepCycle('clk')} disabled={halted} data-testid="cpu-step">
          执行一条指令
        </button>
        <button className={`btn${simctl.running ? ' on' : ''}`} onClick={() => simctl.setRunning(!simctl.running)} disabled={halted && !simctl.running} data-testid="cpu-run">
          {simctl.running ? '暂停' : breakpoints.size ? '运行到断点' : '运行'}
        </button>
        <button className="btn" onClick={() => simctl.reset()}>
          复位
        </button>
        <button className="btn" onClick={() => store.set({ dialog: 'asm' })}>
          写程序…
        </button>
      </div>
      {currentCircuit().parts.some((p) => p.id === 'kbd' && p.kind === 'kbd') && (
        <label className="field">
          <span>键盘（程序读地址 15 = KEY 就读到这里打的字）</span>
          <KeyboardInput path="kbd" />
        </label>
      )}
      <h3>
        程序 <span className="tip">点一行设置/取消断点</span>
      </h3>
      <div className="cpu-listing" data-testid="cpu-listing" ref={listing}>
        {Array.from({ length: last + 1 }, (_, i) => {
          const text = source ? srcLines[source.lines[i] - 1]?.replace(/[;#].*$/, '').trim() : disassemble(op[i] ?? 0, arg[i] ?? 0);
          const comment = source ? srcLines[source.lines[i] - 1]?.match(/[;#]\s*(.*)$/)?.[1] : undefined;
          return (
            <button
              key={i}
              className={`cpu-line${i === current ? ' current' : ''}${breakpoints.has(i) ? ' bp' : ''}`}
              onClick={() => toggle(i)}
              data-addr={i}
              title={breakpoints.has(i) ? '取消断点' : '在这里设断点'}
            >
              <span className="addr">{hex(i, 2)}</span>
              <span className="code">
                {hex(op[i] ?? 0, 1)}
                {hex(arg[i] ?? 0, 2)}
              </span>
              <span className="src">{text}</span>
              {comment && <span className="cmt">; {comment}</span>}
            </button>
          );
        })}
      </div>
      <h3>内存（16 字节）</h3>
      <div className="cpu-ram" data-testid="cpu-ram">
        {cpu.ram.map((v, i) => (
          <div key={i} className={i === memAt ? 'hit' : ''} title={`地址 ${i}：${v ?? '?'}`}>
            <span>{hex(i, 1)}</span>
            <b>{hex(v, 2)}</b>
          </div>
        ))}
      </div>
      <p className="tip">寄存器和内存都是直接从门级仿真里读出来的；高亮的内存单元是当前指令要读写的地址。</p>
    </div>
  );
}
