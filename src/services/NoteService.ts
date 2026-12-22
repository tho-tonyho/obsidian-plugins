import { App, Notice, TFile, TFolder, normalizePath } from "obsidian";
import {
  BOARD_FILE_EXTENSION,
  BoardConfig,
  CardData,
  StatusBoardSettings,
  StatusColumn,
  cloneColumns,
  generateBoardId,
  parseBoardConfig,
  serializeBoardConfig,
} from "../types";

export class NoteService {
  private app: App;
  private getSettings: () => StatusBoardSettings;
  private persistSettings: () => Promise<void>;

  constructor(
    app: App,
    getSettings: () => StatusBoardSettings,
    persistSettings: () => Promise<void>
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.persistSettings = persistSettings;
  }

  public joinPath(...parts: string[]): string {
    const cleaned = parts
      .map((part) => part.trim().replace(/^\/+|\/+$/g, ""))
      .filter((part) => part.length > 0);
    return cleaned.length > 0 ? normalizePath(cleaned.join("/")) : "";
  }

  public sanitizeName(name: string, fallback: string): string {
    const cleaned = name.trim().replace(/[\\/:*?"<>|]/g, "-");
    return cleaned || fallback;
  }

  public async ensureFolder(folderPath: string): Promise<void> {
    const normalized = this.joinPath(folderPath);
    if (!normalized) return;

    const segments = normalized.split("/");
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  public resolveColumnFolder(
    boardFolderPath: string,
    column: StatusColumn
  ): string {
    const normalizedBoard = this.joinPath(boardFolderPath);
    const parentAbstract = normalizedBoard
      ? this.app.vault.getAbstractFileByPath(normalizedBoard)
      : this.app.vault.getRoot();

    if (parentAbstract instanceof TFolder) {
      const targetTitle = column.title.trim().toLowerCase();
      const targetId = column.id.trim().toLowerCase();
      const existing = parentAbstract.children.find((child) => {
        if (!(child instanceof TFolder)) return false;
        const lower = child.name.trim().toLowerCase();
        return lower === targetTitle || lower === targetId;
      });
      if (existing instanceof TFolder) {
        return existing.path;
      }
    }

    const folderName = this.sanitizeName(column.title, column.id);
    return this.joinPath(normalizedBoard, folderName);
  }

  public async ensureColumnFolders(
    boardFolderPath: string,
    columns: StatusColumn[]
  ): Promise<void> {
    await this.ensureFolder(boardFolderPath);
    for (const column of columns) {
      const colFolderPath = this.resolveColumnFolder(boardFolderPath, column);
      await this.ensureFolder(colFolderPath);
    }
  }

  public resolveBoardFolderPath(
    boardFile: TFile,
    boardConfig: Pick<BoardConfig, "id" | "folder">
  ): string {
    const settings = this.getSettings();
    const rawParent = boardFile.parent?.path ?? "";
    const parentPath = rawParent === "/" ? "" : rawParent;

    if (boardConfig.id) {
      const mapped = settings.boardFolders[boardConfig.id];
      if (mapped) {
        const normalizedMapped = this.joinPath(mapped);
        if (
          this.app.vault.getAbstractFileByPath(normalizedMapped) instanceof TFolder
        ) {
          return normalizedMapped;
        }
      }
    }

    if (boardConfig.folder && boardConfig.folder.trim().length > 0) {
      const directCandidate = this.joinPath(boardConfig.folder);
      if (
        this.app.vault.getAbstractFileByPath(directCandidate) instanceof TFolder
      ) {
        return directCandidate;
      }
      const relativeCandidate = this.joinPath(parentPath, boardConfig.folder);
      if (
        this.app.vault.getAbstractFileByPath(relativeCandidate) instanceof TFolder
      ) {
        return relativeCandidate;
      }
    }

    const siblingCandidate = this.joinPath(parentPath, boardFile.basename);
    if (
      this.app.vault.getAbstractFileByPath(siblingCandidate) instanceof TFolder
    ) {
      return siblingCandidate;
    }

    if (boardConfig.folder && boardConfig.folder.trim().length > 0) {
      return this.joinPath(boardConfig.folder);
    }

    return parentPath;
  }

  public async registerBoardFolder(
    boardId: string,
    folderPath: string
  ): Promise<void> {
    if (!boardId) return;
    const normalized = this.joinPath(folderPath);
    const settings = this.getSettings();
    if (settings.boardFolders[boardId] === normalized) return;
    settings.boardFolders[boardId] = normalized;
    await this.persistSettings();
  }

  public async syncAllBoardsRegistry(): Promise<void> {
    const settings = this.getSettings();
    let settingsChanged = false;

    for (const boardFile of this.getAllBoardFiles()) {
      const raw = await this.app.vault.read(boardFile);
      const parsed = parseBoardConfig(raw, settings.columns);
      let fileChanged = false;

      if (!parsed.id) {
        parsed.id = generateBoardId();
        fileChanged = true;
      }

      const resolvedFolder = this.resolveBoardFolderPath(boardFile, parsed);
      if (resolvedFolder && parsed.folder !== resolvedFolder) {
        parsed.folder = resolvedFolder;
        fileChanged = true;
      }

      if (resolvedFolder && settings.boardFolders[parsed.id] !== resolvedFolder) {
        settings.boardFolders[parsed.id] = resolvedFolder;
        settingsChanged = true;
      }

      if (fileChanged) {
        await this.app.vault.modify(boardFile, serializeBoardConfig(parsed));
      }
    }

    if (settingsChanged) {
      await this.persistSettings();
    }
  }

  public async handleFolderRename(
    oldPath: string,
    newPath: string
  ): Promise<Map<string, string>> {
    const normalizedOld = this.joinPath(oldPath);
    const normalizedNew = this.joinPath(newPath);
    const updatedByBoardId = new Map<string, string>();
    if (!normalizedOld || normalizedOld === normalizedNew) {
      return updatedByBoardId;
    }

    const rewritePath = (candidate: string): string | null => {
      const norm = this.joinPath(candidate);
      if (norm === normalizedOld) return normalizedNew;
      if (norm.startsWith(`${normalizedOld}/`)) {
        return this.joinPath(normalizedNew, norm.slice(normalizedOld.length + 1));
      }
      return null;
    };

    const settings = this.getSettings();
    let settingsChanged = false;

    for (const [boardId, mappedFolder] of Object.entries(settings.boardFolders)) {
      const rewritten = rewritePath(mappedFolder);
      if (rewritten) {
        settings.boardFolders[boardId] = rewritten;
        updatedByBoardId.set(boardId, rewritten);
        settingsChanged = true;
      }
    }

    for (const boardFile of this.getAllBoardFiles()) {
      const raw = await this.app.vault.read(boardFile);
      const parsed = parseBoardConfig(raw, settings.columns);
      const rawParent = boardFile.parent?.path ?? "";
      const parentPath = rawParent === "/" ? "" : rawParent;

      let nextFolder = parsed.id ? updatedByBoardId.get(parsed.id) ?? null : null;

      if (!nextFolder && parsed.folder) {
        nextFolder =
          rewritePath(parsed.folder) ??
          rewritePath(this.joinPath(parentPath, parsed.folder));
      }

      if (nextFolder) {
        if (!parsed.id) {
          parsed.id = generateBoardId();
        }
        parsed.folder = nextFolder;
        settings.boardFolders[parsed.id] = nextFolder;
        updatedByBoardId.set(parsed.id, nextFolder);
        settingsChanged = true;
        await this.app.vault.modify(boardFile, serializeBoardConfig(parsed));
      }
    }

    if (settingsChanged) {
      await this.persistSettings();
    }

    return updatedByBoardId;
  }

  public async createBoard(
    boardName: string,
    parentFolderPath?: string,
    columns?: StatusColumn[]
  ): Promise<TFile> {
    const settings = this.getSettings();
    const boardColumns = cloneColumns(
      columns && columns.length > 0 ? columns : settings.columns
    );
    const cleanBoardName = this.sanitizeName(boardName, "Status Board");
    const effectiveParent =
      parentFolderPath !== undefined
        ? parentFolderPath.trim()
        : settings.boardsRootFolder.trim();

    let finalName = cleanBoardName;
    let boardFilePath = this.joinPath(
      effectiveParent,
      `${finalName}.${BOARD_FILE_EXTENSION}`
    );

    let counter = 1;
    while (this.app.vault.getAbstractFileByPath(boardFilePath)) {
      finalName = `${cleanBoardName} (${counter})`;
      boardFilePath = this.joinPath(
        effectiveParent,
        `${finalName}.${BOARD_FILE_EXTENSION}`
      );
      counter++;
    }

    const boardFolderPath = this.joinPath(effectiveParent, finalName);
    await this.ensureColumnFolders(boardFolderPath, boardColumns);
    const boardId = generateBoardId();
    const content = serializeBoardConfig({
      id: boardId,
      folder: boardFolderPath,
      columns: boardColumns,
    });
    const file = await this.app.vault.create(boardFilePath, content);
    await this.registerBoardFolder(boardId, boardFolderPath);
    new Notice(`Created board "${file.basename}"`);
    return file;
  }

  public getAllBoardFiles(): TFile[] {
    return this.app.vault
      .getFiles()
      .filter((file) => file.extension === BOARD_FILE_EXTENSION)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  public findBoardFileInFolder(folderPath: string): TFile | null {
    const normalized = this.joinPath(folderPath);
    const abstract = normalized
      ? this.app.vault.getAbstractFileByPath(normalized)
      : this.app.vault.getRoot();
    if (!(abstract instanceof TFolder)) return null;

    for (const child of abstract.children) {
      if (child instanceof TFile && child.extension === BOARD_FILE_EXTENSION) {
        return child;
      }
    }

    if (abstract.parent) {
      const siblingBoardPath = this.joinPath(
        abstract.parent.path === "/" ? "" : abstract.parent.path,
        `${abstract.name}.${BOARD_FILE_EXTENSION}`
      );
      const sibling = this.app.vault.getAbstractFileByPath(siblingBoardPath);
      if (sibling instanceof TFile) {
        return sibling;
      }
    }

    return null;
  }

  public getCardsForBoard(
    boardFolderPath: string,
    columns: StatusColumn[],
    cardOrder: Record<string, string[]> = {}
  ): CardData[] {
    const settings = this.getSettings();
    const allCards: CardData[] = [];

    for (const column of columns) {
      const colFolderPath = this.resolveColumnFolder(boardFolderPath, column);
      const abstract = this.app.vault.getAbstractFileByPath(colFolderPath);
      if (!(abstract instanceof TFolder)) continue;

      const columnCards: CardData[] = [];
      for (const child of abstract.children) {
        if (!(child instanceof TFile) || child.extension !== "md") continue;
        columnCards.push(this.buildCardData(child, column.title, settings));
      }

      const orderedNames = cardOrder[column.id] ?? [];
      const orderMap = new Map<string, number>();
      orderedNames.forEach((name, idx) => orderMap.set(name, idx));

      columnCards.sort((a, b) => {
        const idxA = orderMap.get(a.file.name);
        const idxB = orderMap.get(b.file.name);
        if (idxA !== undefined && idxB !== undefined) {
          return idxA - idxB;
        }
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return b.mtime - a.mtime;
      });

      allCards.push(...columnCards);
    }

    return allCards;
  }

  private buildCardData(
    file: TFile,
    columnTitle: string,
    _settings: StatusBoardSettings
  ): CardData {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm: Record<string, unknown> =
      cache?.frontmatter && typeof cache.frontmatter === "object"
        ? (cache.frontmatter as Record<string, unknown>)
        : {};

    const tagSet = new Set<string>();
    const rawTags = fm.tags;
    if (Array.isArray(rawTags)) {
      for (const tag of rawTags) {
        tagSet.add(String(tag).replace(/^#/, ""));
      }
    } else if (typeof rawTags === "string") {
      for (const tag of rawTags.split(/[\s,]+/)) {
        if (tag) tagSet.add(tag.replace(/^#/, ""));
      }
    }
    if (cache?.tags) {
      for (const tag of cache.tags) {
        tagSet.add(tag.tag.replace(/^#/, ""));
      }
    }

    let preview = "";
    if (typeof fm.description === "string") {
      preview = fm.description;
    } else if (typeof fm.summary === "string") {
      preview = fm.summary;
    }

    const emoji =
      typeof fm.emoji === "string" && fm.emoji.trim().length > 0
        ? fm.emoji.trim()
        : undefined;

    const hasContent =
      cache?.sections?.some((section) => section.type !== "yaml") ?? false;

    return {
      file,
      path: file.path,
      title: file.basename,
      emoji,
      hasContent,
      status: columnTitle,
      tags: Array.from(tagSet),
      preview,
      mtime: file.stat.mtime,
      frontmatter: fm,
    };
  }

  public async createCard(
    boardFolderPath: string,
    column: StatusColumn,
    title: string
  ): Promise<TFile> {
    const settings = this.getSettings();
    const colFolderPath = this.resolveColumnFolder(boardFolderPath, column);
    await this.ensureFolder(colFolderPath);

    const cleanTitle = this.sanitizeName(title, "Untitled Note");
    const filePath = this.getUniqueFilePath(colFolderPath, cleanTitle, "md");

    const frontmatterLines = [
      "---",
      `${settings.statusProperty}: "${column.title}"`,
      "---",
      "",
    ];

    const file = await this.app.vault.create(
      filePath,
      frontmatterLines.join("\n")
    );
    new Notice(`Created "${file.basename}" in ${column.title}`);
    return file;
  }

  public async moveCardToColumn(
    file: TFile,
    boardFolderPath: string,
    targetColumn: StatusColumn
  ): Promise<TFile> {
    const settings = this.getSettings();
    const targetFolderPath = this.resolveColumnFolder(
      boardFolderPath,
      targetColumn
    );
    await this.ensureFolder(targetFolderPath);

    const currentParentPath = file.parent?.path ?? "";
    if (normalizePath(currentParentPath) !== normalizePath(targetFolderPath)) {
      const targetPath = this.getUniqueFilePath(
        targetFolderPath,
        file.basename,
        file.extension
      );
      await this.app.fileManager.renameFile(file, targetPath);
    }

    await this.app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        fm[settings.statusProperty] = targetColumn.title;
      }
    );

    return file;
  }

  public getCardEmoji(file: TFile): string | undefined {
    const cache = this.app.metadataCache.getFileCache(file);
    const rawEmoji = cache?.frontmatter?.emoji;
    if (typeof rawEmoji === "string" && rawEmoji.trim().length > 0) {
      return rawEmoji.trim();
    }
    return undefined;
  }

  public async setCardEmoji(file: TFile, emoji: string | null): Promise<void> {
    await this.app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        if (emoji && emoji.trim().length > 0) {
          fm.emoji = emoji.trim();
        } else {
          delete fm.emoji;
        }
      }
    );
  }

  public async isBoardCard(file: TFile): Promise<boolean> {
    if (file.extension !== "md") return false;
    const settings = this.getSettings();
    const boardFiles = this.getAllBoardFiles();
    const normalizedFilePath = normalizePath(file.path);

    for (const boardFile of boardFiles) {
      const raw = await this.app.vault.cachedRead(boardFile);
      const config = parseBoardConfig(raw, settings.columns);
      const boardFolderPath = this.resolveBoardFolderPath(boardFile, config);
      if (
        boardFolderPath === "" ||
        normalizedFilePath.startsWith(`${boardFolderPath}/`)
      ) {
        return true;
      }
    }

    return false;
  }

  public getUniqueFilePath(
    folderPath: string,
    baseName: string,
    extension: string
  ): string {
    let candidate = this.joinPath(folderPath, `${baseName}.${extension}`);
    let counter = 1;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = this.joinPath(
        folderPath,
        `${baseName} (${counter}).${extension}`
      );
      counter++;
    }
    return candidate;
  }
}
