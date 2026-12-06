import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { flattenSource, isTextOnly, resolveOver } from '@core/anim/flatten';
import { childText, parseXml, toPrettyXml } from '@core/anim/xml';

const el = (src: string) => parseXml(src);
const noRead = async () => null;

describe('xml', () => {
  it('reads attributes, children and text', () => {
    const r = el('<a x="1"><b>hi</b><c /></a>');
    expect(r.tag).toBe('a');
    expect(r.attrs.x).toBe('1');
    expect(childText(r, 'b')).toBe('hi');
    expect(r.children[1].text).toBeNull();
  });

  it('skips the declaration, comments and doctypes', () => {
    const r = el('<?xml version="1.0"?>\n<!-- note -->\n<a><!-- inner --><b>1</b></a>');
    expect(r.tag).toBe('a');
    expect(r.children).toHaveLength(1);
  });

  it('decodes the standard entities and numeric refs', () => {
    expect(el('<a>a &amp; b &lt;c&gt; &#65;</a>').text).toBe('a & b <c> A');
    expect(el('<a v="x &quot;y&quot;" />').attrs.v).toBe('x "y"');
  });

  it('round-trips through the pretty printer', () => {
    const src = '<animNode x_name="n"><m_AnimName>Bob_Idle</m_AnimName><m_Events /></animNode>';
    const out = toPrettyXml(el(src));
    expect(out).toContain('<?xml version="1.0" encoding="utf-8"?>');
    expect(childText(el(out), 'm_AnimName')).toBe('Bob_Idle');
  });

  it('reports a mismatched close tag by name', () => {
    expect(() => el('<a><b></c></a>')).toThrow(/closes/);
  });
});

describe('resolve semantics', () => {
  it('lets a text-only child replace the parent value wholesale', () => {
    const merged = resolveOver(
      el('<n><m_AnimName>Child</m_AnimName></n>'),
      el('<n><m_AnimName>Parent</m_AnimName><m_Looped>true</m_Looped></n>'),
    );
    expect(childText(merged, 'm_AnimName')).toBe('Child');
    expect(childText(merged, 'm_Looped')).toBe('true');
  });

  it('drops text on a structural merge, matching the engine', () => {
    const merged = resolveOver(
      el('<n><m_AnimName /></n>'),
      el('<n><m_AnimName>Parent</m_AnimName></n>'),
    );
    expect(childText(merged, 'm_AnimName')).toBeNull();

    const kept = resolveOver(
      el('<n><m_C><a>new</a></m_C></n>'),
      el('<n><m_C><a>old</a><b>keep</b></m_C></n>'),
    );
    expect(childText(kept.children[0], 'a')).toBe('new');
    expect(childText(kept.children[0], 'b')).toBe('keep');
  });

  it('lets child attributes win and keeps the parent\'s others', () => {
    const merged = resolveOver(el('<n a="child" />'), el('<n a="parent" b="keep" />'));
    expect(merged.attrs.a).toBe('child');
    expect(merged.attrs.b).toBe('keep');
  });

  it('keys unnamed siblings by ordinal among ALL same-tag siblings', () => {
    const merged = resolveOver(
      el('<n><m_C><v>childFirst</v></m_C></n>'),
      el('<n><m_C><v>parentFirst</v></m_C><m_C><v>parentSecond</v></m_C></n>'),
    );
    expect(merged.children).toHaveLength(2);
    expect(childText(merged.children[0], 'v')).toBe('childFirst');
    expect(childText(merged.children[1], 'v')).toBe('parentSecond');
  });

  it('matches x_name entries regardless of position', () => {
    const merged = resolveOver(
      el('<n><c x_name="b"><v>newB</v></c></n>'),
      el('<n><c x_name="a"><v>A</v></c><c x_name="b"><v>B</v></c></n>'),
    );
    expect(childText(merged.children[0], 'v')).toBe('A');
    expect(childText(merged.children[1], 'v')).toBe('newB');
  });

  it('appends unmatched children after the parent\'s, in child order', () => {
    const merged = resolveOver(
      el('<n><extra>1</extra><more>2</more></n>'),
      el('<n><base>0</base></n>'),
    );
    expect(merged.children.map((c) => c.tag)).toEqual(['base', 'extra', 'more']);
  });

  it('classifies text-only correctly', () => {
    expect(isTextOnly(el('<a>x</a>'))).toBe(true);
    expect(isTextOnly(el('<a />'))).toBe(false);
    expect(isTextOnly(el('<a>   </a>'))).toBe(false);
    expect(isTextOnly(el('<a><b/></a>'))).toBe(false);
  });
});

describe('flattenNode', () => {
  const files: Record<string, string> = {
    'p/base.xml': '<animNode><m_AnimName>Base</m_AnimName><m_Looped>true</m_Looped></animNode>',
    'p/mid.xml': '<animNode x_extends="base.xml"><m_Looped>false</m_Looped></animNode>',
  };
  const read = async (p: string) => files[p] ?? null;

  it('resolves a chain to any depth and strips x_extends', () => {
    return flattenSource('p/leaf.xml', '<animNode x_extends="mid.xml"><m_AnimName>Leaf</m_AnimName></animNode>', read)
      .then((out) => {
        expect(out.attrs.x_extends).toBeUndefined();
        expect(childText(out, 'm_AnimName')).toBe('Leaf');
        expect(childText(out, 'm_Looped')).toBe('false');
      });
  });

  it('resolves x_extends relative to the referring file\'s own folder', async () => {
    const out = await flattenSource('p/leaf.xml', '<animNode x_extends="base.xml" />', read);
    expect(childText(out, 'm_AnimName')).toBe('Base');
  });

  it('errors on a missing base rather than returning a half-merged node', async () => {
    await expect(flattenSource('p/x.xml', '<animNode x_extends="nope.xml" />', read))
      .rejects.toThrow(/not found/i);
  });

  it('errors on a cycle', async () => {
    const cyc: Record<string, string> = {
      'a.xml': '<n x_extends="b.xml" />',
      'b.xml': '<n x_extends="a.xml" />',
    };
    await expect(flattenNodeFrom('a.xml', cyc)).rejects.toThrow(/loops back/i);
  });

  it('leaves a node with no x_extends untouched', async () => {
    const src = '<animNode><m_AnimName>Solo</m_AnimName></animNode>';
    const out = await flattenSource('a.xml', src, noRead);
    expect(childText(out, 'm_AnimName')).toBe('Solo');
  });
});

async function flattenNodeFrom(entry: string, files: Record<string, string>) {
  const { flattenNode } = await import('@core/anim/flatten');
  return flattenNode(entry, async (p) => files[p] ?? null);
}

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const PLAYER_DIR = path.join(INSTALL, 'media/AnimSets/player');
const haveInstall = fs.existsSync(PLAYER_DIR);

describe.runIf(haveInstall)('vanilla sweep', () => {
  it('flattens every vanilla player node with zero errors', async () => {
    const all: string[] = [];
    (function walk(dir: string) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.toLowerCase().endsWith('.xml')) all.push(p);
      }
    })(PLAYER_DIR);

    expect(all.length).toBeGreaterThan(1000);

    const read = async (rel: string): Promise<string | null> => {
      const abs = path.join(PLAYER_DIR, rel);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    };

    const failures: string[] = [];
    let extendsCount = 0;
    for (const abs of all) {
      const rel = path.relative(PLAYER_DIR, abs).replace(/\\/g, '/');
      try {
        const out = await flattenSource(rel, fs.readFileSync(abs, 'utf8'), read);
        expect(out.attrs.x_extends).toBeUndefined();
        expect(out.attrs.x_include).toBeUndefined();
        if (fs.readFileSync(abs, 'utf8').includes('x_extends')) extendsCount++;
      } catch (e) {
        failures.push(`${rel}: ${(e as Error).message}`);
      }
    }

    if (failures.length) console.error(failures.slice(0, 10).join('\n'));
    expect(failures).toEqual([]);
    expect(extendsCount).toBeGreaterThan(50);
  }, 120_000);
});
