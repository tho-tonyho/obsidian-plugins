import { App, MarkdownView, TFile, WorkspaceLeaf } from "obsidian";
import { CARD_EMOJI_OPTIONS } from "../types";
import { NoteService } from "../services/NoteService";

const BAR_CLASS = "board-note-emoji-bar";

export class NoteEmojiManager {
  private app: App;
  private noteService: NoteService;
  private onEmojiChanged: () => void;

  constructor(
    app: App,
    noteService: NoteService,
    onEmojiChanged: () => void
  ) {
    this.app = app;
    this.noteService = noteService;
    this.onEmojiChanged = onEmojiChanged;
  }

  public refreshAll(): void {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      void this.refreshLeaf(leaf);
    }
  }

  public refreshForFile(file: TFile): void {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) {
        void this.refreshLeaf(leaf);
      }
    }
  }

  public async refreshLeaf(leaf: WorkspaceLeaf | null): Promise<void> {
    if (!leaf || !(leaf.view instanceof MarkdownView)) return;
    const view = leaf.view;
    const file = view.file;

    if (!file) {
      this.removeBars(view.contentEl);
      return;
    }

    const isCard = await this.noteService.isBoardCard(file);
    if (view.file?.path !== file.path) return;

    if (!isCard) {
      this.removeBars(view.contentEl);
      return;
    }

    const currentEmoji = this.noteService.getCardEmoji(file);
    this.renderBars(view, file, currentEmoji);
  }

  public cleanup(): void {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      if (leaf.view instanceof MarkdownView) {
        this.removeBars(leaf.view.contentEl);
      }
    }
  }

  private removeBars(container: HTMLElement): void {
    const existing = container.querySelectorAll(`.${BAR_CLASS}`);
    existing.forEach((el) => el.remove());
  }

  private renderBars(
    view: MarkdownView,
    file: TFile,
    currentEmoji: string | undefined,
    retried = false
  ): void {
    const sizers = [
      view.contentEl.querySelector<HTMLElement>(".cm-sizer"),
      view.contentEl.querySelector<HTMLElement>(".markdown-preview-sizer"),
    ].filter((el): el is HTMLElement => el !== null);

    if (sizers.length === 0) {
      if (!retried) {
        window.requestAnimationFrame(() => {
          if (view.file?.path === file.path) {
            this.renderBars(view, file, this.noteService.getCardEmoji(file), true);
          }
        });
      }
      return;
    }

    const emojiKey = currentEmoji ?? "";
    const alreadyUpToDate = sizers.every((sizer) => {
      const existing = sizer.querySelector<HTMLElement>(`.${BAR_CLASS}`);
      return (
        existing !== null &&
        existing.dataset.filePath === file.path &&
        existing.dataset.emoji === emojiKey
      );
    });
    if (alreadyUpToDate) return;

    this.removeBars(view.contentEl);

    for (const sizer of sizers) {
      const bar = this.createBarElement(view, file, currentEmoji);
      this.mountBar(sizer, bar);
    }
  }

  private mountBar(sizer: HTMLElement, bar: HTMLElement): void {
    const inlineTitle = sizer.querySelector<HTMLElement>(".inline-title");
    if (inlineTitle && inlineTitle.parentElement) {
      inlineTitle.parentElement.insertBefore(bar, inlineTitle);
      return;
    }

    const modHeader = sizer.querySelector<HTMLElement>(".mod-header");
    if (modHeader) {
      modHeader.prepend(bar);
      return;
    }

    sizer.prepend(bar);
  }

  private createBarElement(
    view: MarkdownView,
    file: TFile,
    currentEmoji: string | undefined
  ): HTMLElement {
    const bar = document.createElement("div");
    bar.className = BAR_CLASS;
    bar.dataset.filePath = file.path;
    bar.dataset.emoji = currentEmoji ?? "";

    const label = document.createElement("span");
    label.className = "board-note-emoji-label";
    label.textContent = "Card emoji";
    bar.appendChild(label);

    const optionsGroup = document.createElement("div");
    optionsGroup.className = "board-note-emoji-options";
    bar.appendChild(optionsGroup);

    for (const option of CARD_EMOJI_OPTIONS) {
      const isSelected = currentEmoji === option.emoji;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = isSelected
        ? "board-note-emoji-btn is-active"
        : "board-note-emoji-btn";
      btn.textContent = option.emoji;
      btn.title = isSelected
        ? `Remove ${option.label.toLowerCase()}`
        : `Set ${option.label.toLowerCase()}`;
      btn.setAttribute("aria-label", option.label);
      btn.setAttribute("aria-pressed", String(isSelected));

      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
      });

      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nextEmoji = isSelected ? null : option.emoji;
        await this.noteService.setCardEmoji(file, nextEmoji);
        if (view.file?.path === file.path) {
          this.renderBars(view, file, nextEmoji ?? undefined);
        }
        this.onEmojiChanged();
      });

      optionsGroup.appendChild(btn);
    }

    if (currentEmoji) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "board-note-emoji-clear";
      clearBtn.textContent = "Clear";
      clearBtn.title = "Remove card emoji";
      clearBtn.setAttribute("aria-label", "Remove card emoji");

      clearBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
      });

      clearBtn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await this.noteService.setCardEmoji(file, null);
        if (view.file?.path === file.path) {
          this.renderBars(view, file, undefined);
        }
        this.onEmojiChanged();
      });

      bar.appendChild(clearBtn);
    }

    return bar;
  }
}
