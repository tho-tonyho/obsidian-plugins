import {
  Notice,
  TFile,
  TFolder,
  TextComponent,
  TextFileView,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
} from "obsidian";
import {
  BoardConfig,
  BoardContext,
  CardData,
  StatusBoardSettings,
  StatusColumn,
  cloneColumns,
  generateBoardId,
  parseBoardConfig,
  serializeBoardConfig,
} from "../types";
import { NoteService } from "../services/NoteService";
import { pinCardInColumnOrder } from "../services/cardTitle";
import { DragDropManager } from "./DragDropManager";
import { CardRenderer } from "./CardRenderer";
import { CardPeekPanel } from "./CardPeekPanel";

export const VIEW_TYPE_STATUS_BOARD = "status-board-view";

export class StatusBoardView extends TextFileView {
  private noteService: NoteService;
  private getSettings: () => StatusBoardSettings;
  private onCreateBoardRequested: (parentFolderPath: string) => void;
  private onPeekLeafOpened?: (leaf: WorkspaceLeaf) => void;
  private dragDropManager: DragDropManager;
  private cardRenderer: CardRenderer;
  private peekPanel: CardPeekPanel | null = null;

  private boardConfig: BoardConfig;
  private searchQuery = "";
  private searchInput: TextComponent | null = null;
  private countBadgeEl: HTMLElement | null = null;
  private columnsContainerEl: HTMLElement | null = null;
  private renderedColumnOrder = new Map<string, string[]>();
  private renderedCardTitles = new Map<string, string>();
  private activeColumnMenu: {
    menuEl: HTMLElement;
    triggerBtn: HTMLElement;
    cleanup: () => void;
  } | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    noteService: NoteService,
    getSettings: () => StatusBoardSettings,
    onCreateBoardRequested: (parentFolderPath: string) => void,
    onPeekLeafOpened?: (leaf: WorkspaceLeaf) => void
  ) {
    super(leaf);
    this.noteService = noteService;
    this.getSettings = getSettings;
    this.onCreateBoardRequested = onCreateBoardRequested;
    this.onPeekLeafOpened = onPeekLeafOpened;
    this.boardConfig = {
      id: "",
      columns: cloneColumns(getSettings().columns),
      cardOrder: {},
    };

    const getBoardContext = () => this.getBoardContext();
    this.dragDropManager = new DragDropManager(
      this.noteService,
      getBoardContext,
      () => this.refresh(),
      (sourceIndex, targetIndex) => this.reorderColumns(sourceIndex, targetIndex),
      (columnId, orderedFileNames) =>
        this.updateColumnCardOrder(columnId, orderedFileNames)
    );
    this.cardRenderer = new CardRenderer(
      this.app,
      this.noteService,
      this.dragDropManager,
      this.getSettings,
      getBoardContext,
      () => this.refresh(),
      (card) => {
        if (this.peekPanel?.getActiveFilePath() === card.path) {
          this.peekPanel.close();
          return;
        }
        void this.peekPanel?.open(card.file);
      },
      () => this.peekPanel?.getActiveFilePath() ?? null
    );
  }

  public getViewType(): string {
    return VIEW_TYPE_STATUS_BOARD;
  }

  public getDisplayText(): string {
    return this.file?.basename ?? "Status Board";
  }

  public getIcon(): string {
    return "layout-dashboard";
  }

  public getBoardContext(): BoardContext | null {
    if (!this.file) return null;
    const boardFolderPath = this.noteService.resolveBoardFolderPath(
      this.file,
      this.boardConfig
    );
    return {
      boardFolderPath,
      columns: this.boardConfig.columns,
      cardOrder: this.boardConfig.cardOrder ?? {},
    };
  }

  public getBoardId(): string {
    return this.boardConfig.id;
  }

  public updateLinkedFolder(newFolderPath: string): void {
    this.boardConfig.folder = newFolderPath;
    this.refresh();
  }

  public handleCardRenamedInFolder(
    folderPath: string,
    oldFileName: string,
    newFileName: string
  ): boolean {
    const ctx = this.getBoardContext();
    if (!ctx) return false;
    const normalizedFolder = normalizePath(folderPath);

    for (const column of ctx.columns) {
      const colFolder = normalizePath(
        this.noteService.resolveColumnFolder(ctx.boardFolderPath, column)
      );
      if (colFolder === normalizedFolder) {
        if (!this.boardConfig.cardOrder) {
          this.boardConfig.cardOrder = {};
        }
        const currentColumnFileNames =
          this.renderedColumnOrder.get(column.id) ??
          this.boardConfig.cardOrder[column.id] ??
          [];
        if (
          pinCardInColumnOrder({
            cardOrder: this.boardConfig.cardOrder,
            columnId: column.id,
            currentColumnFileNames,
            oldFileName,
            newFileName,
          })
        ) {
          this.renderedColumnOrder.set(column.id, [
            ...this.boardConfig.cardOrder[column.id],
          ]);
          this.requestSave();
        }
        return true;
      }
    }
    return false;
  }

  public handleCardMetadataChanged(file: TFile): void {
    const prevTitle = this.renderedCardTitles.get(file.path);
    if (prevTitle === undefined) return;
    const nextTitle = this.noteService.getCardTitle(file);
    if (prevTitle === nextTitle) return;

    this.renderedCardTitles.set(file.path, nextTitle);
    const folderPath = file.parent
      ? file.parent.path === "/"
        ? ""
        : file.parent.path
      : "";
    this.handleCardRenamedInFolder(folderPath, file.name, file.name);
  }

  public getViewData(): string {
    return serializeBoardConfig(this.boardConfig);
  }

  public setViewData(data: string, clear: boolean): void {
    if (clear) {
      this.searchQuery = "";
      if (this.searchInput) {
        this.searchInput.setValue("");
      }
      this.renderedColumnOrder.clear();
      this.renderedCardTitles.clear();
      this.peekPanel?.close();
    }
    this.boardConfig = parseBoardConfig(data, this.getSettings().columns);

    if (this.file) {
      let needsSave = false;
      if (!this.boardConfig.id) {
        this.boardConfig.id = generateBoardId();
        needsSave = true;
      }
      const resolvedFolder = this.noteService.resolveBoardFolderPath(
        this.file,
        this.boardConfig
      );
      if (resolvedFolder && this.boardConfig.folder !== resolvedFolder) {
        this.boardConfig.folder = resolvedFolder;
        needsSave = true;
      }
      if (resolvedFolder) {
        void this.noteService.registerBoardFolder(
          this.boardConfig.id,
          resolvedFolder
        );
      }
      if (needsSave) {
        this.requestSave();
      }
    }

    this.refresh();
  }

  public clear(): void {
    this.searchQuery = "";
    if (this.searchInput) {
      this.searchInput.setValue("");
    }
    this.renderedColumnOrder.clear();
    this.renderedCardTitles.clear();
    this.peekPanel?.close();
    if (this.columnsContainerEl) {
      this.columnsContainerEl.empty();
    }
  }

  public async onOpen(): Promise<void> {
    this.peekPanel?.destroy();
    this.peekPanel = null;
    this.contentEl.empty();
    this.contentEl.addClass("status-board-view-container");

    const boardRoot = this.contentEl.createDiv({ cls: "status-board-root" });
    this.renderToolbar(boardRoot);
    this.columnsContainerEl = boardRoot.createDiv({ cls: "board-columns" });
    this.peekPanel = new CardPeekPanel({
      app: this.app,
      containerEl: boardRoot,
      onActiveFileChange: (filePath) => this.updatePeekedCardHighlight(filePath),
      onLeafOpened: this.onPeekLeafOpened,
    });
    this.registerDomEvent(
      window,
      "keydown",
      (e: KeyboardEvent) => {
        if (
          e.key.toLowerCase() !== "f" ||
          (!e.ctrlKey && !e.metaKey) ||
          e.altKey ||
          e.shiftKey
        ) {
          return;
        }
        if (this.app.workspace.getActiveViewOfType(StatusBoardView) !== this) {
          return;
        }
        if (document.querySelector(".modal-container")) {
          return;
        }
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement &&
          activeEl.closest(".board-peek-leaf-host")
        ) {
          return;
        }
        if (!this.searchInput) return;
        e.preventDefault();
        e.stopPropagation();
        this.searchInput.inputEl.focus();
        this.searchInput.inputEl.select();
      },
      true
    );
    this.refresh();
  }

  public async onClose(): Promise<void> {
    this.closeColumnMenu();
    this.dragDropManager.cleanupDragVisuals();
    this.peekPanel?.destroy();
    this.peekPanel = null;
  }

  public refresh(): void {
    this.closeColumnMenu();
    const columnsContainer = this.columnsContainerEl;
    if (!columnsContainer) return;

    const prevScrollLeft = columnsContainer.scrollLeft;
    const prevColumnScrollTops = new Map<string, number>();
    columnsContainer
      .querySelectorAll<HTMLElement>(".board-column[data-column-id]")
      .forEach((colEl) => {
        const colId = colEl.dataset.columnId;
        const cardsEl = colEl.querySelector<HTMLElement>(".board-column-cards");
        if (colId && cardsEl) {
          prevColumnScrollTops.set(colId, cardsEl.scrollTop);
        }
      });

    columnsContainer.empty();

    const ctx = this.getBoardContext();
    if (!ctx) return;

    const cards = this.noteService.getCardsForBoard(
      ctx.boardFolderPath,
      ctx.columns,
      ctx.cardOrder
    );

    this.renderedColumnOrder.clear();
    this.renderedCardTitles.clear();
    for (const card of cards) {
      this.renderedCardTitles.set(card.path, card.title);
    }
    for (const column of ctx.columns) {
      this.renderedColumnOrder.set(
        column.id,
        cards
          .filter((c) => c.status === column.title)
          .map((c) => c.file.name)
      );
    }

    const filteredCards = this.searchQuery
      ? cards.filter((c) => {
          const q = this.searchQuery.toLowerCase();
          return (
            c.title.toLowerCase().includes(q) ||
            c.tags.some((t) => t.toLowerCase().includes(q)) ||
            c.preview.toLowerCase().includes(q)
          );
        })
      : cards;

    if (this.countBadgeEl) {
      this.countBadgeEl.setText(`${filteredCards.length} / ${cards.length} cards`);
    }

    ctx.columns.forEach((column, columnIndex) => {
      const columnCards = filteredCards.filter((c) => c.status === column.title);
      this.renderColumn(
        columnsContainer,
        ctx.boardFolderPath,
        column,
        columnIndex,
        columnCards,
        prevColumnScrollTops.get(column.id)
      );
    });

    this.renderAddColumnCard(columnsContainer, ctx.boardFolderPath);
    columnsContainer.scrollLeft = prevScrollLeft;
    this.peekPanel?.refreshIfOpen();
  }

  private updatePeekedCardHighlight(activePath: string | null): void {
    const container = this.columnsContainerEl;
    if (!container) return;
    const cardEls = container.querySelectorAll<HTMLElement>(".board-card");
    for (const el of Array.from(cardEls)) {
      el.classList.toggle("is-peeked", activePath !== null && el.dataset.filePath === activePath);
    }
  }

  private renderToolbar(parent: HTMLElement): void {
    const toolbar = parent.createDiv({ cls: "board-toolbar" });

    const searchWrapper = toolbar.createDiv({ cls: "board-search-wrapper" });
    const searchIcon = searchWrapper.createSpan({ cls: "board-search-icon" });
    setIcon(searchIcon, "search");

    const searchInput = new TextComponent(searchWrapper);
    searchInput.setPlaceholder("Search cards by title or tag...");
    searchInput.setValue(this.searchQuery);
    searchInput.onChange((val) => {
      this.searchQuery = val;
      this.refresh();
    });
    searchInput.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (this.searchQuery) {
          this.searchQuery = "";
          searchInput.setValue("");
          this.refresh();
        } else {
          searchInput.inputEl.blur();
        }
      }
    });
    this.searchInput = searchInput;

    const rightGroup = toolbar.createDiv({ cls: "board-toolbar-right" });

    this.countBadgeEl = rightGroup.createSpan({
      cls: "board-count-badge",
      text: "0 / 0 cards",
    });

    const newBoardBtn = rightGroup.createEl("button", {
      cls: "board-toolbar-btn",
      title: "Create New Board",
      text: "+ New Board",
    });
    newBoardBtn.addEventListener("click", () => {
      this.onCreateBoardRequested("");
    });

    const sortAlphaBtn = rightGroup.createEl("button", {
      cls: "board-toolbar-btn",
      title: "Sort cards in all columns alphabetically",
    });
    setIcon(sortAlphaBtn, "arrow-down-az");
    if (sortAlphaBtn.childElementCount === 0) {
      setIcon(sortAlphaBtn, "sort-asc");
    }
    if (sortAlphaBtn.childElementCount === 0) {
      sortAlphaBtn.setText("A-Z");
    }
    sortAlphaBtn.addEventListener("click", () =>
      this.sortAllColumnsAlphabetically()
    );

    const refreshBtn = rightGroup.createEl("button", {
      cls: "board-toolbar-btn",
      title: "Refresh Board",
    });
    setIcon(refreshBtn, "refresh-cw");
    refreshBtn.addEventListener("click", () => this.refresh());
  }

  private sortAllColumnsAlphabetically(): void {
    const ctx = this.getBoardContext();
    if (!ctx) return;

    const allCards = this.noteService.getCardsForBoard(
      ctx.boardFolderPath,
      ctx.columns,
      ctx.cardOrder
    );

    const nextCardOrder: Record<string, string[]> = {};
    for (const column of ctx.columns) {
      const colCards = allCards
        .filter((card) => card.status === column.title)
        .sort((a, b) =>
          a.title.localeCompare(b.title, undefined, {
            numeric: true,
            sensitivity: "base",
          })
        );
      if (colCards.length > 0) {
        nextCardOrder[column.id] = colCards.map((card) => card.file.name);
      }
    }

    this.boardConfig.cardOrder = nextCardOrder;
    this.requestSave();
    this.refresh();
    new Notice("Sorted all columns alphabetically");
  }

  private updateColumnCardOrder(
    columnId: string,
    orderedFileNames: string[]
  ): void {
    if (!this.boardConfig.cardOrder) {
      this.boardConfig.cardOrder = {};
    }
    this.boardConfig.cardOrder[columnId] = orderedFileNames;
    this.requestSave();
  }

  private reorderColumns(sourceIndex: number, targetIndex: number): void {
    const columns = this.boardConfig.columns;
    if (
      sourceIndex < 0 ||
      sourceIndex >= columns.length ||
      targetIndex < 0 ||
      targetIndex >= columns.length ||
      sourceIndex === targetIndex
    ) {
      return;
    }

    const [moved] = columns.splice(sourceIndex, 1);
    columns.splice(targetIndex, 0, moved);
    this.requestSave();
    this.refresh();
  }

  private toggleColumnCollapsed(columnIndex: number): void {
    const column = this.boardConfig.columns[columnIndex];
    if (!column) return;
    column.collapsed = !column.collapsed;
    this.requestSave();
    this.refresh();
  }

  private renderColumn(
    parent: HTMLElement,
    boardFolderPath: string,
    column: StatusColumn,
    columnIndex: number,
    cardsInColumn: CardData[],
    savedScrollTop?: number
  ): void {
    if (column.collapsed) {
      this.renderCollapsedColumn(parent, column, columnIndex, cardsInColumn);
      return;
    }

    const columnEl = parent.createDiv({ cls: "board-column" });
    columnEl.dataset.columnId = column.id;

    const headerEl = columnEl.createDiv({ cls: "board-column-header" });
    const headerLeft = headerEl.createDiv({ cls: "board-column-header-left" });

    const collapseBtn = headerLeft.createEl("button", {
      cls: "board-column-btn board-column-collapse-btn",
      title: `Collapse "${column.title}"`,
    });
    setIcon(collapseBtn, "chevrons-left");
    collapseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleColumnCollapsed(columnIndex);
    });

    const dot = headerLeft.createSpan({ cls: "board-column-dot" });
    if (column.color) {
      dot.style.backgroundColor = column.color;
    }

    const titleEl = headerLeft.createSpan({
      cls: "board-column-title",
      text: column.title,
    });

    headerLeft.createSpan({
      cls: "board-column-count",
      text: String(cardsInColumn.length),
    });

    const headerActions = headerEl.createDiv({ cls: "board-column-actions" });

    const optionsBtn = headerActions.createEl("button", {
      cls: "board-column-btn",
      title: `Options for "${column.title}"`,
    });
    setIcon(optionsBtn, "more-horizontal");
    optionsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleColumnMenu(
        optionsBtn,
        titleEl,
        boardFolderPath,
        column,
        columnIndex
      );
    });

    const addCardBtn = headerActions.createEl("button", {
      cls: "board-column-btn",
      title: `Add new note to "${column.title}"`,
    });
    setIcon(addCardBtn, "plus");

    const inlineForm = columnEl.createDiv({
      cls: "board-inline-new-card hidden",
    });
    const inlineInput = inlineForm.createEl("input", {
      type: "text",
      placeholder: "Note title... (Enter to save, Esc to cancel)",
      cls: "board-inline-input",
    });

    addCardBtn.addEventListener("click", () => {
      inlineForm.classList.remove("hidden");
      inlineInput.value = "";
      inlineInput.focus();
    });

    inlineInput.addEventListener("keydown", async (e) => {
      if (e.key === "Enter" && inlineInput.value.trim()) {
        const title = inlineInput.value.trim();
        inlineForm.classList.add("hidden");
        await this.noteService.createCard(boardFolderPath, column, title);
        this.refresh();
      } else if (e.key === "Escape") {
        inlineForm.classList.add("hidden");
      }
    });

    const cardsContainer = columnEl.createDiv({ cls: "board-column-cards" });

    if (cardsInColumn.length === 0) {
      cardsContainer.createDiv({
        cls: "board-column-empty",
        text: "No cards in this column",
      });
    } else {
      cardsInColumn.forEach((card, idx) => {
        const cardEl = this.cardRenderer.renderCard(card, cardsInColumn, idx);
        cardsContainer.appendChild(cardEl);
      });
    }

    this.dragDropManager.attachColumnReorderHandlers(
      columnEl,
      headerEl,
      column,
      columnIndex
    );

    this.dragDropManager.attachColumnDropHandlers(
      cardsContainer,
      column.title,
      cardsInColumn
    );

    if (savedScrollTop !== undefined && savedScrollTop > 0) {
      cardsContainer.scrollTop = savedScrollTop;
    }
  }

  private renderCollapsedColumn(
    parent: HTMLElement,
    column: StatusColumn,
    columnIndex: number,
    cardsInColumn: CardData[]
  ): void {
    const columnEl = parent.createDiv({ cls: "board-column is-collapsed" });

    const headerEl = columnEl.createDiv({ cls: "board-column-collapsed-header" });
    const expandBtn = headerEl.createEl("button", {
      cls: "board-column-btn board-column-collapse-btn",
      title: `Expand "${column.title}"`,
    });
    setIcon(expandBtn, "chevrons-right");
    expandBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleColumnCollapsed(columnIndex);
    });

    const bodyEl = columnEl.createDiv({ cls: "board-column-collapsed-body" });
    const dot = bodyEl.createSpan({ cls: "board-column-dot" });
    if (column.color) {
      dot.style.backgroundColor = column.color;
    }
    bodyEl.createSpan({
      cls: "board-column-collapsed-title",
      text: column.title,
    });
    bodyEl.createSpan({
      cls: "board-column-count",
      text: String(cardsInColumn.length),
    });

    bodyEl.addEventListener("click", () => {
      this.toggleColumnCollapsed(columnIndex);
    });

    this.dragDropManager.attachColumnReorderHandlers(
      columnEl,
      headerEl,
      column,
      columnIndex
    );

    this.dragDropManager.attachColumnDropHandlers(
      columnEl,
      column.title,
      cardsInColumn
    );
  }

  private toggleColumnMenu(
    triggerBtn: HTMLElement,
    titleEl: HTMLElement,
    boardFolderPath: string,
    column: StatusColumn,
    columnIndex: number
  ): void {
    if (this.activeColumnMenu?.triggerBtn === triggerBtn) {
      this.closeColumnMenu();
      return;
    }

    this.closeColumnMenu();

    const menuEl = document.createElement("div");
    menuEl.className = "board-column-menu";

    const renameItem = menuEl.createEl("button", {
      cls: "board-column-menu-item",
    });
    const renameIconSpan = renameItem.createSpan({
      cls: "board-column-menu-icon",
    });
    setIcon(renameIconSpan, "pencil");
    renameItem.createSpan({ text: "Rename" });

    renameItem.addEventListener("click", (e) => {
      e.stopPropagation();
      this.closeColumnMenu();
      this.startInlineColumnRename(titleEl, boardFolderPath, column, columnIndex);
    });

    const deleteItem = menuEl.createEl("button", {
      cls: "board-column-menu-item",
    });
    const iconSpan = deleteItem.createSpan({ cls: "board-column-menu-icon" });
    setIcon(iconSpan, "trash-2");
    deleteItem.createSpan({ text: "Delete" });

    deleteItem.addEventListener("click", async (e) => {
      e.stopPropagation();
      this.closeColumnMenu();
      await this.deleteColumn(boardFolderPath, column, columnIndex);
    });

    document.body.appendChild(menuEl);

    const btnRect = triggerBtn.getBoundingClientRect();
    const menuRect = menuEl.getBoundingClientRect();
    const left = Math.min(
      btnRect.left,
      window.innerWidth - menuRect.width - 12
    );
    const top = Math.min(
      btnRect.bottom + 6,
      window.innerHeight - menuRect.height - 12
    );
    menuEl.style.left = `${Math.max(8, left)}px`;
    menuEl.style.top = `${Math.max(8, top)}px`;

    triggerBtn.classList.add("is-active");

    const onPointerDown = (ev: PointerEvent) => {
      if (
        ev.target instanceof Node &&
        (menuEl.contains(ev.target) || triggerBtn.contains(ev.target))
      ) {
        return;
      }
      this.closeColumnMenu();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        this.closeColumnMenu();
      }
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);

    this.activeColumnMenu = {
      menuEl,
      triggerBtn,
      cleanup: () => {
        window.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("keydown", onKeyDown);
      },
    };
  }

  private closeColumnMenu(): void {
    if (!this.activeColumnMenu) return;
    this.activeColumnMenu.cleanup();
    this.activeColumnMenu.triggerBtn.classList.remove("is-active");
    this.activeColumnMenu.menuEl.remove();
    this.activeColumnMenu = null;
  }

  private startInlineColumnRename(
    titleEl: HTMLElement,
    boardFolderPath: string,
    column: StatusColumn,
    columnIndex: number
  ): void {
    const parent = titleEl.parentElement;
    if (!parent) return;

    const input = document.createElement("input");
    input.type = "text";
    input.value = column.title;
    input.className = "board-column-title-input";
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = async (commit: boolean) => {
      if (finished) return;
      finished = true;
      const nextTitle = input.value.trim();
      if (!commit || !nextTitle || nextTitle === column.title) {
        input.replaceWith(titleEl);
        return;
      }
      await this.renameColumn(boardFolderPath, column, columnIndex, nextTitle);
    };

    input.addEventListener("pointerdown", (e) => e.stopPropagation());
    input.addEventListener("click", (e) => e.stopPropagation());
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

  private async renameColumn(
    boardFolderPath: string,
    column: StatusColumn,
    columnIndex: number,
    nextTitle: string
  ): Promise<void> {
    const target = this.boardConfig.columns[columnIndex];
    if (!target || target.id !== column.id) return;

    const duplicate = this.boardConfig.columns.some(
      (col, idx) =>
        idx !== columnIndex &&
        col.title.trim().toLowerCase() === nextTitle.toLowerCase()
    );
    if (duplicate) {
      new Notice(`A column named "${nextTitle}" already exists`);
      this.refresh();
      return;
    }

    const oldFolderPath = this.noteService.resolveColumnFolder(
      boardFolderPath,
      target
    );
    const newFolderName = this.noteService.sanitizeName(nextTitle, target.id);
    const newFolderPath = this.noteService.joinPath(
      boardFolderPath,
      newFolderName
    );

    let activeFolder = this.app.vault.getAbstractFileByPath(oldFolderPath);
    if (
      activeFolder instanceof TFolder &&
      oldFolderPath !== newFolderPath &&
      !this.app.vault.getAbstractFileByPath(newFolderPath)
    ) {
      await this.app.fileManager.renameFile(activeFolder, newFolderPath);
      activeFolder = this.app.vault.getAbstractFileByPath(newFolderPath);
    }

    const statusProperty = this.getSettings().statusProperty;
    if (activeFolder instanceof TFolder) {
      for (const child of activeFolder.children) {
        if (child instanceof TFile && child.extension === "md") {
          await this.app.fileManager.processFrontMatter(
            child,
            (fm: Record<string, unknown>) => {
              fm[statusProperty] = nextTitle;
            }
          );
        }
      }
    }

    target.title = nextTitle;
    this.requestSave();
    this.refresh();
    new Notice(`Renamed column to "${nextTitle}"`);
  }

  private async deleteColumn(
    boardFolderPath: string,
    column: StatusColumn,
    columnIndex: number
  ): Promise<void> {
    if (
      columnIndex < 0 ||
      columnIndex >= this.boardConfig.columns.length ||
      this.boardConfig.columns[columnIndex].id !== column.id
    ) {
      return;
    }

    this.boardConfig.columns.splice(columnIndex, 1);
    if (this.boardConfig.cardOrder) {
      delete this.boardConfig.cardOrder[column.id];
    }

    const colFolderPath = this.noteService.resolveColumnFolder(
      boardFolderPath,
      column
    );
    const folder = this.app.vault.getAbstractFileByPath(colFolderPath);
    if (folder instanceof TFolder && folder.children.length === 0) {
      await this.app.vault.trash(folder, true);
      new Notice(`Deleted column "${column.title}"`);
    } else if (folder instanceof TFolder) {
      new Notice(
        `Removed column "${column.title}" from board. Existing notes remain in its folder.`
      );
    } else {
      new Notice(`Deleted column "${column.title}"`);
    }

    this.requestSave();
    this.refresh();
  }

  private renderAddColumnCard(
    parent: HTMLElement,
    boardFolderPath: string
  ): void {
    const addColWrapper = parent.createDiv({ cls: "board-add-column" });

    const addBtn = addColWrapper.createEl("button", {
      cls: "board-add-column-btn",
      text: "+ Add Column",
    });

    const form = addColWrapper.createDiv({ cls: "board-add-column-form hidden" });
    const input = form.createEl("input", {
      type: "text",
      placeholder: "Column name... (Enter to add)",
      cls: "board-inline-input",
    });

    addBtn.addEventListener("click", () => {
      addBtn.classList.add("hidden");
      form.classList.remove("hidden");
      input.value = "";
      input.focus();
    });

    const closeForm = () => {
      form.classList.add("hidden");
      addBtn.classList.remove("hidden");
    };

    input.addEventListener("keydown", async (e) => {
      if (e.key === "Enter" && input.value.trim()) {
        const title = input.value.trim();
        const id = title.toLowerCase().replace(/\s+/g, "-");
        const exists = this.boardConfig.columns.some(
          (col) => col.title.toLowerCase() === title.toLowerCase()
        );
        closeForm();
        if (exists) return;

        const newColumn: StatusColumn = { id, title, color: "#61afef" };
        this.boardConfig.columns.push(newColumn);
        await this.noteService.ensureColumnFolders(boardFolderPath, [newColumn]);
        this.requestSave();
        this.refresh();
      } else if (e.key === "Escape") {
        closeForm();
      }
    });
  }
}
