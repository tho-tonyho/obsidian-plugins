import { App, PluginSettingTab, Setting } from "obsidian";
import StatusBoardPlugin from "../main";
import { StatusColumn } from "../types";
import { renderSorterSettings } from "./SorterSettings";

export class StatusBoardSettingTab extends PluginSettingTab {
  private plugin: StatusBoardPlugin;

  constructor(app: App, plugin: StatusBoardPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  public display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Status Board Settings" });

    new Setting(containerEl)
      .setName("Boards root folder")
      .setDesc("Root folder in your vault where all new kanban board folders are created.")
      .addText((text) =>
        text
          .setPlaceholder("Kanban Boards")
          .setValue(this.plugin.settings.boardsRootFolder)
          .onChange(async (val) => {
            this.plugin.settings.boardsRootFolder = val.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Status property name")
      .setDesc(
        "The YAML frontmatter key kept in sync with each note's column folder."
      )
      .addText((text) =>
        text
          .setPlaceholder("status")
          .setValue(this.plugin.settings.statusProperty)
          .onChange(async (val) => {
            this.plugin.settings.statusProperty = val.trim() || "status";
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Card Appearance" });

    new Setting(containerEl)
      .setName("Show tags")
      .setDesc("Display tag badges on cards.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showTags)
          .onChange(async (val) => {
            this.plugin.settings.showTags = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show preview snippets")
      .setDesc("Display frontmatter description or summary text on cards.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showPreview)
          .onChange(async (val) => {
            this.plugin.settings.showPreview = val;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Default Columns for New Boards" });

    const columnsContainer = containerEl.createDiv({
      cls: "settings-columns-list",
    });
    this.renderColumnsList(columnsContainer);

    renderSorterSettings(containerEl, this.plugin);
  }

  private renderColumnsList(container: HTMLElement): void {
    container.empty();

    this.plugin.settings.columns.forEach((col, index) => {
      new Setting(container)
        .setName(`Column ${index + 1}`)
        .addText((text) =>
          text
            .setPlaceholder("Column title")
            .setValue(col.title)
            .onChange(async (val) => {
              col.title = val.trim() || `Column ${index + 1}`;
              col.id = col.title.toLowerCase().replace(/\s+/g, "-");
              await this.plugin.saveSettings();
            })
        )
        .addColorPicker((picker) =>
          picker.setValue(col.color || "#888888").onChange(async (val) => {
            col.color = val;
            await this.plugin.saveSettings();
          })
        )
        .addExtraButton((btn) =>
          btn
            .setIcon("trash")
            .setTooltip("Delete column")
            .onClick(async () => {
              this.plugin.settings.columns.splice(index, 1);
              await this.plugin.saveSettings();
              this.renderColumnsList(container);
            })
        );
    });

    new Setting(container).addButton((btn) =>
      btn
        .setButtonText("+ Add Column")
        .setCta()
        .onClick(async () => {
          const newCol: StatusColumn = {
            id: `column-${Date.now()}`,
            title: "New Column",
            color: "#4a90e2",
          };
          this.plugin.settings.columns.push(newCol);
          await this.plugin.saveSettings();
          this.renderColumnsList(container);
        })
    );
  }
}
