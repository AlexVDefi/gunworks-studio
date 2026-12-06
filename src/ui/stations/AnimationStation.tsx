import { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../../state/project-context';
import { fitMagazinePatch, shownMagazine } from '@core/model/items';
import { setPath, type Op } from '@core/model/patch';
import type { ClipDef, ReloadProfile, ReloadStage } from '@core/model/project';
import { defaultBaseClip } from '@core/gunworks/stat-registry';
import { gameAnimationPatch, STAGE_BLURB, STAGE_LABEL, stagesForProfile } from '@core/model/reload-style';
import { StepSource, type StepStart } from './StepSource';
import { actionModelOps, openModelSlot } from '@core/model/open-model';
import { borrowModelPatch, type ModelEntry } from '@core/browse/model-catalogue';
import { AssetImportError, importAssetFile } from '../../platform/asset-import';
import { rememberImported } from '../../platform/asset-store';
import type { Workspace } from '../../platform/install';
import { ModelBrowser } from '../ModelBrowser';
import { SurvivorLinkView } from '../SurvivorLinkCard';
import { LinkLock } from '../LinkStatus';
import { useLinkLock, useSurvivorLink } from '../../platform/survivor-link';
import { isMagArchetype, isWeapon } from '@core/model/project';
import { qualifyPart } from '@core/anim/prop-choices';
import { Muted, Section } from '../controls';
import { GripPanel } from './GripPanel';
import { ReloadType } from './ReloadType';
import { animNameProblem } from '@core/emit/plan';
import { buildFromReload, buildStageClip, importStageClip } from '../../platform/build-clip';
import { stockClipReader } from '../../platform/install';
import { Info } from '../Info';
import { Icon, IconBtn } from '../icons';

const NO_CLIPS: string[] = [];

export function AnimationStation({
  fullType, install, onConnectInstall, stage, onStage, rigError, gripClipId, onGripClip, baseClips = NO_CLIPS, ws = null,
}: {
  fullType: string;
  install?: FileSystemDirectoryHandle | null;
  onConnectInstall?: () => void | Promise<void>;
  stage: ReloadStage;
  onStage: (s: ReloadStage) => void;
  gripClipId: string | null;
  onGripClip: (id: string | null) => void;
  baseClips?: string[];
  ws?: Workspace | null;
  rigError: string | null;
}) {
  const { store, dispatch } = useProjectApi();
  const lock = useLinkLock(store.get().id, fullType, 'reload');
  const link = useSurvivorLink(fullType, store, install ?? null, 'reload');
  const [kind, setKind] = useState<'reload' | 'grip'>(gripClipId ? 'grip' : 'reload');
  const [building, setBuilding] = useState(false);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [browsingOpen, setBrowsingOpen] = useState(false);
  const openInput = useRef<HTMLInputElement | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const clipInput = useRef<HTMLInputElement | null>(null);

  const data = useProjectSelector(
    [],
    useCallback((p) => {
      const entry = p.gunworks.weapons[fullType];
      const profile: ReloadProfile | undefined = entry?.reload?.[0];
      if (!profile) return null;
      const stages = stagesForProfile(profile, { clip: (p.gunworks.speedLoaders[fullType]?.length ?? 0) > 0 });
      const clips: Partial<Record<ReloadStage, ClipDef | undefined>> = {};
      for (const s of stages) {
        const def = profile.stages[s];
        clips[s] = def?.clipId ? p.anims.clips[def.clipId] : undefined;
      }
      const gun = p.scripts.items[fullType];
      const loadedModel = gun && 'modelId' in gun ? (gun as { modelId?: string }).modelId : undefined;
      return {
        profile, stages, clips,
        gunModule: gun?.module ?? p.meta.modId,
        gunModel: loadedModel,
        gunParts: gun && isWeapon(gun)
          ? [...new Map(gun.attachments.flatMap((s) => s.parts.map((pt) => {
            const itemType = qualifyPart(pt.itemFullType, gun.module);
            const item = p.scripts.items[itemType];
            return [itemType, { itemType, partType: item?.partType || s.partType, label: item?.displayName || itemType }] as const;
          }))).values()]
          : [],
        modId: p.meta.modId,
        assets: p.assets.records,
        fitName: shownMagazine(p, fullType)?.displayName ?? null,
        actionOpen: entry?.animatedParts?.models?.open,
        consumable: Object.values(p.scripts.items)
          .filter((i) => i.kind !== 'weapon' && i.kind !== 'weaponPart')
          .map((i) => ({ id: `${i.module}.${i.name}`, label: i.displayName || i.name }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        otherModels: Object.keys(p.scripts.models).filter((m) => m !== loadedModel).sort(),
        animOnly: !!p.animOnly,
        names: p.animOnly?.names,
      };
    }, [fullType]),
  );

  const clip = data ? data.clips[stage] : undefined;
  const stageGone = !!data && !data.stages.includes(stage);
  useEffect(() => { if (stageGone && data) onStage(data.stages[0]); }, [stageGone, data, onStage]);

  const takeClipFile = (file: File) => void (async () => {
    setBuilding(true); setBuildError(null);
    try {
      dispatch((await importStageClip(store.get(), fullType, stage, file)).patch);
    } catch (e) {
      setBuildError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuilding(false);
    }
  })();

  if (!data) return <Muted>No reload yet. Pick how it reloads in Ammo.</Muted>;
  const { profile, stages, clips, otherModels, gunModule, gunModel, gunParts, actionOpen, consumable, animOnly } = data;
  const recommended = defaultBaseClip(profile.archetype, stage);
  const reloadPath = ['gunworks', 'weapons', fullType, 'reload', '0'];
  const mag = isMagArchetype(profile.archetype);
  const gameText = (s: ReloadStage): string => {
    if (mag && s === 'unload') return `${clips.load ? 'Your Reload' : "The game's reload"} played backwards. That's how the game unloads a magazine.`;
    if (s === 'loadShort' && clips.load && profile.shortRackAfterInsert) return 'Same as your Reload.';
    const stock = defaultBaseClip(profile.archetype, s);
    return stock ? `Uses the game's animation for this step (${stock}).` : "Uses the game's animation for this step.";
  };
  const startChoices: { start: StepStart; label: string }[] = [
    ...(mag && stage === 'unload' ? [{ start: { from: 'reload' as const, reverse: true }, label: clips.load ? 'Your Reload played backwards' : "The game's reload played backwards" }] : []),
    ...(stage === 'loadShort' && clips.load ? [{ start: { from: 'reload' as const, reverse: false }, label: 'Your Reload' }] : []),
    ...(stage === 'rackAim' && !recommended ? [{ start: { from: 'game' as const, clip: '' }, label: 'Your Rack step, ending aimed' }] : []),
  ];
  const startStep = (st: StepStart) => void (async () => {
    setBuilding(true); setBuildError(null);
    try {
      const reader = stockClipReader(install ?? null);
      const built = st.from === 'reload'
        ? await buildFromReload(store.get(), fullType, stage, st.reverse, reader)
        : await buildStageClip(store.get(), fullType, stage, reader, st.clip ? { baseClip: st.clip } : {});
      dispatch(built.patch);
      link.edit();
    } catch (e) {
      setBuildError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuilding(false);
    }
  })();
  const toGame = () => { const patch = gameAnimationPatch(store.get(), fullType, stage); if (patch) dispatch(patch); };

  const chooseActionModel = (model: string | null) => {
    dispatch({ label: model ? 'Choose the gun with its action open' : 'Keep the action closed', ops: actionModelOps(store.get(), fullType, model) });
  };

  const setOpenModel = (fill: (modelId: string) => Op[], label: string) => {
    const p = store.get();
    const slot = openModelSlot(p, fullType);
    if (!slot) return;
    dispatch({ label, ops: [...slot.ops, ...fill(slot.modelId), ...actionModelOps(p, fullType, slot.modelId)] });
  };
  const takeOpenFile = (file: File) => void (async () => {
    setOpenBusy(true); setOpenError(null);
    try {
      const imported = await importAssetFile(file);
      if (imported.record.kind !== 'mesh') throw new AssetImportError(`"${file.name}" isn't a 3D model.`);
      rememberImported(imported.record.sha256, imported.bytes, imported.glb);
      setOpenModel((id) => [
        { op: 'set', path: ['assets', 'records', imported.record.id], value: imported.record },
        { op: 'set', path: ['scripts', 'models', id, 'meshAssetId'], value: imported.record.id },
        { op: 'set', path: ['scripts', 'models', id, 'subMesh'], value: undefined },
      ], 'Import the gun with its action open');
    } catch (e) {
      setOpenError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpenBusy(false);
    }
  })();
  const takeOpenFromGame = (entry: ModelEntry) => {
    setBrowsingOpen(false);
    setOpenModel((id) => borrowModelPatch(id, entry).ops, 'Use a game model for the open action');
  };

  return (
    <>
      <input
        ref={clipInput}
        type="file"
        accept=".glb,.fbx"
        style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) takeClipFile(f); }}
      />
      <input
        ref={openInput}
        type="file"
        accept=".x,.fbx,.glb,.gltf"
        style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) takeOpenFile(f); }}
      />

      {browsingOpen ? <ModelBrowser ws={ws} onClose={() => setBrowsingOpen(false)} onPick={takeOpenFromGame} /> : null}

      <div style={{ display: 'flex', gap: 4, background: 'var(--inset)', borderRadius: 7, padding: 3 }}>
        {([['reload', 'Reload', 'bullet', 'Reload steps'], ['grip', 'Grip', 'hand', "How it's held"]] as const).map(([k, label, icon, tip]) => (
          <button
            key={k}
            title={tip}
            onClick={() => { setKind(k); if (k === 'reload') onGripClip(null); }}
            style={{
              all: 'unset', cursor: 'pointer', flex: 1, display: 'inline-flex', alignItems: 'center',
              justifyContent: 'center', gap: 6, padding: '6px 0', borderRadius: 5, fontSize: 12.5,
              background: kind === k ? 'var(--accent-fill)' : 'transparent',
              color: kind === k ? 'var(--text)' : 'var(--muted)',
            }}
          ><Icon name={icon} size={13} />{label}</button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, lineHeight: 1.5, color: 'var(--muted)' }}>
        <Icon name="eye" size={13} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>{kind === 'grip' ? "You can't edit poses here. Use Survivor Studio." : "You can't edit animations here. Use Survivor Studio, or import your own file."}</span>
      </div>

      {kind === 'grip' ? (
        <GripPanel
          fullType={fullType}
          install={install}
          onConnectInstall={onConnectInstall}
          selectedClipId={gripClipId}
          onSelectClip={onGripClip}
        />
      ) : (
      <>
      {animOnly ? <ReloadType fullType={fullType} /> : null}
      <SurvivorLinkView link={link} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {stages.map((s) => {
          const on = s === stage;
          const built = Boolean(clips[s]);
          return (
            <button
              key={s}
              title={built ? STAGE_BLURB[s] : `${STAGE_BLURB[s]}. ${gameText(s)}`}
              onClick={() => onStage(s)}
              style={{
                all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 9,
                height: 34, padding: '0 10px', borderRadius: 6,
                background: on ? 'var(--accent-fill)' : 'var(--inset)',
                borderLeft: `3px solid ${on ? 'var(--accent)' : 'transparent'}`,
              }}
            >
              <span className={`stationdot ${built ? 'done' : ''}`} />
              <span style={{ fontSize: 13, flex: 1 }}>{STAGE_LABEL[s]}</span>
              {built ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
                  {clips[s]!.link ? <span title="Linked to Survivor Studio" style={{ display: 'inline-flex' }}><Icon name="link" size={11} /></span> : null}
                  {clips[s]!.lengthSeconds.toFixed(2)}s
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {rigError ? (
        <div style={{ fontSize: 12, color: 'var(--danger-soft)', lineHeight: 1.6 }}>{rigError}</div>
      ) : null}

      <StepSource
        stage={stage}
        clip={clip}
        authored={!!clip && !!authoredOf(clip)}
        gameText={gameText(stage)}
        startChoices={startChoices}
        recommended={recommended}
        baseClips={baseClips}
        building={building}
        error={buildError}
        needsInstall={install ? null : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--warn)' }}>
            <Icon name="alert" size={13} />
            <span style={{ flex: 1 }}>You need your game folder to use the game's animations</span>
            {onConnectInstall ? <button className="secondary ibtn" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => void onConnectInstall()}><Icon name="folder" size={13} />Connect</button> : null}
          </div>
        )}
        locked={lock.locked}
        lockNote={<LinkLock what="This step's animation" onTakeBack={lock.takeBack} />}
        survivorLabel={link.showing ? 'Show in Survivor Studio' : 'Edit in Survivor Studio'}
        onGame={toGame}
        onStart={startStep}
        onImport={() => clipInput.current?.click()}
        onEdit={link.edit}
        fileDetails={clip && authoredOf(clip) ? (
          <AuthoredClip
            source={authoredOf(clip)!}
            posable={clip.source.kind === 'baseDelta'}
            animName={clip.animName}
            fileName={data.assets[authoredOf(clip)!.assetId]?.fileName}
            busy={building}
            error={null}
            onReplace={() => clipInput.current?.click()}
            onPropFix={(on) => dispatch(setPath(
              on ? 'Correct the prop sockets' : 'Leave the prop sockets alone',
              ['anims', 'clips', clip.id, 'source', ...(clip.source.kind === 'baseDelta' ? ['authored'] : []), 'propFix'], on,
            ))}
          />
        ) : null}
      />

      {clip && animOnly ? (
        <FileName
          key={clip.id}
          name={data.names?.[clip.id] ?? clip.animName}
          own={clip.animName}
          problem={(n) => animNameProblem(store.get(), clip.id, n)}
          onName={(n) => {
            const a = store.get().animOnly;
            if (!a) return;
            const names = { ...a.names };
            if (n === clip.animName) delete names[clip.id]; else names[clip.id] = n;
            dispatch(setPath('Name the animation file', ['animOnly'], { ...a, names }));
          }}
        />
      ) : null}

      {animOnly ? null : <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <Section label="Gun setup" what="How the gun looks during the reload" effect="This applies to every step of the reload">
          <MagazineLook
            profile={profile}
            models={otherModels}
            parts={gunParts}
            fitName={data.fitName}
            onFit={() => { const patch = fitMagazinePatch(store.get(), fullType); if (patch) dispatch(patch); }}
            onModel={(model) => dispatch(setPath('Choose the gun without its magazine', reloadPath, {
              ...profile,
              style: 'sprite',
              attachments: undefined,
              sprite: {
                loaded: profile.sprite?.loaded || (gunModel ? `${gunModule}.${gunModel}` : undefined),
                unloaded: model ? `${gunModule}.${model}` : undefined,
              },
            }))}
            onPart={(part) => dispatch(setPath('Show the magazine as a part on the gun', reloadPath, {
              ...profile,
              style: 'attachments',
              sprite: undefined,
              attachments: { ...profile.attachments, magPart: 'mag', parts: { ...profile.attachments?.parts, mag: part } },
            }))}
          />

          {isMagArchetype(profile.archetype) ? null : lock.locked ? (
            <LinkLock what="Open-action model" onTakeBack={lock.takeBack} />
          ) : (
            <ActionLook
              models={otherModels}
              open={actionOpen}
              module={gunModule}
              onModel={chooseActionModel}
              busy={openBusy}
              error={openError}
              canBrowse={!!ws}
              onBringFile={() => openInput.current?.click()}
              onBrowse={() => setBrowsingOpen(true)}
            />
          )}

          <PartsAndRounds
            profile={profile}
            parts={gunParts}
            items={consumable}
            onEnsure={(ensure) => dispatch(setPath('Keep parts on the gun', [...reloadPath, 'partState'],
              { ...profile.partState, ensure: ensure.length ? ensure : undefined }))}
            onConsumes={(consumes) => dispatch(setPath('Use up items per round', [...reloadPath, 'consumes'],
              consumes.length ? consumes : undefined))}
          />
        </Section>
      </div>}
      </>
      )}
    </>
  );
}

function FileName({ name, own, problem, onName }: {
  name: string;
  own: string;
  problem: (name: string) => string | null;
  onName: (name: string) => void;
}) {
  const [text, setText] = useState(name);
  useEffect(() => { setText(name); }, [name]);
  const why = text === name ? null : problem(text);
  const commit = () => { if (text !== name && !why) onName(text); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div className="seclabel" style={{ margin: 0 }}>
        File name
        <Info what="The animation's file name" effect="Your mod finds the animation by this name, so it has to match the name in your AnimSets." field="anims_X/Bob/<name>" />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          value={text}
          aria-label="File name"
          spellCheck={false}
          onChange={(e) => setText(e.target.value.trim())}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(name); }}
          style={{ flex: 1, minWidth: 0, fontFamily: 'var(--mono)', fontSize: 12 }}
        />
        {name !== own ? <IconBtn icon="reset" title={`Back to ${own}`} onClick={() => onName(own)} /> : null}
      </div>
      {why ? <div style={{ fontSize: 12, color: 'var(--danger-soft)' }}>{why}</div> : null}
    </div>
  );
}

function authoredOf(clip: ClipDef): { assetId: string; format: 'glb' | 'fbx'; propFix: boolean } | null {
  if (clip.source.kind === 'import') return clip.source;
  return clip.source.authored ?? null;
}

function AuthoredClip({ source, posable, animName, fileName, busy, error, onReplace, onPropFix }: {
  source: { assetId: string; format: 'glb' | 'fbx'; propFix: boolean };
  posable: boolean;
  animName: string;
  fileName?: string;
  busy: boolean;
  error: string | null;
  onReplace: () => void;
  onPropFix: (on: boolean) => void;
}) {
  return (
    <div style={{
      background: 'var(--inset)', borderRadius: 7,
      padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 8,
    }}>
      <div className="seclabel" style={{ margin: 0 }}>
        Your own animation
        <Info
          what={posable ? 'Your own animation, ready to pose' : 'Your own animation file'}
          effect={(posable
            ? "It exports with your pose edits on top. Your original file isn't changed."
            : 'It exports exactly as you made it.')
            + (source.format === 'fbx' ? ' If the magazine sits at the wrong angle, export it from Blender as .glb instead.' : '')}
          field={`anims_X/Bob/${animName}.${posable ? 'glb' : source.format}`}
        />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
        <span style={{
          flex: 1, fontFamily: 'var(--mono)', fontSize: 11.5, overflow: 'hidden',
          textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{fileName ?? 'File missing'}</span>
        {busy ? <span className="spinner" /> : null}
        <IconBtn icon="refresh" title="Replace file" disabled={busy} onClick={onReplace} />
      </div>

      {source.format === 'glb' ? (
        <label
          title="Blender exports the hand sockets rotated 90 degrees. Leave this on unless you already fixed that."
          style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={source.propFix}
            onChange={(e) => onPropFix(e.target.checked)}
          />
          Fix magazine sockets
        </label>
      ) : null}

      {error ? (
        <div style={{ fontSize: 12.5, color: 'var(--danger-soft)', lineHeight: 1.6 }}>{error}</div>
      ) : null}
    </div>
  );
}

function MagazineLook({ profile, models, parts, fitName, onFit, onModel, onPart }: {
  profile: ReloadProfile;
  models: string[];
  parts: Array<{ itemType: string; partType: string; label: string }>;
  fitName: string | null;
  onFit: () => void;
  onModel: (model: string | null) => void;
  onPart: (part: { itemType: string; partType: string }) => void;
}) {
  if (!isMagArchetype(profile.archetype)) return null;
  if (!profile.stages || !Object.keys(profile.stages).length) return null;

  const magPart = profile.attachments?.magPart ? profile.attachments.parts?.[profile.attachments.magPart] : undefined;
  const asPart = profile.style === 'attachments' && Boolean(magPart?.itemType);
  const model = profile.sprite?.unloaded?.split('.').pop() ?? '';
  const current = asPart ? `part:${magPart!.itemType}` : model ? `model:${model}` : '';
  const done = asPart || Boolean(profile.sprite?.unloaded);
  const pick = (v: string) => {
    if (v.startsWith('part:')) {
      const p = parts.find((x) => x.itemType === v.slice(5));
      if (p) onPart({ partType: p.partType, itemType: p.itemType });
    } else {
      onModel(v.startsWith('model:') ? v.slice(6) : null);
    }
  };

  return (
    <div className="statrow" style={{
      background: 'var(--inset)', border: `1px solid ${done ? 'transparent' : '#7a682088'}`,
      borderRadius: 7, padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 7,
    }}>
      <div className="seclabel" style={{ margin: 0 }}>
        Without magazine
        <Info
          what="A part to take off, or a model with no magazine"
          effect="Without it, the game won't use this reload and plays its own instead."
          field='style = "attachments" (magPart), or sprite.unloaded'
        />
      </div>

      {fitName && !asPart ? (
        <button className="ibtn" style={{ fontSize: 12, padding: '5px 11px', alignSelf: 'flex-start' }} onClick={onFit}
          title={`Show the ${fitName} on the gun`}>
          <Icon name="puzzle" size={13} />Fit {fitName}
        </button>
      ) : null}

      {models.length || parts.length ? (
        <select
          value={current}
          aria-label="Without magazine"
          onChange={(e) => pick(e.target.value)}
          style={{ fontSize: 12.5, padding: '4px 7px' }}
        >
          <option value="">Not chosen yet</option>
          {parts.length ? (
            <optgroup label="Take a part off">
              {parts.map((p) => <option key={p.itemType} value={`part:${p.itemType}`}>{p.label}</option>)}
            </optgroup>
          ) : null}
          {models.length ? (
            <optgroup label="Swap to a model">
              {models.map((m) => <option key={m} value={`model:${m}`}>{m}</option>)}
            </optgroup>
          ) : null}
        </select>
      ) : (
        <Muted>Add a model without the magazine in Model first</Muted>
      )}
    </div>
  );
}

function PartsAndRounds({ profile, parts, items, onEnsure, onConsumes }: {
  profile: ReloadProfile;
  parts: Array<{ itemType: string; partType: string; label: string }>;
  items: Array<{ id: string; label: string }>;
  onEnsure: (ensure: string[]) => void;
  onConsumes: (consumes: string[]) => void;
}) {
  const ensure = profile.partState?.ensure ?? [];
  const consumes = profile.consumes ?? [];
  const label = (id: string) => items.find((i) => i.id === id)?.label ?? id;
  const built = Object.keys(profile.stages).length > 0;
  return (
    <div className="statrow" style={{
      background: 'var(--inset)',
      borderRadius: 7, padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 7,
    }}>
      <div className="seclabel" style={{ margin: 0 }}>
        Parts and rounds
        <Info
          what="Parts that stay on, and extra items each round uses up"
          effect="Parts that stay on are put back when the gun is picked up. A round won't load without its extra items."
          field="partState.ensure, ReloadAnim.RegisterConsumes"
        />
      </div>
      {parts.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Always fitted</span>
          {parts.map((p) => (
            <label key={p.itemType} style={{ display: 'flex', gap: 7, alignItems: 'center', fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ensure.includes(p.itemType)}
                onChange={(e) => onEnsure(e.target.checked ? [...ensure, p.itemType] : ensure.filter((x) => x !== p.itemType))}
              />
              {p.label}
            </label>
          ))}
          {ensure.length && !built ? <Muted>Applies once a step is built</Muted> : null}
        </div>
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>Used per round</span>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {consumes.map((id) => (
            <button key={id} className="secondary ibtn" style={{ fontSize: 11.5, padding: '2px 8px', gap: 4 }}
              title={`Remove ${label(id)}`} onClick={() => onConsumes(consumes.filter((x) => x !== id))}>
              {label(id)}<Icon name="x" size={11} />
            </button>
          ))}
          <select
            value=""
            aria-label="Add a per-round item"
            title="Add a per-round item"
            onChange={(e) => { if (e.target.value) onConsumes([...consumes, e.target.value]); }}
            style={{ fontSize: 12, padding: '3px 6px' }}
          >
            <option value="">{consumes.length ? 'Add' : 'None'}</option>
            {items.filter((i) => !consumes.includes(i.id)).map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}

function ActionLook({ models, open, module, onModel, busy, error, canBrowse, onBringFile, onBrowse }: {
  models: string[];
  open?: string;
  module: string;
  onModel: (model: string | null) => void;
  busy: boolean;
  error: string | null;
  canBrowse: boolean;
  onBringFile: () => void;
  onBrowse: () => void;
}) {
  const current = open?.startsWith(`${module}.`) ? open.slice(module.length + 1) : (open ?? '');
  return (
    <div className="statrow" style={{
      background: 'var(--inset)',
      borderRadius: 7, padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 7,
    }}>
      <div className="seclabel" style={{ margin: 0 }}>
        Open-action model
        <Info
          what="A model of the gun with the pump back, breech open or bolt drawn"
          effect="Shown while the action is open during the reload. It swaps back if the reload is interrupted."
          field="animatedParts.models = { open, locked } + changeWeaponSprite"
        />
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {models.length ? (
          <select value={current} aria-label="Open-action model" onChange={(e) => onModel(e.target.value || null)}
            style={{ flex: 1, minWidth: 0, fontSize: 12.5, padding: '4px 7px' }}>
            <option value="">Nothing moves</option>
            {models.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        ) : <span style={{ flex: 1 }} />}
        {busy ? <span className="spinner" /> : null}
        <IconBtn icon={current ? 'refresh' : 'upload'} title={current ? 'Replace model' : 'Import a model'}
          disabled={busy} onClick={onBringFile} />
        {canBrowse ? (
          <IconBtn icon="library" title="Pick from the game" disabled={busy} onClick={onBrowse} />
        ) : null}
      </div>
      {error ? <div style={{ fontSize: 12, color: 'var(--danger-soft)', lineHeight: 1.5 }}>{error}</div> : null}
    </div>
  );
}
