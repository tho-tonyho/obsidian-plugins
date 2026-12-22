import { Notice, Setting, requestUrl } from "obsidian";
import type StatusBoardPlugin from "../main";
import { parseBoardConfig } from "../types";
import { localOllamaUrl } from "../sorter/classifier";
import { Destination, MAX_DESTINATIONS, Target } from "../sorter/types";

type TargetKind = Target["kind"];

const KIND_LABELS: Record<TargetKind, string> = {
  append: "Append to note",
  folder: "New note in folder",
  board: "Board column",
};

export function renderSorterSettings(
  containerEl: HTMLElement,
  plugin: StatusBoardPlugin
): void {
  const sorter = plugin.settings.sorter;
  const save = () => void plugin.saveSettings();

  containerEl.createEl("h3", { text: "Note sorter" });

  new Setting(containerEl)
    .setName("Ollama URL")
    .setDesc("Must point at this computer (localhost or 127.0.0.1).")
    .addText((text) =>
      text
        .setPlaceholder("http://127.0.0.1:11434")
        .setValue(sorter.ollamaUrl)
        .onChange((val) => {
          sorter.ollamaUrl = val.trim();
          save();
        })
    );

  new Setting(containerEl)
    .setName("Model name")
    .setDesc("An Ollama model that is already pulled, e.g. gemma4:12b.")
    .addText((text) =>
      text.setValue(sorter.model).onChange((val) => {
        sorter.model = val.trim();
        save();
      })
    );

  new Setting(containerEl)
    .setName("Inbox note path")
    .setDesc("Where chunks go when you pick Inbox or nothing fits.")
    .addText((text) =>
      text
        .setPlaceholder("Inbox.md")
        .setValue(sorter.inboxPath)
        .onChange((val) => {
          sorter.inboxPath = val.trim();
          save();
        })
    );

  new Setting(containerEl)
    .setName("Archive folder")
    .setDesc("Sorted notes are moved here when you archive them.")
    .addText((text) =>
      text
        .setPlaceholder("Sorted")
        .setValue(sorter.archiveFolder)
        .onChange((val) => {
          sorter.archiveFolder = val.trim();
          save();
        })
    );

  new Setting(containerEl)
    .setName("Archive original after sorting")
    .setDesc("Move the note to the archive folder once every chunk is filed.")
    .addToggle((toggle) =>
      toggle.setValue(sorter.archiveAfterSort).onChange((val) => {
        sorter.archiveAfterSort = val;
        save();
      })
    );

  new Setting(containerEl)
    .setName("Test connection")
    .setDesc("Checks that Ollama is running and the model is installed.")
    .addButton((btn) =>
      btn.setButtonText("Test connection").onClick(async () => {
        await testConnection(plugin);
      })
    );

  containerEl.createEl("h4", { text: "Destinations" });
  const list = containerEl.createDiv({ cls: "sorter-destinations" });
  renderDestinations(list, plugin);
}

async function testConnection(plugin: StatusBoardPlugin): Promise<void> {
  const { ollamaUrl, model } = plugin.settings.sorter;
  const base = localOllamaUrl(ollamaUrl);
  if (base === null) {
    new Notice("Ollama URL must be local");
    return;
  }
  try {
    const response = await requestUrl({
      url: `${base.replace(/\/+$/, "")}/api/tags`,
      method: "GET",
      throw: false,
    });
    if (response.status >= 400) {
      new Notice(`Ollama returned HTTP ${response.status}`);
      return;
    }
    const models: unknown = response.json?.models;
    const names = Array.isArray(models)
      ? models
          .map((entry) => (entry as { name?: unknown })?.name)
          .filter((name): name is string => typeof name === "string")
      : [];
    if (names.includes(model) || names.includes(`${model}:latest`)) {
      new Notice(`Connected. ${model} is installed.`);
    } else {
      new Notice(
        `Connected, but ${model} is not installed. Available: ${
          names.length > 0 ? names.join(", ") : "none"
        }`
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    new Notice(`Could not reach Ollama: ${message}`);
  }
}

function newTarget(kind: TargetKind, plugin: StatusBoardPlugin): Target {
  switch (kind) {
    case "append":
      return { kind, notePath: "" };
    case "folder":
      return { kind, folderPath: "" };
    case "board":
      return {
        kind,
        boardPath: plugin.noteService.getAllBoardFiles()[0]?.path ?? "",
        columnId: "",
      };
  }
}

function renderDestinations(
  container: HTMLElement,
  plugin: StatusBoardPlugin
): void {
  container.empty();
  const sorter = plugin.settings.sorter;
  const save = () => void plugin.saveSettings();
  const rerender = () => renderDestinations(container, plugin);

  for (const dest of sorter.destinations) {
    renderDestination(container, plugin, dest, rerender);
  }

  new Setting(container).addButton((btn) =>
    btn
      .setButtonText("Add destination")
      .setCta()
      .setDisabled(sorter.destinations.length >= MAX_DESTINATIONS)
      .onClick(() => {
        sorter.destinations.push({
          id: `dest_${Math.random().toString(36).slice(2, 8)}`,
          name: "New destination",
          description: "",
          target: { kind: "append", notePath: "" },
          prefixes: [],
          examples: [],
        });
        save();
        rerender();
      })
  );
}

function renderDestination(
  container: HTMLElement,
  plugin: StatusBoardPlugin,
  dest: Destination,
  rerender: () => void
): void {
  const sorter = plugin.settings.sorter;
  const save = () => void plugin.saveSettings();
  const block = container.createDiv({ cls: "sorter-destination" });

  new Setting(block)
    .setName("Name")
    .addText((text) =>
      text.setValue(dest.name).onChange((val) => {
        dest.name = val.trim();
        save();
      })
    )
    .addExtraButton((btn) =>
      btn
        .setIcon("trash")
        .setTooltip("Delete destination")
        .onClick(() => {
          sorter.destinations = sorter.destinations.filter(
            (d) => d.id !== dest.id
          );
          save();
          rerender();
        })
    );

  new Setting(block).setName("Type").addDropdown((dropdown) => {
    for (const kind of Object.keys(KIND_LABELS) as TargetKind[]) {
      dropdown.addOption(kind, KIND_LABELS[kind]);
    }
    dropdown.setValue(dest.target.kind).onChange((val) => {
      dest.target = newTarget(val as TargetKind, plugin);
      save();
      rerender();
    });
  });

  const target = dest.target;
  if (target.kind === "append") {
    new Setting(block)
      .setName("Note path")
      .setDesc("Created if missing. Example: Lists/Groceries.md")
      .addText((text) =>
        text.setValue(target.notePath).onChange((val) => {
          target.notePath = val.trim();
          save();
        })
      );
  } else if (target.kind === "folder") {
    new Setting(block)
      .setName("Folder path")
      .setDesc("Each chunk becomes a new note here.")
      .addText((text) =>
        text.setValue(target.folderPath).onChange((val) => {
          target.folderPath = val.trim();
          save();
        })
      );
  } else {
    renderBoardTarget(block, plugin, target, save);
  }

  new Setting(block)
    .setName("What belongs here")
    .setDesc(
      "The model reads this to decide. Name people, topics and jargon. This matters more than model size."
    )
    .addTextArea((area) => {
      area.inputEl.addClass("sorter-textarea");
      area.setValue(dest.description).onChange((val) => {
        dest.description = val;
        save();
      });
    });

  new Setting(block)
    .setName("Quick prefixes")
    .setDesc("Chunks starting with one of these skip the model.")
    .addText((text) =>
      text
        .setPlaceholder("buy:, todo:")
        .setValue(dest.prefixes.join(", "))
        .onChange((val) => {
          dest.prefixes = val
            .split(",")
            .map((prefix) => prefix.trim())
            .filter((prefix) => prefix.length > 0);
          save();
        })
    );

  const learned = new Setting(block).setDesc(
    `${dest.examples.length} learned examples`
  );
  if (dest.examples.length > 0) {
    learned.addExtraButton((btn) =>
      btn
        .setIcon("eraser")
        .setTooltip("Clear")
        .onClick(() => {
          dest.examples = [];
          save();
          rerender();
        })
    );
  }
}

function renderBoardTarget(
  block: HTMLElement,
  plugin: StatusBoardPlugin,
  target: Extract<Target, { kind: "board" }>,
  save: () => void
): void {
  const boards = plugin.noteService.getAllBoardFiles();
  let columnSelect: HTMLSelectElement | null = null;
  let loadToken = 0;

  const loadColumns = async () => {
    const select = columnSelect;
    if (!select) return;
    const token = ++loadToken;
    select.empty();
    const file = boards.find((board) => board.path === target.boardPath);
    if (!file) {
      select.createEl("option", { value: "", text: "Select a board first" });
      return;
    }
    const raw = await plugin.app.vault.cachedRead(file);
    if (token !== loadToken) return;
    const { columns } = parseBoardConfig(raw, plugin.settings.columns);
    for (const column of columns) {
      select.createEl("option", { value: column.id, text: column.title });
    }
    if (!columns.some((column) => column.id === target.columnId)) {
      if (target.columnId) {
        select.createEl("option", {
          value: target.columnId,
          text: `${target.columnId} (missing)`,
        });
      } else if (columns.length > 0) {
        target.columnId = columns[0].id;
        save();
      }
    }
    select.value = target.columnId;
  };

  new Setting(block).setName("Board").addDropdown((dropdown) => {
    dropdown.addOption("", "Select a board");
    for (const board of boards) {
      dropdown.addOption(board.path, board.path);
    }
    if (target.boardPath && !boards.some((b) => b.path === target.boardPath)) {
      dropdown.addOption(target.boardPath, `${target.boardPath} (missing)`);
    }
    dropdown.setValue(target.boardPath).onChange((val) => {
      target.boardPath = val;
      target.columnId = "";
      save();
      void loadColumns();
    });
  });

  new Setting(block).setName("Column").addDropdown((dropdown) => {
    columnSelect = dropdown.selectEl;
    dropdown.onChange((val) => {
      target.columnId = val;
      save();
    });
    void loadColumns();
  });
}
