import { Notice } from "obsidian";
import { ActiveDrag, BoardContext, CardData, StatusColumn } from "../types";
import { NoteService } from "../services/NoteService";
import {
  CardDropTarget,
  OrderedCardRef,
  collectMovingCardsInBoardOrder,
  planBatchCardOrder,
} from "../services/batchMove";

interface ColumnPointerSession {
  columnId: string;
  sourceIndex: number;
  currentIndex: number;
  columnEl: HTMLElement;
  columnsContainer: HTMLElement;
  floatingEl: HTMLElement | null;
  placeholderEl: HTMLElement | null;
  startClientX: number;
  startClientY: number;
  offsetX: number;
  offsetY: number;
  columnWidth: number;
  started: boolean;
  settling: boolean;
  onMove: (e: PointerEvent) => void;
  onUp: (e: PointerEvent) => void;
  onKeyDown: (e: KeyboardEvent) => void;
}

const DRAG_THRESHOLD_PX = 5;
const FLIP_DURATION_MS = 220;
const SETTLE_DURATION_MS = 180;
const NOTION_EASING = "cubic-bezier(0.2, 0, 0, 1)";

export class DragDropManager {
  private noteService: NoteService;
  private getBoardContext: () => BoardContext | null;
  private activeDrag: ActiveDrag | null = null;
  private columnSession: ColumnPointerSession | null = null;
  private dragGhostEl: HTMLElement | null = null;
  private onBoardChange: () => void;
  private onColumnReorder: (sourceIndex: number, targetIndex: number) => void;
  private onCardOrderChange: (columnId: string, orderedFileNames: string[]) => void;
  private getSelectedCardPaths: () => ReadonlySet<string>;
  private onSelectionChange: (paths: readonly string[]) => void;
  private onReplaceSelectedPath: (oldPath: string, newPath: string) => void;

  constructor(
    noteService: NoteService,
    getBoardContext: () => BoardContext | null,
    onBoardChange: () => void,
    onColumnReorder: (sourceIndex: number, targetIndex: number) => void,
    onCardOrderChange: (columnId: string, orderedFileNames: string[]) => void,
    getSelectedCardPaths: () => ReadonlySet<string> = () => new Set(),
    onSelectionChange: (paths: readonly string[]) => void = () => {},
    onReplaceSelectedPath: (oldPath: string, newPath: string) => void = () => {}
  ) {
    this.noteService = noteService;
    this.getBoardContext = getBoardContext;
    this.onBoardChange = onBoardChange;
    this.onColumnReorder = onColumnReorder;
    this.onCardOrderChange = onCardOrderChange;
    this.getSelectedCardPaths = getSelectedCardPaths;
    this.onSelectionChange = onSelectionChange;
    this.onReplaceSelectedPath = onReplaceSelectedPath;
  }

  public getActiveDrag(): ActiveDrag | null {
    return this.activeDrag;
  }

  public attachColumnReorderHandlers(
    columnEl: HTMLElement,
    headerEl: HTMLElement,
    column: StatusColumn,
    columnIndex: number
  ) {
    headerEl.addEventListener("pointerdown", (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest("button, input")) {
        return;
      }
      if (this.columnSession) return;

      const columnsContainer = columnEl.parentElement;
      if (!columnsContainer) return;

      const rect = columnEl.getBoundingClientRect();

      const session: ColumnPointerSession = {
        columnId: column.id,
        sourceIndex: columnIndex,
        currentIndex: columnIndex,
        columnEl,
        columnsContainer,
        floatingEl: null,
        placeholderEl: null,
        startClientX: e.clientX,
        startClientY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        columnWidth: rect.width,
        started: false,
        settling: false,
        onMove: (moveEvent: PointerEvent) => this.handleColumnPointerMove(moveEvent),
        onUp: () => this.finishColumnPointerDrag(false),
        onKeyDown: (keyEvent: KeyboardEvent) => {
          if (keyEvent.key === "Escape") {
            this.finishColumnPointerDrag(true);
          }
        },
      };

      this.columnSession = session;
      window.addEventListener("pointermove", session.onMove);
      window.addEventListener("pointerup", session.onUp);
      window.addEventListener("pointercancel", session.onUp);
      window.addEventListener("keydown", session.onKeyDown);
    });
  }

  private startColumnDrag(session: ColumnPointerSession, e: PointerEvent): void {
    session.started = true;
    this.activeDrag = {
      kind: "column",
      columnId: session.columnId,
      sourceIndex: session.sourceIndex,
    };

    const rect = session.columnEl.getBoundingClientRect();

    const placeholderEl = document.createElement("div");
    placeholderEl.className = "board-column-placeholder";
    placeholderEl.style.width = `${rect.width}px`;
    placeholderEl.style.minWidth = `${rect.width}px`;
    placeholderEl.style.height = `${rect.height}px`;

    const floatingEl = session.columnEl.cloneNode(true) as HTMLElement;
    floatingEl.classList.add("board-column-floating");
    floatingEl.style.width = `${rect.width}px`;
    floatingEl.style.height = `${rect.height}px`;
    floatingEl.style.left = "0px";
    floatingEl.style.top = "0px";
    floatingEl.style.transform = `translate3d(${e.clientX - session.offsetX}px, ${e.clientY - session.offsetY}px, 0) scale(1.02)`;

    session.placeholderEl = placeholderEl;
    session.floatingEl = floatingEl;

    session.columnEl.classList.add("board-column-source-hidden");
    session.columnsContainer.insertBefore(placeholderEl, session.columnEl);
    document.body.appendChild(floatingEl);
    document.body.classList.add("is-reordering-columns");
  }

  private handleColumnPointerMove(e: PointerEvent): void {
    const session = this.columnSession;
    if (!session || session.settling) return;

    if (!session.started) {
      const dx = e.clientX - session.startClientX;
      const dy = e.clientY - session.startClientY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.startColumnDrag(session, e);
    }

    if (!session.floatingEl || !session.placeholderEl) return;

    const x = e.clientX - session.offsetX;
    const y = e.clientY - session.offsetY;
    session.floatingEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.02)`;

    this.autoScrollColumns(session.columnsContainer, e.clientX);

    const draggedCenterX = x + session.columnWidth / 2;
    const orderedSlots = this.getOrderedColumnSlots(session);
    const otherColumns = orderedSlots.filter((el) => el !== session.placeholderEl);

    let newIndex = otherColumns.length;
    for (let i = 0; i < otherColumns.length; i++) {
      const colRect = otherColumns[i].getBoundingClientRect();
      const midX = colRect.left + colRect.width / 2;
      if (draggedCenterX < midX) {
        newIndex = i;
        break;
      }
    }

    if (newIndex !== session.currentIndex) {
      this.animateColumnShift(session, otherColumns, newIndex);
      session.currentIndex = newIndex;
    }
  }

  private getOrderedColumnSlots(session: ColumnPointerSession): HTMLElement[] {
    const slots: HTMLElement[] = [];
    for (const child of Array.from(session.columnsContainer.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child === session.columnEl) continue;
      if (
        child === session.placeholderEl ||
        child.classList.contains("board-column")
      ) {
        slots.push(child);
      }
    }
    return slots;
  }

  private animateColumnShift(
    session: ColumnPointerSession,
    otherColumns: HTMLElement[],
    newIndex: number
  ): void {
    const placeholder = session.placeholderEl;
    if (!placeholder) return;

    const firstRects = new Map<HTMLElement, DOMRect>();
    for (const col of otherColumns) {
      firstRects.set(col, col.getBoundingClientRect());
    }

    const referenceNode = otherColumns[newIndex] ?? null;
    if (referenceNode) {
      session.columnsContainer.insertBefore(placeholder, referenceNode);
    } else {
      const addColEl = session.columnsContainer.querySelector(".board-add-column");
      if (addColEl) {
        session.columnsContainer.insertBefore(placeholder, addColEl);
      } else {
        session.columnsContainer.appendChild(placeholder);
      }
    }

    for (const col of otherColumns) {
      const firstRect = firstRects.get(col);
      if (!firstRect) continue;
      const lastRect = col.getBoundingClientRect();
      const deltaX = firstRect.left - lastRect.left;
      if (Math.abs(deltaX) < 0.5) continue;

      col.style.transition = "none";
      col.style.transform = `translate3d(${deltaX}px, 0, 0)`;
      col.getBoundingClientRect();

      col.style.transition = `transform ${FLIP_DURATION_MS}ms ${NOTION_EASING}`;
      col.style.transform = "translate3d(0, 0, 0)";

      const clearTransform = () => {
        col.style.transition = "";
        col.style.transform = "";
      };
      col.addEventListener("transitionend", clearTransform, { once: true });
      window.setTimeout(clearTransform, FLIP_DURATION_MS + 40);
    }
  }

  private autoScrollColumns(container: HTMLElement, clientX: number): void {
    const rect = container.getBoundingClientRect();
    const edgeZone = 72;
    const maxStep = 18;

    if (clientX < rect.left + edgeZone) {
      const ratio = 1 - Math.max(0, clientX - rect.left) / edgeZone;
      container.scrollLeft -= Math.ceil(ratio * maxStep);
    } else if (clientX > rect.right - edgeZone) {
      const ratio = 1 - Math.max(0, rect.right - clientX) / edgeZone;
      container.scrollLeft += Math.ceil(ratio * maxStep);
    }
  }

  private finishColumnPointerDrag(cancelled: boolean): void {
    const session = this.columnSession;
    if (!session || session.settling) return;

    this.detachColumnListeners(session);

    if (!session.started || !session.floatingEl || !session.placeholderEl) {
      this.columnSession = null;
      this.activeDrag = null;
      return;
    }

    session.settling = true;

    if (cancelled && session.currentIndex !== session.sourceIndex) {
      const otherColumns = this.getOrderedColumnSlots(session).filter(
        (el) => el !== session.placeholderEl
      );
      this.animateColumnShift(session, otherColumns, session.sourceIndex);
      session.currentIndex = session.sourceIndex;
    }

    const targetRect = session.placeholderEl.getBoundingClientRect();
    const floatingEl = session.floatingEl;
    floatingEl.classList.add("is-settling");
    floatingEl.style.transition = `transform ${SETTLE_DURATION_MS}ms ${NOTION_EASING}, box-shadow ${SETTLE_DURATION_MS}ms ${NOTION_EASING}`;
    floatingEl.style.transform = `translate3d(${targetRect.left}px, ${targetRect.top}px, 0) scale(1)`;

    const finalSourceIndex = session.sourceIndex;
    const finalTargetIndex = cancelled ? session.sourceIndex : session.currentIndex;

    window.setTimeout(() => {
      floatingEl.remove();
      session.placeholderEl?.remove();
      session.columnEl.classList.remove("board-column-source-hidden");
      document.body.classList.remove("is-reordering-columns");

      this.columnSession = null;
      this.activeDrag = null;

      if (!cancelled && finalTargetIndex !== finalSourceIndex) {
        this.onColumnReorder(finalSourceIndex, finalTargetIndex);
      }
    }, SETTLE_DURATION_MS);
  }

  private detachColumnListeners(session: ColumnPointerSession): void {
    window.removeEventListener("pointermove", session.onMove);
    window.removeEventListener("pointerup", session.onUp);
    window.removeEventListener("pointercancel", session.onUp);
    window.removeEventListener("keydown", session.onKeyDown);
  }

  public attachCardDragHandlers(
    cardEl: HTMLElement,
    card: CardData,
    _cardsInColumn: CardData[],
    _columnIndex: number
  ) {
    cardEl.setAttribute("draggable", "true");

    cardEl.addEventListener("dragstart", (e: DragEvent) => {
      e.stopPropagation();

      const selected = this.getSelectedCardPaths();
      let movingPaths: string[];
      if (selected.has(card.path) && selected.size > 1) {
        movingPaths = Array.from(selected);
      } else {
        if (selected.size > 0 && !selected.has(card.path)) {
          this.onSelectionChange([]);
        }
        movingPaths = [card.path];
      }

      this.activeDrag = {
        kind: "card",
        filePaths: movingPaths,
        primaryFilePath: card.path,
        sourceStatus: card.status,
      };

      if (e.dataTransfer) {
        e.dataTransfer.setData("text/plain", movingPaths.join("\n"));
        e.dataTransfer.setData("application/x-obsidian-card-path", card.path);
        e.dataTransfer.effectAllowed = "move";

        if (movingPaths.length > 1) {
          const rect = cardEl.getBoundingClientRect();
          const ghost = this.createMultiCardDragGhost(
            cardEl,
            movingPaths.length
          );
          const offsetX = Math.max(
            0,
            Math.min(rect.width, e.clientX - rect.left)
          );
          const offsetY = Math.max(
            0,
            Math.min(rect.height, e.clientY - rect.top)
          );
          e.dataTransfer.setDragImage(ghost, offsetX, offsetY);
        }
      }

      if (movingPaths.length > 1) {
        const boardRoot = cardEl.closest(".status-board-root") ?? document;
        const movingSet = new Set(movingPaths);
        boardRoot
          .querySelectorAll<HTMLElement>(".board-card[data-file-path]")
          .forEach((el) => {
            if (el.dataset.filePath && movingSet.has(el.dataset.filePath)) {
              el.classList.add("is-dragging");
            }
          });
      } else {
        cardEl.classList.add("is-dragging");
      }
    });

    cardEl.addEventListener("dragend", () => {
      this.cleanupDragVisuals();
      this.activeDrag = null;
    });

    cardEl.addEventListener("dragover", (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "move";
      }

      const rect = cardEl.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;

      this.clearDropIndicators();
      if (isTop) {
        cardEl.classList.add("drop-indicator-top");
      } else {
        cardEl.classList.add("drop-indicator-bottom");
      }
    });

    cardEl.addEventListener("dragleave", (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      const related = e.relatedTarget;
      if (!(related instanceof Node) || !cardEl.contains(related)) {
        cardEl.classList.remove("drop-indicator-top", "drop-indicator-bottom");
      }
    });

    cardEl.addEventListener("drop", async (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      e.preventDefault();
      e.stopPropagation();

      const rect = cardEl.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;
      await this.handleCardDrop(this.activeDrag.filePaths, card.status, {
        kind: "card",
        targetPath: card.path,
        position: isTop ? "before" : "after",
      });
    });
  }

  public attachColumnDropHandlers(
    columnCardsEl: HTMLElement,
    columnStatus: string,
    _cardsInColumn: CardData[]
  ) {
    columnCardsEl.addEventListener("dragover", (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "move";
      }
      columnCardsEl.classList.add("column-drag-over");
    });

    columnCardsEl.addEventListener("dragleave", (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      const related = e.relatedTarget;
      if (!(related instanceof Node) || !columnCardsEl.contains(related)) {
        columnCardsEl.classList.remove("column-drag-over");
      }
    });

    columnCardsEl.addEventListener("drop", async (e: DragEvent) => {
      if (this.activeDrag?.kind !== "card") return;
      e.preventDefault();
      e.stopPropagation();

      await this.handleCardDrop(this.activeDrag.filePaths, columnStatus, {
        kind: "end",
      });
    });
  }

  private createMultiCardDragGhost(
    sourceCardEl: HTMLElement,
    count: number
  ): HTMLElement {
    this.removeDragGhost();

    const rect = sourceCardEl.getBoundingClientRect();
    const wrapper = document.createElement("div");
    wrapper.className = "board-drag-ghost";
    const columnColor = getComputedStyle(sourceCardEl).getPropertyValue("--board-column-color").trim();
    if (columnColor) wrapper.style.setProperty("--board-column-color", columnColor);
    wrapper.style.width = `${Math.max(180, Math.round(rect.width))}px`;

    const backPlate = document.createElement("div");
    backPlate.className = "board-drag-ghost-stack";
    wrapper.appendChild(backPlate);

    const cardClone = sourceCardEl.cloneNode(true) as HTMLElement;
    cardClone.classList.remove("is-dragging", "is-selected", "is-peeked");
    cardClone.classList.add("board-drag-ghost-card");
    wrapper.appendChild(cardClone);

    const badge = document.createElement("span");
    badge.className = "board-drag-ghost-badge";
    badge.textContent = String(count);
    wrapper.appendChild(badge);

    document.body.appendChild(wrapper);
    this.dragGhostEl = wrapper;

    window.setTimeout(() => {
      if (this.dragGhostEl === wrapper) {
        this.removeDragGhost();
      }
    }, 0);

    return wrapper;
  }

  private removeDragGhost(): void {
    if (this.dragGhostEl) {
      this.dragGhostEl.remove();
      this.dragGhostEl = null;
    }
  }

  public async moveCardsBatch(
    movingFilePaths: readonly string[],
    targetStatus: string,
    dropTarget: CardDropTarget
  ): Promise<void> {
    const ctx = this.getBoardContext();
    if (!ctx) return;

    const targetColumn = ctx.columns.find((col) => col.title === targetStatus);
    if (!targetColumn) return;

    const allCards = this.noteService.getCardsForBoard(
      ctx.boardFolderPath,
      ctx.columns,
      ctx.cardOrder
    );

    const cardsByColumnId: Record<string, CardData[]> = {};
    const refsByColumnId: Record<string, OrderedCardRef[]> = {};
    for (const col of ctx.columns) {
      const colCards = allCards.filter((c) => c.status === col.title);
      cardsByColumnId[col.id] = colCards;
      refsByColumnId[col.id] = colCards.map((c) => ({
        path: c.path,
        fileName: c.file.name,
      }));
    }

    const requestedSet = new Set(movingFilePaths);
    const movingCards = collectMovingCardsInBoardOrder(
      ctx.columns,
      cardsByColumnId,
      requestedSet
    );
    if (movingCards.length === 0) return;

    const movingSet = new Set(movingCards.map((c) => c.path));
    const finalFileNameByOldPath = new Map<string, string>();
    let movedAcrossColumnCount = 0;

    for (const card of movingCards) {
      const oldPath = card.path;
      if (card.status !== targetStatus) {
        const movedFile = await this.noteService.moveCardToColumn(
          card.file,
          ctx.boardFolderPath,
          targetColumn
        );
        finalFileNameByOldPath.set(oldPath, movedFile.name);
        this.onReplaceSelectedPath(oldPath, movedFile.path);
        movedAcrossColumnCount++;
      } else {
        finalFileNameByOldPath.set(oldPath, card.file.name);
      }
    }

    const updatedOrders = planBatchCardOrder({
      columns: ctx.columns,
      cardsByColumnId: refsByColumnId,
      movingPaths: movingSet,
      targetColumnId: targetColumn.id,
      dropTarget,
      finalFileNameByOldPath,
    });

    let orderChanged = false;
    for (const [colId, nextNames] of Object.entries(updatedOrders)) {
      const prevNames = refsByColumnId[colId]?.map((r) => r.fileName) ?? [];
      if (
        prevNames.length !== nextNames.length ||
        prevNames.some((n, idx) => n !== nextNames[idx])
      ) {
        orderChanged = true;
      }
      this.onCardOrderChange(colId, nextNames);
    }

    if (movingCards.length === 1) {
      const only = movingCards[0];
      if (movedAcrossColumnCount > 0) {
        new Notice(`Moved "${only.title}" to ${targetStatus}`);
      } else if (orderChanged) {
        new Notice(`Reordered "${only.title}" in ${targetStatus}`);
      }
    } else if (movedAcrossColumnCount > 0) {
      new Notice(`Moved ${movingCards.length} notes to ${targetStatus}`);
    } else if (orderChanged) {
      new Notice(`Reordered ${movingCards.length} notes in ${targetStatus}`);
    }

    this.onBoardChange();
  }

  private async handleCardDrop(
    draggedFilePaths: readonly string[],
    targetStatus: string,
    dropTarget: CardDropTarget
  ) {
    const dragState = this.activeDrag;
    this.cleanupDragVisuals();
    this.activeDrag = null;

    if (!dragState || dragState.kind !== "card") return;

    try {
      await this.moveCardsBatch(draggedFilePaths, targetStatus, dropTarget);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Failed to update card: ${message}`);
    }
  }

  public cleanupDragVisuals() {
    this.removeDragGhost();
    if (this.columnSession) {
      this.detachColumnListeners(this.columnSession);
      this.columnSession.floatingEl?.remove();
      this.columnSession.placeholderEl?.remove();
      this.columnSession.columnEl.classList.remove("board-column-source-hidden");
      this.columnSession = null;
    }

    document.body.classList.remove("is-reordering-columns");
    this.clearDropIndicators();
    document.querySelectorAll(".is-dragging").forEach((el) => {
      el.classList.remove("is-dragging");
    });
    document.querySelectorAll(".column-drag-over").forEach((el) => {
      el.classList.remove("column-drag-over");
    });
  }

  public clearDropIndicators() {
    document
      .querySelectorAll(".drop-indicator-top, .drop-indicator-bottom")
      .forEach((el) => {
        el.classList.remove("drop-indicator-top", "drop-indicator-bottom");
      });
  }
}
