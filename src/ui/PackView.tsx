import { isFirearm, weaponUse, WEAPON_USE_LABEL, WEAPON_USES, type WeaponUse } from '@core/model/weapon-use';
import type { WeaponItemDef } from '@core/model/project';
import { useCallback, useEffect, useState } from 'react';
import { useProjectApi, useProjectSelector } from '../state/project-context';
import { DOT_CLASS, STATIONS, STATUS_LABEL, gunProgress, gunStations, worstStatus } from './stations';
import { Info } from './Info';
import { Icon, IconBtn } from './icons';
import { GunGlyph } from './GunGlyph';
import { Dialog } from './Dialog';
import { useGunThumb } from './use-gun-thumb';
import { GUN_TYPE_RECIPES, recipeById } from '@core/model/recipes';
import { addGunPatch, gunFromRecipe } from '@core/model/defaults';
import { isWeapon } from '@core/model/project';
import { GUNWORKS_AMMO_TYPES, VANILLA_AMMO_TYPES } from '@core/gunworks/vanilla-ammo';
import { useFindings } from './Problems';
import { LootList, useLootCoverage } from './LootEditor';
import { ItemsPanel, isPartItem } from './ItemsPanel';
import { PartsLibraryBody } from './stations/PartsStation';
import { RulesStation } from './stations/RulesStation';
import { RecipesPanel } from './stations/CraftStation';
import type { PackTabId } from '@core/validate/stations-shared';
import { PackSettings } from './PackSettings';
import { Section } from './controls';
import type { Finding } from '@core/validate/findings';
import type { Workspace } from '../platform/install';
import type { ProjectFile } from '../state/project-file';
import { ago } from './StartScreen';

export function PackView({ onOpenGun, onImportMod, onImportModels, onExport, file, ws, focusTab, focusItem, focusAt }: {
  focusTab?: PackTabId;
  focusItem?: string;
  focusAt?: number;
  onOpenGun: (fullType: string) => void;
  onImportMod: () => void;
  onImportModels: () => void;
  onExport: () => void;
  file: ProjectFile;
  ws?: Workspace | null;
}) {
  const { store, dispatch } = useProjectApi();
  const [adding, setAdding] = useState(false);
  const findings = useFindings();

  const meta = useProjectSelector(['meta'], useCallback((p) => p.meta, []));
  const workshopId = useProjectSelector(['publish'], useCallback((p) => p.publish.workshopId ?? null, []));
  const guns = useProjectSelector(['scripts', 'items'], useCallback((p) =>
    Object.values(p.scripts.items).filter(isFirearm).map((w) => ({ fullType: w.id, name: w.displayName })), []));
  const others = useProjectSelector(['scripts', 'items'], useCallback((p) =>
    Object.values(p.scripts.items).filter((i): i is WeaponItemDef => isWeapon(i) && !isFirearm(i)).map((w) => ({ fullType: w.id, name: w.displayName || w.name, id: w.name, use: weaponUse(w), set: !!w.use })).sort((a, b) => WEAPON_USES.indexOf(a.use) - WEAPON_USES.indexOf(b.use) || a.id.localeCompare(b.id)), []));
  const counts = useProjectSelector(['scripts'], useCallback((p) => {
    const items = Object.values(p.scripts.items).filter((i) => i.kind !== 'weapon');
    const parts = items.filter(isPartItem).length;
    return { items: items.length - parts, parts, recipes: Object.keys(p.scripts.recipes).length };
  }, []));
  const loot = useLootCoverage();
  const tabFor = (): PackTabId => {
    if (focusTab) return focusTab;
    const item = focusItem ? store.get().scripts.items[focusItem] : undefined;
    return item ? (isPartItem(item) ? 'parts' : 'items') : 'guns';
  };
  const [tab, setTab] = useState<PackTabId>(tabFor);
  useEffect(() => { if (focusTab || focusItem) setTab(tabFor()); }, [focusTab, focusItem, focusAt]);

  return (
    <div className="overview-enter" style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <div style={{
            width: 72, height: 72, borderRadius: 12, background: 'var(--inset)',
            display: 'grid', placeItems: 'center',
            color: '#3a3a44', fontSize: 26, flexShrink: 0,
          }}>{meta.name.slice(0, 1).toUpperCase()}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-.01em' }}>{meta.name}</div>
            {meta.description ? (
              <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2 }}>{meta.description}</div>
            ) : null}
            <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
              <span className="pill" title="Mod id, used in every item id. Can't be changed."
                style={{ fontFamily: 'var(--mono)', color: 'var(--text)' }}>{meta.modId}</span>
              <span className="pill">{guns.length} gun{guns.length === 1 ? '' : 's'}</span>
              <span className="pill" title={`Build ${meta.versionMin}, needs Gunworks`}>v{meta.packVersion}</span>
            </div>
          </div>
        </div>
        <PackStatus file={file} canExport={guns.length > 0} workshopId={workshopId} onExport={onExport} />
        <div style={{ marginTop: 14 }}>
          <Section
            label="Project settings"
            defaultOpen={false}
            what="Name, author, artwork, languages and publishing"
            effect="Written into the mod when you export"
          >
            <PackSettings />
          </Section>
        </div>
      </div>

      <div>
        <div className="tabs" role="tablist" aria-label="Project contents">
          <Tab id="guns" tab={tab} setTab={setTab} label="Guns" count={String(guns.length)} />
          <Tab id="items" tab={tab} setTab={setTab} label="Rounds and magazines" count={String(counts.items)} />
          <Tab id="parts" tab={tab} setTab={setTab} label="Parts library" count={String(counts.parts)} />
          <Tab id="recipes" tab={tab} setTab={setTab} label="Recipes" count={String(counts.recipes)} />
          <Tab id="loot" tab={tab} setTab={setTab} label="Where it spawns"
            count={`${loot.placed}/${loot.total}`} warn={loot.placed < loot.total}
            tip={loot.placed < loot.total ? `${loot.total - loot.placed} don't spawn anywhere` : 'Everything spawns somewhere'} />
          <span style={{ flex: 1 }} />
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6 }}>
            {tab === 'guns' ? (
              <>
                <Info what="Every gun in this project" effect="Dots show what's done and what's left" />
                <IconBtn icon="box" title="Import models" onClick={onImportModels} />
                <IconBtn icon="download" title="Import a mod" onClick={onImportMod} />
              </>
            ) : tab === 'items' ? (
              <Info what="Everything that isn't a gun or a part" effect="Give each one a model and an icon, or it shows up blank." />
            ) : tab === 'parts' ? (
              <Info what="Every part and the rules between them" effect="Everything here applies to every gun. Where a part sits is set in each gun's Attachments." />
            ) : tab === 'recipes' ? (
              <Info what="Every recipe in this project" effect="A recipe with no output uses up the ingredients and gives nothing." field="craftRecipe" />
            ) : (
              <Info
                what="The containers each item can spawn in"
                effect="If an item isn't in any container, players can only get it by crafting it or from an admin."
                field="ProceduralDistributions"
              />
            )}
          </span>
        </div>

        <div role="tabpanel" aria-label={TAB_LABEL[tab]}>
          {tab === 'items' ? (
            <ItemsPanel ws={ws ?? null} focus={focusItem} focusAt={focusAt} />
          ) : tab === 'parts' ? (
            <PartsLibrary ws={ws ?? null} focus={focusItem} focusAt={focusAt} />
          ) : tab === 'recipes' ? (
            <RecipesPanel />
          ) : tab === 'loot' ? (
            <LootList />
          ) : guns.length === 0 ? (
            <EmptyGuns onAdd={() => setAdding(true)} onImportMod={onImportMod} onImportModels={onImportModels} />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
              {guns.map((g) => (
                <GunCard key={g.fullType} fullType={g.fullType} name={g.name} findings={findings}
                  onOpen={() => onOpenGun(g.fullType)} />
              ))}
              <button
                onClick={() => setAdding(true)}
                title="Add a gun"
                aria-label="Add a gun"
                style={{
                  aspectRatio: '16 / 9', border: '2px dashed var(--line)', borderRadius: 9,
                  background: 'transparent', color: 'var(--muted)', cursor: 'pointer', display: 'grid', placeItems: 'center',
                }}
              ><Icon name="plus" size={26} /></button>
            </div>
          )}
          {tab === 'guns' ? <WeaponKinds firearms={guns} others={others} /> : null}
        </div>
      </div>

      {adding ? (
        <AddGunModal
          onClose={() => setAdding(false)}
          onPick={(recipeId, name, round) => {
            const p = store.get();
            const built = gunFromRecipe(recipeById(recipeId)!, p, { displayName: name, round });
            dispatch(addGunPatch(built, p));
            setAdding(false);
            onOpenGun(built.fullType);
          }}
        />
      ) : null}
    </div>
  );
}

function WeaponKinds({ firearms, others }: { firearms: { fullType: string; name: string }[]; others: { fullType: string; name: string; id: string; use: WeaponUse; set: boolean }[] }) {
  const { dispatch } = useProjectApi();
  const [open, setOpen] = useState(false);
  const setUse = (fullType: string, name: string, use: WeaponUse) => dispatch({ label: `${name} is a ${WEAPON_USE_LABEL[use].toLowerCase()}`, ops: [{ op: 'set', path: ['scripts', 'items', fullType, 'use'], value: use }] });
  const rows = open ? [...others, ...firearms.map((g) => ({ ...g, id: g.fullType.split('.').pop() ?? g.fullType, use: 'firearm' as WeaponUse, set: false }))] : others;
  if (!others.length && !open) return (
    <div style={{ marginTop: 14 }}><button className="secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setOpen(true)}>Something here isn't a firearm?</button></div>
  );
  return (
    <div style={{ marginTop: 16, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span className="seclabel" style={{ margin: 0, flex: 1 }}>Not firearms{others.length ? ` (${others.length})` : ''}</span>
        <button className="secondary" style={{ fontSize: 12, padding: '3px 9px' }} onClick={() => setOpen((v) => !v)}>{open ? 'Hide the guns' : 'Change a gun'}</button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>These still export as they are. They just don't get the reload, grip or magazine steps.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '2px 16px', maxHeight: 360, overflow: 'auto' }}>
        {rows.map((r) => (
          <label key={r.fullType} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, fontSize: 12.5 }} title={r.fullType}>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.3 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.id}</span>
              {r.name !== r.id ? <span style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span> : null}
            </span>
            <select value={r.use} onChange={(e) => setUse(r.fullType, r.name, e.target.value as WeaponUse)} aria-label={`What ${r.id} is`} style={{ fontSize: 12, width: 170 }}>
              {WEAPON_USES.map((u) => <option key={u} value={u}>{WEAPON_USE_LABEL[u]}</option>)}
            </select>
            <span style={{ width: 54, fontSize: 11, color: 'var(--muted)' }}>{r.set ? 'set' : 'detected'}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

const TAB_LABEL: Record<PackTabId, string> = {
  guns: 'Guns', items: 'Rounds and magazines', parts: 'Parts library', recipes: 'Recipes', loot: 'Where it spawns',
};

function PartsLibrary({ ws, focus, focusAt }: { ws: Workspace | null; focus?: string; focusAt?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <ItemsPanel ws={ws} focus={focus} focusAt={focusAt} parts />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        <PartsLibraryBody />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        <div className="seclabel">Part rules</div>
        <RulesStation />
      </div>
    </div>
  );
}

function Tab({ id, tab, setTab, label, count, warn, tip }: {
  id: PackTabId; tab: PackTabId; setTab: (t: PackTabId) => void; label: string; count: string; warn?: boolean; tip?: string;
}) {
  const findings = useFindings();
  const here = findings.filter((f) => !f.where.gun && f.where.tab === id && f.severity !== 'info');
  const bad = here.some((f) => f.severity === 'blocker');
  return (
    <button role="tab" aria-selected={tab === id} title={here.length ? `${here.length} to fix or check here` : tip} onClick={() => setTab(id)}
      aria-label={`${label}, ${count}${here.length ? `, ${here.length} ${bad ? 'to fix' : 'to check'}` : ''}`}>
      {label}
      <span className={`count${warn ? ' warn' : ''}`}>{count}</span>
      {here.length ? <span className={`stationdot ${bad ? 'bad' : 'warn'}`} aria-label={`${here.length} ${bad ? 'to fix' : 'to check'}`} /> : null}
    </button>
  );
}

function PackStatus({ file, canExport, workshopId, onExport }: {
  file: ProjectFile; canExport: boolean; workshopId: string | null; onExport: () => void;
}) {
  const kind = file.location.kind;
  const saved = kind === 'folder' || kind === 'file';
  const unsaved = kind === 'file' && file.saveState !== 'clean' && file.saveState !== 'saving';
  const state = !saved ? 'warn' : file.saveState === 'error' ? 'bad' : unsaved ? 'warn' : 'done';
  const title = !saved ? 'Not saved yet' : file.saveState === 'error' ? "Couldn't save last time" : kind === 'folder' ? 'Saves as you work' : unsaved ? 'Unsaved changes' : 'Saved';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 14 }}>
      <StatusTile
        icon="save"
        tip={`This is the project you edit. The game doesn't load it.${saved ? ` Saved in ${file.location.label}.` : " If you clear the app data, it's deleted."}`}
        state={state}
        title={title}
        action={!saved || unsaved ? (
          <IconBtn icon="save" primary title={saved ? 'Save' : 'Save project'} disabled={file.busy} onClick={() => void file.saveNow()} />
        ) : null}
      />
      <StatusTile
        icon="package"
        tip={file.target ? `Exports to ${file.target.label}` : 'Export to an existing mod or an empty folder'}
        state={file.target ? (file.lastExport ? 'done' : '') : 'warn'}
        title={file.target ? (file.lastExport ? `Exported ${ago(file.lastExport.at)}` : 'Not exported yet') : 'No mod chosen'}
        action={(
          <>
            <IconBtn icon="folder" title={file.target ? 'Change where it exports' : 'Choose where it exports'} disabled={file.busy} onClick={() => void file.chooseTarget()} />
            <IconBtn icon="package" primary={!!file.target} disabled={!canExport}
              title={canExport ? (file.lastExport ? 'Export again' : 'Export mod') : 'Add a gun first'} onClick={onExport} />
          </>
        )}
      />
      <StatusTile
        icon="upload"
        tip={workshopId ? `Workshop item ${workshopId}` : 'Run the exported upload.sh, then paste the Workshop id into Project settings.'}
        state={workshopId ? 'done' : ''}
        title={workshopId ? 'On the Workshop' : 'Not on the Workshop'}
      />
    </div>
  );
}

function StatusTile({ icon, tip, state, title, action }: {
  icon: 'save' | 'package' | 'upload'; tip: string; state: 'done' | 'warn' | 'bad' | ''; title: string; action?: React.ReactNode;
}) {
  return (
    <div title={tip} style={{
      background: 'var(--inset)', border: `1px solid ${state === 'warn' ? '#7a682088' : state === 'bad' ? '#7a2a2a88' : 'transparent'}`,
      borderRadius: 6, padding: '7px 8px 7px 11px', display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, minHeight: 42,
    }}>
      <Icon name={icon} size={15} style={{ color: 'var(--muted)' }} />
      <span className={`stationdot ${state}`} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: state === 'warn' ? 'var(--warn)' : undefined }}>{title}</span>
      {action ? <span style={{ display: 'flex', gap: 5 }}>{action}</span> : null}
    </div>
  );
}

function GunCard({ fullType, name, findings, onOpen }: {
  fullType: string; name: string; findings: Finding[]; onOpen: () => void;
}) {
  const stations = useProjectSelector(
    [],
    useCallback((p) => gunStations(p, fullType, findings), [fullType, findings]),
  );
  const worst = worstStatus(stations);
  const { done, total } = gunProgress(stations);
  const thumb = useGunThumb(fullType);

  return (
    <div>
      <button
        onClick={onOpen}
        aria-label={`${name}, ${done === total ? 'complete' : `${total - done} to do`}`}
        style={{
          all: 'unset', cursor: 'pointer', display: 'block', width: '100%', aspectRatio: '16 / 9',
          background: 'var(--inset)', borderRadius: 8,
          position: 'relative', overflow: 'hidden',
        }}
      >
        {thumb ? (
          <img
            src={thumb}
            alt=""
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', padding: 10 }}
          />
        ) : (
          <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#3a3a44' }}>
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
              strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 11h13l3-3 2 2-3 3v3h-4l-2 3H7l-1-3H3z" />
            </svg>
          </span>
        )}
        <span className={`pill ${worst === 'blocked' ? 'pill-bad' : worst === 'warn' ? 'pill-warn' : worst === 'done' ? 'pill-ok' : ''}`}
          style={{ position: 'absolute', top: 6, right: 6, fontSize: 10 }}
          title={`${done} of ${total} steps done, counting defaults and steps it doesn't need`}>
          {done === total ? 'Complete' : `${total - done} to do`}
        </span>
      </button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
        <span onClick={onOpen} style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>
          {name}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 3, marginTop: 4 }} title="One dot per setup step">
        {STATIONS.map((s) => (
          <span key={s.id} className={`stationdot ${DOT_CLASS[stations[s.id].status]}`}
            style={{ width: 5, height: 5 }} title={`${s.label}: ${stations[s.id].note ?? STATUS_LABEL[stations[s.id].status]}`} />
        ))}
      </div>
    </div>
  );
}

const spaceWords = (s: string): string =>
  s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2');

function EmptyGuns({ onAdd, onImportMod, onImportModels }: {
  onAdd: () => void; onImportMod: () => void; onImportModels: () => void;
}) {
  return (
    <div style={{ margin: '10px auto 4px', textAlign: 'center' }}>
      <div style={{ fontSize: 14, fontWeight: 700, margin: '4px 0 12px' }}>No guns yet</div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
        <button className="ibtn" onClick={onAdd}><Icon name="plus" size={15} />Add a gun</button>
        <button className="secondary ibtn" onClick={onImportModels} title="A folder of models and textures"><Icon name="box" size={15} />Import models</button>
        <button className="secondary ibtn" onClick={onImportMod} title="Import an existing weapon mod to use Gunworks"><Icon name="download" size={15} />Import a mod</button>
      </div>
    </div>
  );
}

const OWN_ROUND = '__own';

function AddGunModal({ onPick, onClose }: { onPick: (recipeId: string, name: string, round: string | null) => void; onClose: () => void }) {
  const [recipeId, setRecipeId] = useState('assault-rifle');
  const [typed, setTyped] = useState<string | null>(null);
  const chosen = recipeById(recipeId)!;
  const name = typed ?? chosen.label;
  const [pickedRound, setPickedRound] = useState<string | null>(null);
  const roundValue = pickedRound ?? chosen.round;
  const round = roundValue === OWN_ROUND ? null : roundValue;

  return (
    <Dialog onClose={onClose} labelledBy="addgun-title" style={{ width: 620 }}>
      <h2 id="addgun-title" style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 700 }}>Add a gun</h2>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(172px, 1fr))', gap: 8, marginBottom: 14 }}>
        {GUN_TYPE_RECIPES.map((r) => {
          const on = r.id === recipeId;
          return (
            <button
              key={r.id}
              title={r.blurb}
              onClick={() => setRecipeId(r.id)}
              style={{
                all: 'unset', display: 'grid', alignContent: 'start', boxSizing: 'border-box',
                cursor: 'pointer', padding: '10px 12px', borderRadius: 8,
                background: on ? 'var(--accent-fill)' : 'var(--inset)',
                border: `1px solid ${on ? 'var(--accent)' : 'transparent'}`,
              }}
            >
              <div style={{
                color: on ? 'var(--accent)' : 'var(--muted)',
                marginBottom: 7, display: 'flex', justifyContent: 'center',
                transition: 'color 140ms ease',
              }}>
                <GunGlyph id={r.id} size={64} />
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, textAlign: 'center' }}>{r.label}</div>
            </button>
          );
        })}
      </div>

      <label htmlFor="addgun-name" style={{ display: 'block', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 5 }}>
        Name
      </label>
      <input
        id="addgun-name"
        autoFocus
        value={name}
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        title={`Balanced against the vanilla ${spaceWords(chosen.reference.split('.')[1] ?? chosen.reference)}`}
        style={{ width: '100%', marginBottom: 12 }}
        onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) onPick(recipeId, name.trim(), round); }}
      />

      <label htmlFor="addgun-round" style={{ display: 'block', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 5 }}>
        Fires
      </label>
      <select
        id="addgun-round"
        value={roundValue}
        onChange={(e) => setPickedRound(e.target.value)}
        title="An existing round already spawns as loot and fits the game's magazines"
        style={{ width: '100%', marginBottom: 16 }}
      >
        <optgroup label="From the game">
          {VANILLA_AMMO_TYPES.filter((a) => a.id !== 'base:cap_gun_cap').map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </optgroup>
        <optgroup label="From Gunworks">
          {GUNWORKS_AMMO_TYPES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </optgroup>
        <optgroup label="Not listed">
          <option value={OWN_ROUND}>A new round of its own</option>
        </optgroup>
      </select>

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={!name.trim()}
          title={name.trim() ? `Add ${name.trim()}` : 'Name the gun first'}
          onClick={() => onPick(recipeId, name.trim(), round)}
        >Add gun</button>
      </div>
    </Dialog>
  );
}
