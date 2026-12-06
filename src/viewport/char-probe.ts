import { CharacterEngine } from './character-engine';

interface ProbeCtx { resolver: unknown; converter: unknown }
interface ProbeOpts {
  clip: string;
  item?: string;
  index: unknown;
}

let engine: CharacterEngine | null = null;
let canvas: HTMLCanvasElement | null = null;

export function closeCharProbe(): void {
  engine?.dispose();
  engine = null;
  canvas?.remove();
  canvas = null;
}

export async function runCharProbe(ctx: ProbeCtx, opts: ProbeOpts): Promise<unknown> {
  const { listClips, listHeldItems } = await import('@core/scripts/character-core.js') as {
    listClips: (i: unknown) => Array<{ id: string; name: string; format: string; rel: string }>;
    listHeldItems: (i: unknown) => Array<{ name: string }>;
  };
  closeCharProbe();

  canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    position: 'fixed', left: '0', top: '0', width: '820px', height: '820px',
    zIndex: '99999', background: '#14141a',
  } as Partial<CSSStyleDeclaration>);
  document.body.appendChild(canvas);

  engine = new CharacterEngine(canvas, ctx as never);
  (window as unknown as { __probeEngine?: unknown }).__probeEngine = engine;
  engine.resize();
  await engine.loadBody('male');

  const w = window as unknown as { __clipGlb?: Uint8Array | null; __clipFormat?: string };
  const liveGlb = opts.clip === 'LIVE' ? w.__clipGlb : null;

  const clips = listClips(opts.index);
  const clip = liveGlb ? null : (clips.find((c) => c.name === opts.clip) ?? clips.find((c) => c.name.includes(opts.clip)));
  if (!liveGlb && !clip) return { error: `clip not found: ${opts.clip}`, sample: clips.slice(0, 5).map((c) => c.name) };

  let held: string | null = null;
  if (opts.item) {
    const items = listHeldItems(opts.index);
    const hit = items.find((i) => i.name === opts.item) ?? items.find((i) => i.name.includes(opts.item!));
    if (hit) { await engine.toggleHeld(hit); held = hit.name; }
    else return { error: `held item not found: ${opts.item}`, sample: items.slice(0, 5).map((i) => i.name) };
  }

  if (liveGlb) await engine.playClipBytes(liveGlb, w.__clipFormat ?? 'x', 'LIVE');
  else await engine.playClip(clip!);
  engine.seek(0);
  engine.renderFrame();
  return {
    clip: liveGlb ? `LIVE (${liveGlb.byteLength} bytes, ${w.__clipFormat})` : clip!.name,
    held, duration: engine.getDuration(),
  };
}
