import { Plugin, TFile, TFolder, WorkspaceLeaf } from "obsidian";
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
      () => this.saveData(this.settings)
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
          (parentFolder) => this.openCreateBoardModal(parentFolder)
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

    this.addSettingTab(new StatusBoardSettingTab(this.app, this));

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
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

  public refreshActiveViews(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_STATUS_BOARD);
    for (const leaf of leaves) {
      if (leaf.view instanceof StatusBoardView) {
        leaf.view.refresh();
      }
    }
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
