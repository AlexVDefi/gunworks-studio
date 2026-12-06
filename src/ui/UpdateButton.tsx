import { useEffect, useRef, useState } from 'react';
import type { AppUpdate, DesktopBridge } from '../platform/tauri-bridge';
import { Icon } from './icons';

const RELEASES = 'https://github.com/AlexVDefi/gunworks-studio/releases/latest';
const RECHECK_MS = 6 * 60 * 60 * 1000;

const desktop = () => (window as unknown as { pzDesktop?: Partial<DesktopBridge> }).pzDesktop;

export function UpdateButton({ beforeInstall }: { beforeInstall: () => Promise<void> }) {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    const bridge = desktop();
    if (!bridge?.checkUpdate) return;
    let alive = true;
    const run = () => {
      if (busy.current) return;
      bridge.checkUpdate!().then((u) => { if (alive && !busy.current) setUpdate(u); }).catch(() => {});
    };
    run();
    const timer = setInterval(run, RECHECK_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  if (!update) return null;

  const install = async () => {
    const bridge = desktop()!;
    if (update.manual) { void bridge.openUrl?.(RELEASES); return; }
    busy.current = true;
    setInstalling(true);
    setError(null);
    setProgress(null);
    try {
      await beforeInstall();
      await bridge.installUpdate!(setProgress);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setInstalling(false);
      busy.current = false;
    }
  };

  const label = installing
    ? (progress === null ? 'Updating' : `Updating ${Math.round(progress * 100)}%`)
    : error ? 'Update failed' : `Update to ${update.version}`;
  const title = installing
    ? 'Downloading the update. The app restarts when it is installed.'
    : error ? `${error}. Click to try again.`
    : update.manual ? `Version ${update.version} is out. This copy can't update itself, so this opens the download page.`
    : `Version ${update.version} is out. Click to install it, your project is saved first and the app restarts.`;

  return (
    <button className="secondary ibtn" disabled={installing} onClick={() => void install()} title={title}
      style={{ fontSize: 12.5, padding: '5px 10px', flexShrink: 0, color: error ? 'var(--warn)' : undefined }}>
      <Icon name={error ? 'alert' : 'download'} size={14} />{label}
    </button>
  );
}
