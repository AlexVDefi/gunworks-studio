# PZ Gunworks Studio

Bring in your models and textures, and get a complete ready-to-publish Project
Zomboid Build 42 gun mod built on the
[Gunworks](https://steamcommunity.com/sharedfiles/filedetails/?id=3722064198) framework.

Setup, registration, attachment placement, reload and grip animations, and the Workshop files all get made in the
app. No Lua, no item scripts, and no AnimSet XML edits needed.

Runs in the browser (Chromium, through the File System Access API) and as a desktop app (Tauri v2).
Everything is local: the app reads your game folder and writes to your selected mod folder only, nothing else.

## Get it

- **Browser:** [gunworks.rcpz.tools](https://gunworks.rcpz.tools) in Chrome or Edge. Firefox and
  Safari can't open local folders so they won't work.
- **Desktop:** get the Windows installer, the portable Windows zip, the Linux AppImage or the
  `.deb` from [Releases](https://github.com/AlexVDefi/gunworks-studio/releases).

Completely free, no ads, no login, no data collected.

## Why this exists

A Gunworks gun mod is made up of a bunch of different files and systems that can be a bit intimidating for non-coders.
The app streamlines that entire process, and also integrates with [PZ Survivor Studio](https://survivor.rcpz.tools) to make it easy to add new animations to the guns.

## How it works

You work on a **project** (a `.gwproject` file), and the project exports a **mod**.

1. Start a project with either "New project", "Bring in models" (a folder of models and textures) or "Bring in a mod" (moves an existing weapon mod onto Gunworks/opens a gunworks weapon mod to edit).
2. The project page has tabs for Guns, Rounds and magazines, Parts library, Recipes and spawn locations.
3. Open a gun to start editing it in the different sections:
   - **Build:** Model, Attachments, Icon
   - **Handling:** Ammo, Fire, Stats, Animation, Sound
   - **In the world:** Text, Crafting, Where it spawns
4. The "Problems" tab lists everything that would break in game, with the reason why and how to fix it, and "Show me"
   takes you directly to the issue. Export won't work if anything blocks it
5. Export writes the mod into its folder, or downloads a zip if the browser can't write
   folders. It only touches files made in the app, none of the original files/mod used gets changed

Posing and timing reload and grip animations happens in [PZ Survivor Studio](https://survivor.rcpz.tools).
Click "Edit in Survivor Studio" to open it with the correct gun and animation clips pre-loaded to edit, and then click "Send back" to port them back over to gunworks to use for the gun.

## Development

```bash
npm install
npm run dev            # web, http://localhost:5173
npm run desktop:dev    # Tauri desktop window
npm test               # vitest
npm run typecheck
```

Building the desktop app needs a Rust toolchain

## Layout

| Path | What |
|---|---|
| `core/` | Pure domain: parsers, emitters, validators, the `.x` engine. No three, no react, no DOM, Node-testable. |
| `src/` | React UI, the platform seam, the 3D viewport. |
| `src-tauri/` | The desktop backend: a root allowlist plus nine filesystem commands. |
| `tests/` | vitest suites and golden fixtures. |
