// A small Verilog editor: a transparent textarea over highlighted code, line numbers, and a
// marker on the line with an error.
import { useMemo, type KeyboardEvent, type Ref } from 'react';
import { highlightVerilog } from './VerilogDialog.tsx';

/** localStorage key of the Verilog specification in the equivalence dialog. */
export const EQUIV_SOURCE = 'logic-lab:equiv-source';

export function VerilogEditor({
  value,
  onChange,
  errLine,
  textareaRef,
  testId,
  editorTestId
}: {
  value: string;
  onChange: (src: string) => void;
  /** Line with an error (1-based), or 0. */
  errLine: number;
  textareaRef?: Ref<HTMLTextAreaElement>;
  testId?: string;
  editorTestId?: string;
}) {
  const lines = value.split('\n').length;
  const highlighted = useMemo(() => highlightVerilog(value), [value]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const ta = e.currentTarget;
    ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    onChange(ta.value);
  };
  return (
    <div className="vedit" data-testid={editorTestId}>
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
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          aria-label="Verilog 代码"
          data-testid={testId}
        />
      </div>
    </div>
  );
}

/** Select a line of the editor and scroll to it. */
export function goToLine(ta: HTMLTextAreaElement | null, line: number): void {
  if (!ta || line < 1) return;
  const src = ta.value;
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  const start = starts[line - 1] ?? 0;
  const end = (starts[line] ?? src.length + 1) - 1;
  ta.focus();
  ta.setSelectionRange(start, end);
  ta.closest('.vedit')?.scrollTo({ top: Math.max(0, (line - 4) * 18) });
}
