import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { dedent } from "../src/sorter/chunker";
import {
  BOARD_FILE_EXTENSION,
  type BoardConfig,
  type StatusColumn,
  generateBoardId,
  serializeBoardConfig,
} from "../src/types";

export interface LegacyCard {
  title: string;
  checked: boolean;
  body: string;
}

export interface LegacyColumn {
  id: string;
  title: string;
  cards: LegacyCard[];
}

export interface LegacyBoard {
  name: string;
  columns: LegacyColumn[];
}

export interface PlannedCardFile {
  columnId: string;
  columnTitle: string;
  columnFolder: string;
  fileName: string;
  relativePath: string;
  content: string;
}

export interface ConversionPlan {
  boardName: string;
  boardFileName: string;
  boardFolderName: string;
  boardConfig: BoardConfig;
  cards: PlannedCardFile[];
}

export interface WriteResult {
  boardPath: string;
  boardFolderPath: string;
  created: string[];
  unchanged: string[];
  skipped: string[];
  overwritten: string[];
}

export interface PlanBoardOptions {
  vaultFolder?: string;
  statusProperty?: string;
  existingBoard?: BoardConfig;
  colors?: readonly string[];
}

export interface WriteBoardOptions {
  dryRun?: boolean;
  overwrite?: boolean;
}

export const DEFAULT_COLUMN_COLORS: readonly string[] = [
  "#e06c75",
  "#e5c07b",
  "#98c379",
  "#61afef",
  "#c678dd",
  "#56b6c2",
  "#d19a66",
];

function stripFrontmatter(markdown: string): string {
  const match = markdown.match(/^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/);
  return match ? markdown.slice(match[0].length) : markdown;
}

function stripKanbanSettings(markdown: string): string {
  return markdown.replace(/%%[ \t]*kanban:settings[\s\S]*?%%/g, "");
}

function slugifyColumnId(title: string, usedIds: Set<string>): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "column";

  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }

  let suffix = 2;
  while (usedIds.has(`${base}-${suffix}`)) {
    suffix++;
  }
  const unique = `${base}-${suffix}`;
  usedIds.add(unique);
  return unique;
}

export function sanitizeName(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned || fallback;
}

function escapeYamlDoubleQuoted(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function parseLegacyKanban(
  markdown: string,
  fallbackName: string
): LegacyBoard {
  const normalized = stripKanbanSettings(
    stripFrontmatter(markdown.replace(/\r\n?/g, "\n"))
  );

  let boardName: string | null = null;
  const columns: LegacyColumn[] = [];
  const usedColumnIds = new Set<string>();

  let currentColumn: LegacyColumn | null = null;
  let currentCard: { title: string; checked: boolean; bodyLines: string[] } | null =
    null;

  const flushCard = () => {
    if (!currentColumn || !currentCard) return;
    currentColumn.cards.push({
      title: currentCard.title,
      checked: currentCard.checked,
      body: dedent(currentCard.bodyLines.join("\n")),
    });
    currentCard = null;
  };

  for (const line of normalized.split("\n")) {
    const h1Match = line.match(/^#\s+(.+)$/);
    if (h1Match && boardName === null) {
      boardName = h1Match[1].trim();
      continue;
    }

    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match) {
      flushCard();
      const title = h2Match[1].trim();
      currentColumn = {
        id: slugifyColumnId(title, usedColumnIds),
        title,
        cards: [],
      };
      columns.push(currentColumn);
      continue;
    }

    if (!currentColumn) continue;

    const cardMatch = line.match(/^- \[([ xX])\]\s+(.*)$/);
    if (cardMatch) {
      flushCard();
      currentCard = {
        title: cardMatch[2].trim(),
        checked: cardMatch[1].toLowerCase() === "x",
        bodyLines: [],
      };
      continue;
    }

    if (currentCard) {
      currentCard.bodyLines.push(line);
    }
  }

  flushCard();

  return {
    name: boardName || fallbackName.trim() || "Board",
    columns,
  };
}

export function planBoardConversion(
  board: LegacyBoard,
  options: PlanBoardOptions = {}
): ConversionPlan {
  const palette =
    options.colors && options.colors.length > 0
      ? options.colors
      : DEFAULT_COLUMN_COLORS;
  const statusProperty = options.statusProperty?.trim() || "status";
  const existingBoard = options.existingBoard;

  const existingColumnsById = new Map<string, StatusColumn>();
  if (existingBoard) {
    for (const col of existingBoard.columns) {
      existingColumnsById.set(col.id, col);
    }
  }

  const boardName = board.name.trim() || "Board";
  const boardFolderName = sanitizeName(boardName, "Board");
  const boardFileName = `${boardFolderName}.${BOARD_FILE_EXTENSION}`;

  const normalizedVaultFolder =
    options.vaultFolder?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  const boardFolder = normalizedVaultFolder
    ? `${normalizedVaultFolder}/${boardFolderName}`
    : boardFolderName;

  const boardId =
    existingBoard?.id && existingBoard.id.trim().length > 0
      ? existingBoard.id.trim()
      : generateBoardId();

  const columns: StatusColumn[] = [];
  const cardOrder: Record<string, string[]> = {};
  const plannedCards: PlannedCardFile[] = [];

  for (let i = 0; i < board.columns.length; i++) {
    const col = board.columns[i];
    const existingCol = existingColumnsById.get(col.id);
    const color = existingCol?.color || palette[i % palette.length];

    columns.push({
      id: col.id,
      title: col.title,
      color,
    });

    const columnFolder = sanitizeName(col.title, col.id);
    const usedNames = new Set<string>();
    const orderedFileNames: string[] = [];

    for (const card of col.cards) {
      const baseName = sanitizeName(card.title, "Untitled Note");
      let fileName = `${baseName}.md`;
      let counter = 1;
      // Case-insensitive collision check for macOS APFS/HFS+ filesystems.
      while (usedNames.has(fileName.toLowerCase())) {
        fileName = `${baseName} (${counter}).md`;
        counter++;
      }
      usedNames.add(fileName.toLowerCase());
      orderedFileNames.push(fileName);

      const frontmatterLines = [
        "---",
        `${statusProperty}: "${escapeYamlDoubleQuoted(col.title)}"`,
      ];
      if (card.checked) {
        frontmatterLines.push("completed: true");
      }
      frontmatterLines.push("---");

      const content =
        card.body.length > 0
          ? `${frontmatterLines.join("\n")}\n\n${card.body}\n`
          : `${frontmatterLines.join("\n")}\n`;

      plannedCards.push({
        columnId: col.id,
        columnTitle: col.title,
        columnFolder,
        fileName,
        relativePath: path.posix.join(boardFolderName, columnFolder, fileName),
        content,
      });
    }

    if (orderedFileNames.length > 0) {
      cardOrder[col.id] = orderedFileNames;
    }
  }

  const boardConfig: BoardConfig = {
    id: boardId,
    folder: boardFolder,
    columns,
    ...(Object.keys(cardOrder).length > 0 ? { cardOrder } : {}),
  };

  return {
    boardName,
    boardFileName,
    boardFolderName,
    boardConfig,
    cards: plannedCards,
  };
}

export function writeBoardConversion(
  plan: ConversionPlan,
  outDir: string,
  options: WriteBoardOptions = {}
): WriteResult {
  const dryRun = options.dryRun ?? false;
  const overwrite = options.overwrite ?? false;

  const boardPath = path.join(outDir, plan.boardFileName);
  const boardFolderPath = path.join(outDir, plan.boardFolderName);

  const created: string[] = [];
  const unchanged: string[] = [];
  const skipped: string[] = [];
  const overwritten: string[] = [];

  if (!dryRun) {
    mkdirSync(outDir, { recursive: true });
    mkdirSync(boardFolderPath, { recursive: true });

    for (const column of plan.boardConfig.columns) {
      const colFolder = sanitizeName(column.title, column.id);
      mkdirSync(path.join(boardFolderPath, colFolder), { recursive: true });
    }

    const serializedBoard = serializeBoardConfig(plan.boardConfig);
    const existingBoardRaw = existsSync(boardPath)
      ? readFileSync(boardPath, "utf8")
      : null;
    if (existingBoardRaw !== serializedBoard) {
      writeFileSync(boardPath, serializedBoard, "utf8");
    }
  }

  for (const card of plan.cards) {
    const targetPath = path.join(outDir, card.relativePath);
    if (!existsSync(targetPath)) {
      if (!dryRun) {
        mkdirSync(path.dirname(targetPath), { recursive: true });
        writeFileSync(targetPath, card.content, "utf8");
      }
      created.push(card.relativePath);
      continue;
    }

    const existingContent = readFileSync(targetPath, "utf8");
    if (existingContent === card.content) {
      unchanged.push(card.relativePath);
      continue;
    }

    if (overwrite) {
      if (!dryRun) {
        writeFileSync(targetPath, card.content, "utf8");
      }
      overwritten.push(card.relativePath);
    } else {
      skipped.push(card.relativePath);
    }
  }

  return {
    boardPath,
    boardFolderPath,
    created,
    unchanged,
    skipped,
    overwritten,
  };
}
