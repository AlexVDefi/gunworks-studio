import { useEffect } from 'react';

const stack: Array<() => void> = [];

let bound = false;
function ensureBound() {
  if (bound) return;
  bound = true;
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !stack.length) return;
    if ((e as KeyboardEvent).isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    stack[stack.length - 1]();
  });
}

export function useDismiss(onClose: (() => void) | null): void {
  useEffect(() => {
    if (!onClose) return;
    ensureBound();
    const entry = () => onClose();
    stack.push(entry);
    return () => {
      const i = stack.lastIndexOf(entry);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [onClose]);
}
