import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ClipDef, ReloadStage } from '@core/model/project';
import { Icon } from '../icons';

export type StepMode = 'game' | 'survivor' | 'file';
export type StepStart = { from: 'reload'; reverse: boolean } | { from: 'game'; clip: string };

const isReloadish = (n: string) => /reload|rack|chamber|load|cock|pump|bolt/i.test(n);
const card = (on: boolean, off: boolean) => ({
  all: 'unset' as const, boxSizing: 'border-box' as const, cursor: off ? 'default' : 'pointer', flex: 1, minWidth: 0,
  display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 4, padding: '8px 4px', borderRadius: 7, textAlign: 'center' as const,
  fontSize: 12, lineHeight: 1.25, opacity: off ? 0.5 : 1,
  background: on ? 'var(--accent-fill)' : 'var(--inset)', border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
});
const line = { fontSize: 12.5, lineHeight: 1.6 } as const;
const quiet = { ...line, color: 'var(--muted)' } as const;

export const modeOf = (clip: ClipDef | undefined, authored: boolean): StepMode => (!clip ? 'game' : authored ? 'file' : 'survivor');

export function StepSource({ stage, clip, authored, gameText, startChoices, recommended, building, error, needsInstall, locked, lockNote, survivorLabel, onGame, onStart, onImport, onEdit, fileDetails, baseClips = [] }: {
  stage: ReloadStage;
  clip: ClipDef | undefined;
  authored: boolean;
  gameText: string;
  startChoices: { start: StepStart; label: string }[];
  recommended: string | null;
  building: boolean;
  error: string | null;
  needsInstall: ReactNode;
  locked: boolean;
  lockNote: ReactNode;
  survivorLabel: string;
  onGame: () => void;
  onStart: (s: StepStart) => void;
  onImport: () => void;
  onEdit: () => void;
  fileDetails: ReactNode;
  baseClips?: string[];
}) {
  const now = modeOf(clip, authored);
  const [pick, setPick] = useState<StepMode>(now);
  useEffect(() => { setPick(now); }, [now, stage, clip?.id]);
  const [startOver, setStartOver] = useState(false);
  useEffect(() => { setStartOver(false); }, [stage, clip?.id]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="seclabel" style={{ margin: 0 }}>How this step animates</div>
      <div role="radiogroup" aria-label="How this step animates" style={{ display: 'flex', gap: 6 }}>
        {([['game', 'film', "The game's animation"], ['survivor', 'person', 'Animate in Survivor Studio'], ['file', 'upload', 'Your own file']] as const).map(([m, icon, label]) => (
          <button key={m} type="button" role="radio" aria-checked={pick === m} onClick={() => setPick(m)} style={card(pick === m, false)}
            title={m === 'game' ? "Use the game's animation" : m === 'survivor' ? 'Pose and time it in Survivor Studio' : 'Import an animation made in Blender or another tool'}>
            <Icon name={icon} size={15} />
            <span>{label}</span>
            {now === m ? <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>In use</span> : null}
          </button>
        ))}
      </div>

      {pick === 'game' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={line}>{gameText}</div>
          {now !== 'game' ? (locked ? lockNote : (
            <>
              <div style={quiet}>This removes the step's own animation. You can undo it.</div>
              <button className="ibtn" style={{ alignSelf: 'flex-start' }} disabled={building} onClick={onGame}>
                <Icon name="film" size={13} />Use the game's animation
              </button>
            </>
          )) : null}
        </div>
      ) : null}

      {pick === 'survivor' ? (
        now === 'survivor' && clip ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={line}>{clip.link ? `Animated in Survivor Studio. Last updated ${new Date(clip.link.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Set up in Survivor Studio, not edited yet.'}</div>
            {clip.reverseOf ? <div style={quiet}>The game unloads by playing the reload backwards. This step started from the reversed reload and now plays as you see it.</div> : null}
            <button className="ibtn" style={{ alignSelf: 'flex-start' }} onClick={onEdit}><Icon name="pencil" size={13} />{survivorLabel}</button>
            {locked ? null : startOver ? (
              <StartPicker choices={startChoices} recommended={recommended} building={building} needsInstall={needsInstall} verb="Start over" warn="This replaces the step's animation and events. You can undo it." onStart={onStart} onCancel={() => setStartOver(false)} baseClips={baseClips} />
            ) : (
              <button className="secondary" style={{ alignSelf: 'flex-start', fontSize: 12, padding: '4px 10px' }} onClick={() => setStartOver(true)}>Start over from something else</button>
            )}
          </div>
        ) : locked && clip ? lockNote : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={quiet}>Pick a starting animation. It opens in Survivor Studio with the gun in hand.</div>
            <StartPicker choices={startChoices} recommended={recommended} building={building} needsInstall={needsInstall} verb="Start animating"
              warn={clip ? "This replaces the step's own file. You can undo it." : null} onStart={onStart} baseClips={baseClips} />
          </div>
        )
      ) : null}

      {pick === 'file' ? (
        now === 'file' ? fileDetails : locked && clip ? lockNote : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={quiet}>Import a .glb or .fbx from Blender or another tool. It plays exactly as you made it.</div>
            {clip ? <div style={quiet}>This replaces the step's animation. You can undo it.</div> : null}
            <button className="ibtn" style={{ alignSelf: 'flex-start' }} disabled={building} onClick={onImport}><Icon name="upload" size={13} />Choose a file</button>
          </div>
        )
      ) : null}

      {error ? <div style={{ fontSize: 12.5, color: 'var(--danger-soft)', lineHeight: 1.6 }}>{error}</div> : null}
    </div>
  );
}

function StartPicker({ choices, recommended, baseClips, building, needsInstall, verb, warn, onStart, onCancel }: {
  choices: { start: StepStart; label: string }[];
  recommended: string | null;
  baseClips: string[];
  building: boolean;
  needsInstall: ReactNode;
  verb: string;
  warn: string | null;
  onStart: (s: StepStart) => void;
  onCancel?: () => void;
}) {
  const game = useMemo(() => [...new Set(baseClips)].filter((n) => n !== recommended && isReloadish(n)).sort((a, b) => a.localeCompare(b)), [baseClips, recommended]);
  const keyOf = (s: StepStart) => (s.from === 'reload' ? `reload:${s.reverse ? 'back' : 'fwd'}` : `game:${s.clip}`);
  const all: StepStart[] = [...choices.map((c) => c.start), ...(recommended ? [{ from: 'game' as const, clip: recommended }] : []), ...game.map((clip) => ({ from: 'game' as const, clip }))];
  const [sel, setSel] = useState(all[0] ? keyOf(all[0]) : '');
  const chosen = all.find((s) => keyOf(s) === sel) ?? all[0];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
        Starts from
        <select value={sel} disabled={building} onChange={(e) => setSel(e.target.value)} style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
          {choices.length ? (
            <optgroup label="This gun">
              {choices.map((c) => <option key={keyOf(c.start)} value={keyOf(c.start)}>{c.label}</option>)}
            </optgroup>
          ) : null}
          {recommended ? <optgroup label="For this gun type"><option value={`game:${recommended}`}>{recommended}</option></optgroup> : null}
          {game.length ? <optgroup label="The game's reloads and actions">{game.map((n) => <option key={n} value={`game:${n}`}>{n}</option>)}</optgroup> : null}
        </select>
      </label>
      {warn ? <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>{warn}</div> : null}
      {needsInstall}
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="ibtn" disabled={building || !chosen} onClick={() => chosen && onStart(chosen)}>
          {building ? <span className="spinner" /> : <Icon name="person" size={13} />}{building ? 'Getting it ready' : verb}
        </button>
        {onCancel ? <button className="secondary" style={{ fontSize: 12 }} onClick={onCancel}>Cancel</button> : null}
      </div>
    </div>
  );
}
