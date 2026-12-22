export const INBOX_ID = "inbox";
export const MAX_DESTINATIONS = 25;
export const MAX_EXAMPLES = 6;
export const MAX_LEDGER = 5000;

export type Target =
  | { kind: "append"; notePath: string }
  | { kind: "folder"; folderPath: string }
  | { kind: "board"; boardPath: string; columnId: string };

export interface Destination {
  id: string;
  name: string;
  description: string;
  target: Target;
  prefixes: string[];
  examples: string[];
}

export interface SorterSettings {
  ollamaUrl: string;
  model: string;
  inboxPath: string;
  archiveFolder: string;
  archiveAfterSort: boolean;
  destinations: Destination[];
  filed: string[];
}

export const DEFAULT_SORTER_SETTINGS: SorterSettings = {
  ollamaUrl: "http://127.0.0.1:11434",
  model: "gemma4:12b",
  inboxPath: "Inbox.md",
  archiveFolder: "Sorted",
  archiveAfterSort: false,
  destinations: [],
  filed: [],
};

export interface Chunk {
  hash: string;
  text: string;
}

export interface Suggestion {
  destinationId: string;
  p: number | null;
  via: "rule" | "model";
  text: string;
}

export function inboxDestination(inboxPath: string): Destination {
  return {
    id: INBOX_ID,
    name: "Inbox",
    description: "none of the above, or unsure",
    target: { kind: "append", notePath: inboxPath },
    prefixes: [],
    examples: [],
  };
}

export function withInbox(settings: SorterSettings): Destination[] {
  return [...settings.destinations, inboxDestination(settings.inboxPath)];
}
