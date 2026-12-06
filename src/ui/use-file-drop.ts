import { useCallback, useEffect, useRef, useState } from 'react';

const carriesFiles = (dt: DataTransfer | null): boolean =>
  !!dt && Array.from(dt.types).includes('Files');

export interface FileDrop {
  active: boolean;
  names: string[];
}

export function useFileDrop(onFiles: ((files: File[]) => void) | null): FileDrop {
  const [active, setActive] = useState(false);
  const [names, setNames] = useState<string[]>([]);
  const depth = useRef(0);
  const cb = useRef(onFiles);
  cb.current = onFiles;

  const reset = useCallback(() => { depth.current = 0; setActive(false); setNames([]); }, []);

  useEffect(() => {
    const onEnter = (e: DragEvent) => {
      if (!cb.current || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current += 1;
      if (depth.current === 1) {
        setActive(true);
        const items = Array.from(e.dataTransfer?.items ?? []);
        setNames(items.filter((i) => i.kind === 'file').map((i) => (i as unknown as { getAsFile?: () => File | null }).getAsFile?.()?.name ?? '').filter(Boolean));
      }
    };
    const onOver = (e: DragEvent) => {
      if (!cb.current || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!cb.current || !carriesFiles(e.dataTransfer)) return;
      depth.current -= 1;
      if (depth.current <= 0) reset();
    };
    const onDrop = (e: DragEvent) => {
      if (!cb.current || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      reset();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) cb.current(files);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') reset(); };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('keydown', onKey);
    };
  }, [reset]);

  return { active, names };
}
