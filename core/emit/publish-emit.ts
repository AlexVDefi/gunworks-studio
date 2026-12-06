import type { WeaponPackProject } from '../model/project';
import type { EmittedFile } from './ownership';
import uploadSh from './templates/upload.sh.txt?raw';
import lintSh from './templates/lint.sh.txt?raw';
import finishSh from './templates/finish.sh.txt?raw';

const enc = new TextEncoder();
const VISIBILITY = { public: 0, friends: 1, private: 2, unlisted: 3 } as const;

const GITIGNORE = `# Editor / local-only dev config
.vscode/
.emmyrc.json

# SteamUploader binaries (provided via $STEAMUPLOADER)
/SteamUploader.exe
/libcurl-x64.dll
/libwinpthread-1.dll
/steam_api64.dll
/steam_appid.txt

# Build artifacts & backups
*.blend1
release.zip
/tmp/
/.upload-tmp/
`;

const GITATTRIBUTES = `# Normalize text line endings
* text=auto
*.sh text eol=lf

# Treat binaries as binary
*.png binary
*.gif binary
*.jpg binary
*.ogg binary
*.wav binary
*.fbx binary
*.glb binary
*.gltf binary
*.x    binary
*.blend binary
`;

const readme = (p: WeaponPackProject): string => `# ${p.meta.name}

A Project Zomboid Build 42 gun mod (\`id=${p.meta.modId}\`), built with PZ Gunworks Studio on the Gunworks framework.

Open this folder in the studio to change anything: the project lives in \`.rcpz/\`, and exporting rewrites \`Contents/\`,
\`upload.sh\` and \`Steam/description.bbcode\` from it. Edit those in the studio, not by hand.

## Release
\`\`\`sh
git checkout -b release/x.y.z
# set the version in the studio's project settings, export, then:
./finish.sh x.y.z "What changed."
./upload.sh x.y.z
\`\`\`
The first upload creates a new Workshop item. Type the id SteamUploader prints into the studio's
publishing settings and export again, so later uploads update it.
`;

const lf = (s: string): string => s.split('\r\n').join('\n');

const text = (path: string, body: string, generator: string, seed = false): EmittedFile =>
  ({ path, bytes: enc.encode(lf(body)), generator, markerStyle: 'none', ...(seed ? { seed: true } : {}) });

export function workshopDescription(p: WeaponPackProject): string {
  const body = p.publish.descriptionBBCode.trim() || p.meta.description.trim();
  return `[h1]${p.publish.title || p.meta.name}[/h1]\n\n${body}\n`;
}

export function emitPublish(p: WeaponPackProject, read?: (assetId: string) => Uint8Array | null): EmittedFile[] {
  if (p.layout.kind !== 'contents' || !p.publish.emitUploadScripts) return [];
  const folder = p.layout.modFolder || p.meta.modId;
  const upload = uploadSh
    .replace(/__TITLE__/g, (p.publish.title || p.meta.name).replace(/"/g, ''))
    .replace('__WORKSHOP_ID__', /^\d+$/.test(p.publish.workshopId ?? '') ? p.publish.workshopId! : '0')
    .replace('__VISIBILITY__', String(VISIBILITY[p.publish.visibility] ?? 2))
    .replace('__TAGS__', p.publish.tags.join(','))
    .replace('__MOD_FOLDER__', folder);

  const out: EmittedFile[] = [
    text('upload.sh', upload, 'publish/upload'),
    text('Steam/description.bbcode', workshopDescription(p), 'publish/description'),
    text('lint.sh', lintSh, 'publish/lint', true),
    text('finish.sh', finishSh, 'publish/finish', true),
    text('.gitignore', GITIGNORE, 'publish/gitignore', true),
    text('.gitattributes', GITATTRIBUTES, 'publish/gitattributes', true),
    text('README.md', readme(p), 'publish/readme', true),
    text(`Steam/patch_notes/${p.meta.packVersion}.bbcode`, 'Initial release.\n', 'publish/patch-note', true),
  ];
  const poster = p.meta.posterAssetId && read ? read(p.meta.posterAssetId) : null;
  if (poster) out.push({ path: 'Steam/preview.png', bytes: poster, generator: 'publish/preview', markerStyle: 'none' });
  return out;
}
