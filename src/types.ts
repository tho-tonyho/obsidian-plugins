import { TFile } from "obsidian";
import { DEFAULT_SORTER_SETTINGS, SorterSettings } from "./sorter/types";

export const BOARD_FILE_EXTENSION = "board";

export interface CardEmojiOption {
  readonly emoji: string;
  readonly label: string;
}

export const CARD_EMOJI_OPTIONS: readonly CardEmojiOption[] = [
  { emoji: "✅", label: "Check mark" },
  { emoji: "❌", label: "Cross mark" },
  { emoji: "🟪", label: "Purple square" },
  { emoji: "🟥", label: "Red square" },
  { emoji: "🟦", label: "Blue square" },
  { emoji: "⬜", label: "White square" },
];

export interface StatusColumn {
  id: string;
  title: string;
  color?: string;
  collapsed?: boolean;
}

export interface BoardConfig {
  id: string;
  folder?: string;
  columns: StatusColumn[];
  cardOrder?: Record<string, string[]>;
}

export function generateBoardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `board_${crypto.randomUUID()}`;
  }
  return `board_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface BoardContext {
  boardFolderPath: string;
  columns: StatusColumn[];
  cardOrder: Record<string, string[]>;
}

export interface StatusBoardSettings {
  boardsRootFolder: string;
  boardFolders: Record<string, string>;
  statusProperty: string;
  columns: StatusColumn[];
  showTags: boolean;
  showPreview: boolean;
  sorter: SorterSettings;
}

export const DEFAULT_COLUMNS: StatusColumn[] = [
  { id: "todo", title: "To Do", color: "#e06c75" },
  { id: "in-progress", title: "In Progress", color: "#e5c07b" },
  { id: "done", title: "Done", color: "#98c379" },
];

export const DEFAULT_SETTINGS: StatusBoardSettings = {
  boardsRootFolder: "Kanban Boards",
  boardFolders: {},
  statusProperty: "status",
  columns: DEFAULT_COLUMNS.map((col) => ({ ...col })),
  showTags: true,
  showPreview: true,
  sorter: { ...DEFAULT_SORTER_SETTINGS, destinations: [], filed: [] },
};

export interface CardData {
  file: TFile;
  path: string;
  title: string;
  emoji?: string;
  hasContent: boolean;
  status: string;
  tags: string[];
  preview: string;
  mtime: number;
  frontmatter: Record<string, unknown>;
}

export type ActiveDrag =
  | {
      kind: "card";
      filePaths: string[];
      primaryFilePath: string;
      sourceStatus: string;
    }
  | {
      kind: "column";
      columnId: string;
      sourceIndex: number;
    };

function isStatusColumn(value: unknown): value is StatusColumn {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.title === "string" &&
    candidate.title.trim().length > 0 &&
    (candidate.color === undefined || typeof candidate.color === "string") &&
    (candidate.collapsed === undefined || typeof candidate.collapsed === "boolean")
  );
}

function parseCardOrder(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [key, list] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(list)) {
      const names = list.filter((item): item is string => typeof item === "string");
      if (names.length > 0) {
        result[key] = names;
      }
    }
  }
  return result;
}

export function cloneColumns(columns: StatusColumn[]): StatusColumn[] {
  return columns.map((col) => ({ ...col }));
}

export function parseBoardConfig(
  raw: string,
  fallbackColumns: StatusColumn[]
): BoardConfig {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { id: "", columns: cloneColumns(fallbackColumns), cardOrder: {} };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const id =
        typeof record.id === "string" && record.id.trim().length > 0
          ? record.id.trim()
          : "";
      const folder =
        typeof record.folder === "string" && record.folder.trim().length > 0
          ? record.folder.trim()
          : undefined;
      const cardOrder = parseCardOrder(record.cardOrder);
      if (Array.isArray(record.columns)) {
        const validColumns = record.columns.filter(isStatusColumn);
        if (validColumns.length > 0) {
          return { id, folder, columns: cloneColumns(validColumns), cardOrder };
        }
      }
      return { id, folder, columns: cloneColumns(fallbackColumns), cardOrder };
    }
  } catch {
    // Fall back to default columns if board JSON is malformed
  }

  return { id: "", columns: cloneColumns(fallbackColumns), cardOrder: {} };
}

export function serializeBoardConfig(config: BoardConfig): string {
  const payload: BoardConfig = {
    id: config.id || generateBoardId(),
    columns: config.columns,
  };
  if (config.folder && config.folder.trim().length > 0) {
    payload.folder = config.folder.trim();
  }
  if (config.cardOrder && Object.keys(config.cardOrder).length > 0) {
    payload.cardOrder = config.cardOrder;
  }
  return JSON.stringify(payload, null, 2) + "\n";
}
