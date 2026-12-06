const ICONS = import.meta.glob<string>('../assets/gun-types/*.png', { eager: true, import: 'default' });

export function GunTypeIcon({ id, size = 64 }: { id: string; size?: number }) {
  const src = ICONS[`../assets/gun-types/${id}.png`];
  if (!src) return null;
  return (
    <img src={src} width={size} height={size} alt="" draggable={false}
      style={{ display: 'block', imageRendering: 'pixelated' }} />
  );
}
