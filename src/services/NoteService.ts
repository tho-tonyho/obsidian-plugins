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
import {
  SiblingTitleIndex,
  buildSiblingTitleIndex,
  escapeYamlDoubleQuoted,
  needsTitleFrontmatter,
  pickUniqueFileName,
  pinCardInColumnOrder,
  resolveCardDisplayTitle,
  sanitizeCardFileBase,
} from "./cardTitle";

export type CardOrderPinHandler = (
  folderPath: string,
  oldFileName: string,
  newFileName: string
) => boolean;

export class NoteService {
  private app: App;
  private getSettings: () => StatusBoardSettings;
  private persistSettings: () => Promise<void>;
  private onCardOrderPinRequested?: CardOrderPinHandler;
  private pendingTitles = new Map<string, string>();
  private internalRenamePaths = new Set<string>();

  constructor(
    app: App,
    getSettings: () => StatusBoardSettings,
    persistSettings: () => Promise<void>,
    onCardOrderPinRequested?: CardOrderPinHandler
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.persistSettings = persistSettings;
    this.onCardOrderPinRequested = onCardOrderPinRequested;
  }

  public joinPath(...parts: string[]): string {
    const cleaned = parts
      .map((part) => part.trim().replace(/^\/+|\/+$/g, ""))
      .filter((part) => part.length > 0);
    return cleaned.length > 0 ? normalizePath(cleaned.join("/")) : "";
  }

  public sanitizeName(name: string, fallback: string): string {
    return sanitizeCardFileBase(name, fallback);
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

      const siblings = this.getFolderSiblingIndex(abstract);
      const columnCards: CardData[] = [];
      for (const child of abstract.children) {
        if (!(child instanceof TFile) || child.extension !== "md") continue;
        columnCards.push(
          this.buildCardData(child, column.title, settings, siblings)
        );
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

  private getFolderSiblingIndex(
    folder: TFolder | null
  ): SiblingTitleIndex | undefined {
    if (!folder) return undefined;
    const basenames: string[] = [];
    for (const child of folder.children) {
      if (child instanceof TFile && child.extension === "md") {
        basenames.push(child.basename);
      }
    }
    return buildSiblingTitleIndex(basenames);
  }

  private resolveTitleForFile(
    file: TFile,
    fm: Record<string, unknown>,
    siblings?: SiblingTitleIndex
  ): string {
    const pending = this.pendingTitles.get(file.path);
    if (pending !== undefined) {
      const expectsFrontmatter = needsTitleFrontmatter({
        displayTitle: pending,
        fileBasename: file.basename,
      });
      if (
        (expectsFrontmatter && fm.title === pending) ||
        (!expectsFrontmatter && fm.title === undefined)
      ) {
        this.pendingTitles.delete(file.path);
      }
    }

    return resolveCardDisplayTitle({
      fileBasename: file.basename,
      frontmatterTitle: fm.title,
      pendingTitle: pending,
      siblings,
    });
  }

  public getCardTitle(file: TFile): string {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm: Record<string, unknown> =
      cache?.frontmatter && typeof cache.frontmatter === "object"
        ? (cache.frontmatter as Record<string, unknown>)
        : {};
    const siblings = this.getFolderSiblingIndex(file.parent);
    return this.resolveTitleForFile(file, fm, siblings);
  }

  private async preserveSiblingTitles(leavingFile: TFile): Promise<void> {
    const parent = leavingFile.parent;
    if (!parent) return;
    const siblings = this.getFolderSiblingIndex(parent);

    for (const child of parent.children) {
      if (
        !(child instanceof TFile) ||
        child.extension !== "md" ||
        child.path === leavingFile.path
      ) {
        continue;
      }
      const cache = this.app.metadataCache.getFileCache(child);
      const fm: Record<string, unknown> =
        cache?.frontmatter && typeof cache.frontmatter === "object"
          ? (cache.frontmatter as Record<string, unknown>)
          : {};
      if (typeof fm.title === "string" && fm.title.trim().length > 0) {
        continue;
      }
      const resolved = this.resolveTitleForFile(child, fm, siblings);
      if (resolved !== child.basename) {
        this.pendingTitles.set(child.path, resolved);
        await this.app.fileManager.processFrontMatter(
          child,
          (frontmatter: Record<string, unknown>) => {
            frontmatter.title = resolved;
          }
        );
      }
    }
  }

  private async renameFileInternal(
    file: TFile,
    targetPath: string
  ): Promise<void> {
    const normalizedTarget = normalizePath(targetPath);
    const oldPath = file.path;
    this.internalRenamePaths.add(normalizedTarget);
    try {
      await this.app.fileManager.renameFile(file, normalizedTarget);
    } finally {
      this.internalRenamePaths.delete(normalizedTarget);
    }
    this.pendingTitles.delete(oldPath);
  }

  private buildCardData(
    file: TFile,
    columnTitle: string,
    _settings: StatusBoardSettings,
    siblings?: SiblingTitleIndex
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
      title: this.resolveTitleForFile(file, fm, siblings),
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

    const displayTitle =
      title.replace(/[\r\n]+/g, " ").trim() || "Untitled Note";
    const cleanTitle = this.sanitizeName(displayTitle, "Untitled Note");
    const filePath = this.getUniqueFilePath(colFolderPath, cleanTitle, "md");
    const fileName = filePath.includes("/")
      ? filePath.slice(filePath.lastIndexOf("/") + 1)
      : filePath;
    const fileBasename = fileName.replace(/\.md$/i, "");

    const frontmatterLines = [
      "---",
      `${settings.statusProperty}: "${escapeYamlDoubleQuoted(column.title)}"`,
    ];
    if (needsTitleFrontmatter({ displayTitle, fileBasename })) {
      frontmatterLines.push(`title: "${escapeYamlDoubleQuoted(displayTitle)}"`);
    }
    frontmatterLines.push("---", "");

    this.pendingTitles.set(filePath, displayTitle);
    const file = await this.app.vault.create(
      filePath,
      frontmatterLines.join("\n")
    );
    this.pendingTitles.set(file.path, displayTitle);
    new Notice(`Created "${displayTitle}" in ${column.title}`);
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

    const displayTitle = this.getCardTitle(file);
    const currentParentPath = file.parent
      ? file.parent.path === "/"
        ? ""
        : file.parent.path
      : "";
    if (normalizePath(currentParentPath) !== normalizePath(targetFolderPath)) {
      await this.preserveSiblingTitles(file);
      const cleanBase = this.sanitizeName(displayTitle, file.basename);
      const targetPath = this.getUniqueFilePath(
        targetFolderPath,
        cleanBase,
        file.extension
      );
      await this.renameFileInternal(file, targetPath);
    }

    this.pendingTitles.set(file.path, displayTitle);
    await this.app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        fm[settings.statusProperty] = targetColumn.title;
        if (
          needsTitleFrontmatter({
            displayTitle,
            fileBasename: file.basename,
          })
        ) {
          fm.title = displayTitle;
        } else {
          delete fm.title;
        }
      }
    );

    return file;
  }

  public async renameCard(file: TFile, rawNextTitle: string): Promise<TFile> {
    const displayTitle = rawNextTitle.replace(/[\r\n]+/g, " ").trim();
    if (!displayTitle) return file;

    const currentTitle = this.getCardTitle(file);
    const parentPath = file.parent
      ? file.parent.path === "/"
        ? ""
        : file.parent.path
      : "";
    const cleanBase = this.sanitizeName(displayTitle, "Untitled Note");
    const targetPath = this.getUniqueFilePath(
      parentPath,
      cleanBase,
      file.extension,
      file.path
    );

    if (
      displayTitle === currentTitle &&
      normalizePath(targetPath) === normalizePath(file.path)
    ) {
      return file;
    }

    const normalizedTarget = normalizePath(targetPath);
    const targetFileName = normalizedTarget.includes("/")
      ? normalizedTarget.slice(normalizedTarget.lastIndexOf("/") + 1)
      : normalizedTarget;

    await this.pinCardOrderForRename(parentPath, file.name, targetFileName);
    await this.preserveSiblingTitles(file);
    if (normalizedTarget !== normalizePath(file.path)) {
      await this.renameFileInternal(file, normalizedTarget);
    }

    this.pendingTitles.set(file.path, displayTitle);
    await this.app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        if (
          needsTitleFrontmatter({
            displayTitle,
            fileBasename: file.basename,
          })
        ) {
          fm.title = displayTitle;
        } else {
          delete fm.title;
        }
      }
    );

    return file;
  }

  private async pinCardOrderForRename(
    folderPath: string,
    oldFileName: string,
    newFileName: string
  ): Promise<void> {
    const handledByOpenView =
      this.onCardOrderPinRequested?.(folderPath, oldFileName, newFileName) ??
      false;
    if (handledByOpenView) return;

    const normalizedFolder = this.joinPath(folderPath);
    const settings = this.getSettings();

    for (const boardFile of this.getAllBoardFiles()) {
      const raw = await this.app.vault.read(boardFile);
      const config = parseBoardConfig(raw, settings.columns);
      const boardFolderPath = this.resolveBoardFolderPath(boardFile, config);

      for (const column of config.columns) {
        const colFolder = this.joinPath(
          this.resolveColumnFolder(boardFolderPath, column)
        );
        if (colFolder !== normalizedFolder) continue;

        const currentCards = this.getCardsForBoard(
          boardFolderPath,
          [column],
          config.cardOrder ?? {}
        );
        if (!config.cardOrder) {
          config.cardOrder = {};
        }
        const changed = pinCardInColumnOrder({
          cardOrder: config.cardOrder,
          columnId: column.id,
          currentColumnFileNames: currentCards.map((c) => c.file.name),
          oldFileName,
          newFileName,
        });
        if (changed) {
          await this.app.vault.modify(boardFile, serializeBoardConfig(config));
        }
        break;
      }
    }
  }

  public async deleteCard(file: TFile): Promise<void> {
    await this.preserveSiblingTitles(file);
    this.pendingTitles.delete(file.path);
    await this.app.vault.trash(file, true);
  }

  public async handleExternalFileRename(
    file: TFile,
    oldPath: string
  ): Promise<void> {
    const normalizedNew = normalizePath(file.path);
    if (this.internalRenamePaths.has(normalizedNew)) {
      return;
    }
    this.pendingTitles.delete(oldPath);
    if (file.extension !== "md") return;

    const normalizedOld = normalizePath(oldPath);
    const oldParent = normalizedOld.includes("/")
      ? normalizedOld.slice(0, normalizedOld.lastIndexOf("/"))
      : "";
    const newParent = file.parent
      ? file.parent.path === "/"
        ? ""
        : normalizePath(file.parent.path)
      : "";
    if (oldParent !== newParent) return;

    const cache = this.app.metadataCache.getFileCache(file);
    if (typeof cache?.frontmatter?.title === "string") {
      await this.app.fileManager.processFrontMatter(
        file,
        (fm: Record<string, unknown>) => {
          delete fm.title;
        }
      );
    }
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
    extension: string,
    excludePath?: string
  ): string {
    const normalizedFolder = this.joinPath(folderPath);
    const abstractFolder = normalizedFolder
      ? this.app.vault.getAbstractFileByPath(normalizedFolder)
      : this.app.vault.getRoot();
    const existingNames: string[] = [];
    if (abstractFolder instanceof TFolder) {
      for (const child of abstractFolder.children) {
        existingNames.push(child.name);
      }
    }

    const normalizedExclude = excludePath
      ? normalizePath(excludePath)
      : undefined;
    let excludeName: string | undefined;
    if (normalizedExclude) {
      const excludeParent = normalizedExclude.includes("/")
        ? normalizedExclude.slice(0, normalizedExclude.lastIndexOf("/"))
        : "";
      if (excludeParent === normalizedFolder) {
        excludeName = normalizedExclude.includes("/")
          ? normalizedExclude.slice(normalizedExclude.lastIndexOf("/") + 1)
          : normalizedExclude;
      }
    }

    const picked = pickUniqueFileName({
      baseName,
      extension,
      existingNames,
      excludeName,
    });
    let candidate = this.joinPath(normalizedFolder, picked);
    let counter = 1;
    while (true) {
      const hit = this.app.vault.getAbstractFileByPath(candidate);
      if (
        !hit ||
        (normalizedExclude && normalizePath(hit.path) === normalizedExclude)
      ) {
        break;
      }
      candidate = this.joinPath(
        normalizedFolder,
        `${baseName} (${counter})${extension ? `.${extension}` : ""}`
      );
      counter++;
    }
    return candidate;
  }
}
