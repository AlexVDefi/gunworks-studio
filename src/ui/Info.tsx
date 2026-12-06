import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const TIP_W = 268;
const GAP = 6;

export function Info({ what, effect, field, docs }: { what: string; effect?: string; field?: string; docs?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) { setAt(null); return; }
    const a = anchor.current.getBoundingClientRect();
    const h = tip.current.offsetHeight;
    const left = Math.max(8, Math.min(a.left - 9, window.innerWidth - TIP_W - 8));
    const below = a.bottom + GAP;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - GAP - h) : below;
    setAt({ left, top });
  }, [open]);

  return (
    <span ref={anchor} className="infoi" role="button" tabIndex={0} aria-label={what}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      i
      {open ? createPortal(
        <span ref={tip} className="tip" role="tooltip" style={{ left: at?.left ?? -9999, top: at?.top ?? 0, width: TIP_W }}>
          <b>{what}</b>
          {effect}
          {field ? <span className="ref">{field}</span> : null}
          {docs ? <span className="ref">{docs}</span> : null}
        </span>,
        document.body,
      ) : null}
    </span>
  );
}

export function SecLabel({ children, info }: { children: React.ReactNode; info?: React.ReactNode }) {
  return <div className="seclabel">{children}{info}</div>;
}
