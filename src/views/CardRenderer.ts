import { App, Keymap, Menu, setIcon } from "obsidian";
import {
  BoardContext,
  CardData,
  StatusBoardSettings,
  StatusColumn,
} from "../types";
import { DragDropManager } from "./DragDropManager";
import { NoteService } from "../services/NoteService";

export interface CardSelectionBindings {
  isSelected: (filePath: string) => boolean;
  getSelectedCount: () => number;
  clearSelection: () => void;
  moveSelectedToColumn: (column: StatusColumn) => Promise<void>;
  deleteSelected: () => Promise<void>;
}

export class CardRenderer {
  private app: App;
  private noteService: NoteService;
  private dragDropManager: DragDropManager;
  private getSettings: () => StatusBoardSettings;
  private getBoardContext: () => BoardContext | null;
  private onBoardChange: () => void;
  private onCardClick?: (
    card: CardData,
    cardsInColumn: CardData[],
    e: MouseEvent
  ) => void;
  private getActiveCardPath?: () => string | null;
  private selection?: CardSelectionBindings;

  constructor(
    app: App,
    noteService: NoteService,
    dragDropManager: DragDropManager,
    getSettings: () => StatusBoardSettings,
    getBoardContext: () => BoardContext | null,
    onBoardChange: () => void,
    onCardClick?: (
      card: CardData,
      cardsInColumn: CardData[],
      e: MouseEvent
    ) => void,
    getActiveCardPath?: () => string | null,
    selection?: CardSelectionBindings
  ) {
    this.app = app;
    this.noteService = noteService;
    this.dragDropManager = dragDropManager;
    this.getSettings = getSettings;
    this.getBoardContext = getBoardContext;
    this.onBoardChange = onBoardChange;
    this.onCardClick = onCardClick;
    this.getActiveCardPath = getActiveCardPath;
    this.selection = selection;
  }

  public renderCard(
    card: CardData,
    cardsInColumn: CardData[],
    columnIndex: number
  ): HTMLElement {
    const settings = this.getSettings();
    const cardEl = document.createElement("div");
    cardEl.className = "board-card";
    cardEl.dataset.filePath = card.path;
    if (this.getActiveCardPath?.() === card.path) {
      cardEl.classList.add("is-peeked");
    }
    if (this.selection?.isSelected(card.path)) {
      cardEl.classList.add("is-selected");
    }

    const headerRow = cardEl.createDiv({ cls: "board-card-header" });

    if (card.emoji) {
      headerRow.createSpan({
        cls: "board-card-emoji",
        text: card.emoji,
      });
    } else if (card.hasContent) {
      const iconEl = headerRow.createSpan({
        cls: "board-card-content-icon",
      });
      setIcon(iconEl, "file-text");
    }

    const titleEl = headerRow.createSpan({
      cls: "board-card-title",
      text: card.title,
    });
    titleEl.title = card.path;

    if (settings.showTags && card.tags.length > 0) {
      const tagsEl = cardEl.createDiv({ cls: "board-card-tags" });
      for (const tag of card.tags) {
        tagsEl.createSpan({ cls: "board-card-tag", text: `#${tag}` });
      }
    }

    if (settings.showPreview && card.preview) {
      cardEl.createDiv({
        cls: "board-card-preview",
        text: card.preview,
      });
    }

    cardEl.addEventListener("click", (e) => {
      if (cardEl.classList.contains("is-dragging")) return;
      if (this.onCardClick) {
        this.onCardClick(card, cardsInColumn, e);
        return;
      }
      if (Keymap.isModEvent(e)) {
        const leaf = this.app.workspace.getLeaf("tab");
        leaf.openFile(card.file);
        return;
      }
      const leaf = this.app.workspace.getLeaf(false);
      leaf.openFile(card.file);
    });

    cardEl.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        const leaf = this.app.workspace.getLeaf("tab");
        void leaf.openFile(card.file);
      }
    });

    cardEl.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const menu = new Menu();
      const ctx = this.getBoardContext();
      const selectedCount = this.selection?.getSelectedCount() ?? 0;
      const isInMultiSelection =
        Boolean(this.selection?.isSelected(card.path)) && selectedCount > 1;

      if (isInMultiSelection && this.selection) {
        const selection = this.selection;
        if (ctx) {
          for (const col of ctx.columns) {
            menu.addItem((item) => {
              item
                .setTitle(`Move ${selectedCount} notes to "${col.title}"`)
                .setIcon("arrow-right")
                .onClick(async () => {
                  await selection.moveSelectedToColumn(col);
                });
            });
          }
          menu.addSeparator();
        }

        menu.addItem((item) => {
          item
            .setTitle("Clear selection")
            .setIcon("x")
            .onClick(() => {
              selection.clearSelection();
            });
        });

        menu.addSeparator();

        menu.addItem((item) => {
          item
            .setTitle(`Delete ${selectedCount} notes`)
            .setIcon("trash")
            .setWarning(true)
            .onClick(async () => {
              await selection.deleteSelected();
            });
        });

        menu.showAtMouseEvent(e);
        return;
      }

      if (selectedCount > 0 && !this.selection?.isSelected(card.path)) {
        this.selection?.clearSelection();
      }

      menu.addItem((item) => {
        item
          .setTitle("Rename")
          .setIcon("pencil")
          .onClick(() => {
            this.startInlineCardRename(cardEl, titleEl, card);
          });
      });

      menu.addItem((item) => {
        item
          .setTitle("Open in new tab")
          .setIcon("file-text")
          .onClick(() => {
            const leaf = this.app.workspace.getLeaf("tab");
            leaf.openFile(card.file);
          });
      });

      menu.addItem((item) => {
        item
          .setTitle("Open in right split")
          .setIcon("split")
          .onClick(() => {
            const leaf = this.app.workspace.getLeaf("split");
            leaf.openFile(card.file);
          });
      });

      if (ctx) {
        menu.addSeparator();
        for (const col of ctx.columns) {
          if (col.title !== card.status) {
            menu.addItem((item) => {
              item
                .setTitle(`Move to "${col.title}"`)
                .setIcon("arrow-right")
                .onClick(async () => {
                  await this.dragDropManager.moveCardsBatch(
                    [card.path],
                    col.title,
                    { kind: "end" }
                  );
                });
            });
          }
        }
      }

      menu.addSeparator();

      menu.addItem((item) => {
        item
          .setTitle("Delete note")
          .setIcon("trash")
          .setWarning(true)
          .onClick(async () => {
            await this.noteService.deleteCard(card.file);
            this.onBoardChange();
          });
      });

      menu.showAtMouseEvent(e);
    });

    this.dragDropManager.attachCardDragHandlers(
      cardEl,
      card,
      cardsInColumn,
      columnIndex
    );

    return cardEl;
  }

  private startInlineCardRename(
    cardEl: HTMLElement,
    titleEl: HTMLElement,
    card: CardData
  ): void {
    if (!titleEl.parentElement) return;

    cardEl.setAttribute("draggable", "false");
    const input = document.createElement("input");
    input.type = "text";
    input.value = card.title;
    input.className = "board-card-title-input";
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = async (commit: boolean) => {
      if (finished) return;
      finished = true;
      cardEl.setAttribute("draggable", "true");
      const nextTitle = input.value.trim();
      if (!commit || !nextTitle || nextTitle === card.title) {
        input.replaceWith(titleEl);
        return;
      }
      await this.noteService.renameCard(card.file, nextTitle);
      this.onBoardChange();
    };

    input.addEventListener("pointerdown", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("dblclick", (e) => e.stopPropagation());
    input.addEventListener("dragstart", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        void finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        void finish(false);
      }
    });
    input.addEventListener("blur", () => {
      void finish(true);
    });
  }
}
