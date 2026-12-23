import { HiddenRule, normalizePattern } from "./types";

const FILE_EXPLORER_SCOPE =
  '.workspace-leaf-content[data-type="file-explorer"]';

export function escapeCssAttrValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]/g, "");
}

export function parseRule(rawInput: string): HiddenRule | null {
  const cleaned = normalizePattern(rawInput);
  if (!cleaned) return null;

  if (cleaned.startsWith("**/") && cleaned.length > 3) {
    const name = normalizePattern(cleaned.slice(3));
    if (!name) return null;
    return { kind: "nameAnywhere", raw: cleaned, name };
  }

  if (cleaned.startsWith("*.") && cleaned.length > 2 && !cleaned.includes("/")) {
    return { kind: "extension", raw: cleaned, ext: cleaned.slice(1) };
  }

  if (
    cleaned.startsWith(".") &&
    cleaned.length > 1 &&
    !cleaned.includes("/") &&
    !cleaned.includes("*")
  ) {
    return { kind: "extension", raw: cleaned, ext: cleaned };
  }

  if (cleaned.startsWith("*") && cleaned.endsWith("*") && cleaned.length > 2) {
    const fragment = cleaned.slice(1, -1);
    if (!fragment) return null;
    return { kind: "contains", raw: cleaned, fragment };
  }

  return { kind: "exact", raw: cleaned, path: cleaned };
}

export function ruleLabel(rule: HiddenRule): string {
  switch (rule.kind) {
    case "exact":
      return "Path";
    case "nameAnywhere":
      return "Name anywhere";
    case "extension":
      return "Extension";
    case "contains":
      return "Contains";
    default: {
      const _exhaustive: never = rule;
      return _exhaustive;
    }
  }
}

export function matchesPath(rule: HiddenRule, vaultPath: string): boolean {
  const normalized = normalizePattern(vaultPath);
  switch (rule.kind) {
    case "exact":
      return normalized === rule.path;
    case "nameAnywhere":
      return normalized === rule.name || normalized.endsWith(`/${rule.name}`);
    case "extension":
      return normalized.toLowerCase().endsWith(rule.ext.toLowerCase());
    case "contains":
      return normalized.includes(rule.fragment);
    default: {
      const _exhaustive: never = rule;
      return _exhaustive;
    }
  }
}

function attributeMatchersForRule(rule: HiddenRule): string[] {
  switch (rule.kind) {
    case "exact": {
      const escaped = escapeCssAttrValue(rule.path);
      return [`[data-path="${escaped}"]`];
    }
    case "nameAnywhere": {
      const escaped = escapeCssAttrValue(rule.name);
      return [`[data-path="${escaped}"]`, `[data-path$="/${escaped}"]`];
    }
    case "extension": {
      const escaped = escapeCssAttrValue(rule.ext);
      return [`[data-path$="${escaped}" i]`];
    }
    case "contains": {
      const escaped = escapeCssAttrValue(rule.fragment);
      return [`[data-path*="${escaped}"]`];
    }
    default: {
      const _exhaustive: never = rule;
      return _exhaustive;
    }
  }
}

export function compileHiddenCss(patterns: readonly string[]): string {
  const itemSelectors: string[] = [];

  for (const pattern of patterns) {
    const rule = parseRule(pattern);
    if (!rule) continue;
    for (const matcher of attributeMatchersForRule(rule)) {
      itemSelectors.push(
        `${FILE_EXPLORER_SCOPE} .tree-item:has(> .tree-item-self${matcher})`,
      );
    }
  }

  if (itemSelectors.length === 0) {
    return "";
  }

  const hideSelectors = itemSelectors
    .map((sel) => `body.file-hider-active ${sel}`)
    .join(",\n");

  const revealSelectors = itemSelectors
    .map((sel) => `body.file-hider-revealed ${sel}`)
    .join(",\n");

  return [
    `${hideSelectors} {`,
    `  display: none !important;`,
    `}`,
    ``,
    `${revealSelectors} {`,
    `  opacity: 0.45;`,
    `}`,
  ].join("\n");
}
