import { App, Modal, Notice, TFile } from "obsidian";
import { splitLines } from "./chunker";
import { Post, suggest } from "./classifier";
import { FilingService } from "./FilingService";
import { sensitiveWarnings } from "./sensitive";
import { hasFiled, recordCorrection, recordFiled } from "./state";
import { Chunk, Destination, SorterSettings, Suggestion, withInbox } from "./types";

type Classification =
  | { phase: "queued" }
  | { phase: "thinking" }
  | { phase: "ready"; suggestion: Suggestion }
  | { phase: "failed"; error: string };

type Resolution = "open" | "filed" | "skipped";

interface Item {
  chunk: Chunk;
  classification: Classification;
  resolution: Resolution;
  chosenId: string | null;
}

export interface SortModalDeps {
  app: App;
  source: TFile;
  chunks: Chunk[];
  getSettings: () => SorterSettings;
  save: () => Promise<void>;
  filing: FilingService;
  post: Post;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isTyping(evt: KeyboardEvent): boolean {
  const target = evt.target;
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable)
  );
}

export class SortModal extends Modal {
  private deps: SortModalDeps;
  private items: Item[] = [];
  private cursor = 0;
  private alreadySorted = 0;
  private closed = false;
  private pumping = false;
  private filingInFlight = false;
  private archiveInFlight = false;
  private autoArchiveTried = false;
  private archivedPath: string | null = null;

  constructor(deps: SortModalDeps) {
    super(deps.app);
    this.deps = deps;
    for (const chunk of deps.chunks) {
      const item = this.makeItem(chunk);
      if (item) this.items.push(item);
    }
    this.cursor = this.firstOpenIndex();
  }

  public onOpen(): void {
    this.modalEl.addClass("sorter-modal");
    this.registerKeys();
    this.render();
    this.settle();
  }

  public onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }

  private makeItem(chunk: Chunk): Item | null {
    if (hasFiled(this.deps.getSettings(), this.ledgerKey(chunk))) {
      this.alreadySorted++;
      return null;
    }
    return {
      chunk,
      classification: { phase: "queued" },
      resolution: "open",
      chosenId: null,
    };
  }

  // Scoped to the source note so identical text in a later note is never silently hidden.
  private ledgerKey(chunk: Chunk): string {
    return `${this.deps.source.path}::${chunk.hash}`;
  }

  private count(resolution: Resolution): number {
    return this.items.filter((item) => item.resolution === resolution).length;
  }

  private firstOpenIndex(): number {
    const index = this.items.findIndex((item) => item.resolution === "open");
    return index === -1 ? this.items.length : index;
  }

  private current(): Item | null {
    const item = this.items[this.cursor];
    return item && item.resolution === "open" ? item : null;
  }

  private destinations(): Destination[] {
    return withInbox(this.deps.getSettings());
  }

  private destinationName(id: string): string {
    return this.destinations().find((d) => d.id === id)?.name ?? id;
  }

  private registerKeys(): void {
    const bind = (key: string, action: () => boolean | void) => {
      this.scope.register([], key, (evt) => {
        if (isTyping(evt)) return true;
        return action() === false ? true : false;
      });
    };
    bind("Enter", () => {
      if (!this.current()) return false;
      void this.fileCurrent();
    });
    bind("ArrowRight", () => this.skipCurrent());
    bind("s", () => this.skipCurrent());
    bind("ArrowLeft", () => this.goBack());
    bind("x", () => this.splitCurrent());
    for (let i = 0; i < 9; i++) {
      bind(String(i + 1), () => this.choose(i));
    }
  }

  private choose(index: number): boolean {
    const item = this.current();
    const dest = this.destinations()[index];
    if (!item || !dest || this.filingInFlight) return false;
    item.chosenId = dest.id;
    this.render();
    return true;
  }

  private skipCurrent(): boolean {
    const item = this.current();
    if (!item || this.filingInFlight) return false;
    item.resolution = "skipped";
    this.advance();
    return true;
  }

  private goBack(): boolean {
    if (this.filingInFlight) return false;
    for (let i = this.cursor - 1; i >= 0; i--) {
      const item = this.items[i];
      if (item.resolution === "filed") continue;
      item.resolution = "open";
      this.cursor = i;
      this.settle();
      return true;
    }
    return false;
  }

  private splitCurrent(): boolean {
    const item = this.current();
    if (!item || this.filingInFlight) return false;
    const parts = splitLines(item.chunk);
    if (parts.length <= 1) return false;
    const replacements: Item[] = [];
    for (const part of parts) {
      const next = this.makeItem(part);
      if (next) replacements.push(next);
    }
    this.items.splice(this.cursor, 1, ...replacements);
    if (replacements.length === 0) {
      this.advance();
    } else {
      this.settle();
    }
    return true;
  }

  private reviewSkipped(): void {
    for (const item of this.items) {
      if (item.resolution === "skipped") item.resolution = "open";
    }
    this.cursor = this.firstOpenIndex();
    this.settle();
  }

  private advance(): void {
    let next = -1;
    for (let i = this.cursor + 1; i < this.items.length; i++) {
      if (this.items[i].resolution === "open") {
        next = i;
        break;
      }
    }
    if (next === -1) {
      next = this.items.findIndex((item) => item.resolution === "open");
    }
    this.cursor = next === -1 ? this.items.length : next;
    this.settle();
  }

  private settle(): void {
    if (this.closed) return;
    this.render();
    void this.pump();
    this.maybeAutoArchive();
  }

  private async fileCurrent(): Promise<void> {
    const item = this.current();
    if (!item || item.chosenId === null || this.filingInFlight) return;
    const settings = this.deps.getSettings();
    const dest = withInbox(settings).find((d) => d.id === item.chosenId);
    if (!dest) {
      new Notice("That destination no longer exists");
      item.chosenId = null;
      this.render();
      return;
    }
    const suggestion =
      item.classification.phase === "ready"
        ? item.classification.suggestion
        : undefined;
    const text = suggestion?.text ?? item.chunk.text;

    this.filingInFlight = true;
    this.render();
    try {
      await this.deps.filing.file(text, dest, this.deps.source);
      if (!suggestion || dest.id !== suggestion.destinationId) {
        recordCorrection(settings, dest.id, text);
      }
      recordFiled(settings, this.ledgerKey(item.chunk));
      await this.deps.save();
    } catch (err) {
      this.filingInFlight = false;
      new Notice(errorMessage(err));
      if (!this.closed) this.render();
      return;
    }
    this.filingInFlight = false;
    item.resolution = "filed";
    new Notice(`Filed to ${dest.name}`);
    if (!this.closed) this.advance();
  }

  private maybeAutoArchive(): void {
    const settings = this.deps.getSettings();
    if (
      this.current() ||
      this.count("skipped") > 0 ||
      !settings.archiveAfterSort ||
      this.autoArchiveTried
    ) {
      return;
    }
    this.autoArchiveTried = true;
    void this.archive();
  }

  private async archive(): Promise<void> {
    if (this.archiveInFlight || this.archivedPath !== null) return;
    this.archiveInFlight = true;
    this.render();
    try {
      this.archivedPath = await this.deps.filing.archive(
        this.deps.source,
        this.deps.getSettings().archiveFolder
      );
      new Notice(`Archived original to ${this.archivedPath}`);
    } catch (err) {
      new Notice(`Archive failed: ${errorMessage(err)}`);
    }
    this.archiveInFlight = false;
    if (!this.closed) this.render();
  }

  private nextQueued(): Item | null {
    let best: Item | null = null;
    let bestDistance = Infinity;
    for (let index = 0; index < this.items.length; index++) {
      const item = this.items[index];
      if (item.resolution !== "open" || item.classification.phase !== "queued") {
        continue;
      }
      const distance =
        index >= this.cursor ? index - this.cursor : this.cursor - index + 0.5;
      if (distance < bestDistance) {
        best = item;
        bestDistance = distance;
      }
    }
    return best;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (!this.closed) {
        const item = this.nextQueued();
        if (!item) return;
        item.classification = { phase: "thinking" };
        this.renderIfShown(item);

        let result: Classification;
        try {
          const settings = this.deps.getSettings();
          const suggestion = await suggest(item.chunk, withInbox(settings), {
            url: settings.ollamaUrl,
            model: settings.model,
            post: this.deps.post,
          });
          result = { phase: "ready", suggestion };
        } catch (err) {
          result = { phase: "failed", error: errorMessage(err) };
        }
        if (this.closed) return;

        item.classification = result;
        if (result.phase === "ready" && item.chosenId === null) {
          item.chosenId = result.suggestion.destinationId;
        }
        this.renderIfShown(item);
      }
    } finally {
      this.pumping = false;
    }
  }

  private renderIfShown(item: Item): void {
    if (!this.closed && this.items[this.cursor] === item) this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("sorter-content");

    const item = this.current();
    const position = item ? this.cursor + 1 : this.items.length;
    contentEl.createDiv({
      cls: "sorter-header",
      text: `${this.deps.source.basename} · ${position} of ${this.items.length} · ${this.count("filed")} filed · ${this.count("skipped")} skipped`,
    });

    if (item) {
      this.renderItem(contentEl, item);
    } else {
      this.renderSummary(contentEl);
    }
  }

  private renderItem(parent: HTMLElement, item: Item): void {
    parent.createEl("pre", { cls: "sorter-chunk", text: item.chunk.text });

    const warnings = sensitiveWarnings(item.chunk.text);
    if (warnings.length > 0) {
      const row = parent.createDiv({ cls: "sorter-warnings" });
      for (const warning of warnings) {
        row.createSpan({ cls: "sorter-warning", text: `⚠ ${warning}` });
      }
    }

    this.renderStatus(parent, item.classification);

    const chips = parent.createDiv({ cls: "sorter-chips" });
    this.destinations().forEach((dest, index) => {
      const chip = chips.createEl("button", { cls: "sorter-chip" });
      if (dest.id === item.chosenId) chip.addClass("is-chosen");
      if (index < 9) chip.createSpan({ cls: "sorter-chip-key", text: String(index + 1) });
      chip.createSpan({ text: dest.name });
      chip.disabled = this.filingInFlight;
      chip.addEventListener("click", () => this.choose(index));
    });

    const buttons = parent.createDiv({ cls: "sorter-buttons" });
    const back = buttons.createEl("button", { text: "Back" });
    back.disabled = this.filingInFlight;
    back.addEventListener("click", () => this.goBack());

    const skip = buttons.createEl("button", { text: "Skip" });
    skip.disabled = this.filingInFlight;
    skip.addEventListener("click", () => this.skipCurrent());

    const lineCount = item.chunk.text
      .split("\n")
      .filter((line) => line.trim().length > 0).length;
    if (lineCount > 1) {
      const split = buttons.createEl("button", { text: "Split" });
      split.disabled = this.filingInFlight;
      split.addEventListener("click", () => this.splitCurrent());
    }

    const file = buttons.createEl("button", {
      cls: "mod-cta",
      text: "File",
    });
    file.disabled = item.chosenId === null || this.filingInFlight;
    file.addEventListener("click", () => void this.fileCurrent());

    parent.createDiv({
      cls: "sorter-hint",
      text: "Enter file · → or s skip · ← back · x split · 1-9 choose",
    });
  }

  private renderStatus(parent: HTMLElement, classification: Classification): void {
    switch (classification.phase) {
      case "queued":
        parent.createDiv({ cls: "sorter-status", text: "Waiting..." });
        return;
      case "thinking":
        parent.createDiv({ cls: "sorter-status", text: "Thinking..." });
        return;
      case "ready": {
        const { suggestion } = classification;
        const name = this.destinationName(suggestion.destinationId);
        const percent =
          suggestion.p === null ? "" : ` (${Math.round(suggestion.p * 100)}%)`;
        parent.createDiv({
          cls: "sorter-status",
          text:
            suggestion.via === "rule"
              ? `Matched prefix: ${name}`
              : `Suggested: ${name}${percent}`,
        });
        return;
      }
      case "failed":
        parent.createDiv({
          cls: "sorter-status sorter-error",
          text: `Ollama failed: ${classification.error}. Pick a destination manually.`,
        });
        return;
    }
  }

  private renderSummary(parent: HTMLElement): void {
    const skipped = this.count("skipped");
    parent.createDiv({
      cls: "sorter-summary",
      text: `Filed ${this.count("filed")}, skipped ${skipped}, already sorted ${this.alreadySorted}`,
    });

    const buttons = parent.createDiv({ cls: "sorter-buttons" });
    const back = buttons.createEl("button", { text: "Back" });
    back.addEventListener("click", () => this.goBack());

    if (skipped > 0) {
      const review = buttons.createEl("button", {
        cls: "mod-cta",
        text: "Review skipped",
      });
      review.addEventListener("click", () => this.reviewSkipped());
      return;
    }

    if (this.archivedPath !== null) {
      parent.createDiv({
        cls: "sorter-status",
        text: `Archived original to ${this.archivedPath}`,
      });
      return;
    }

    const folder = this.deps.getSettings().archiveFolder;
    const archive = buttons.createEl("button", {
      cls: "mod-cta",
      text: this.archiveInFlight
        ? "Archiving..."
        : `Archive original to ${folder}`,
    });
    archive.disabled = this.archiveInFlight;
    archive.addEventListener("click", () => void this.archive());
  }
}
