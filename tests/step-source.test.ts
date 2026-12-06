import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StepSource } from '../src/ui/stations/StepSource';
import type { ClipDef } from '@core/model/project';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const draw = (over: Partial<Parameters<typeof StepSource>[0]>) => text(renderToStaticMarkup(createElement(StepSource, {
  stage: 'unload', clip: undefined, authored: false, gameText: "Your Reload played backwards. That's how the game unloads a magazine.",
  startChoices: [{ start: { from: 'reload', reverse: true }, label: 'Your Reload played backwards' }],
  recommended: 'Bob_Reload_Rifle_Load', baseClips: ['Bob_Reload_Rifle_Rack', 'Bob_Idle'], building: false, error: null, needsInstall: null,
  locked: false, lockNote: null, survivorLabel: 'Edit in Survivor Studio',
  onGame: () => {}, onStart: () => {}, onImport: () => {}, onEdit: () => {}, fileDetails: null, ...over,
})));
const clip = (over: Partial<ClipDef>): ClipDef => ({
  id: 'c', animName: 'Bob_X_unload', lengthSeconds: 1, events: [],
  source: { kind: 'baseDelta', baseClip: 'Bob_X_unload_fromreload', baseFrom: 'cleanBase', deltas: {}, order: 'XYZ', mode: 'post' }, ...over,
});

describe('how a step animates', () => {
  it('offers the three ways, and says what the game plays when nothing is made', () => {
    const t = draw({});
    for (const w of ["The game's animation", 'Animate in Survivor Studio', 'Your own file']) expect(t).toContain(w);
    expect(t).toContain("That's how the game unloads a magazine");
    expect(t).toMatch(/The game's animation In use/);
  });

  it('shows a step made in Survivor Studio as that, with where it came from', () => {
    const t = draw({ clip: clip({ reverseOf: 'c-load' }) });
    expect(t).toMatch(/Animate in Survivor Studio In use/);
    expect(t).toContain('Set up in Survivor Studio, not edited yet.');
    expect(t).toContain('This step started from the reversed reload');
    expect(t).toContain('Edit in Survivor Studio');
    expect(t).toContain('Start over from something else');
  });

  it('shows a file as the file', () => {
    const t = draw({ clip: clip({ source: { kind: 'import', assetId: 'a', format: 'glb', propFix: true } }), authored: true, fileDetails: createElement('span', null, 'FILE PANEL') });
    expect(t).toMatch(/Your own file In use/);
    expect(t).toContain('FILE PANEL');
  });

  it('hides the ways to replace a step while Survivor Studio has it', () => {
    const t = draw({ clip: clip({}), locked: true });
    expect(t).not.toContain('Start over from something else');
    expect(t).toContain('Edit in Survivor Studio');
  });
});
