import {
  App,
  Component,
  Keymap,
  MarkdownRenderer,
  Menu,
  TFile,
  normalizePath,
  setIcon,
} from "obsidian";
import {
  BoardContext,
  CARD_EMOJI_OPTIONS,
  CardData,
  StatusColumn,
} from "../types";
import { NoteService } from "../services/NoteService";

const PEEK_WIDTH_STORAGE_KEY = "status-board-peek-width";
const MIN_PEEK_WIDTH_PX = 320;
const MAX_PEEK_WIDTH_RATIO = 0.85;
const EDIT_SAVE_DEBOUNCE_MS = 400;

export interface CardPeekPanelDeps {
  app: App;
  containerEl: HTMLElement;
  noteService: NoteService;
  getBoardContext: () => BoardContext | null;
  onActiveFileChange: (filePath: string | null) => void;
  onBoardChange: () => void;
  getStatusProperty?: () => string;
}

export function splitFrontmatter(raw: string): {
  frontmatter: string;
  body: string;
} {
  const match = raw.match(
    /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/
  );
  if (!match) {
    return { frontmatter: "", body: raw };
  }
  return {
    frontmatter: match[0],
    body: raw.slice(match[0].length),
  };
}

function combineFrontmatterAndBody(frontmatter: string, body: string): string {
  if (!frontmatter) return body;
  if (!body) return frontmatter;
  return frontmatter.endsWith("\n")
    ? `${frontmatter}${body}`
    : `${frontmatter}\n${body}`;
}

export class CardPeekPanel {
  private deps: CardPeekPanelDeps;
  private panelEl: HTMLElement;
  private resizerEl: HTMLElement;
  private prevBtnEl: HTMLButtonElement;
  private nextBtnEl: HTMLButtonElement;
  private modeBtnEl: HTMLButtonElement;
  private scrollEl: HTMLElement;
  private emojiBtnEl: HTMLButtonElement | null = null;
  private titleInputEl: HTMLInputElement | null = null;
  private propsEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private editorEl: HTMLTextAreaElement | null = null;

  private activeFile: TFile | null = null;
  private columnFiles: TFile[] = [];
  private isOpen = false;
  private mode: "preview" | "edit" = "preview";
  private widthPx: number | null = null;
  private renderComponent: Component | null = null;

  private saveTimer: number | null = null;
  private pendingSave: { file: TFile; body: string } | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private openToken = 0;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private activeResizeCleanup: (() => void) | null = null;

  constructor(deps: CardPeekPanelDeps) {
    this.deps = deps;
    this.widthPx = this.loadSavedWidth();

    this.panelEl = deps.containerEl.createDiv({ cls: "board-peek-panel" });
    if (this.widthPx !== null) {
      this.panelEl.style.width = `${this.widthPx}px`;
    }

    this.resizerEl = this.panelEl.createDiv({ cls: "board-peek-resizer" });
    this.attachResizeHandlers();

    const topbar = this.panelEl.createDiv({ cls: "board-peek-topbar" });
    const leftControls = topbar.createDiv({ cls: "board-peek-topbar-left" });
    const rightControls = topbar.createDiv({ cls: "board-peek-topbar-right" });

    const closeBtn = leftControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Close side peek (Esc)",
    });
    setIcon(closeBtn, "chevrons-right");
    closeBtn.addEventListener("click", () => {
      void this.close();
    });

    const fullPageBtn = leftControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Open as full page",
    });
    setIcon(fullPageBtn, "maximize-2");
    fullPageBtn.addEventListener("click", (e) => {
      void this.openAsFullPage(e);
    });

    this.prevBtnEl = leftControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Previous card",
    });
    setIcon(this.prevBtnEl, "chevron-up");
    this.prevBtnEl.addEventListener("click", () => {
      void this.navigateRelative(-1);
    });

    this.nextBtnEl = leftControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Next card",
    });
    setIcon(this.nextBtnEl, "chevron-down");
    this.nextBtnEl.addEventListener("click", () => {
      void this.navigateRelative(1);
    });

    this.modeBtnEl = rightControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Edit note",
    });
    setIcon(this.modeBtnEl, "pencil");
    this.modeBtnEl.addEventListener("click", () => {
      void this.setMode(this.mode === "preview" ? "edit" : "preview");
    });

    const openTabBtn = rightControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Open in new tab",
    });
    setIcon(openTabBtn, "external-link");
    openTabBtn.addEventListener("click", () => {
      void this.openInNewTab();
    });

    this.scrollEl = this.panelEl.createDiv({ cls: "board-peek-scroll" });

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.isOpen || e.key !== "Escape") return;
      if (document.activeElement === this.titleInputEl) {
        this.titleInputEl?.blur();
        e.preventDefault();
        return;
      }
      if (this.mode === "edit") {
        e.preventDefault();
        void this.setMode("preview");
        return;
      }
      e.preventDefault();
      void this.close();
    };
    window.addEventListener("keydown", this.onKeyDownBound);
  }

  public getActiveFilePath(): string | null {
    return this.isOpen && this.activeFile ? this.activeFile.path : null;
  }

  public async open(file: TFile, columnFiles: TFile[]): Promise<void> {
    const token = ++this.openToken;
    await this.flushPendingSave();
    if (token !== this.openToken) return;

    const wasOpen = this.isOpen;
    this.activeFile = file;
    this.columnFiles = columnFiles;
    this.isOpen = true;
    this.mode = "preview";

    this.updateModeButton();
    this.updateNavButtons();
    this.deps.onActiveFileChange(file.path);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        if (this.isOpen) {
          this.panelEl.classList.add("is-open");
        }
      });
    }

    await this.renderActiveFile(token);
  }

  public async close(): Promise<void> {
    const token = ++this.openToken;
    await this.flushPendingSave();
    if (token !== this.openToken) return;

    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.activeFile = null;
    this.columnFiles = [];
    this.mode = "preview";
    this.panelEl.classList.remove("is-open");
    this.unloadRenderComponent();
    this.editorEl = null;

    if (wasOpen) {
      this.deps.onActiveFileChange(null);
    }
  }

  public refreshIfOpen(cards: CardData[]): void {
    if (!this.isOpen || !this.activeFile) return;

    const existing = this.deps.app.vault.getAbstractFileByPath(
      this.activeFile.path
    );
    if (!(existing instanceof TFile)) {
      void this.close();
      return;
    }

    const activeCard = cards.find(
      (card) =>
        card.file === this.activeFile || card.path === this.activeFile?.path
    );
    if (activeCard) {
      this.columnFiles = cards
        .filter((card) => card.status === activeCard.status)
        .map((card) => card.file);
    }

    this.updateNavButtons();

    if (this.titleInputEl && document.activeElement !== this.titleInputEl) {
      this.titleInputEl.value = this.activeFile.basename;
    }
    if (this.emojiBtnEl) {
      this.renderEmojiButtonContent(this.emojiBtnEl, this.activeFile);
    }
    if (this.propsEl) {
      this.renderProperties(this.propsEl, this.activeFile);
    }
  }

  public destroy(): void {
    this.openToken++;
    void this.flushPendingSave();
    this.unloadRenderComponent();
    window.removeEventListener("keydown", this.onKeyDownBound);
    if (this.activeResizeCleanup) {
      this.activeResizeCleanup();
      this.activeResizeCleanup = null;
    }
    this.panelEl.remove();
  }

  private async setMode(nextMode: "preview" | "edit"): Promise<void> {
    if (!this.isOpen || !this.activeFile || this.mode === nextMode) return;
    const token = ++this.openToken;
    await this.flushPendingSave();
    if (token !== this.openToken || !this.isOpen || !this.activeFile) return;

    this.mode = nextMode;
    this.updateModeButton();

    if (this.bodyEl) {
      await this.renderBody(this.bodyEl, this.activeFile, token);
    }
  }

  private async renderActiveFile(token: number): Promise<void> {
    const file = this.activeFile;
    if (!file) return;

    this.unloadRenderComponent();
    this.scrollEl.empty();
    this.editorEl = null;

    const titleRow = this.scrollEl.createDiv({ cls: "board-peek-title-row" });

    const emojiBtn = titleRow.createEl("button", {
      cls: "board-peek-emoji-btn",
      title: "Change card icon",
    });
    this.emojiBtnEl = emojiBtn;
    this.renderEmojiButtonContent(emojiBtn, file);
    emojiBtn.addEventListener("click", (e) => {
      this.openEmojiMenu(e, file, emojiBtn);
    });

    const titleInput = titleRow.createEl("input", {
      type: "text",
      cls: "board-peek-title-input",
      value: file.basename,
    });
    this.titleInputEl = titleInput;

    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        titleInput.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        titleInput.value = file.basename;
        titleInput.blur();
      }
    });

    titleInput.addEventListener("blur", () => {
      void this.commitTitleRename(file, titleInput);
    });

    const propsEl = this.scrollEl.createDiv({ cls: "board-peek-props" });
    this.propsEl = propsEl;
    this.renderProperties(propsEl, file);

    const bodyEl = this.scrollEl.createDiv({ cls: "board-peek-body" });
    this.bodyEl = bodyEl;
    await this.renderBody(bodyEl, file, token);
  }

  private renderEmojiButtonContent(
    btn: HTMLButtonElement,
    file: TFile
  ): void {
    btn.empty();
    const emoji = this.deps.noteService.getCardEmoji(file);
    if (emoji) {
      btn.classList.remove("is-empty");
      btn.setText(emoji);
    } else {
      btn.classList.add("is-empty");
      setIcon(btn, "plus");
    }
  }

  private openEmojiMenu(
    e: MouseEvent,
    file: TFile,
    emojiBtn: HTMLButtonElement
  ): void {
    const menu = new Menu();
    const current = this.deps.noteService.getCardEmoji(file);

    for (const option of CARD_EMOJI_OPTIONS) {
      menu.addItem((item) => {
        item
          .setTitle(`${option.emoji} ${option.label}`)
          .setChecked(current === option.emoji)
          .onClick(async () => {
            await this.flushPendingSave();
            await this.deps.noteService.setCardEmoji(file, option.emoji);
            if (this.activeFile === file) {
              this.renderEmojiButtonContent(emojiBtn, file);
            }
            this.deps.onBoardChange();
          });
      });
    }

    if (current) {
      menu.addSeparator();
      menu.addItem((item) => {
        item
          .setTitle("Remove icon")
          .setIcon("x")
          .onClick(async () => {
            await this.flushPendingSave();
            await this.deps.noteService.setCardEmoji(file, null);
            if (this.activeFile === file) {
              this.renderEmojiButtonContent(emojiBtn, file);
            }
            this.deps.onBoardChange();
          });
      });
    }

    menu.showAtMouseEvent(e);
  }

  private async commitTitleRename(
    file: TFile,
    titleInput: HTMLInputElement
  ): Promise<void> {
    const trimmed = titleInput.value.trim();
    if (!trimmed) {
      titleInput.value = file.basename;
      return;
    }

    const sanitized = this.deps.noteService.sanitizeName(
      trimmed,
      file.basename
    );
    if (sanitized === file.basename) {
      titleInput.value = file.basename;
      return;
    }

    await this.flushPendingSave();
    const rawParent = file.parent?.path ?? "";
    const parentPath = rawParent === "/" ? "" : rawParent;
    const nextPath = this.deps.noteService.getUniqueFilePath(
      parentPath,
      sanitized,
      file.extension
    );
    await this.deps.app.fileManager.renameFile(file, nextPath);

    if (this.activeFile === file) {
      titleInput.value = file.basename;
      this.deps.onActiveFileChange(file.path);
    }
    this.deps.onBoardChange();
  }

  private renderProperties(propsEl: HTMLElement, file: TFile): void {
    propsEl.empty();

    const ctx = this.deps.getBoardContext();
    if (ctx && ctx.columns.length > 0) {
      const currentCol = this.resolveCurrentColumn(file, ctx);

      const statusRow = propsEl.createDiv({ cls: "board-peek-prop-row" });
      statusRow.createDiv({ cls: "board-peek-prop-key", text: "Status" });

      const statusVal = statusRow.createDiv({ cls: "board-peek-prop-value" });
      const statusControl = statusVal.createDiv({
        cls: "board-peek-status-control",
      });

      const dot = statusControl.createSpan({ cls: "board-peek-status-dot" });
      if (currentCol?.color) {
        dot.style.backgroundColor = currentCol.color;
      }

      const select = statusControl.createEl("select", {
        cls: "board-peek-status-select",
      });
      for (const col of ctx.columns) {
        const option = select.createEl("option", {
          value: col.id,
          text: col.title,
        });
        if (currentCol && col.id === currentCol.id) {
          option.selected = true;
        }
      }

      select.addEventListener("change", () => {
        const targetCol = ctx.columns.find((col) => col.id === select.value);
        if (!targetCol) return;
        void this.changeCardStatus(file, ctx, targetCol, dot);
      });
    }

    const cache = this.deps.app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter as Record<string, unknown> | undefined;
    if (!fm) return;

    const statusProp = (
      this.deps.getStatusProperty?.() ?? "status"
    ).toLowerCase();
    const excluded = new Set(["status", statusProp, "emoji", "position"]);

    for (const [key, value] of Object.entries(fm)) {
      if (excluded.has(key.toLowerCase())) continue;
      if (this.isEmptyPropValue(value)) continue;

      const row = propsEl.createDiv({ cls: "board-peek-prop-row" });
      row.createDiv({ cls: "board-peek-prop-key", text: key });
      const valEl = row.createDiv({ cls: "board-peek-prop-value" });

      if (key.toLowerCase() === "tags" || key.toLowerCase() === "tag") {
        const tags = this.normalizeTags(value);
        const tagsWrap = valEl.createDiv({ cls: "board-peek-prop-tags" });
        for (const tag of tags) {
          tagsWrap.createSpan({ cls: "board-peek-prop-tag", text: `#${tag}` });
        }
      } else if (typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim())) {
        const url = value.trim();
        const link = valEl.createEl("a", {
          cls: "board-peek-prop-link",
          text: url,
          href: url,
        });
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      } else if (Array.isArray(value)) {
        valEl.setText(value.map((item) => String(item)).join(", "));
      } else {
        valEl.setText(String(value));
      }
    }
  }

  private resolveCurrentColumn(
    file: TFile,
    ctx: BoardContext
  ): StatusColumn | undefined {
    const parentPath = normalizePath(file.parent?.path ?? "");
    const byFolder = ctx.columns.find(
      (col) =>
        normalizePath(
          this.deps.noteService.resolveColumnFolder(ctx.boardFolderPath, col)
        ) === parentPath
    );
    if (byFolder) return byFolder;

    const cache = this.deps.app.metadataCache.getFileCache(file);
    const statusProp = this.deps.getStatusProperty?.() ?? "status";
    const rawStatus = cache?.frontmatter?.[statusProp] ?? cache?.frontmatter?.status;
    if (typeof rawStatus === "string") {
      return ctx.columns.find(
        (col) => col.title.toLowerCase() === rawStatus.trim().toLowerCase()
      );
    }
    return undefined;
  }

  private async changeCardStatus(
    file: TFile,
    ctx: BoardContext,
    targetCol: StatusColumn,
    dotEl: HTMLElement
  ): Promise<void> {
    await this.flushPendingSave();
    await this.deps.noteService.moveCardToColumn(
      file,
      ctx.boardFolderPath,
      targetCol
    );
    if (targetCol.color) {
      dotEl.style.backgroundColor = targetCol.color;
    }
    if (this.activeFile === file) {
      this.deps.onActiveFileChange(file.path);
    }
    this.deps.onBoardChange();
  }

  private async renderBody(
    bodyEl: HTMLElement,
    file: TFile,
    token: number
  ): Promise<void> {
    const raw = await this.deps.app.vault.read(file);
    if (token !== this.openToken || !this.isOpen || this.activeFile !== file) {
      return;
    }

    const { body } = splitFrontmatter(raw);
    this.unloadRenderComponent();
    bodyEl.empty();
    this.editorEl = null;

    if (this.mode === "edit") {
      const textarea = bodyEl.createEl("textarea", {
        cls: "board-peek-editor",
      });
      textarea.value = body;
      this.editorEl = textarea;

      const autoResize = () => {
        textarea.style.height = "auto";
        textarea.style.height = `${Math.max(260, textarea.scrollHeight)}px`;
      };
      requestAnimationFrame(() => {
        if (this.editorEl === textarea) {
          autoResize();
          textarea.focus();
        }
      });

      textarea.addEventListener("input", () => {
        autoResize();
        this.scheduleSave(file, textarea.value);
      });

      textarea.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          void this.setMode("preview");
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          void this.setMode("preview");
        }
      });
      return;
    }

    const previewEl = bodyEl.createDiv({
      cls: "board-peek-preview markdown-rendered",
    });

    previewEl.addEventListener("dblclick", () => {
      void this.setMode("edit");
    });

    previewEl.addEventListener("click", (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      const link = target.closest("a.internal-link");
      if (!(link instanceof HTMLElement)) return;
      const href = link.getAttribute("data-href") ?? link.getAttribute("href");
      if (!href) return;
      e.preventDefault();
      void this.deps.app.workspace.openLinkText(
        href,
        file.path,
        Keymap.isModEvent(e)
      );
    });

    if (body.trim().length === 0) {
      previewEl.createDiv({
        cls: "board-peek-placeholder",
        text: "Empty note — click Edit or double-click to write...",
      });
      return;
    }

    const comp = new Component();
    comp.load();
    this.renderComponent = comp;

    await MarkdownRenderer.render(
      this.deps.app,
      body,
      previewEl,
      file.path,
      comp
    );

    if (token !== this.openToken || this.activeFile !== file) {
      comp.unload();
      if (this.renderComponent === comp) {
        this.renderComponent = null;
      }
    }
  }

  private scheduleSave(file: TFile, body: string): void {
    this.pendingSave = { file, body };
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flushPendingSave();
    }, EDIT_SAVE_DEBOUNCE_MS);
  }

  private flushPendingSave(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    const pending = this.pendingSave;
    this.pendingSave = null;
    if (!pending) {
      return this.saveChain;
    }

    // Serialize disk writes and re-read latest frontmatter so concurrent status/emoji edits are never clobbered.
    this.saveChain = this.saveChain
      .catch(() => undefined)
      .then(async () => {
        const exists = this.deps.app.vault.getAbstractFileByPath(
          pending.file.path
        );
        if (!(exists instanceof TFile)) return;
        const latestRaw = await this.deps.app.vault.read(pending.file);
        const { frontmatter } = splitFrontmatter(latestRaw);
        const nextContent = combineFrontmatterAndBody(
          frontmatter,
          pending.body
        );
        if (nextContent !== latestRaw) {
          await this.deps.app.vault.modify(pending.file, nextContent);
        }
      });

    return this.saveChain;
  }

  private async navigateRelative(delta: -1 | 1): Promise<void> {
    if (!this.activeFile || this.columnFiles.length === 0) return;
    const idx = this.findActiveColumnIndex();
    if (idx < 0) return;
    const nextFile = this.columnFiles[idx + delta];
    if (!nextFile) return;
    await this.open(nextFile, this.columnFiles);
  }

  private findActiveColumnIndex(): number {
    if (!this.activeFile) return -1;
    return this.columnFiles.findIndex(
      (f) => f === this.activeFile || f.path === this.activeFile?.path
    );
  }

  private updateNavButtons(): void {
    const idx = this.findActiveColumnIndex();
    this.prevBtnEl.disabled = idx <= 0;
    this.nextBtnEl.disabled = idx < 0 || idx >= this.columnFiles.length - 1;
  }

  private updateModeButton(): void {
    this.modeBtnEl.empty();
    if (this.mode === "edit") {
      setIcon(this.modeBtnEl, "eye");
      this.modeBtnEl.title = "Preview note";
      this.modeBtnEl.classList.add("is-active");
    } else {
      setIcon(this.modeBtnEl, "pencil");
      this.modeBtnEl.title = "Edit note";
      this.modeBtnEl.classList.remove("is-active");
    }
  }

  private async openAsFullPage(e: MouseEvent): Promise<void> {
    const file = this.activeFile;
    if (!file) return;
    const isMod = Keymap.isModEvent(e);
    await this.close();
    const leaf = this.deps.app.workspace.getLeaf(isMod ? "tab" : false);
    await leaf.openFile(file);
  }

  private async openInNewTab(): Promise<void> {
    const file = this.activeFile;
    if (!file) return;
    await this.flushPendingSave();
    const leaf = this.deps.app.workspace.getLeaf("tab");
    await leaf.openFile(file);
  }

  private unloadRenderComponent(): void {
    if (this.renderComponent) {
      this.renderComponent.unload();
      this.renderComponent = null;
    }
  }

  private attachResizeHandlers(): void {
    this.resizerEl.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      this.panelEl.classList.add("is-resizing");

      const onPointerMove = (ev: PointerEvent) => {
        const containerRect = this.deps.containerEl.getBoundingClientRect();
        const maxWidth = Math.max(
          MIN_PEEK_WIDTH_PX,
          Math.floor(containerRect.width * MAX_PEEK_WIDTH_RATIO)
        );
        const rawWidth = containerRect.right - ev.clientX;
        const clamped = Math.min(
          maxWidth,
          Math.max(MIN_PEEK_WIDTH_PX, Math.round(rawWidth))
        );
        this.widthPx = clamped;
        this.panelEl.style.width = `${clamped}px`;
      };

      const finishResize = () => {
        this.panelEl.classList.remove("is-resizing");
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finishResize);
        window.removeEventListener("pointercancel", finishResize);
        this.activeResizeCleanup = null;
        if (this.widthPx !== null) {
          this.saveWidth(this.widthPx);
        }
      };

      this.activeResizeCleanup = finishResize;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finishResize);
      window.addEventListener("pointercancel", finishResize);
    });
  }

  private loadSavedWidth(): number | null {
    try {
      const raw = window.localStorage.getItem(PEEK_WIDTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed >= MIN_PEEK_WIDTH_PX) {
        return parsed;
      }
    } catch {
      // Ignore storage access errors in restricted environments
    }
    return null;
  }

  private saveWidth(widthPx: number): void {
    try {
      window.localStorage.setItem(PEEK_WIDTH_STORAGE_KEY, String(widthPx));
    } catch {
      // Ignore storage access errors in restricted environments
    }
  }

  private isEmptyPropValue(value: unknown): boolean {
    if (value === null || value === undefined) return true;
    if (typeof value === "string") return value.trim().length === 0;
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  private normalizeTags(value: unknown): string[] {
    const out: string[] = [];
    if (Array.isArray(value)) {
      for (const item of value) {
        const cleaned = String(item).trim().replace(/^#/, "");
        if (cleaned) out.push(cleaned);
      }
    } else if (typeof value === "string") {
      for (const part of value.split(/[\s,]+/)) {
        const cleaned = part.trim().replace(/^#/, "");
        if (cleaned) out.push(cleaned);
      }
    }
    return out;
  }
}
