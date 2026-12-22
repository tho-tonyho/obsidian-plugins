import { App, TFile, normalizePath } from "obsidian";
import { NoteService } from "../services/NoteService";
import { BOARD_FILE_EXTENSION, StatusColumn, parseBoardConfig } from "../types";
import { titleOf } from "./chunker";
import type { Destination } from "./types";

function localDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export class FilingService {
  constructor(
    private app: App,
    private noteService: NoteService,
    private getColumns: () => StatusColumn[]
  ) {}

  public async file(
    text: string,
    dest: Destination,
    source: TFile
  ): Promise<string> {
    const entry = `${text}\n\n*from [[${source.path.replace(/\.md$/, "")}]] · ${localDate()}*`;
    const target = dest.target;

    if (target.kind === "append") {
      const hasExtension = /\.[^/.]+$/.test(target.notePath);
      const path = normalizePath(
        hasExtension ? target.notePath : `${target.notePath}.md`
      );
      if (path === source.path) {
        throw new Error("Destination is the note being sorted");
      }
      let note = this.app.vault.getAbstractFileByPath(path);
      if (!note) {
        const parent = path.includes("/")
          ? path.slice(0, path.lastIndexOf("/"))
          : "";
        await this.noteService.ensureFolder(parent);
        note = await this.app.vault.create(path, "");
      }
      if (!(note instanceof TFile)) {
        throw new Error(`${path} is not a note`);
      }
      await this.appendEntry(note, entry);
      return note.path;
    }

    if (target.kind === "folder") {
      await this.noteService.ensureFolder(target.folderPath);
      const path = this.noteService.getUniqueFilePath(
        target.folderPath,
        this.noteService.sanitizeName(titleOf(text), "Untitled"),
        "md"
      );
      const created = await this.app.vault.create(path, `${entry}\n`);
      return created.path;
    }

    const boardFile = this.app.vault.getAbstractFileByPath(
      normalizePath(target.boardPath)
    );
    if (
      !(boardFile instanceof TFile) ||
      boardFile.extension !== BOARD_FILE_EXTENSION
    ) {
      throw new Error(`Board not found: ${target.boardPath}`);
    }
    const raw = await this.app.vault.read(boardFile);
    const config = parseBoardConfig(raw, this.getColumns());
    const column = config.columns.find((col) => col.id === target.columnId);
    if (!column) {
      throw new Error(
        `Column "${target.columnId}" no longer exists on board ${boardFile.basename}`
      );
    }
    const boardFolder = this.noteService.resolveBoardFolderPath(
      boardFile,
      config
    );
    const card = await this.noteService.createCard(
      boardFolder,
      column,
      titleOf(text)
    );
    await this.appendEntry(card, entry);
    return card.path;
  }

  public async archive(source: TFile, folder: string): Promise<string> {
    await this.noteService.ensureFolder(folder);
    const path = this.noteService.getUniqueFilePath(
      folder,
      source.basename,
      source.extension
    );
    await this.app.fileManager.renameFile(source, path);
    return path;
  }

  private async appendEntry(file: TFile, entry: string): Promise<void> {
    await this.app.vault.process(file, (existing) => {
      const base = existing.replace(/\s+$/, "");
      return `${base ? `${base}\n\n` : ""}${entry}\n`;
    });
  }
}
