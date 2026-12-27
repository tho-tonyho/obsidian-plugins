import {
  App,
  Component,
  Keymap,
  MarkdownRenderer,
  Platform,
  TFile,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";

const PEEK_WIDTH_STORAGE_KEY = "status-board-peek-width";
const MIN_PEEK_WIDTH_PX = 320;
const MAX_PEEK_WIDTH_RATIO = 0.85;

type EmbeddedWorkspaceLeaf = WorkspaceLeaf & { containerEl?: HTMLElement };

export interface CardPeekPanelDeps {
  app: App;
  containerEl: HTMLElement;
  onActiveFileChange: (filePath: string | null) => void;
  onLeafOpened?: (leaf: WorkspaceLeaf) => void;
}

export class CardPeekPanel {
  private deps: CardPeekPanelDeps;
  private panelEl: HTMLElement;
  private resizerEl: HTMLElement;
  private leafHostEl: HTMLElement;

  private leaf: EmbeddedWorkspaceLeaf | null = null;
  private fallbackComponent: Component | null = null;
  private activeFile: TFile | null = null;
  private isOpen = false;
  private widthPx: number | null = null;
  private openToken = 0;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;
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
      this.close();
    });

    const fullPageBtn = leftControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Open as full page",
    });
    setIcon(fullPageBtn, "maximize-2");
    fullPageBtn.addEventListener("click", (e) => {
      void this.openAsFullPage(e);
    });

    const openTabBtn = rightControls.createEl("button", {
      cls: "board-peek-icon-btn",
      title: "Open in new tab",
    });
    setIcon(openTabBtn, "external-link");
    openTabBtn.addEventListener("click", () => {
      void this.openInNewTab();
    });

    this.leafHostEl = this.panelEl.createDiv({ cls: "board-peek-leaf-host" });

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.isOpen || e.key !== "Escape") return;
      if (
        document.querySelector(
          ".modal-container, .menu, .suggestion-container, .board-column-menu"
        )
      ) {
        return;
      }
      e.preventDefault();
      this.close();
    };
    window.addEventListener("keydown", this.onKeyDownBound);

    this.onPointerDownBound = (e: PointerEvent) => {
      if (!this.isOpen) return;
      if (e.button !== 0 || (Platform.isMacOS && e.ctrlKey)) return;
      if (this.panelEl.classList.contains("is-resizing")) return;

      const path = e.composedPath();
      if (path.includes(this.panelEl)) return;

      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          ".modal-container, .menu, .suggestion-container, .popover, .prompt, .board-column-menu, .notice-container, .tooltip"
        )
      ) {
        return;
      }
      if (target.closest(".board-card")) {
        return;
      }

      this.close();
    };
    this.deps.containerEl.addEventListener(
      "pointerdown",
      this.onPointerDownBound,
      true
    );
  }

  public getActiveFilePath(): string | null {
    return this.isOpen && this.activeFile ? this.activeFile.path : null;
  }

  public async open(file: TFile): Promise<void> {
    const token = ++this.openToken;
    const wasOpen = this.isOpen;
    this.activeFile = file;
    this.isOpen = true;
    this.deps.onActiveFileChange(file.path);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        if (this.isOpen) {
          this.panelEl.classList.add("is-open");
        }
      });
    }

    try {
      const leaf = this.ensureLeaf();
      // Pass active: false so Obsidian does not steal workspace active-leaf state from the board.
      await leaf.openFile(file, {
        active: false,
        state: { mode: "source", source: false },
      });
      if (token !== this.openToken || !this.isOpen || this.activeFile !== file) {
        return;
      }
      this.deps.onLeafOpened?.(leaf);
    } catch {
      if (token !== this.openToken || !this.isOpen || this.activeFile !== file) {
        return;
      }
      await this.renderFallback(file, token);
    }
  }

  public close(): void {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && this.panelEl.contains(activeEl)) {
      activeEl.blur();
    }

    this.openToken++;
    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.activeFile = null;
    this.panelEl.classList.remove("is-open");
    this.detachLeaf();

    if (wasOpen) {
      this.deps.onActiveFileChange(null);
    }
  }

  public refreshIfOpen(): void {
    if (!this.isOpen || !this.activeFile) return;

    const existing = this.deps.app.vault.getAbstractFileByPath(
      this.activeFile.path
    );
    if (!(existing instanceof TFile)) {
      this.close();
      return;
    }

    if (this.leaf) {
      this.deps.onLeafOpened?.(this.leaf);
    }
  }

  public destroy(): void {
    this.openToken++;
    this.isOpen = false;
    this.activeFile = null;
    this.detachLeaf();
    window.removeEventListener("keydown", this.onKeyDownBound);
    this.deps.containerEl.removeEventListener(
      "pointerdown",
      this.onPointerDownBound,
      true
    );
    if (this.activeResizeCleanup) {
      this.activeResizeCleanup();
      this.activeResizeCleanup = null;
    }
    this.panelEl.remove();
  }

  private ensureLeaf(): EmbeddedWorkspaceLeaf {
    if (this.leaf) return this.leaf;

    this.unloadFallbackComponent();
    this.leafHostEl.empty();

    const LeafCtor = WorkspaceLeaf as unknown as new (
      app: App
    ) => EmbeddedWorkspaceLeaf;
    const leaf = new LeafCtor(this.deps.app);
    if (!leaf.containerEl) {
      throw new Error("Embedded WorkspaceLeaf has no containerEl");
    }
    this.leafHostEl.appendChild(leaf.containerEl);
    this.leaf = leaf;
    return leaf;
  }

  private detachLeaf(): void {
    const leaf = this.leaf;
    this.leaf = null;
    if (leaf) {
      try {
        leaf.detach();
      } catch {
        // Detached leaves have no parent split in some Obsidian builds.
      }
      leaf.containerEl?.remove();
    }
    this.unloadFallbackComponent();
    this.leafHostEl.empty();
  }

  private async renderFallback(file: TFile, token: number): Promise<void> {
    this.detachLeaf();
    const raw = await this.deps.app.vault.read(file);
    if (token !== this.openToken || !this.isOpen || this.activeFile !== file) {
      return;
    }

    const fallbackEl = this.leafHostEl.createDiv({
      cls: "board-peek-fallback markdown-rendered",
    });
    const comp = new Component();
    comp.load();
    this.fallbackComponent = comp;

    await MarkdownRenderer.render(
      this.deps.app,
      raw,
      fallbackEl,
      file.path,
      comp
    );

    if (token !== this.openToken || this.activeFile !== file) {
      comp.unload();
      if (this.fallbackComponent === comp) {
        this.fallbackComponent = null;
      }
    }
  }

  private unloadFallbackComponent(): void {
    if (this.fallbackComponent) {
      this.fallbackComponent.unload();
      this.fallbackComponent = null;
    }
  }

  private async openAsFullPage(e: MouseEvent): Promise<void> {
    const file = this.activeFile;
    if (!file) return;
    const isMod = Keymap.isModEvent(e);
    this.close();
    const leaf = this.deps.app.workspace.getLeaf(isMod ? "tab" : false);
    await leaf.openFile(file);
  }

  private async openInNewTab(): Promise<void> {
    const file = this.activeFile;
    if (!file) return;
    const leaf = this.deps.app.workspace.getLeaf("tab");
    await leaf.openFile(file);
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
}
