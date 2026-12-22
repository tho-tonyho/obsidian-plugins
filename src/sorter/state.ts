import {
  DEFAULT_SORTER_SETTINGS,
  INBOX_ID,
  MAX_EXAMPLES,
  MAX_LEDGER,
  type Destination,
  type SorterSettings,
  type Target,
} from "./types";

const MAX_EXAMPLE_LENGTH = 120;

export function hasFiled(settings: SorterSettings, hash: string): boolean {
  return settings.filed.includes(hash);
}

export function recordFiled(settings: SorterSettings, hash: string): void {
  if (hasFiled(settings, hash)) return;
  settings.filed.push(hash);
  if (settings.filed.length > MAX_LEDGER) {
    settings.filed.splice(0, settings.filed.length - MAX_LEDGER);
  }
}

export function recordCorrection(
  settings: SorterSettings,
  destinationId: string,
  text: string
): void {
  const destination = settings.destinations.find((d) => d.id === destinationId);
  if (!destination) return;
  const example = text.replace(/\s+/g, " ").trim().slice(0, MAX_EXAMPLE_LENGTH);
  if (example === "") return;
  destination.examples = [example, ...destination.examples.filter((e) => e !== example)].slice(
    0,
    MAX_EXAMPLES
  );
}

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function parseTarget(value: unknown): Target | null {
  if (!isDict(value)) return null;
  switch (value.kind) {
    case "append":
      return typeof value.notePath === "string"
        ? { kind: "append", notePath: value.notePath }
        : null;
    case "folder":
      return typeof value.folderPath === "string"
        ? { kind: "folder", folderPath: value.folderPath }
        : null;
    case "board":
      return typeof value.boardPath === "string" && typeof value.columnId === "string"
        ? { kind: "board", boardPath: value.boardPath, columnId: value.columnId }
        : null;
    default:
      return null;
  }
}

function parseDestination(value: unknown): Destination | null {
  if (!isDict(value)) return null;
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  const target = parseTarget(value.target);
  if (!target) return null;
  return {
    id: value.id,
    name: value.name,
    description: typeof value.description === "string" ? value.description : "",
    target,
    prefixes: strings(value.prefixes),
    examples: strings(value.examples),
  };
}

export function mergeSorterSettings(saved: unknown): SorterSettings {
  const settings: SorterSettings = {
    ...DEFAULT_SORTER_SETTINGS,
    destinations: [],
    filed: [],
  };
  if (!isDict(saved)) return settings;

  if (typeof saved.ollamaUrl === "string") settings.ollamaUrl = saved.ollamaUrl;
  if (typeof saved.model === "string") settings.model = saved.model;
  if (typeof saved.inboxPath === "string") settings.inboxPath = saved.inboxPath;
  if (typeof saved.archiveFolder === "string") settings.archiveFolder = saved.archiveFolder;
  if (typeof saved.archiveAfterSort === "boolean") settings.archiveAfterSort = saved.archiveAfterSort;
  settings.filed = strings(saved.filed);

  if (Array.isArray(saved.destinations)) {
    const seen = new Set<string>([INBOX_ID]);
    for (const raw of saved.destinations) {
      const destination = parseDestination(raw);
      if (!destination || seen.has(destination.id)) continue;
      seen.add(destination.id);
      settings.destinations.push(destination);
    }
  }
  return settings;
}
