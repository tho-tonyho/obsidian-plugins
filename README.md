# Obsidian Status Board (Kanban Plugin)

A visual Kanban / Status Board plugin for [Obsidian](https://obsidian.md). Organizes notes into columns based on their frontmatter property (e.g. `status: Todo`, `status: In Progress`, `status: Done`), with fluid drag-and-drop card movement and reordering.

## 🔄 Updating & Reloading in Obsidian

1. **Build & sync to vault**:
   - Run `npm run build` for a one-off build, or `npm run dev` to auto-rebuild on save.
   - `esbuild.config.mjs` automatically copies `main.js`, `styles.css`, and `manifest.json` into `/Users/tony.ho/Obsidian/.obsidian/plugins/status-board` (override with `OBSIDIAN_PLUGIN_DIR` if your vault moves).
2. **Reload Obsidian**:
   - Press `Cmd + P` in Obsidian, run **`Reload app without saving`**, and hit Enter (~1 second).
   - *Tip:* Bind **`Reload app without saving`** to a hotkey (e.g. `Cmd + Shift + R`) in **Settings → Hotkeys** for a one-keypress reload.

---

## ✨ Features

- 🔄 **Drag & Drop Status Updating**: Dragging a card to another column updates its YAML frontmatter `status` property automatically in real-time.
- ↕️ **Intra-Column Card Reordering**: Drag cards up or down within a column to reorder them, with live visual insertion indicator lines.
- 📌 **Order Persistence**: Automatically calculates and saves position indices to note frontmatter (`order: 10`, `order: 20`, etc.).
- ⚡ **Reactive Vault Sync**: Changes made to notes anywhere in Obsidian instantly update the board.
- 🔍 **Real-Time Search & Filtering**: Search cards instantly across titles, tags, and summary previews.
- ➕ **Quick Card Creation**: Click `+` on any column header to quickly create a note with that column's status preset.
- 📝 **Embedded Codeblocks**: Embed live boards directly inside any markdown note using ````status-board``` code blocks.
- 🎨 **Obsidian Theme Integrated**: Seamlessly adopts Obsidian's native Light and Dark theme palettes.

---

## 🚀 How to Use

### 1. Open the Board
- **Ribbon Icon**: Click the layout icon in the left ribbon.
- **Command Palette**: Press `Ctrl/Cmd + P` and search for `Status Board: Open Status Board`.

### 2. Move & Reorder Cards
- **Change Status**: Drag a card into any other column. The note's `status` frontmatter property will update atomically.
- **Reorder**: Drag a card above or below another card in the same column (or another column). A blue insertion line shows where the card will land.

### 3. Embed in Notes
Add a `status-board` codeblock into any note:
````markdown
```status-board
folder: Projects
tag: task
```
````

---

## ⚙️ Configuration

In Obsidian Settings > **Status Board**:
- **Status Property Name**: Change the frontmatter field from `status` to `stage`, `state`, etc.
- **Order Property Name**: Custom field name for ordering (default: `order`).
- **Columns / Statuses**: Add, remove, rename, and assign custom color indicators to columns.
- **Scope Filters**: Default folder and tag filters.
- **Card Display**: Toggle tags, summary snippets, and last-updated timestamps.

---

## 🗂️ Note sorter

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

## 🛠️ Development

- **Build**: `npm run build`
- **Watch Mode**: `npm run dev`
