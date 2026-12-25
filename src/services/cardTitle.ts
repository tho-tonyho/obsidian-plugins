const DUPLICATE_SUFFIX_RE = /^(.+) \((\d+)\)$/;

export interface SiblingTitleIndex {
  readonly basenamesLower: ReadonlySet<string>;
  readonly stemCountsLower: ReadonlyMap<string, number>;
}

export function sanitizeCardFileBase(
  name: string,
  fallback = "Untitled Note"
): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned || fallback;
}

export function escapeYamlDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

export function pickUniqueFileName(options: {
  baseName: string;
  extension: string;
  existingNames: Iterable<string>;
  excludeName?: string;
}): string {
  const extSuffix = options.extension ? `.${options.extension}` : "";
  const excludedLower = options.excludeName?.toLowerCase();
  const occupiedLower = new Set<string>();

  for (const name of options.existingNames) {
    const lower = name.toLowerCase();
    if (excludedLower !== undefined && lower === excludedLower) {
      continue;
    }
    occupiedLower.add(lower);
  }

  let candidate = `${options.baseName}${extSuffix}`;
  let counter = 1;
  while (occupiedLower.has(candidate.toLowerCase())) {
    candidate = `${options.baseName} (${counter})${extSuffix}`;
    counter++;
  }
  return candidate;
}

export function needsTitleFrontmatter(options: {
  displayTitle: string;
  fileBasename: string;
}): boolean {
  return (
    options.fileBasename !== options.displayTitle ||
    DUPLICATE_SUFFIX_RE.test(options.displayTitle)
  );
}

export function buildSiblingTitleIndex(
  basenames: Iterable<string>
): SiblingTitleIndex {
  const basenamesLower = new Set<string>();
  const stemCountsLower = new Map<string, number>();

  for (const basename of basenames) {
    const lower = basename.toLowerCase();
    basenamesLower.add(lower);
    const match = basename.match(DUPLICATE_SUFFIX_RE);
    const stemLower = match ? match[1].toLowerCase() : lower;
    stemCountsLower.set(stemLower, (stemCountsLower.get(stemLower) ?? 0) + 1);
  }

  return { basenamesLower, stemCountsLower };
}

export function resolveCardDisplayTitle(options: {
  fileBasename: string;
  frontmatterTitle?: unknown;
  pendingTitle?: string;
  siblings?: SiblingTitleIndex;
}): string {
  if (
    typeof options.pendingTitle === "string" &&
    options.pendingTitle.trim().length > 0
  ) {
    return options.pendingTitle.trim();
  }

  if (
    typeof options.frontmatterTitle === "string" &&
    options.frontmatterTitle.trim().length > 0
  ) {
    return options.frontmatterTitle.trim();
  }

  const match = options.fileBasename.match(DUPLICATE_SUFFIX_RE);
  if (match && options.siblings) {
    const candidateBase = match[1];
    const lowerBase = candidateBase.toLowerCase();
    if (
      options.siblings.basenamesLower.has(lowerBase) ||
      (options.siblings.stemCountsLower.get(lowerBase) ?? 0) >= 2
    ) {
      return candidateBase;
    }
  }

  return options.fileBasename;
}

export function replaceFileInCardOrder(
  cardOrder: Record<string, string[]>,
  columnId: string,
  oldFileName: string,
  newFileName: string
): boolean {
  if (oldFileName === newFileName) return false;
  const list = cardOrder[columnId];
  if (!list || list.length === 0) return false;

  const idx = list.indexOf(oldFileName);
  if (idx === -1) return false;

  const next = list
    .map((item, i) => (i === idx ? newFileName : item))
    .filter((item, i, arr) => arr.indexOf(item) === i);
  cardOrder[columnId] = next;
  return true;
}

export function pinCardInColumnOrder(options: {
  cardOrder: Record<string, string[]>;
  columnId: string;
  currentColumnFileNames: readonly string[];
  oldFileName: string;
  newFileName: string;
}): boolean {
  const baseList =
    options.currentColumnFileNames.length > 0
      ? [...options.currentColumnFileNames]
      : [...(options.cardOrder[options.columnId] ?? [])];

  if (baseList.length === 0) return false;

  const oldIdx = baseList.indexOf(options.oldFileName);
  const newIdx = baseList.indexOf(options.newFileName);
  if (oldIdx === -1 && newIdx === -1) {
    return false;
  }

  const mapped =
    oldIdx !== -1
      ? baseList.map((name, idx) =>
          idx === oldIdx ? options.newFileName : name
        )
      : baseList;

  const keepIdx = oldIdx !== -1 ? oldIdx : newIdx;
  const nextList = mapped.filter(
    (name, idx) => name !== options.newFileName || idx === keepIdx
  );

  const existing = options.cardOrder[options.columnId];
  if (
    existing &&
    existing.length === nextList.length &&
    existing.every((name, idx) => name === nextList[idx])
  ) {
    return false;
  }

  options.cardOrder[options.columnId] = nextList;
  return true;
}
