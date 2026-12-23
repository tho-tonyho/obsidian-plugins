import { Menu, Notice, Plugin, TAbstractFile, setIcon } from "obsidian";
import { compileHiddenCss } from "./rules";
import { FileHiderSettingTab } from "./settings";
import {
  DEFAULT_SETTINGS,
  FileHiderSettings,
  normalizePattern,
  parseSettings,
} from "./types";

const STYLE_ELEMENT_ID = "custom-file-hider-styles";
const BODY_ACTIVE_CLASS = "file-hider-active";
const BODY_REVEALED_CLASS = "file-hider-revealed";

export default class FileHiderPlugin extends Plugin {
  settings: FileHiderSettings = {
    ...DEFAULT_SETTINGS,
    hiddenPatterns: [...DEFAULT_SETTINGS.hiddenPatterns],
  };

  private styleEl: HTMLStyleElement | null = null;
  private ribbonEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.addSettingTab(new FileHiderSettingTab(this.app, this));

    this.addCommand({
      id: "toggle-hidden-files",
      name: "Toggle hidden files visibility",
      callback: async () => {
        await this.toggleHiding();
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
        this.addContextMenuItem(menu, file);
      }),
    );

    this.registerEvent(
      this.app.vault.on(
        "rename",
        async (file: TAbstractFile, oldPath: string) => {
          await this.handleRename(oldPath, file.path);
        },
      ),
    );

    this.applyState();
  }

  onunload(): void {
    this.styleEl?.remove();
    this.styleEl = null;
    this.ribbonEl?.remove();
    this.ribbonEl = null;
    document.body.classList.remove(BODY_ACTIVE_CLASS, BODY_REVEALED_CLASS);
  }

  async loadSettings(): Promise<void> {
    const raw: unknown = await this.loadData();
    this.settings = parseSettings(raw);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyState();
  }

  private async toggleHiding(): Promise<void> {
    this.settings.hidingEnabled = !this.settings.hidingEnabled;
    await this.saveSettings();
    new Notice(
      this.settings.hidingEnabled
        ? "File Hider: hidden files are now hidden"
        : "File Hider: hidden files are now visible",
    );
  }

  private addContextMenuItem(menu: Menu, file: TAbstractFile): void {
    const normalizedPath = normalizePattern(file.path);
    const isExactHidden = this.settings.hiddenPatterns.includes(normalizedPath);

    menu.addItem((item) => {
      item
        .setTitle(
          isExactHidden ? "Unhide in File Explorer" : "Hide in File Explorer",
        )
        .setIcon(isExactHidden ? "eye" : "eye-off")
        .onClick(async () => {
          if (isExactHidden) {
            this.settings.hiddenPatterns = this.settings.hiddenPatterns.filter(
              (pattern) => pattern !== normalizedPath,
            );
            new Notice(`Unhid ${normalizedPath}`);
          } else {
            this.settings.hiddenPatterns.push(normalizedPath);
            new Notice(`Hid ${normalizedPath}`);
          }
          await this.saveSettings();
        });
    });
  }

  private async handleRename(oldPath: string, newPath: string): Promise<void> {
    const normalizedOld = normalizePattern(oldPath);
    const normalizedNew = normalizePattern(newPath);
    if (!this.settings.hiddenPatterns.includes(normalizedOld)) return;

    this.settings.hiddenPatterns = Array.from(
      new Set(
        this.settings.hiddenPatterns.map((pattern) =>
          pattern === normalizedOld ? normalizedNew : pattern,
        ),
      ),
    );
    await this.saveSettings();
  }

  private applyState(): void {
    this.syncStyleElement();
    this.syncBodyClasses();
    this.syncRibbonIcon();
  }

  private syncStyleElement(): void {
    if (!this.styleEl) {
      const existing = document.getElementById(STYLE_ELEMENT_ID);
      if (existing instanceof HTMLStyleElement) {
        this.styleEl = existing;
      } else {
        this.styleEl = document.createElement("style");
        this.styleEl.id = STYLE_ELEMENT_ID;
        document.head.appendChild(this.styleEl);
      }
    }
    this.styleEl.textContent = compileHiddenCss(this.settings.hiddenPatterns);
  }

  private syncBodyClasses(): void {
    document.body.classList.toggle(
      BODY_ACTIVE_CLASS,
      this.settings.hidingEnabled,
    );
    document.body.classList.toggle(
      BODY_REVEALED_CLASS,
      !this.settings.hidingEnabled && this.settings.dimWhenRevealed,
    );
  }

  private syncRibbonIcon(): void {
    if (!this.settings.showRibbonIcon) {
      this.ribbonEl?.remove();
      this.ribbonEl = null;
      return;
    }

    if (!this.ribbonEl) {
      this.ribbonEl = this.addRibbonIcon(
        "eye-off",
        "Toggle hidden files visibility",
        () => {
          void this.toggleHiding();
        },
      );
    }

    const iconName = this.settings.hidingEnabled ? "eye-off" : "eye";
    const tooltip = this.settings.hidingEnabled
      ? "File Hider: show hidden files"
      : "File Hider: hide hidden files";

    setIcon(this.ribbonEl, iconName);
    this.ribbonEl.setAttribute("aria-label", tooltip);
  }
}
