export interface FileHiderSettings {
  hiddenPatterns: string[];
  hidingEnabled: boolean;
  dimWhenRevealed: boolean;
  showRibbonIcon: boolean;
}

export const DEFAULT_SETTINGS: FileHiderSettings = {
  hiddenPatterns: ["z_assets"],
  hidingEnabled: true,
  dimWhenRevealed: true,
  showRibbonIcon: true,
};

export type HiddenRule =
  | { kind: "exact"; raw: string; path: string }
  | { kind: "nameAnywhere"; raw: string; name: string }
  | { kind: "extension"; raw: string; ext: string }
  | { kind: "contains"; raw: string; fragment: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizePattern(pattern: string): string {
  return pattern.trim().replace(/^\/+|\/+$/g, "");
}

export function parseSettings(raw: unknown): FileHiderSettings {
  if (!isRecord(raw)) {
    return {
      ...DEFAULT_SETTINGS,
      hiddenPatterns: [...DEFAULT_SETTINGS.hiddenPatterns],
    };
  }

  const hiddenPatterns = Array.isArray(raw.hiddenPatterns)
    ? Array.from(
        new Set(
          raw.hiddenPatterns
            .filter((item): item is string => typeof item === "string")
            .map(normalizePattern)
            .filter((item) => item.length > 0),
        ),
      )
    : [...DEFAULT_SETTINGS.hiddenPatterns];

  return {
    hiddenPatterns,
    hidingEnabled:
      typeof raw.hidingEnabled === "boolean"
        ? raw.hidingEnabled
        : DEFAULT_SETTINGS.hidingEnabled,
    dimWhenRevealed:
      typeof raw.dimWhenRevealed === "boolean"
        ? raw.dimWhenRevealed
        : DEFAULT_SETTINGS.dimWhenRevealed,
    showRibbonIcon:
      typeof raw.showRibbonIcon === "boolean"
        ? raw.showRibbonIcon
        : DEFAULT_SETTINGS.showRibbonIcon,
  };
}
