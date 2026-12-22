import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as path from "node:path";
import {
  type LegacyBoard,
  type LegacyColumn,
  sanitizeName,
} from "./kanban-converter";

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export interface ParsedNotionCard {
  title: string;
  properties: Record<string, string>;
  body: string;
}

export interface NotionBoardSource {
  boardName: string;
  csvPath: string;
  cardsDir: string | null;
}

export interface PlannedAttachment {
  sourcePath: string;
  relativeDestPath: string;
}

export interface LoadNotionBoardOptions {
  groupBy?: string;
  emptyColumnName?: string;
}

export interface LoadedNotionBoard {
  board: LegacyBoard;
  attachments: PlannedAttachment[];
}

export interface WriteAttachmentsOptions {
  dryRun?: boolean;
  overwrite?: boolean;
}

export interface AttachmentWriteResult {
  created: string[];
  unchanged: string[];
  overwritten: string[];
  skipped: string[];
}

const DEFAULT_IGNORE_DIRS = new Set(["export"]);
const NOTION_ID_SUFFIX_RE = / [0-9a-f]{32}(?:_all)?$/i;
const PROPERTY_LINE_RE = /^([A-Za-z0-9 _-]+):\s*(.*)$/;
const MARKDOWN_LINK_RE = /(!?\[[^\]]*\])\(([^)]+)\)/g;

export function parseCsv(text: string): ParsedCsv {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (input.length === 0) {
    return { headers: [], rows: [] };
  }

  const records: string[][] = [];
  let currentRecord: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }

    if (ch === ",") {
      currentRecord.push(field);
      field = "";
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i++;
      }
      currentRecord.push(field);
      records.push(currentRecord);
      currentRecord = [];
      field = "";
      continue;
    }

    field += ch;
  }

  if (field.length > 0 || currentRecord.length > 0) {
    currentRecord.push(field);
    records.push(currentRecord);
  }

  const nonEmptyRecords = records.filter(
    (rec) => !(rec.length === 1 && rec[0] === "")
  );

  if (nonEmptyRecords.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmptyRecords[0];
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < nonEmptyRecords.length; r++) {
    const rec = nonEmptyRecords[r];
    if (rec.every((cell) => cell === "")) {
      continue;
    }
    const row: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      row[headers[c]] = rec[c] ?? "";
    }
    rows.push(row);
  }

  return { headers, rows };
}

export function parseNotionCardMarkdown(markdown: string): ParsedNotionCard {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let index = 0;
  let title = "";

  if (lines.length > 0) {
    const titleMatch = lines[0].match(/^#\s+(.*)$/);
    if (titleMatch) {
      title = titleMatch[1].trim();
      index = 1;
    }
  }

  while (index < lines.length && lines[index].trim() === "") {
    index++;
  }

  const properties: Record<string, string> = {};
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      break;
    }
    const propMatch = line.match(PROPERTY_LINE_RE);
    if (!propMatch) {
      break;
    }
    const key = propMatch[1].trim();
    if (/^http/i.test(key)) {
      break;
    }
    properties[key] = propMatch[2].trim();
    index++;
  }

  const bodyLines = lines.slice(index);
  let start = 0;
  while (start < bodyLines.length && bodyLines[start].trim() === "") {
    start++;
  }
  let end = bodyLines.length;
  while (end > start && bodyLines[end - 1].trim() === "") {
    end--;
  }

  return {
    title,
    properties,
    body: bodyLines.slice(start, end).join("\n"),
  };
}

export function stripNotionId(name: string): string {
  return name.replace(NOTION_ID_SUFFIX_RE, "");
}

export function discoverNotionBoards(
  rootDir: string,
  ignoreDirNames: Set<string> = DEFAULT_IGNORE_DIRS
): NotionBoardSource[] {
  const resolvedRoot = path.resolve(rootDir);
  if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
    return [];
  }

  const sources: NotionBoardSource[] = [];

  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    const csvByBoard = new Map<string, string[]>();
    const subdirs = new Map<string, string>();

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || ignoreDirNames.has(entry.name)) {
          continue;
        }
        subdirs.set(entry.name, path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".csv")) {
        const stem = entry.name.slice(0, -4);
        const boardName = stripNotionId(stem).trim();
        if (!boardName) continue;
        const list = csvByBoard.get(boardName) ?? [];
        list.push(path.join(dir, entry.name));
        csvByBoard.set(boardName, list);
      }
    }

    const claimedCardDirs = new Set<string>();

    for (const [boardName, csvPaths] of csvByBoard) {
      csvPaths.sort((a, b) => {
        const aAll = /_all\.csv$/i.test(a) ? 0 : 1;
        const bAll = /_all\.csv$/i.test(b) ? 0 : 1;
        if (aAll !== bAll) return aAll - bAll;
        return a.localeCompare(b);
      });

      let cardsDir: string | null = subdirs.get(boardName) ?? null;
      if (!cardsDir) {
        const lowerBoard = boardName.toLowerCase();
        for (const [subName, subPath] of subdirs) {
          if (subName.toLowerCase() === lowerBoard) {
            cardsDir = subPath;
            break;
          }
        }
      }

      if (cardsDir) {
        claimedCardDirs.add(cardsDir);
      }

      sources.push({
        boardName,
        csvPath: csvPaths[0],
        cardsDir,
      });
    }

    for (const subPath of subdirs.values()) {
      if (!claimedCardDirs.has(subPath)) {
        walk(subPath);
      }
    }
  };

  walk(resolvedRoot);
  sources.sort((a, b) => a.boardName.localeCompare(b.boardName));
  return sources;
}

function normalizeMatchKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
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

function getPropertyCaseInsensitive(
  props: Record<string, string>,
  key: string | null
): string {
  if (!key) return "";
  if (key in props) return props[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(props)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return "";
}

function rewriteCardLinks(
  body: string,
  cardsDir: string | null,
  boardFolderName: string,
  attachmentsByDest: Map<string, PlannedAttachment>
): string {
  if (!cardsDir || !body) {
    return body;
  }

  return body.replace(
    MARKDOWN_LINK_RE,
    (fullMatch: string, label: string, rawTarget: string): string => {
      const trimmed = rawTarget.trim();
      if (
        !trimmed ||
        /^(?:https?:\/\/|mailto:|#)/i.test(trimmed)
      ) {
        return fullMatch;
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(trimmed);
      } catch {
        decoded = trimmed;
      }

      const candidatePath = path.join(cardsDir, decoded);
      if (!existsSync(candidatePath) || !statSync(candidatePath).isFile()) {
        return fullMatch;
      }

      const normalizedDecoded = decoded.replace(/\\/g, "/").replace(/^\/+/, "");
      const relativeDestPath = path.posix.join(
        boardFolderName,
        "attachments",
        normalizedDecoded
      );

      if (!attachmentsByDest.has(relativeDestPath)) {
        attachmentsByDest.set(relativeDestPath, {
          sourcePath: candidatePath,
          relativeDestPath,
        });
      }

      return `${label}(../attachments/${trimmed})`;
    }
  );
}

interface MarkdownCardEntry {
  fileName: string;
  stem: string;
  parsed: ParsedNotionCard;
  matched: boolean;
}

export function loadNotionBoard(
  source: NotionBoardSource,
  options: LoadNotionBoardOptions = {}
): LoadedNotionBoard {
  const emptyColumnName = options.emptyColumnName ?? "No Status";
  const csvRaw = readFileSync(source.csvPath, "utf8");
  const { headers, rows } = parseCsv(csvRaw);

  const titleHeader =
    headers.find((h) => /^name$/i.test(h)) ?? headers[0] ?? "Name";

  let groupHeader: string | null = null;
  if (options.groupBy) {
    groupHeader =
      headers.find((h) => h === options.groupBy) ??
      headers.find((h) => h.toLowerCase() === options.groupBy!.toLowerCase()) ??
      options.groupBy;
  } else {
    groupHeader = headers.find((h) => /^(status|tags?)$/i.test(h)) ?? null;
  }

  const mdEntries: MarkdownCardEntry[] = [];
  if (source.cardsDir && existsSync(source.cardsDir)) {
    const dirEntries = readdirSync(source.cardsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md"))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of dirEntries) {
      const fullPath = path.join(source.cardsDir, entry.name);
      const parsed = parseNotionCardMarkdown(readFileSync(fullPath, "utf8"));
      const stem = stripNotionId(entry.name.slice(0, -3));
      mdEntries.push({
        fileName: entry.name,
        stem,
        parsed,
        matched: false,
      });
    }
  }

  const boardFolderName = sanitizeName(source.boardName, "Board");
  const attachmentsByDest = new Map<string, PlannedAttachment>();
  const columnsByTitle = new Map<string, LegacyColumn>();
  const columns: LegacyColumn[] = [];
  const usedColumnIds = new Set<string>();

  const getOrCreateColumn = (rawColumnTitle: string): LegacyColumn => {
    const colTitle = rawColumnTitle.trim() || emptyColumnName;
    const existing = columnsByTitle.get(colTitle);
    if (existing) return existing;
    const created: LegacyColumn = {
      id: slugifyColumnId(colTitle, usedColumnIds),
      title: colTitle,
      cards: [],
    };
    columnsByTitle.set(colTitle, created);
    columns.push(created);
    return created;
  };

  const findMatchingMd = (
    rowTitle: string,
    rowGroup: string
  ): MarkdownCardEntry | null => {
    const targetTitle = normalizeMatchKey(rowTitle);
    const targetGroup = normalizeMatchKey(rowGroup);

    // 1. Exact normalized title + matching group value
    for (const entry of mdEntries) {
      if (entry.matched) continue;
      if (normalizeMatchKey(entry.parsed.title) !== targetTitle) continue;
      const entryGroup = normalizeMatchKey(
        getPropertyCaseInsensitive(entry.parsed.properties, groupHeader)
      );
      if (entryGroup === targetGroup) {
        entry.matched = true;
        return entry;
      }
    }

    // 2. Filename-stem match + matching group value
    for (const entry of mdEntries) {
      if (entry.matched) continue;
      if (normalizeMatchKey(entry.stem) !== targetTitle) continue;
      const entryGroup = normalizeMatchKey(
        getPropertyCaseInsensitive(entry.parsed.properties, groupHeader)
      );
      if (entryGroup === targetGroup) {
        entry.matched = true;
        return entry;
      }
    }

    // 3. Title or filename-stem match ignoring group value
    for (const entry of mdEntries) {
      if (entry.matched) continue;
      if (
        normalizeMatchKey(entry.parsed.title) === targetTitle ||
        normalizeMatchKey(entry.stem) === targetTitle
      ) {
        entry.matched = true;
        return entry;
      }
    }

    return null;
  };

  const buildCardBody = (
    csvRow: Record<string, string> | null,
    mdCard: ParsedNotionCard | null
  ): string => {
    const skipKeys = new Set<string>([titleHeader.toLowerCase()]);
    if (groupHeader) {
      skipKeys.add(groupHeader.toLowerCase());
    }

    const propLines: string[] = [];
    const seenKeys = new Set<string>();

    if (csvRow) {
      for (const header of headers) {
        const lower = header.toLowerCase();
        if (skipKeys.has(lower) || seenKeys.has(lower)) continue;
        seenKeys.add(lower);
        const val =
          (csvRow[header] ?? "").trim() ||
          (mdCard ? getPropertyCaseInsensitive(mdCard.properties, header).trim() : "");
        if (val) {
          propLines.push(`${header}: ${val}`);
        }
      }
    }

    if (mdCard) {
      for (const [key, rawVal] of Object.entries(mdCard.properties)) {
        const lower = key.toLowerCase();
        if (skipKeys.has(lower) || seenKeys.has(lower)) continue;
        seenKeys.add(lower);
        const val = rawVal.trim();
        if (val) {
          propLines.push(`${key}: ${val}`);
        }
      }
    }

    const rewrittenBody = mdCard
      ? rewriteCardLinks(
          mdCard.body,
          source.cardsDir,
          boardFolderName,
          attachmentsByDest
        )
      : "";

    if (propLines.length > 0 && rewrittenBody.length > 0) {
      return `${propLines.join("\n")}\n\n${rewrittenBody}`;
    }
    if (propLines.length > 0) {
      return propLines.join("\n");
    }
    return rewrittenBody;
  };

  for (const row of rows) {
    const rawTitle = (row[titleHeader] ?? "").trim();
    const rawGroup = groupHeader ? (row[groupHeader] ?? "").trim() : "";
    const matchedMd = findMatchingMd(rawTitle, rawGroup);
    const cardTitle = rawTitle || matchedMd?.parsed.title || "Untitled";
    const column = getOrCreateColumn(rawGroup);

    column.cards.push({
      title: cardTitle,
      checked: false,
      body: buildCardBody(row, matchedMd?.parsed ?? null),
    });
  }

  for (const entry of mdEntries) {
    if (entry.matched) continue;
    const rawGroup = getPropertyCaseInsensitive(
      entry.parsed.properties,
      groupHeader
    );
    const column = getOrCreateColumn(rawGroup);
    const cardTitle = entry.parsed.title || entry.stem || "Untitled";
    column.cards.push({
      title: cardTitle,
      checked: false,
      body: buildCardBody(null, entry.parsed),
    });
  }

  return {
    board: {
      name: source.boardName,
      columns,
    },
    attachments: Array.from(attachmentsByDest.values()),
  };
}

export function writeAttachments(
  attachments: PlannedAttachment[],
  outDir: string,
  options: WriteAttachmentsOptions = {}
): AttachmentWriteResult {
  const dryRun = options.dryRun ?? false;
  const overwrite = options.overwrite ?? false;

  const created: string[] = [];
  const unchanged: string[] = [];
  const overwritten: string[] = [];
  const skipped: string[] = [];

  for (const attachment of attachments) {
    const destPath = path.join(outDir, attachment.relativeDestPath);
    const srcBuf = readFileSync(attachment.sourcePath);

    if (!existsSync(destPath)) {
      if (!dryRun) {
        mkdirSync(path.dirname(destPath), { recursive: true });
        writeFileSync(destPath, srcBuf);
      }
      created.push(attachment.relativeDestPath);
      continue;
    }

    const destBuf = readFileSync(destPath);
    if (Buffer.compare(srcBuf, destBuf) === 0) {
      unchanged.push(attachment.relativeDestPath);
      continue;
    }

    if (overwrite) {
      if (!dryRun) {
        writeFileSync(destPath, srcBuf);
      }
      overwritten.push(attachment.relativeDestPath);
    } else {
      skipped.push(attachment.relativeDestPath);
    }
  }

  return {
    created,
    unchanged,
    overwritten,
    skipped,
  };
}
