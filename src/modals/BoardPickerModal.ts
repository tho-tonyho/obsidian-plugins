import { App, FuzzySuggestModal, TFile } from "obsidian";

export class BoardPickerModal extends FuzzySuggestModal<TFile> {
  private boards: TFile[];
  private onChoose: (file: TFile) => void;

  constructor(app: App, boards: TFile[], onChoose: (file: TFile) => void) {
    super(app);
    this.boards = boards;
    this.onChoose = onChoose;
    this.setPlaceholder("Select a status board to open...");
  }

  public getItems(): TFile[] {
    return this.boards;
  }

  public getItemText(item: TFile): string {
    return item.parent && item.parent.path !== "/"
      ? `${item.basename} (${item.parent.path})`
      : item.basename;
  }

  public onChooseItem(item: TFile): void {
    this.onChoose(item);
  }
}
