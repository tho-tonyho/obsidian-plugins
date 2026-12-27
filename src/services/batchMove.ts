export interface OrderedCardRef {
  readonly path: string;
  readonly fileName: string;
}

export type CardDropTarget =
  | {
      readonly kind: "card";
      readonly targetPath: string;
      readonly position: "before" | "after";
    }
  | {
      readonly kind: "end";
    };

export interface RectLike {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function rectsIntersect(a: RectLike, b: RectLike): boolean {
  return (
    a.left <= b.right &&
    a.right >= b.left &&
    a.top <= b.bottom &&
    a.bottom >= b.top
  );
}

export function normalizeRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): RectLike {
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    right: Math.max(x1, x2),
    bottom: Math.max(y1, y2),
  };
}

export function computeShiftRangePaths(options: {
  columnPaths: readonly string[];
  anchorPath: string | null;
  clickedPath: string;
}): string[] {
  const clickedIdx = options.columnPaths.indexOf(options.clickedPath);
  if (clickedIdx === -1) {
    return [options.clickedPath];
  }
  if (!options.anchorPath) {
    return [options.clickedPath];
  }
  const anchorIdx = options.columnPaths.indexOf(options.anchorPath);
  if (anchorIdx === -1) {
    return [options.clickedPath];
  }
  const start = Math.min(anchorIdx, clickedIdx);
  const end = Math.max(anchorIdx, clickedIdx);
  return options.columnPaths.slice(start, end + 1);
}

export function collectMovingCardsInBoardOrder<T extends { readonly path: string }>(
  columns: readonly { readonly id: string }[],
  cardsByColumnId: Readonly<Record<string, readonly T[]>>,
  movingPaths: ReadonlySet<string>
): T[] {
  const ordered: T[] = [];
  for (const col of columns) {
    const colCards = cardsByColumnId[col.id] ?? [];
    for (const card of colCards) {
      if (movingPaths.has(card.path)) {
        ordered.push(card);
      }
    }
  }
  return ordered;
}

export function planBatchCardOrder(options: {
  columns: readonly { readonly id: string }[];
  cardsByColumnId: Readonly<Record<string, readonly OrderedCardRef[]>>;
  movingPaths: ReadonlySet<string>;
  targetColumnId: string;
  dropTarget: CardDropTarget;
  finalFileNameByOldPath?: ReadonlyMap<string, string>;
}): Record<string, string[]> {
  const movingOrdered = collectMovingCardsInBoardOrder(
    options.columns,
    options.cardsByColumnId,
    options.movingPaths
  );
  if (movingOrdered.length === 0) {
    return {};
  }

  const targetOriginal = options.cardsByColumnId[options.targetColumnId] ?? [];
  let rawTargetIndex = targetOriginal.length;
  if (options.dropTarget.kind === "card") {
    const targetPath = options.dropTarget.targetPath;
    const foundIdx = targetOriginal.findIndex((c) => c.path === targetPath);
    if (foundIdx !== -1) {
      rawTargetIndex =
        options.dropTarget.position === "before" ? foundIdx : foundIdx + 1;
    }
  }

  let removedBeforeTarget = 0;
  for (let i = 0; i < rawTargetIndex && i < targetOriginal.length; i++) {
    if (options.movingPaths.has(targetOriginal[i].path)) {
      removedBeforeTarget++;
    }
  }

  const remainingTarget = targetOriginal
    .filter((c) => !options.movingPaths.has(c.path))
    .map((c) => c.fileName);

  const clampedIndex = Math.max(
    0,
    Math.min(rawTargetIndex - removedBeforeTarget, remainingTarget.length)
  );

  const movedFileNames = movingOrdered.map(
    (c) => options.finalFileNameByOldPath?.get(c.path) ?? c.fileName
  );

  const nextTargetNames = [...remainingTarget];
  nextTargetNames.splice(clampedIndex, 0, ...movedFileNames);

  const updatedOrders: Record<string, string[]> = {
    [options.targetColumnId]: nextTargetNames,
  };

  for (const col of options.columns) {
    if (col.id === options.targetColumnId) continue;
    const colCards = options.cardsByColumnId[col.id] ?? [];
    if (colCards.some((c) => options.movingPaths.has(c.path))) {
      updatedOrders[col.id] = colCards
        .filter((c) => !options.movingPaths.has(c.path))
        .map((c) => c.fileName);
    }
  }

  return updatedOrders;
}
