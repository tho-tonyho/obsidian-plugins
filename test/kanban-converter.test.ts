import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
  parseLegacyKanban,
  planBoardConversion,
  writeBoardConversion,
} from "../scripts/kanban-converter";
import { parseBoardConfig } from "../src/types";

const HAS_COOKING_MD = existsSync("Cooking.md");

describe("parseLegacyKanban on Cooking.md", { skip: !HAS_COOKING_MD }, () => {
  const cookingMd = HAS_COOKING_MD ? readFileSync("Cooking.md", "utf8") : "";
  const board = parseLegacyKanban(cookingMd, "Fallback");
  const plan = planBoardConversion(board, { vaultFolder: "Kanban Boards" });

  it("extracts board name, exact 9 columns, and total card count", () => {
    assert.equal(board.name, "Cooking");
    assert.deepEqual(
      board.columns.map((c) => c.title),
      [
        "To Make",
        "Main - Good",
        "CURRENT",
        "Dessert",
        "Fail",
        "Main",
        "Was Fine",
        "Healthy",
        "No Status",
      ]
    );

    const totalCards = board.columns.reduce((sum, col) => sum + col.cards.length, 0);
    assert.equal(totalCards, 160);
    assert.equal(plan.cards.length, 160);
  });

  it("preserves internal blank lines and image embeds in Apple Tatin", () => {
    const dessert = board.columns.find((c) => c.title === "Dessert");
    assert.ok(dessert);
    const appleTatin = dessert.cards.find((c) => c.title === "Apple Tatin");
    assert.ok(appleTatin);
    assert.equal(
      appleTatin.body,
      [
        "![[Pasted image 2026-09-06_17-30-53.png]]",
        "",
        "![[Pasted image 2026-09-06_17-31-52.png]]",
        "",
        "weight + hold that heat",
        "",
        "",
        "",
        "- puffed pastry",
      ].join("\n")
    );
  });

  it("preserves nested list indentation in Octopus", () => {
    const main = board.columns.find((c) => c.title === "Main");
    assert.ok(main);
    const octopus = main.cards.find((c) => c.title === "Octopus");
    assert.ok(octopus);
    assert.equal(
      octopus.body,
      [
        "1. wash octopus with salt",
        "2. marinate octopus",
        "3. skewer the legs",
        "4. baste the octopus",
        "    - garlic butter",
      ].join("\n")
    );
  });

  it("sanitizes filenames with slashes and question marks cleanly", () => {
    const a5 = plan.cards.find(
      (c) => c.columnTitle === "To Make" && c.fileName.startsWith("A5 meat")
    );
    assert.ok(a5);
    assert.equal(a5.fileName, "A5 meat w- ponzu.md");
    assert.ok(!a5.fileName.includes("/"));

    const squash = plan.cards.find(
      (c) =>
        c.columnTitle === "Main - Good" &&
        c.fileName.startsWith("Butternut squash soup")
    );
    assert.ok(squash);
    assert.equal(squash.fileName, "Butternut squash soup-.md");
    assert.ok(!squash.fileName.includes("?"));
  });

  it("keeps Chili in both Main - Good and Healthy without cross-column collision", () => {
    const chilis = plan.cards.filter((c) => c.fileName === "Chili.md");
    assert.deepEqual(
      chilis.map((c) => c.columnTitle),
      ["Main - Good", "Healthy"]
    );
  });

  it("sets board folder with vaultFolder and stores .md filenames in cardOrder", () => {
    assert.equal(plan.boardFileName, "Cooking.board");
    assert.equal(plan.boardConfig.folder, "Kanban Boards/Cooking");
    assert.equal(plan.boardConfig.cardOrder?.["to-make"]?.[0], "Jap dishes.md");
  });
});

describe("parseLegacyKanban and planBoardConversion edge cases", () => {
  it("handles empty columns, checked cards, settings block, and duplicate titles", () => {
    const md = [
      "---",
      "kanban-plugin: board",
      "---",
      "",
      "## To Do",
      "",
      "- [ ] Alpha",
      "\tnote one",
      "- [x] alpha",
      "\tnote two",
      "- [X] ALPHA",
      "",
      "## In progress",
      "",
      "## Done",
      "",
      "%% kanban:settings",
      "```",
      '{"kanban-plugin":"board"}',
      "```",
      "%%",
    ].join("\r\n");

    const board = parseLegacyKanban(md, "Famous Ppl");
    assert.equal(board.name, "Famous Ppl");
    assert.deepEqual(
      board.columns.map((c) => ({ id: c.id, title: c.title, count: c.cards.length })),
      [
        { id: "to-do", title: "To Do", count: 3 },
        { id: "in-progress", title: "In progress", count: 0 },
        { id: "done", title: "Done", count: 0 },
      ]
    );

    const plan = planBoardConversion(board);
    assert.deepEqual(
      plan.cards.map((c) => c.fileName),
      ["Alpha.md", "alpha (1).md", "ALPHA (2).md"]
    );
    assert.deepEqual(plan.boardConfig.cardOrder?.["to-do"], [
      "Alpha.md",
      "alpha (1).md",
      "ALPHA (2).md",
    ]);
    assert.equal(plan.boardConfig.cardOrder?.["in-progress"], undefined);

    assert.equal(
      plan.cards[0].content,
      '---\nstatus: "To Do"\n---\n\nnote one\n'
    );
    assert.equal(
      plan.cards[1].content,
      '---\nstatus: "To Do"\ncompleted: true\n---\n\nnote two\n'
    );
    assert.equal(
      plan.cards[2].content,
      '---\nstatus: "To Do"\ncompleted: true\n---\n'
    );
  });

  it("deduplicates column ids when titles slugify identically", () => {
    const md = "## Main!\n- [ ] One\n\n## Main?\n- [ ] Two\n";
    const board = parseLegacyKanban(md, "Dupes");
    assert.deepEqual(
      board.columns.map((c) => c.id),
      ["main", "main-2"]
    );
  });
});

describe("writeBoardConversion", () => {
  const sampleMd = [
    "# Sample",
    "",
    "## Todo",
    "- [ ] First card",
    "\tbody line",
    "",
    "## Empty Col",
    "",
  ].join("\n");

  it("supports dry-run, idempotent re-runs, skip-on-edit, and overwrite", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "kanban-converter-test-"));
    try {
      const board = parseLegacyKanban(sampleMd, "Sample");
      const plan1 = planBoardConversion(board, { vaultFolder: "Kanban Boards" });

      const dryResult = writeBoardConversion(plan1, tmpDir, { dryRun: true });
      assert.equal(dryResult.created.length, 1);
      assert.equal(existsSync(dryResult.boardPath), false);
      assert.equal(existsSync(dryResult.boardFolderPath), false);

      const firstRun = writeBoardConversion(plan1, tmpDir);
      assert.equal(firstRun.created.length, 1);
      assert.equal(firstRun.unchanged.length, 0);
      assert.equal(firstRun.skipped.length, 0);
      assert.equal(firstRun.overwritten.length, 0);
      assert.equal(existsSync(firstRun.boardPath), true);
      assert.equal(
        existsSync(path.join(firstRun.boardFolderPath, "Empty Col")),
        true
      );

      const parsedBoard = parseBoardConfig(
        readFileSync(firstRun.boardPath, "utf8"),
        []
      );
      assert.equal(parsedBoard.id, plan1.boardConfig.id);
      assert.equal(parsedBoard.folder, "Kanban Boards/Sample");
      assert.deepEqual(parsedBoard.cardOrder, { todo: ["First card.md"] });

      const plan2 = planBoardConversion(board, {
        vaultFolder: "Kanban Boards",
        existingBoard: parsedBoard,
      });
      assert.equal(plan2.boardConfig.id, parsedBoard.id);

      const secondRun = writeBoardConversion(plan2, tmpDir);
      assert.equal(secondRun.created.length, 0);
      assert.equal(secondRun.unchanged.length, 1);
      assert.equal(secondRun.skipped.length, 0);
      assert.equal(secondRun.overwritten.length, 0);

      const cardPath = path.join(tmpDir, plan2.cards[0].relativePath);
      writeFileSync(cardPath, "manually edited\n", "utf8");

      const thirdRun = writeBoardConversion(plan2, tmpDir);
      assert.equal(thirdRun.skipped.length, 1);
      assert.equal(thirdRun.overwritten.length, 0);
      assert.equal(readFileSync(cardPath, "utf8"), "manually edited\n");

      const fourthRun = writeBoardConversion(plan2, tmpDir, { overwrite: true });
      assert.equal(fourthRun.skipped.length, 0);
      assert.equal(fourthRun.overwritten.length, 1);
      assert.equal(readFileSync(cardPath, "utf8"), plan2.cards[0].content);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
