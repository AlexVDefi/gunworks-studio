import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDismiss } from './use-dismiss';

const stack: HTMLElement[] = [];

export const dialogOpen = () => stack.length > 0;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);

export function Dialog({ onClose, label, labelledBy, scrimCloses = true, style, children }: {
  onClose: (() => void) | null;
  label?: string;
  labelledBy?: string;
  scrimCloses?: boolean;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current?.(), []);
  useDismiss(onClose ? close : null);
  const downOnScrim = useRef(false);

  useEffect(() => {
    const el = panel.current!;
    stack.push(el);
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== el || e.key !== 'Tab') return;
      const f = focusables(el);
      if (!f.length) { e.preventDefault(); el.focus(); return; }
      const first = f[0], last = f[f.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === el || !el.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (stack[stack.length - 1] !== el) return;
      const t = e.target as Node | null;
      if (t && !el.contains(t)) el.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      const i = stack.indexOf(el);
      if (i >= 0) stack.splice(i, 1);
      const top = stack[stack.length - 1];
      if (!el.isConnected && opener?.isConnected && (!top || top.contains(opener))) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <div
      className="scan-overlay"
      onMouseDown={(e) => { downOnScrim.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnScrim.current && scrimCloses) closeRef.current?.(); downOnScrim.current = false; }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="scan-card"
        style={{ maxWidth: 'calc(100vw - 40px)', maxHeight: 'calc(100vh - 40px)', overflow: 'auto', textAlign: 'left', padding: 24, outline: 'none', ...style }}
      >
        {children}
      </div>
    </div>
  );
}
