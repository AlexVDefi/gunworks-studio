import { Dialog } from './Dialog';

export function ReplaceConfirm({ name, where, unsaved, canSave, models, onSaveThen, onReplace, onCancel }: {
  name: string;
  models?: boolean;
  where: string | null;
  unsaved: boolean;
  canSave: boolean;
  onSaveThen: () => void;
  onReplace: () => void;
  onCancel: () => void;
}) {
  const fate = unsaved
    ? (where ? " Its unsaved changes will be lost." : " It isn't saved yet.")
    : where ? ` It stays saved in ${where}.` : '';
  return (
    <Dialog onClose={onCancel} scrimCloses={false} labelledBy="replace-title" style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h3 id="replace-title" style={{ margin: 0, fontSize: 15 }}>Replace the open project?</h3>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--muted)' }}>
        Importing {models ? 'models' : 'a mod'} starts a new project and closes &ldquo;{name}&rdquo;.{fate}
      </p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button className="secondary" onClick={onCancel} autoFocus>Cancel</button>
        {unsaved && canSave ? <button className="secondary" onClick={onSaveThen}>Save and import</button> : null}
        <button onClick={onReplace}>{models ? 'Import the models' : 'Import the mod'}</button>
      </div>
    </Dialog>
  );
}
