import { useCallback, useEffect, useState } from 'react';
import { applyLinkResult, type ReturnedClip } from '@core/link/apply';
import {
  APPLIED_FILE, decodePresence, encodeJob, envelope, GUNWORKS_APP, isPresence, JOB_FILE, jobFolder, LINK_VERSION, linkUrl, OPEN_TIMEOUT_MS,
  openEnvelope, RESULT_FILE, SILENT_MS, STATUS_FILE, SURVIVOR_APP, SURVIVOR_DEV_URL, SURVIVOR_PROBE, SURVIVOR_SITE_URL,
  type LinkJob, type LinkPresence, type LinkResult, type LinkState, type LinkTask,
} from '@core/link/contract';
import { nativeBridge } from './native-fs';
import type { DesktopBridge } from './tauri-bridge';
import { buildGripJob, buildReloadJob, digestChanges, digestJob, gripClipNames, jobIdOf, linkJobId, type JobDigest, type JobSources, type SentBase } from '@core/link/job';
import { gripCatalogue, type GripClass } from '@core/anim/grip-catalog';
import { isAppOnlyStage } from '@core/gunworks/stat-registry';
import { activeStyle, gunStages } from '@core/model/reload-style';
import { sha256Hex } from '@core/io/hash';
import { applyPatch, type Op, type Patch } from '@core/model/patch';
import { gripProfileOf, isMagArchetype, type AssetRecord, type ReloadStage, type WeaponPackProject } from '@core/model/project';
import { bytesMap, ensureAllAssets, rememberImported } from './asset-store';
import { baseClipReader } from './export';
import { buildFromReload, buildStageClip, lengthSeconds } from './build-clip';
import { stockClipReader } from './install';

const WINDOW_NAME = 'pz-survivor-studio';
const JOBS_KEY = 'gw-link-jobs';
const env = import.meta.env as Record<string, string | boolean | undefined>;
export const survivorUrl = (): string => String(env.VITE_SURVIVOR_URL || (env.DEV ? SURVIVOR_DEV_URL : SURVIVOR_SITE_URL));

const desktopLink = (): DesktopBridge | null => {
  const b = nativeBridge() as Partial<DesktopBridge> | null;
  return b?.linkDir && b.survivorApp && b.openUrl && b.writeFile ? b as DesktopBridge : null;
};
export const linkRoute = (): 'desktop' | 'web' => (desktopLink() ? 'desktop' : 'web');

export type Availability = 'checking' | 'ready' | 'missing' | 'survivorOld' | 'survivorNew';

export async function probeSurvivor(url = survivorUrl()): Promise<Exclude<Availability, 'checking'>> {
  const d = desktopLink();
  if (d) return (await d.survivorApp().catch(() => null)) ? 'ready' : 'missing';
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 1500);
  try {
    const r = await fetch(new URL(SURVIVOR_PROBE, url), { cache: 'no-store', signal: ctl.signal });
    if (!r.ok) return 'missing';
    const j = await r.json() as { app?: string; link?: number };
    if (j.app !== SURVIVOR_APP) return 'missing';
    if (j.link === LINK_VERSION) return 'ready';
    return typeof j.link === 'number' && j.link > LINK_VERSION ? 'survivorNew' : 'survivorOld';
  } catch { return 'missing'; } finally { clearTimeout(t); }
}

interface Store { get(): WeaponPackProject }
type Dispatch = (p: Patch) => void;
export interface LinkHost { store: Store; dispatch: Dispatch; install: FileSystemDirectoryHandle | null }

export interface JobStatus {
  jobId: string;
  projectId: string;
  fullType: string;
  task: LinkTask;
  title: string;
  revision: number;
  inputsHash: string;
  sentAt: number;
  survivor: LinkState;
  survivorReason?: string;
  problem?: string;
  out: boolean;
  takenBack?: boolean;
  digest: JobDigest;
  openedAt?: number;
  heardAt?: number;
  applied?: { at: number; count: number; skipped: string[] };
  held?: { revision: number; changes: string[] };
}

export const jobState = (s: JobStatus): { state: LinkState; reason?: string } =>
  s.held ? { state: 'attention', reason: 'Changed here since you sent it' }
    : s.problem ? { state: 'attention', reason: s.problem }
      : { state: s.survivor, reason: s.survivorReason };

export interface InboxItem { jobId: string; title: string; folder: string; result: LinkResult }

const latin1 = (text: string) => { const b = new Uint8Array(text.length); for (let i = 0; i < text.length; i++) b[i] = text.charCodeAt(i) & 0xff; return b; };

async function sources(p: WeaponPackProject): Promise<JobSources> {
  await ensureAllAssets(p);
  const bytes = bytesMap();
  const read = baseClipReader(p, bytes);
  const originalText = (name: string, notAssetId: string) => {
    const file = `${name}.x`.toLowerCase();
    const rec = Object.values(p.assets.records).find((r) => r.kind === 'clip' && r.fileName.toLowerCase() === file && r.id !== notAssetId && !r.id.startsWith('link-'));
    const b = rec ? bytes.get(rec.sha256) : undefined;
    return b ? new TextDecoder('latin1').decode(b) : null;
  };
  return { baseText: (n) => read?.(n) ?? null, assetBytes: (rec) => bytes.get(rec.sha256) ?? null, originalText };
}

async function clipRecord(id: string, name: string, text: string): Promise<AssetRecord> {
  const bytes = latin1(text);
  const sha = await sha256Hex(bytes);
  rememberImported(sha, bytes);
  return { id: `${id}-${sha.slice(0, 12)}`, kind: 'clip', name, fileName: `${name}.x`, sha256: sha, bytes: bytes.length, origin: 'generated' };
}

export function parseJobId(jobId: string): { projectId: string; fullType: string; task: LinkTask; variant: string | null } | null {
  const m = /^(.*):([^:]+):(reload|grip)(?::([^:]+))?$/.exec(jobId);
  return m ? { projectId: m[1], fullType: m[2], task: m[3] as LinkTask, variant: m[4] ?? null } : null;
}

type Reply = (applied: number, problem?: string) => void;

class SurvivorSession {
  private win: Window | null = null;
  private host: LinkHost | null = null;
  private active: string | null = null;
  private held = new Map<string, { result: LinkResult; reply: Reply }>();
  private appliedRoot = new Map<string, WeaponPackProject>();
  private listeners = new Set<() => void>();
  private poll: { timer: number; dir: string; result: string; status: string } | null = null;
  private openTimer = 0;
  private watch = 0;
  jobs = new Map<string, JobStatus>();
  inbox: InboxItem[] = [];
  url = survivorUrl();

  constructor() {
    window.addEventListener('message', (e) => void this.onMessage(e));
    try {
      const saved = JSON.parse(localStorage.getItem(JOBS_KEY) || '[]') as JobStatus[];
      for (const s of saved) this.jobs.set(s.jobId, { ...s, heardAt: s.out ? Date.now() : s.heardAt });
    } catch {  }
    if ([...this.jobs.values()].some((s) => s.out)) this.startWatch();
  }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() {
    try { localStorage.setItem(JOBS_KEY, JSON.stringify([...this.jobs.values()].slice(-40))); } catch {  }
    for (const fn of this.listeners) fn();
  }
  private update(jobId: string, patch: Partial<JobStatus>) {
    const s = this.jobs.get(jobId);
    if (!s) return;
    this.jobs.set(jobId, { ...s, ...patch });
    this.emit();
  }

  setHost(host: LinkHost | null) { this.host = host; }

  get activeJob() { return this.active; }
  isShowing(jobId: string) { return this.active === jobId && (!!this.poll || (!!this.win && !this.win.closed)); }

  claimWindow(): Window | null | 'desktop' {
    if (desktopLink()) return 'desktop';
    const w = window.open('', WINDOW_NAME);
    if (!w) return null;
    if (this.fresh(w)) w.document.title = 'Opening Survivor Studio…';
    this.win = w;
    return w;
  }
  releaseWindow() {
    if (this.win && this.fresh(this.win)) this.win.close();
  }
  private fresh(w: Window) { try { return w.location.href === 'about:blank'; } catch { return false; } }

  async start(job: LinkJob, fullType: string) {
    const prev = this.active && this.active !== job.id ? this.jobs.get(this.active) : null;
    if (prev?.out) {
      const unsent = prev.survivor === 'unsent';
      this.jobs.set(prev.jobId, { ...prev, out: false, ...(unsent ? { problem: "Survivor Studio switched jobs with unsent changes. They're saved there as a draft." } : {}) });
    }
    const parsed = parseJobId(job.id);
    this.jobs.set(job.id, {
      jobId: job.id, projectId: parsed?.projectId ?? '', fullType, task: job.task, title: job.title,
      revision: job.revision, inputsHash: job.inputsHash, sentAt: Date.now(), survivor: 'out', out: true,
      digest: digestJob(job), heardAt: Date.now(), applied: this.jobs.get(job.id)?.applied,
    });
    this.held.delete(job.id);
    this.active = job.id;
    this.lastJob = job;
    const d = desktopLink();
    if (d) await this.startDesktop(d, job);
    else {
      const w = this.win;
      if (!w) throw new Error('The Survivor Studio tab was closed. Try again.');
      if (this.fresh(w)) { const u = new URL(this.url); u.searchParams.set('gunworks', '1'); w.location.href = u.toString(); }
      else this.post(job);
      w.focus();
    }
    window.clearTimeout(this.openTimer);
    this.openTimer = window.setTimeout(() => {
      const s = this.jobs.get(job.id);
      if (s && s.revision === job.revision && !s.openedAt) this.update(job.id, { problem: "Survivor Studio didn't open" });
    }, OPEN_TIMEOUT_MS);
    this.startWatch();
    this.emit();
  }
  private lastJob: LinkJob | null = null;

  private async startDesktop(d: DesktopBridge, job: LinkJob) {
    const dir = `${await d.linkDir()}/${jobFolder(job.id)}`;
    await d.writeFile(`${dir}/${JOB_FILE}`, new TextEncoder().encode(encodeJob(job)));
    await d.openUrl(linkUrl(jobFolder(job.id)));
    if (this.poll) clearInterval(this.poll.timer);
    const mtime = async (f: string) => String((await d.stat(`${dir}/${f}`).catch(() => null))?.mtimeMs ?? '');
    this.poll = { dir, result: await mtime(RESULT_FILE), status: await mtime(STATUS_FILE), timer: window.setInterval(() => void this.check(d), 1200) };
  }

  private async check(d: DesktopBridge) {
    const poll = this.poll;
    if (!poll) return;
    const st = String((await d.stat(`${poll.dir}/${STATUS_FILE}`).catch(() => null))?.mtimeMs ?? '');
    if (st && st !== poll.status) {
      poll.status = st;
      const p = decodePresence(await d.readText(`${poll.dir}/${STATUS_FILE}`).catch(() => ''));
      if (p) this.onPresence(p);
    }
    const rt = String((await d.stat(`${poll.dir}/${RESULT_FILE}`).catch(() => null))?.mtimeMs ?? '');
    if (!rt || rt === poll.result) return;
    poll.result = rt;
    let result: LinkResult | null = null;
    try { result = JSON.parse(await d.readText(`${poll.dir}/${RESULT_FILE}`)) as LinkResult; } catch { return; }
    if (!result || result.type !== 'result') return;
    await this.take(result, this.fileReply(d, poll.dir, result));
  }

  private fileReply(d: DesktopBridge, dir: string, result: LinkResult): Reply {
    return (applied, problem) => void d.writeFile(`${dir}/${APPLIED_FILE}`,
      new TextEncoder().encode(JSON.stringify({ type: 'applied', jobId: result.jobId, revision: result.revision, sentAt: result.sentAt, applied, problem })));
  }

  private startWatch() {
    if (this.watch) return;
    this.watch = window.setInterval(() => {
      const now = Date.now();
      for (const s of this.jobs.values()) {
        if (!s.out) continue;
        const tabGone = s.jobId === this.active && !desktopLink() && !!this.win && this.win.closed;
        const silent = !!s.heardAt && now - s.heardAt > SILENT_MS && (!!s.openedAt || now - s.sentAt > OPEN_TIMEOUT_MS);
        if (tabGone || silent) this.gone(s);
      }
      if (![...this.jobs.values()].some((s) => s.out)) { clearInterval(this.watch); this.watch = 0; }
    }, 1000);
  }
  private gone(s: JobStatus) {
    this.update(s.jobId, { out: false, ...(s.survivor === 'unsent' ? { problem: 'Survivor Studio closed with unsent changes. Open the job again to send them.' } : {}) });
  }

  private post(msg: LinkJob | LinkPresence) {
    if (!this.win || this.win.closed) return;
    this.win.postMessage(envelope(msg), new URL(this.url).origin);
  }

  private onPresence(p: LinkPresence) {
    const s = this.jobs.get(p.jobId);
    if (!s || p.app !== SURVIVOR_APP) return;
    const survivor = p.state === 'applied' && !s.applied ? 'out' : p.state;
    const patch: Partial<JobStatus> = { heardAt: Date.now(), survivor, survivorReason: p.reason };
    if (p.type === 'opened') { patch.openedAt = Date.now(); patch.out = true; if (s.problem === "Survivor Studio didn't open") patch.problem = undefined; }
    if (p.type === 'closed') {
      patch.out = false;
      if (p.state === 'unsent') patch.problem = 'Survivor Studio closed with unsent changes. Open the job again to send them.';
    } else if (s.takenBack) return;
    this.update(p.jobId, patch);
    if (patch.out) this.startWatch();
  }

  private async onMessage(e: MessageEvent) {
    if (e.origin !== new URL(this.url).origin) return;
    const msg = openEnvelope(e.data);
    if (!msg) return;
    if (msg.type === 'hello' || msg.type === 'request-job') {
      if (e.source && e.source !== this.win) this.win = e.source as Window;
      if (this.lastJob && this.lastJob.id === this.active) this.post(this.lastJob);
    } else if (isPresence(msg)) {
      if (e.source && e.source !== this.win) this.win = e.source as Window;
      this.onPresence(msg);
    } else if (msg.type === 'result') {
      const from = e.source as Window | null, origin = new URL(this.url).origin, m = msg;
      await this.take(m, (applied, problem) => from?.postMessage(envelope({ type: 'applied', jobId: m.jobId, revision: m.revision, sentAt: m.sentAt, applied, problem }), origin));
    }
  }

  private async current(jobId: string, revision: number): Promise<{ job: LinkJob; bases: SentBase[]; pre: Op[]; optional: OptionalStep[]; p: WeaponPackProject; setId?: string }> {
    const h = this.host!;
    const id = parseJobId(jobId)!;
    if (id.task === 'grip') {
      const p = h.store.get();
      const g = buildGripJob(p, id.fullType, await gripSources(p, id.fullType, await sources(p), h.install, id.variant), { revision, state: null, variant: id.variant });
      return { job: g.job, bases: g.bases, pre: [], optional: [], p, setId: g.setId };
    }
    const { p, pre, optional } = await withReloadSteps(h.store.get(), id.fullType, h.install);
    const r = buildReloadJob(p, id.fullType, await sources(p), { revision, state: null });
    return { job: r.job, bases: r.bases, pre, optional, p };
  }

  private async take(result: LinkResult, reply: Reply, force = false) {
    const h = this.host, id = parseJobId(result.jobId);
    if (result.v !== LINK_VERSION) { reply(0, 'Gunworks Studio is on a different version. Update both apps.'); return; }
    if (!h || !id || h.store.get().id !== id.projectId) {
      reply(0, 'Gunworks Studio has a different project open. Reopen the session from the gun.');
      return;
    }
    const status = this.jobs.get(result.jobId);
    try {
      const now = await this.current(result.jobId, result.revision);
      if (!force && (status?.takenBack || result.basedOn?.inputsHash !== now.job.inputsHash)) {
        const changes = status?.takenBack ? ['You took this back in Gunworks'] : status ? digestChanges(status.digest, digestJob(now.job)) : [];
        this.held.set(result.jobId, { result, reply });
        if (status) this.update(result.jobId, { held: { revision: result.revision, changes: changes.length ? changes : ['Changed here since you sent it'] } });
        reply(0, 'This changed in Gunworks Studio since it was sent. Choose what to do there.');
        return;
      }
      const animId = now.setId ? now.p.anims.gripSets[now.setId].animId : '';
      const returned: ReturnedClip[] = [];
      for (const c of result.clips) {
        const base = now.bases.find((b: SentBase) => b.key === c.key);
        if (!base || !c.x) continue;
        let seconds = c.lengthSeconds;
        try { seconds = lengthSeconds(c.x, c.animName); } catch {  }
        const record = await clipRecord('link', c.animName, c.x);
        const baseRecord = base.derived ? await clipRecord('gwbase', base.name, base.text) : null;
        const stock = now.setId && c.key.startsWith('grip:') ? c.key.slice(5) : null;
        returned.push({ clip: { ...c, lengthSeconds: seconds }, record, base, baseRecord, ...(stock && now.setId ? { create: { ...gripClipNames(animId, stock), gripClip: stock, setId: now.setId } } : {}) });
      }
      const out = applyLinkResult(now.p, id.fullType, result.jobId, result, returned, Date.now());
      const worked = new Set(result.clips.filter((c) => c.edited || c.events.length || c.done).map((c) => c.key));
      const steps = now.optional.filter((o) => worked.has(o.clipId)).flatMap((o) => o.ops);
      h.dispatch({ label: out.patch.label, ops: [...now.pre, ...steps, ...out.patch.ops] });
      this.appliedRoot.set(result.jobId, h.store.get());
      this.held.delete(result.jobId);
      const skipped = out.skipped.map((s) => s.why);
      if (status) this.update(result.jobId, { held: undefined, problem: undefined, survivor: 'applied', survivorReason: undefined, applied: { at: Date.now(), count: out.applied.length, skipped } });
      reply(out.applied.length, skipped.length ? `Skipped ${skipped.length}: ${skipped[0]}` : undefined);
    } catch (err) {
      const problem = err instanceof Error ? err.message : String(err);
      if (status) this.update(result.jobId, { problem });
      reply(0, problem);
    }
  }

  async applyAnyway(jobId: string) {
    const h = this.held.get(jobId);
    if (!h) return;
    const s = this.jobs.get(jobId);
    if (s?.takenBack) this.update(jobId, { takenBack: false });
    await this.take(h.result, h.reply, true);
  }

  dismissHeld(jobId: string) {
    this.held.delete(jobId);
    this.update(jobId, { held: undefined });
  }

  canUndo(jobId: string) { return !!this.host && this.appliedRoot.get(jobId) === this.host.store.get(); }
  undo(jobId: string) {
    if (!this.canUndo(jobId)) return;
    (this.host!.store as Store & { undo(): boolean }).undo();
    this.appliedRoot.delete(jobId);
    this.update(jobId, { applied: undefined, survivor: 'out' });
  }

  takeBack(jobId: string) {
    const s = this.jobs.get(jobId);
    if (!s) return;
    if (this.active === jobId && !desktopLink()) {
      this.post({ type: 'closed', v: LINK_VERSION, app: GUNWORKS_APP, jobId, revision: s.revision, state: s.survivor, reason: 'Gunworks took this back', at: Date.now() });
    }
    this.update(jobId, { out: false, takenBack: true });
  }

  forget(jobId: string) { this.jobs.delete(jobId); this.held.delete(jobId); this.emit(); }

  async scanInbox() {
    const d = desktopLink(), h = this.host;
    if (!d || !h) return;
    const projectId = h.store.get().id;
    const root = await d.linkDir().catch(() => null);
    if (!root) return;
    const found: InboxItem[] = [];
    for (const e of await d.readDir(root).catch(() => [])) {
      if (!e.dir) continue;
      const dir = `${root}/${e.name}`;
      const r = await d.stat(`${dir}/${RESULT_FILE}`).catch(() => null);
      if (!r) continue;
      const a = await d.stat(`${dir}/${APPLIED_FILE}`).catch(() => null);
      if (a && a.mtimeMs >= r.mtimeMs) continue;
      let result: LinkResult | null = null;
      try { result = JSON.parse(await d.readText(`${dir}/${RESULT_FILE}`)) as LinkResult; } catch { continue; }
      if (result?.type !== 'result' || parseJobId(result.jobId)?.projectId !== projectId) continue;
      found.push({ jobId: result.jobId, folder: dir, result, title: this.jobs.get(result.jobId)?.title ?? parseJobId(result.jobId)!.fullType.split('.').pop()! });
    }
    this.inbox = found;
    this.emit();
  }

  async bringIn(jobId: string) {
    const d = desktopLink(), item = this.inbox.find((i) => i.jobId === jobId);
    if (!d || !item) return;
    this.inbox = this.inbox.filter((i) => i !== item);
    if (!this.jobs.has(jobId)) {
      const id = parseJobId(jobId)!;
      this.jobs.set(jobId, { jobId, projectId: id.projectId, fullType: id.fullType, task: id.task, title: item.title, revision: item.result.revision, inputsHash: item.result.basedOn?.inputsHash ?? '', sentAt: item.result.sentAt, survivor: 'sent', out: false, digest: { gun: '', steps: [] } });
    }
    await this.take(item.result, this.fileReply(d, item.folder, item.result));
    this.emit();
  }
  dismissInbox(jobId: string) {
    const d = desktopLink(), item = this.inbox.find((i) => i.jobId === jobId);
    this.inbox = this.inbox.filter((i) => i !== item);
    if (d && item) this.fileReply(d, item.folder, item.result)(0, 'Gunworks Studio set this aside.');
    this.emit();
  }
}

let session: SurvivorSession | null = null;
export const survivorSession = () => (session ??= new SurvivorSession());

async function gripSources(p: WeaponPackProject, fullType: string, src: JobSources, install: FileSystemDirectoryHandle | null, variant: string | null = null): Promise<JobSources & { stockText(name: string): string | null }> {
  const profile = gripProfileOf(p.gunworks.weapons[fullType], variant);
  const set = profile?.setId ? p.anims.gripSets[profile.setId] : undefined;
  if (!set?.gripClass) throw new Error('Pick how the gun is held first.');
  const made = new Set(set.clipIds.map((id) => p.anims.clips[id]?.gripClip).filter(Boolean));
  const read = stockClipReader(install);
  const texts = new Map<string, string>();
  const missing = gripCatalogue(set.gripClass as GripClass, { all: !!set.allClips }).filter((c) => !made.has(c));
  if (missing.length && !install) throw new Error('Connect your game folder first.');
  await Promise.all(missing.map(async (c) => { const t = await read(c); if (t) texts.set(c, t); }));
  return { ...src, stockText: (n) => texts.get(n) ?? null };
}

export interface OptionalStep { clipId: string; ops: Op[] }

export async function withReloadSteps(p0: WeaponPackProject, fullType: string, install: FileSystemDirectoryHandle | null): Promise<{ p: WeaponPackProject; pre: Op[]; optional: OptionalStep[] }> {
  const profile = p0.gunworks.weapons[fullType]?.reload?.[0];
  if (!profile) throw new Error('This gun has no reload to animate.');
  const all = gunStages(p0, fullType);
  const derived = all.filter((s) => isAppOnlyStage(profile.archetype, s));
  const styled = activeStyle(profile)?.stages ?? [];
  const required = new Set<ReloadStage>(['load', 'rack', ...derived, ...styled]);
  let p = p0;
  const pre: Op[] = [];
  for (const stage of all.filter((s) => required.has(s))) {
    if (p.gunworks.weapons[fullType].reload[0].stages[stage]) continue;
    if (!install) throw new Error('Connect your game folder first.');
    const built = await buildStageClip(p, fullType, stage, stockClipReader(install));
    p = applyPatch(p, built.patch).next;
    pre.push(...built.patch.ops);
  }
  const optional: OptionalStep[] = [];
  if (!install) return { p, pre, optional };
  const reloadPath = ['gunworks', 'weapons', fullType, 'reload'];
  const ownLoad = !!profile.stages.load;
  for (const stage of all.filter((s) => !required.has(s))) {
    if (p.gunworks.weapons[fullType].reload[0].stages[stage]) continue;
    const fromReload = (stage === 'unload' && isMagArchetype(profile.archetype)) || (stage === 'loadShort' && ownLoad && !!profile.shortRackAfterInsert);
    let built;
    try {
      built = fromReload
        ? await buildFromReload(p, fullType, stage, stage === 'unload', stockClipReader(install))
        : await buildStageClip(p, fullType, stage, stockClipReader(install));
    } catch { continue; }
    p = applyPatch(p, built.patch).next;
    const def = p.gunworks.weapons[fullType].reload[0].stages[stage];
    const ops = built.patch.ops.filter((o) => o.path.join('/') !== reloadPath.join('/'));
    optional.push({ clipId: built.clipId, ops: [...ops, { op: 'set', path: [...reloadPath, 0, 'stages', stage], value: def }] });
  }
  return { p, pre, optional };
}

const nextRevision = (p: WeaponPackProject, jobId: string) =>
  Math.max(p.links?.[jobId]?.revision ?? 0, survivorSession().jobs.get(jobId)?.revision ?? 0) + 1;

export async function prepareGripJob(store: Store, fullType: string, install: FileSystemDirectoryHandle | null, variant: string | null = null): Promise<LinkJob> {
  const p = store.get(), id = linkJobId(p, fullType, 'grip', variant);
  const src = await sources(p);
  return buildGripJob(p, fullType, await gripSources(p, fullType, src, install, variant), { revision: nextRevision(p, id), state: p.links?.[id]?.state ?? null, variant }).job;
}

export async function prepareReloadJob(store: Store, fullType: string, install: FileSystemDirectoryHandle | null): Promise<LinkJob> {
  const { p } = await withReloadSteps(store.get(), fullType, install);
  const id = linkJobId(p, fullType, 'reload');
  return buildReloadJob(p, fullType, await sources(p), { revision: nextRevision(p, id), state: p.links?.[id]?.state ?? null }).job;
}

export function useLinkJobs(): SurvivorSession {
  const s = survivorSession();
  const [, bump] = useState(0);
  useEffect(() => s.subscribe(() => bump((n) => n + 1)), [s]);
  return s;
}

export function useLinkHost(host: LinkHost, projectId: string) {
  const { store, dispatch, install } = host;
  useEffect(() => {
    const s = survivorSession();
    s.setHost({ store, dispatch, install });
    return () => s.setHost(null);
  }, [store, dispatch, install]);
  useEffect(() => { void survivorSession().scanInbox(); }, [projectId]);
}

export function useLinkLock(projectId: string, fullType: string, task: LinkTask, variant: string | null = null) {
  const s = useLinkJobs();
  const jobId = jobIdOf(projectId, fullType, task, variant);
  return { locked: !!s.jobs.get(jobId)?.out, takeBack: () => s.takeBack(jobId) };
}

export function useSurvivorLink(fullType: string, store: Store, install: FileSystemDirectoryHandle | null, task: LinkTask = 'reload', variant: string | null = null) {
  const s = useLinkJobs();
  const [availability, setAvailability] = useState<Availability>('checking');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const route = linkRoute();
  const check = useCallback(async () => { setAvailability('checking'); setAvailability(await probeSurvivor(s.url)); }, [s]);
  useEffect(() => { void check(); }, [check]);

  const edit = useCallback(() => {
    setProblem(null);
    if (availability === 'missing' && route === 'desktop') { void desktopLink()?.openUrl(SURVIVOR_SITE_URL); return; }
    if (availability === 'missing') s.url = SURVIVOR_SITE_URL;
    if (!s.claimWindow()) { setProblem('The browser blocked the new tab. Allow pop-ups and try again.'); return; }
    setBusy(true);
    void (async () => {
      try { await s.start(task === 'grip' ? await prepareGripJob(store, fullType, install, variant) : await prepareReloadJob(store, fullType, install), fullType); }
      catch (e) { s.releaseWindow(); setProblem(e instanceof Error ? e.message : String(e)); }
      finally { setBusy(false); }
    })();
  }, [s, store, fullType, install, task, variant, availability, route]);

  const jobId = linkJobId(store.get(), fullType, task, variant);
  const status = s.jobs.get(jobId) ?? null;
  return {
    availability, check, edit, busy, problem, url: s.url, route, status, jobId,
    showing: s.isShowing(jobId),
    canUndo: s.canUndo(jobId),
    undo: () => s.undo(jobId),
    takeBack: () => s.takeBack(jobId),
    applyAnyway: () => void s.applyAnyway(jobId),
    dismissHeld: () => s.dismissHeld(jobId),
  };
}
