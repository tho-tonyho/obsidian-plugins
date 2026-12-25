# Custom Obsidian plugins

This workspace holds two custom plugins for [Obsidian](https://obsidian.md). Each build copies `main.js`, `styles.css`, and `manifest.json` directly into `/Users/tony.ho/Obsidian/.obsidian/plugins/` unless `OBSIDIAN_PLUGIN_DIR` overrides the target path.

| Plugin | Source folder | Installed vault path | Purpose |
| --- | --- | --- | --- |
| Status Board (`status-board`) | `./` (workspace root) | `/Users/tony.ho/Obsidian/.obsidian/plugins/status-board` | Kanban board backed by YAML frontmatter, plus a local Ollama note sorter |
| File Hider (`file-hider`) | `./file-hider/` | `/Users/tony.ho/Obsidian/.obsidian/plugins/file-hider` | Hides selected files, folders, and path patterns from the File Explorer |

To load changes in Obsidian after building either plugin, press `Cmd + P` or `Ctrl + P` and run **Reload app without saving**.

## Install both plugins in a new vault

Each plugin only needs three built files inside a vault: `main.js`, `manifest.json`, and `styles.css`. You do not need `node_modules` or the TypeScript source files inside the vault.

### Copy prebuilt files

1. Open your folder in Obsidian with **Manage vaults > Open folder as vault** so Obsidian creates the `.obsidian` directory inside it. Avoid **Create new vault** when opening an existing folder of notes, because **Create** makes a new empty subfolder. On Windows, if your vault sits inside OneDrive, right-click the vault folder in File Explorer and select **Always keep on this device** so Obsidian can read all files locally.
2. Open **Settings > Community plugins** and click **Turn on community plugins** to leave Restricted Mode.
3. Open `<Vault>/.obsidian/plugins/` in Finder or File Explorer, creating the `plugins` folder if it does not exist yet. On Windows File Explorer, turn on **View > Show > Hidden items** if `.obsidian` is hidden.
4. Copy two folders into `<Vault>/.obsidian/plugins/`:
   - `status-board/` containing `main.js`, `manifest.json`, and `styles.css` from the workspace root
   - `file-hider/` containing `file-hider/main.js`, `file-hider/manifest.json`, and `file-hider/styles.css`
5. Return to **Settings > Community plugins**, click the **Reload plugins** button next to **Installed plugins**, and toggle on **Status Board** and **File Hider**.

### Build from source into a custom vault path

If you clone this repository on another machine, run `npm install` at the workspace root first, then set `OBSIDIAN_PLUGIN_DIR` when building each plugin.

On macOS or Linux:

```sh
OBSIDIAN_PLUGIN_DIR="/path/to/vault/.obsidian/plugins/status-board" npm run build
cd file-hider
OBSIDIAN_PLUGIN_DIR="/path/to/vault/.obsidian/plugins/file-hider" npm run build
```

On Windows PowerShell:

```powershell
$env:OBSIDIAN_PLUGIN_DIR="C:\Path\To\Vault\.obsidian\plugins\status-board"; npm run build
cd file-hider
$env:OBSIDIAN_PLUGIN_DIR="C:\Path\To\Vault\.obsidian\plugins\file-hider"; npm run build
```

---

## Status Board (`status-board`)

A visual Kanban board plugin for Obsidian. It organizes notes into columns based on a frontmatter property such as `status: Todo`, `status: In Progress`, or `status: Done`, with drag-and-drop card movement and reordering.

### Updating and reloading in Obsidian

1. **Build & sync to vault**:
   - Run `npm run build` for a one-off build, or `npm run dev` to auto-rebuild on save.
   - `esbuild.config.mjs` automatically copies `main.js`, `styles.css`, and `manifest.json` into `/Users/tony.ho/Obsidian/.obsidian/plugins/status-board` (override with `OBSIDIAN_PLUGIN_DIR` if your vault moves).
2. **Reload Obsidian**:
   - Press `Cmd + P` in Obsidian, run **`Reload app without saving`**, and hit Enter (~1 second).
   - *Tip:* Bind **`Reload app without saving`** to a hotkey (e.g. `Cmd + Shift + R`) in **Settings → Hotkeys** for a one-keypress reload.

---

### Features

- 🔄 **Drag & Drop Status Updating**: Dragging a card to another column updates its YAML frontmatter `status` property automatically in real-time.
- ↕️ **Intra-Column Card Reordering**: Drag cards up or down within a column to reorder them, with live visual insertion indicator lines.
- 📌 **Order Persistence**: Automatically calculates and saves position indices to note frontmatter (`order: 10`, `order: 20`, etc.).
- ⚡ **Reactive Vault Sync**: Changes made to notes anywhere in Obsidian instantly update the board.
- 🔍 **Real-Time Search & Filtering**: Search cards instantly across titles, tags, and summary previews.
- ➕ **Quick Card Creation**: Click `+` on any column header to quickly create a note with that column's status preset.
- 📝 **Embedded Codeblocks**: Embed live boards directly inside any markdown note using ````status-board``` code blocks.
- 🎨 **Obsidian Theme Integrated**: Seamlessly adopts Obsidian's native Light and Dark theme palettes.

---

### How to use

#### 1. Open the board
- **Ribbon Icon**: Click the layout icon in the left ribbon.
- **Command Palette**: Press `Ctrl/Cmd + P` and search for `Status Board: Open Status Board`.

#### 2. Move and reorder cards
- **Change Status**: Drag a card into any other column. The note's `status` frontmatter property will update atomically.
- **Reorder**: Drag a card above or below another card in the same column (or another column). A blue insertion line shows where the card will land.

#### 3. Embed in notes
Add a `status-board` codeblock into any note:
````markdown
```status-board
folder: Projects
tag: task
```
````

---

### Configuration

In Obsidian Settings > **Status Board**:
- **Status Property Name**: Change the frontmatter field from `status` to `stage`, `state`, etc.
- **Order Property Name**: Custom field name for ordering (default: `order`).
- **Columns / Statuses**: Add, remove, rename, and assign custom color indicators to columns.
- **Scope Filters**: Default folder and tag filters.
- **Card Display**: Toggle tags, summary snippets, and last-updated timestamps.

---

### Note sorter

Sorts a messy note into your own destinations using a local [Ollama](https://ollama.com) model. The original note's text is never edited.

**Setup**
1. Install Ollama, run it, and pull a model (default `gemma4:12b`).
2. In Settings > Status Board > **Note sorter**, set the model, then click **Test connection**.
3. Add destinations. Each has a type (append to a note, new note in a folder, or a board column), a **What belongs here** description (the model reads it, so name people, topics and jargon), and optional **Quick prefixes** like `buy:, todo:` that skip the model.

**Using it**: run **Sort active note into destinations** from the command palette, or right-click a note and choose **Sort note into destinations**. The note is split into blocks separated by blank lines, and the model suggests one destination per block while you review.

| Key | Action |
| --- | --- |
| `Enter` | File the chunk to the highlighted destination |
| `1`-`9` | Choose a destination |
| `→` or `s` | Skip |
| `←` | Go back to the previous chunk |
| `x` | Split the chunk into one chunk per line |
| `Esc` | Close |

Each filed chunk gets a `*from [[note]] · date*` source line. Chunks you already filed are not offered again. When you correct a suggestion, the plugin remembers it as an example for that destination. Once everything is filed you can archive the original to the archive folder (or do it automatically).

**Privacy**: requests go only to a local Ollama server. Non-local URLs are refused.

---

### Convert legacy Kanban and Notion exports

Two CLI scripts convert existing boards into Status Board format. For each discovered board, both scripts write a `<Board>.board` configuration file and one Markdown note per card at `<Board>/<Column>/<Card>.md` with YAML frontmatter. Re-running either script skips existing files that have local edits unless you pass `--overwrite`.

#### Convert legacy Obsidian Kanban boards

Reads single-file Markdown boards from the Obsidian Kanban plugin in `old kanban` by default and writes converted boards to `old kanban/export` unless `--out` is set.

```sh
npm run convert-kanban -- [input] [--out <dir>] [--vault-folder <path>] [--status-property <key>] [--dry-run] [--overwrite]
```

- `input`: path to a `.md` board file or a directory of `.md` board files. Defaults to `old kanban`.
- `--out <dir>`: output directory. Defaults to `export` inside the input folder.
- `--vault-folder <path>`: vault-relative parent path written to the `.board` file's `folder` field when placing the exported board inside a vault subfolder.
- `--status-property <key>`: frontmatter property name for column status on generated cards. Defaults to `status`.
- `--dry-run`: prints the conversion summary without writing files.
- `--overwrite`: overwrites existing card files that differ from the generated output.

#### Convert Notion database exports

Scans an unpacked Notion export folder in `notion notes` by default for CSV database files and their matching card subfolders, strips Notion's 32-character hex IDs, copies card attachments, and rewrites card attachment links. Output goes to `notion notes/export` unless `--out` is set.

```sh
npm run convert-notion -- [input-dir] [--out <dir>] [--vault-folder <path>] [--group-by <col>] [--status-property <key>] [--dry-run] [--overwrite]
```

- `input-dir`: directory containing Notion CSV and Markdown export files. Defaults to `notion notes`.
- `--group-by <col>`: CSV column header used to group cards into board columns. Auto-detected when omitted.
- `--out <dir>`, `--vault-folder <path>`, `--status-property <key>`, `--dry-run`, `--overwrite`: same options as `convert-kanban`.

---

### Development

- **Build**: `npm run build`
- **Watch Mode**: `npm run dev`

---

## File Hider (`file-hider`)

Hides matching files and folders in the Obsidian File Explorer while keeping them available in note embeds, backlinks, search results, and the quick switcher. `z_assets` is hidden by default. If you rename a hidden file or folder inside Obsidian, the plugin updates its exact path rule automatically.

### Usage

- To show or hide matched items, click the eye icon in the left ribbon or run **File Hider: Toggle hidden files visibility** from the command palette.
- To hide or unhide a specific item, right-click the file or folder in the File Explorer and select **Hide in File Explorer** or **Unhide in File Explorer**.

### Pattern rules

Add or remove patterns in **Settings > File Hider** under **Hidden paths & patterns**:

| Pattern format | Example | Matches |
| --- | --- | --- |
| Exact path | `z_assets`, `Archive/old.md` | Only that vault-relative path |
| Name anywhere | `**/z_assets` | Any file or folder with that name at any depth |
| Extension | `*.png`, `.png` | Any file ending with that extension (case-insensitive) |
| Substring | `*draft*` | Any path containing that text |

### Settings

In **Settings > File Hider**:
- **Hide matching files and folders** turns hiding on or off.
- **Dim hidden items when revealed** lowers hidden item opacity to `0.45` while hiding is turned off.
- **Show ribbon toggle button** adds or removes the eye icon in the left ribbon.

### Development

Run these commands from `file-hider/`:
- `npm run build` builds a production bundle and copies `main.js`, `styles.css`, and `manifest.json` to `/Users/tony.ho/Obsidian/.obsidian/plugins/file-hider`.
- `npm run dev` watches `file-hider/src/` and rebuilds on save.
- `npm test` runs the rule and settings unit tests in `file-hider/test/rules.test.ts`.
- `npm run typecheck` runs `tsc --noEmit`.
