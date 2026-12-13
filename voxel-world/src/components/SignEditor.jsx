import { useEffect, useRef, useState } from 'react';
import { MAX_CHARS, MAX_LINES, sanitizeSignText } from '../game/signs.js';

// 写告示牌：最多 4 行、每行 12 个字。Ctrl+Enter（或点“写好了”）保存，Esc 不保存
export default function SignEditor({ text, onSave, onClose, isTouch }) {
  const [value, setValue] = useState(text ?? '');
  const area = useRef(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const lines = value.split('\n');
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel bag sign-editor" role="dialog" aria-label="告示牌">
        <div className="bag-head">
          <h2>告示牌</h2>
          <button type="button" className="close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <textarea
          ref={area}
          className="sign-text"
          rows={MAX_LINES}
          value={value}
          aria-label="告示牌上的字"
          placeholder={'写点什么吧\n比如：我的家'}
          onChange={(e) => {
            // 多出来的行和字直接截掉，免得写了半天存不下
            const next = e.target.value.split('\n').slice(0, MAX_LINES).map((l) => Array.from(l).slice(0, MAX_CHARS).join('')).join('\n');
            setValue(next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              onSave(sanitizeSignText(value));
            }
          }}
        />
        <p className="sign-count">
          {lines.length}/{MAX_LINES} 行 · 这一行最多 {MAX_CHARS} 个字
        </p>
        <div className="sign-actions">
          <button type="button" onClick={onClose}>不改了</button>
          <button type="button" className="primary" onClick={() => onSave(sanitizeSignText(value))}>写好了</button>
        </div>
        <p className="bag-foot">{isTouch ? '点“写好了”保存' : 'Ctrl+Enter 保存，Esc 不保存'}。字会朝着放牌子时你站的那一边；挖掉牌子字就没了。</p>
      </div>
    </div>
  );
}
