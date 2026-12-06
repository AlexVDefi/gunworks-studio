const BOX = { viewBox: '0 0 56 22', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

const PATHS: Record<string, React.ReactNode> = {
  pistol: (
    <>
      <path d="M14 7h22v5H21z" />
      <path d="M21 12l-3 8h5l3-8" />
      <path d="M20 12v2" />
    </>
  ),
  revolver: (
    <>
      <path d="M14 7h24v4H24z" />
      <circle cx="21" cy="11" r="3.4" />
      <path d="M20 14.4l-2.5 5.6h4.6l2-5.6" />
    </>
  ),
  smg: (
    <>
      <path d="M10 8h26v4H22z" />
      <path d="M24 12v6" />
      <path d="M27 12l2 5" />
      <path d="M36 8h6" />
      <path d="M10 10H5" />
    </>
  ),
  'assault-rifle': (
    <>
      <path d="M8 9h34v4H24z" />
      <path d="M24 13c-.6 3-1.2 4.6-2 6h4.6c.8-1.6 1.2-3.4 1.4-6" />
      <path d="M30 13v4" />
      <path d="M42 11h8" />
      <path d="M8 11H3" />
      <path d="M20 9V6h5v3" />
    </>
  ),
  'battle-rifle': (
    <>
      <path d="M6 8h36v5H24z" />
      <path d="M24 13l-1 7h5l1-7" />
      <path d="M31 13v4" />
      <path d="M42 10.5h9" />
      <path d="M6 10.5H2" />
      <path d="M18 8V5h6v3" />
    </>
  ),
  'bolt-action': (
    <>
      <path d="M8 9h30v4H26z" />
      <path d="M26 13l-1 7h4.5l1-7" />
      <path d="M30 9l3-4" />
      <circle cx="33.4" cy="4.6" r="1.4" />
      <path d="M38 11h13" />
    </>
  ),
  'lever-action': (
    <>
      <path d="M8 9h30v4H26z" />
      <path d="M25 13c0 4 1 6 3 6s3.4-1.6 3.4-4" />
      <path d="M38 11h13" />
      <path d="M12 9V7h6v2" />
    </>
  ),
  'pump-shotgun': (
    <>
      <path d="M8 9h30v4H26z" />
      <path d="M26 13l-1 7h4.5l1-7" />
      <path d="M38 11h13" />
      <path d="M38 14.5h9" />
      <rect x="40" y="13" width="7" height="3.4" rx="1.2" />
    </>
  ),
  'break-action': (
    <>
      <path d="M8 9h20v4H22z" />
      <path d="M22 13l-1 7h4.5l1-7" />
      <path d="M28 11l20-6" />
      <path d="M29.5 13.8l19-6" />
      <circle cx="28" cy="11.6" r="1.5" />
    </>
  ),
  'machine-gun': (
    <>
      <path d="M6 8h34v5H24z" />
      <path d="M24 13l-1 7h5l1-7" />
      <path d="M40 10.5h11" />
      <path d="M24 13.4c-2 1.6-4.6 2.2-7.4 2.2" />
      <path d="M16.6 15.6c-1.4 0-2.6.4-3.6 1.2" />
      <path d="M44 11v5l-3 4M44 16l3 4" />
    </>
  ),
};

export function GunGlyph({ id, size = 56 }: { id: string; size?: number }) {
  const d = PATHS[id];
  if (!d) return null;
  return (
    <svg {...BOX} width={size} height={(size * 22) / 56} aria-hidden="true" style={{ display: 'block' }}>
      {d}
    </svg>
  );
}
