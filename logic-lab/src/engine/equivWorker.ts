// Runs an equivalence check off the main thread, so the page stays responsive and the check
// can be cancelled (by terminating the worker).
import { checkEquivalence, EquivError, type Design, type EquivOptions, type EquivReport } from './equiv.ts';
import { importVerilog, VerilogError } from './vimport.ts';

export type EquivRequest = { a: Design; b: Design; opts: EquivOptions } | { a: Design; verilog: string; opts: EquivOptions };

export type EquivResponse = { report: EquivReport; bName: string } | { error: string; line?: number; verilog?: boolean };

const post = (m: EquivResponse) => (self as unknown as { postMessage(m: EquivResponse): void }).postMessage(m);

self.addEventListener('message', (e: MessageEvent<EquivRequest>) => {
  const req = e.data;
  let b: Design;
  if ('verilog' in req) {
    try {
      const r = importVerilog(req.verilog);
      b = { project: r.project, name: `Verilog（${r.top}）` };
    } catch (err) {
      post(err instanceof VerilogError ? { error: err.message, line: err.line, verilog: true } : { error: `内部错误：${(err as Error).message}` });
      return;
    }
  } else b = req.b;
  try {
    post({ report: checkEquivalence(req.a, b, req.opts), bName: b.name });
  } catch (err) {
    post({ error: err instanceof EquivError ? err.message : `内部错误：${(err as Error).message}` });
  }
});
