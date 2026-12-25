import {
  Notice,
  Plugin,
  TFile,
  TFolder,
  WorkspaceLeaf,
  normalizePath,
  requestUrl,
} from "obsidian";
import {
  BOARD_FILE_EXTENSION,
  DEFAULT_SETTINGS,
  StatusBoardSettings,
} from "./types";
import { NoteService } from "./services/NoteService";
import {
  StatusBoardView,
  VIEW_TYPE_STATUS_BOARD,
} from "./views/StatusBoardView";
import { StatusBoardSettingTab } from "./settings/SettingsTab";
import { CreateBoardModal } from "./modals/CreateBoardModal";
import { BoardPickerModal } from "./modals/BoardPickerModal";
import { NoteEmojiManager } from "./views/NoteEmojiManager";
import { Post, localOllamaUrl } from "./sorter/classifier";
import { splitNote } from "./sorter/chunker";
import { mergeSorterSettings } from "./sorter/state";
import { FilingService } from "./sorter/FilingService";
import { SortModal } from "./sorter/SortModal";

export default class StatusBoardPlugin extends Plugin {
  public settings: StatusBoardSettings;
  public noteService: NoteService;
  private noteEmojiManager: NoteEmojiManager;
  private refreshTimer: number | null = null;

  public async onload(): Promise<void> {
    await this.loadSettings();

    this.noteService = new NoteService(
      this.app,
      () => this.settings,
      () => this.saveData(this.settings),
      (folderPath, oldName, newName) =>
        this.pinCardInActiveViews(folderPath, oldName, newName)
    );
    this.noteEmojiManager = new NoteEmojiManager(
      this.app,
      this.noteService,
      () => this.scheduleRefreshActiveViews()
    );

    this.registerView(
      VIEW_TYPE_STATUS_BOARD,
      (leaf: WorkspaceLeaf) =>
        new StatusBoardView(
          leaf,
          this.noteService,
          () => this.settings,
          (parentFolder) => this.openCreateBoardModal(parentFolder),
          (peekLeaf) => {
            void this.noteEmojiManager.refreshLeaf(peekLeaf);
          }
        )
    );

    this.registerExtensions([BOARD_FILE_EXTENSION], VIEW_TYPE_STATUS_BOARD);

    this.addRibbonIcon("layout-dashboard", "Open or Create Status Board", () => {
      this.openBoardOrPicker();
    });

    this.addCommand({
      id: "create-status-board",
      name: "Create new board",
      callback: () => {
        this.openCreateBoardModal();
      },
    });

    this.addCommand({
      id: "open-status-board",
      name: "Open board",
      callback: () => {
        this.openBoardOrPicker();
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension === "md") {
          menu.addItem((item) => {
            item
              .setTitle("Sort note into destinations")
              .setIcon("list-tree")
              .onClick(() => {
                void this.openSorter(file);
              });
          });
        }
        if (file instanceof TFolder) {
          const existingBoard = this.noteService.findBoardFileInFolder(file.path);
          if (existingBoard) {
            menu.addItem((item) => {
              item
                .setTitle("Open Status Board")
                .setIcon("layout-dashboard")
                .onClick(() => {
                  this.openBoardFile(existingBoard);
                });
            });
          }

          menu.addItem((item) => {
            item
              .setTitle("New Status Board here")
              .setIcon("layout-dashboard")
              .onClick(() => {
                const parentPath = file.path === "/" ? "" : file.path;
                this.openCreateBoardModal(parentPath);
              });
          });
        }
      })
    );

    this.addCommand({
      id: "sort-active-note",
      name: "Sort active note into destinations",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.openSorter(file);
        return true;
      },
    });

    this.addSettingTab(new StatusBoardSettingTab(this.app, this));

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        for (const leaf of this.app.workspace.getLeavesOfType(
          VIEW_TYPE_STATUS_BOARD
        )) {
          if (leaf.view instanceof StatusBoardView) {
            leaf.view.handleCardMetadataChanged(file);
          }
        }
        this.scheduleRefreshActiveViews();
        this.noteEmojiManager.refreshForFile(file);
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.noteEmojiManager.refreshAll();
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        void this.noteEmojiManager.refreshLeaf(leaf);
      })
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.noteEmojiManager.refreshAll();
      })
    );
    this.app.workspace.onLayoutReady(() => {
      this.noteEmojiManager.refreshAll();
    });
    this.registerEvent(
      this.app.vault.on("create", () => {
        this.scheduleRefreshActiveViews();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", () => {
        this.scheduleRefreshActiveViews();
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        if (file instanceof TFolder) {
          const updated = await this.noteService.handleFolderRename(
            oldPath,
            file.path
          );
          if (updated.size > 0) {
            for (const leaf of this.app.workspace.getLeavesOfType(
              VIEW_TYPE_STATUS_BOARD
            )) {
              if (leaf.view instanceof StatusBoardView) {
                const newFolder = updated.get(leaf.view.getBoardId());
                if (newFolder) {
                  leaf.view.updateLinkedFolder(newFolder);
                }
              }
            }
          }
        } else if (file instanceof TFile && file.extension === "md") {
          const normalizedOld = normalizePath(oldPath);
          const oldParent = normalizedOld.includes("/")
            ? normalizedOld.slice(0, normalizedOld.lastIndexOf("/"))
            : "";
          const oldName = normalizedOld.includes("/")
            ? normalizedOld.slice(normalizedOld.lastIndexOf("/") + 1)
            : normalizedOld;
          const newParent = file.parent
            ? file.parent.path === "/"
              ? ""
              : normalizePath(file.parent.path)
            : "";

          if (oldParent === newParent && oldName !== file.name) {
            this.pinCardInActiveViews(newParent, oldName, file.name);
          }

          await this.noteService.handleExternalFileRename(file, oldPath);
          this.noteEmojiManager.refreshForFile(file);
        }
        this.scheduleRefreshActiveViews();
      })
    );

    this.app.workspace.onLayoutReady(() => {
      void this.noteService.syncAllBoardsRegistry();
    });
  }

  public onunload(): void {
    this.noteEmojiManager?.cleanup();
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  public async loadSettings(): Promise<void> {
    const saved = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    if (!this.settings.boardFolders || typeof this.settings.boardFolders !== "object") {
      this.settings.boardFolders = {};
    }
    this.settings.sorter = mergeSorterSettings(saved?.sorter);
  }

  public async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.refreshActiveViews();
  }

  public scheduleRefreshActiveViews(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.refreshActiveViews();
    }, 50);
  }

  private pinCardInActiveViews(
    folderPath: string,
    oldFileName: string,
    newFileName: string
  ): boolean {
    let handled = false;
    for (const leaf of this.app.workspace.getLeavesOfType(
      VIEW_TYPE_STATUS_BOARD
    )) {
      if (
        leaf.view instanceof StatusBoardView &&
        leaf.view.handleCardRenamedInFolder(
          folderPath,
          oldFileName,
          newFileName
        )
      ) {
        handled = true;
      }
    }
    return handled;
  }

  public refreshActiveViews(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_STATUS_BOARD);
    for (const leaf of leaves) {
      if (leaf.view instanceof StatusBoardView) {
        leaf.view.refresh();
      }
    }
  }

  private readonly post: Post = async (url, body) => {
    const response = await requestUrl({
      url,
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify(body),
      throw: false,
    });
    if (response.status >= 400) {
      throw new Error(response.json?.error ?? `HTTP ${response.status}`);
    }
    return response.json;
  };

  private async openSorter(file: TFile): Promise<void> {
    const sorter = this.settings.sorter;
    if (sorter.destinations.length === 0) {
      new Notice("Add sorting destinations in Status Board settings first");
      return;
    }
    if (localOllamaUrl(sorter.ollamaUrl) === null) {
      new Notice("Ollama URL must be local");
      return;
    }
    const chunks = splitNote(await this.app.vault.read(file));
    if (chunks.length === 0) {
      new Notice("Nothing to sort");
      return;
    }
    new SortModal({
      app: this.app,
      source: file,
      chunks,
      getSettings: () => this.settings.sorter,
      save: () => this.saveData(this.settings),
      filing: new FilingService(
        this.app,
        this.noteService,
        () => this.settings.columns
      ),
      post: this.post,
    }).open();
  }

  public openCreateBoardModal(parentFolderPath?: string): void {
    const resolvedParent =
      parentFolderPath && parentFolderPath.trim().length > 0
        ? parentFolderPath
        : this.settings.boardsRootFolder;
    const modal = new CreateBoardModal(
      this.app,
      this.noteService,
      resolvedParent,
      (file) => {
        this.openBoardFile(file);
      }
    );
    modal.open();
  }

  public openBoardOrPicker(): void {
    const boards = this.noteService.getAllBoardFiles();
    if (boards.length === 0) {
      this.openCreateBoardModal();
      return;
    }
    if (boards.length === 1) {
      this.openBoardFile(boards[0]);
      return;
    }
    const picker = new BoardPickerModal(this.app, boards, (file) => {
      this.openBoardFile(file);
    });
    picker.open();
  }

  public async openBoardFile(file: TFile): Promise<void> {
    const existingLeaf = this.app.workspace
      .getLeavesOfType(VIEW_TYPE_STATUS_BOARD)
      .find(
        (leaf) =>
          leaf.view instanceof StatusBoardView &&
          leaf.view.file?.path === file.path
      );

    if (existingLeaf) {
      this.app.workspace.revealLeaf(existingLeaf);
      return;
    }

    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.openFile(file);
    this.app.workspace.revealLeaf(leaf);
  }
}
