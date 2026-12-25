import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  buildSiblingTitleIndex,
  escapeYamlDoubleQuoted,
  needsTitleFrontmatter,
  pickUniqueFileName,
  pinCardInColumnOrder,
  replaceFileInCardOrder,
  resolveCardDisplayTitle,
  sanitizeCardFileBase,
} from "../src/services/cardTitle";

describe("sanitizeCardFileBase", () => {
  it("preserves divider dashes while replacing filesystem-illegal characters", () => {
    assert.equal(
      sanitizeCardFileBase("----------------------"),
      "----------------------"
    );
    assert.equal(sanitizeCardFileBase("What/Why?"), "What-Why-");
  });

  it("strips trailing dots and spaces and falls back when empty", () => {
    assert.equal(sanitizeCardFileBase("Hello... "), "Hello");
    assert.equal(sanitizeCardFileBase("..."), "Untitled Note");
    assert.equal(sanitizeCardFileBase("   ", "Fallback"), "Fallback");
  });
});

describe("pickUniqueFileName", () => {
  it("picks suffixed filenames case-insensitively when duplicates exist", () => {
    assert.equal(
      pickUniqueFileName({
        baseName: "----------------------",
        extension: "md",
        existingNames: ["----------------------.md"],
      }),
      "---------------------- (1).md"
    );

    assert.equal(
      pickUniqueFileName({
        baseName: "alpha",
        extension: "md",
        existingNames: ["Alpha.md", "alpha (1).md"],
      }),
      "alpha (2).md"
    );
  });

  it("reuses the lowest free slot and respects excludeName on rename", () => {
    assert.equal(
      pickUniqueFileName({
        baseName: "Task",
        extension: "md",
        existingNames: ["Task (1).md"],
      }),
      "Task.md"
    );

    assert.equal(
      pickUniqueFileName({
        baseName: "Task",
        extension: "md",
        existingNames: ["Task.md", "Task (1).md"],
        excludeName: "Task (1).md",
      }),
      "Task (1).md"
    );

    assert.equal(
      pickUniqueFileName({
        baseName: "Alpha",
        extension: "md",
        existingNames: ["alpha.md"],
        excludeName: "alpha.md",
      }),
      "Alpha.md"
    );
  });
});

describe("needsTitleFrontmatter", () => {
  it("returns false for unique plain titles that match fileBasename", () => {
    assert.equal(
      needsTitleFrontmatter({
        displayTitle: "----------------------",
        fileBasename: "----------------------",
      }),
      false
    );
  });

  it("returns true when disambiguated, sanitized, or ending in (N)", () => {
    assert.equal(
      needsTitleFrontmatter({
        displayTitle: "----------------------",
        fileBasename: "---------------------- (1)",
      }),
      true
    );
    assert.equal(
      needsTitleFrontmatter({
        displayTitle: "What?",
        fileBasename: "What-",
      }),
      true
    );
    assert.equal(
      needsTitleFrontmatter({
        displayTitle: "Part (1)",
        fileBasename: "Part (1)",
      }),
      true
    );
  });
});

describe("resolveCardDisplayTitle", () => {
  it("strips (N) for legacy duplicate files sharing a column folder", () => {
    const siblings = buildSiblingTitleIndex([
      "----------------------",
      "---------------------- (1)",
    ]);

    assert.equal(
      resolveCardDisplayTitle({
        fileBasename: "----------------------",
        siblings,
      }),
      "----------------------"
    );
    assert.equal(
      resolveCardDisplayTitle({
        fileBasename: "---------------------- (1)",
        siblings,
      }),
      "----------------------"
    );
  });

  it("preserves per-card casing across case-insensitive duplicates", () => {
    const siblings = buildSiblingTitleIndex(["Alpha", "alpha (1)", "ALPHA (2)"]);
    assert.equal(
      resolveCardDisplayTitle({ fileBasename: "alpha (1)", siblings }),
      "alpha"
    );
    assert.equal(
      resolveCardDisplayTitle({ fileBasename: "ALPHA (2)", siblings }),
      "ALPHA"
    );
  });

  it("strips (N) when two suffixed siblings remain after the unsuffixed file was removed", () => {
    const siblings = buildSiblingTitleIndex(["Divider (1)", "Divider (2)"]);
    assert.equal(
      resolveCardDisplayTitle({ fileBasename: "Divider (1)", siblings }),
      "Divider"
    );
  });

  it("keeps standalone (1) titles when no duplicate sibling exists", () => {
    const siblings = buildSiblingTitleIndex(["Phase (1)", "Other"]);
    assert.equal(
      resolveCardDisplayTitle({ fileBasename: "Phase (1)", siblings }),
      "Phase (1)"
    );
  });

  it("prioritizes pendingTitle and explicit frontmatter title over filename heuristics", () => {
    const siblings = buildSiblingTitleIndex(["Part", "Part (1)"]);
    assert.equal(
      resolveCardDisplayTitle({
        fileBasename: "Part (1)",
        frontmatterTitle: "Part (1)",
        siblings,
      }),
      "Part (1)"
    );
    assert.equal(
      resolveCardDisplayTitle({
        fileBasename: "Part (2)",
        frontmatterTitle: "Old",
        pendingTitle: "Part",
        siblings,
      }),
      "Part"
    );
  });
});

describe("escapeYamlDoubleQuoted", () => {
  it("escapes quotes, backslashes, and line breaks", () => {
    assert.equal(
      escapeYamlDoubleQuoted('Read "A\\B"\nNow'),
      'Read \\"A\\\\B\\"\\nNow'
    );
  });
});

describe("replaceFileInCardOrder", () => {
  it("replaces a renamed card in place without shifting neighbors", () => {
    const cardOrder: Record<string, string[]> = {
      todo: ["Alpha.md", "Beta.md", "Gamma.md"],
    };
    const changed = replaceFileInCardOrder(
      cardOrder,
      "todo",
      "Beta.md",
      "Alpha (1).md"
    );
    assert.equal(changed, true);
    assert.deepEqual(cardOrder.todo, ["Alpha.md", "Alpha (1).md", "Gamma.md"]);
  });

  it("returns false when file is absent or unchanged", () => {
    const cardOrder: Record<string, string[]> = { todo: ["Alpha.md"] };
    assert.equal(
      replaceFileInCardOrder(cardOrder, "todo", "Alpha.md", "Alpha.md"),
      false
    );
    assert.equal(
      replaceFileInCardOrder(cardOrder, "todo", "Missing.md", "New.md"),
      false
    );
  });
});

describe("pinCardInColumnOrder", () => {
  it("pins the full rendered column order when renaming a card in an previously unordered column", () => {
    const cardOrder: Record<string, string[]> = {};
    const changed = pinCardInColumnOrder({
      cardOrder,
      columnId: "todo",
      currentColumnFileNames: ["First.md", "Second.md", "Third.md"],
      oldFileName: "Second.md",
      newFileName: "Renamed.md",
    });
    assert.equal(changed, true);
    assert.deepEqual(cardOrder.todo, ["First.md", "Renamed.md", "Third.md"]);

    const secondCall = pinCardInColumnOrder({
      cardOrder,
      columnId: "todo",
      currentColumnFileNames: cardOrder.todo,
      oldFileName: "Second.md",
      newFileName: "Renamed.md",
    });
    assert.equal(secondCall, false);
  });

  it("pins the column order even when a frontmatter-only title edit keeps the same filename", () => {
    const cardOrder: Record<string, string[]> = {};
    const changed = pinCardInColumnOrder({
      cardOrder,
      columnId: "todo",
      currentColumnFileNames: ["Top.md", "What-.md", "Bottom.md"],
      oldFileName: "What-.md",
      newFileName: "What-.md",
    });
    assert.equal(changed, true);
    assert.deepEqual(cardOrder.todo, ["Top.md", "What-.md", "Bottom.md"]);
  });

  it("preserves exact slot when renaming a card to a duplicate title", () => {
    const cardOrder: Record<string, string[]> = {
      todo: ["Divider.md", "Task A.md"],
    };
    const changed = pinCardInColumnOrder({
      cardOrder,
      columnId: "todo",
      currentColumnFileNames: ["Divider.md", "Task A.md", "Task B.md"],
      oldFileName: "Task B.md",
      newFileName: "Divider (1).md",
    });
    assert.equal(changed, true);
    assert.deepEqual(cardOrder.todo, [
      "Divider.md",
      "Task A.md",
      "Divider (1).md",
    ]);
  });
});
