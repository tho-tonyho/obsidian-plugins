import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type FileHiderPlugin from "./main";
import { parseRule, ruleLabel } from "./rules";
import { normalizePattern } from "./types";

export class FileHiderSettingTab extends PluginSettingTab {
  private readonly plugin: FileHiderPlugin;

  constructor(app: App, plugin: FileHiderPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "File Hider" });

    new Setting(containerEl)
      .setName("Hide matching files and folders")
      .setDesc(
        "Master switch for hiding items in the File Explorer. You can also toggle this from the ribbon or command palette.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hidingEnabled)
          .onChange(async (value) => {
            this.plugin.settings.hidingEnabled = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Dim hidden items when revealed")
      .setDesc(
        "When hiding is toggled off, show hidden files and folders slightly faded so you can tell them apart.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.dimWhenRevealed)
          .onChange(async (value) => {
            this.plugin.settings.dimWhenRevealed = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Show ribbon toggle button")
      .setDesc("Add an eye icon to the left ribbon to quickly show or hide items.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRibbonIcon)
          .onChange(async (value) => {
            this.plugin.settings.showRibbonIcon = value;
            await this.plugin.saveSettings();
          }),
      );

    containerEl.createEl("h3", { text: "Hidden paths & patterns" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "Supports exact paths (z_assets, Archive/old.md), folder/file name anywhere (**/z_assets), extensions (*.png), or substring matches (*temp*). You can also right-click any file or folder in the File Explorer to hide or unhide it.",
    });

    const addRow = containerEl.createDiv({ cls: "file-hider-add-row" });
    const inputEl = addRow.createEl("input", {
      type: "text",
      placeholder: "e.g. z_assets, **/z_assets, *.png",
    });

    const addButton = addRow.createEl("button", {
      text: "Add",
      cls: "mod-cta",
    });

    const commitPattern = async (): Promise<void> => {
      const normalized = normalizePattern(inputEl.value);
      if (!normalized) return;
      if (this.plugin.settings.hiddenPatterns.includes(normalized)) {
        new Notice(`Already hidden: ${normalized}`);
        return;
      }
      this.plugin.settings.hiddenPatterns.push(normalized);
      inputEl.value = "";
      await this.plugin.saveSettings();
      this.display();
    };

    addButton.addEventListener("click", () => {
      void commitPattern();
    });

    inputEl.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void commitPattern();
      }
    });

    if (this.plugin.settings.hiddenPatterns.length === 0) {
      containerEl.createDiv({
        cls: "file-hider-empty",
        text: "No hidden paths or patterns yet.",
      });
      return;
    }

    const listEl = containerEl.createDiv({ cls: "file-hider-rule-list" });
    for (const pattern of this.plugin.settings.hiddenPatterns) {
      const rowEl = listEl.createDiv({ cls: "file-hider-rule-row" });
      const infoEl = rowEl.createDiv({ cls: "file-hider-rule-info" });

      infoEl.createSpan({
        cls: "file-hider-rule-pattern",
        text: pattern,
      });

      const parsed = parseRule(pattern);
      if (parsed) {
        infoEl.createSpan({
          cls: "file-hider-rule-badge",
          text: ruleLabel(parsed),
        });
      }

      const removeBtn = rowEl.createEl("button", {
        text: "Remove",
      });
      removeBtn.addEventListener("click", async () => {
        this.plugin.settings.hiddenPatterns =
          this.plugin.settings.hiddenPatterns.filter((item) => item !== pattern);
        await this.plugin.saveSettings();
        this.display();
      });
    }
  }
}
