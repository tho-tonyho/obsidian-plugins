import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { NoteService } from "../services/NoteService";

export class CreateBoardModal extends Modal {
  private noteService: NoteService;
  private boardName = "";
  private parentFolder: string;
  private onCreated: (file: TFile) => void;

  constructor(
    app: App,
    noteService: NoteService,
    initialParentFolder: string,
    onCreated: (file: TFile) => void
  ) {
    super(app);
    this.noteService = noteService;
    this.parentFolder = initialParentFolder;
    this.onCreated = onCreated;
  }

  public onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("h2", { text: "Create New Status Board" });

    new Setting(contentEl)
      .setName("Board name")
      .setDesc("Creates a folder with this name and nested column folders inside it.")
      .addText((text) => {
        text
          .setPlaceholder("Status Board")
          .setValue(this.boardName)
          .onChange((val) => {
            this.boardName = val;
          });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.submit();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 0);
      });

    new Setting(contentEl)
      .setName("Parent folder")
      .setDesc("Folder where this board folder will be created.")
      .addText((text) => {
        text
          .setPlaceholder("Kanban Boards")
          .setValue(this.parentFolder)
          .onChange((val) => {
            this.parentFolder = val;
          });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.submit();
          }
        });
      });

    new Setting(contentEl).addButton((btn) =>
      btn
        .setButtonText("Create Board")
        .setCta()
        .onClick(() => {
          this.submit();
        })
    );
  }

  public onClose(): void {
    this.contentEl.empty();
  }

  private async submit(): Promise<void> {
    const trimmed = this.boardName.trim() || "Status Board";
    try {
      const file = await this.noteService.createBoard(
        trimmed,
        this.parentFolder.trim()
      );
      this.close();
      this.onCreated(file);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Failed to create board: ${message}`);
    }
  }
}
