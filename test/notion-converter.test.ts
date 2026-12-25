import { strict as assert } from "node:assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runConvertKanban } from "../scripts/convert-kanban";
import { planBoardConversion } from "../scripts/kanban-converter";
import {
  discoverNotionBoards,
  loadNotionBoard,
  parseCsv,
  parseNotionCardMarkdown,
  stripNotionId,
  writeAttachments,
} from "../scripts/notion-converter";
import { parseBoardConfig } from "../src/types";

describe("parseCsv", () => {
  it("strips UTF-8 BOM, handles CRLF/LF, quoted commas/newlines/quotes, and trailing empty lines", () => {
    const raw =
      '\uFEFFName,Notes,Tags\r\n' +
      '"Alpha, ""Beta""","line 1\r\nline 2",To Do\r\n' +
      'Gamma,plain,Done\n' +
      '\n';

    const parsed = parseCsv(raw);
    assert.deepEqual(parsed.headers, ["Name", "Notes", "Tags"]);
    assert.deepEqual(parsed.rows, [
      { Name: 'Alpha, "Beta"', Notes: "line 1\r\nline 2", Tags: "To Do" },
      { Name: "Gamma", Notes: "plain", Tags: "Done" },
    ]);
  });

  it("returns empty headers and rows for empty input", () => {
    assert.deepEqual(parseCsv(""), { headers: [], rows: [] });
    assert.deepEqual(parseCsv("\uFEFF\r\n"), { headers: [], rows: [] });
  });
});

describe("parseNotionCardMarkdown", () => {
  it("parses title, consecutive Key: Value properties, and trimmed body", () => {
    const md = [
      "# Chili",
      "",
      "Link: https://example.com/chili",
      "Tags: Main - Good",
      "",
      "",
      "Step 1: cook",
      "",
      "Step 2: eat",
      "",
    ].join("\r\n");

    const parsed = parseNotionCardMarkdown(md);
    assert.equal(parsed.title, "Chili");
    assert.deepEqual(parsed.properties, {
      Link: "https://example.com/chili",
      Tags: "Main - Good",
    });
    assert.equal(parsed.body, "Step 1: cook\n\nStep 2: eat");
  });

  it("does not treat http/https lines as properties", () => {
    const md = [
      "# Bare URL",
      "",
      "https://example.com/not-a-prop",
      "Details here",
    ].join("\n");

    const parsed = parseNotionCardMarkdown(md);
    assert.equal(parsed.title, "Bare URL");
    assert.deepEqual(parsed.properties, {});
    assert.equal(parsed.body, "https://example.com/not-a-prop\nDetails here");
  });
});

describe("stripNotionId", () => {
  it("strips 32-hex Notion IDs with or without _all suffix", () => {
    assert.equal(
      stripNotionId("Cooking de0a7da2190242e2a3e3fe52606d8f80_all"),
      "Cooking"
    );
    assert.equal(
      stripNotionId("Cooking DE0A7DA2190242E2A3E3FE52606D8F80"),
      "Cooking"
    );
    assert.equal(stripNotionId("Plain Name"), "Plain Name");
    assert.equal(stripNotionId("Short 123456"), "Short 123456");
  });
});

describe("discoverNotionBoards", () => {
  it("prefers *_all.csv, locates sibling cardsDir, skips export and dot dirs, and sorts by boardName", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "notion-discover-test-"));
    try {
      const idA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      const idB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

      writeFileSync(path.join(tmpDir, `Zebra ${idA}.csv`), "Name\nOne\n");
      writeFileSync(path.join(tmpDir, `Zebra ${idA}_all.csv`), "Name,Tags\nOne,Done\n");
      mkdirSync(path.join(tmpDir, "Zebra"));

      const nested = path.join(tmpDir, "Sub");
      mkdirSync(nested);
      writeFileSync(path.join(nested, `Alpha ${idB}.csv`), "Name\nTwo\n");

      const exportDir = path.join(tmpDir, "export");
      mkdirSync(exportDir);
      writeFileSync(path.join(exportDir, `Ignored ${idA}.csv`), "Name\nNo\n");

      const hiddenDir = path.join(tmpDir, ".hidden");
      mkdirSync(hiddenDir);
      writeFileSync(path.join(hiddenDir, `Hidden ${idA}.csv`), "Name\nNo\n");

      const boards = discoverNotionBoards(tmpDir);
      assert.deepEqual(
        boards.map((b) => ({
          boardName: b.boardName,
          csvBase: path.basename(b.csvPath),
          hasCardsDir: b.cardsDir !== null,
        })),
        [
          { boardName: "Alpha", csvBase: `Alpha ${idB}.csv`, hasCardsDir: false },
          { boardName: "Zebra", csvBase: `Zebra ${idA}_all.csv`, hasCardsDir: true },
        ]
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("loadNotionBoard and writeAttachments", () => {
  it("matches duplicate titles by group, rewrites attachment links, and copies attachments idempotently", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "notion-load-test-"));
    try {
      const cardsDir = path.join(tmpDir, "Recipes");
      const imgDir = path.join(cardsDir, "Braised Ribs");
      mkdirSync(imgDir, { recursive: true });

      const csvPath = path.join(
        tmpDir,
        "Recipes 0123456789abcdef0123456789abcdef_all.csv"
      );
      writeFileSync(
        csvPath,
        [
          "Name,Link,Tags",
          "Chili,https://example.com/chili,Main - Good",
          "Chili,,Healthy",
          "Braised Ribs,,Main - Good",
          "Unlabelled,,",
        ].join("\n")
      );

      writeFileSync(
        path.join(cardsDir, "Chili 11111111111111111111111111111111.md"),
        "# Chili\n\nTags: Healthy\n"
      );
      writeFileSync(
        path.join(cardsDir, "Chili 22222222222222222222222222222222.md"),
        "# Chili\n\nLink: https://example.com/chili\nTags: Main - Good\n\nSpicy beef chili\n"
      );
      writeFileSync(
        path.join(cardsDir, "Braised Ribs 33333333333333333333333333333333.md"),
        [
          "# Braised Ribs",
          "",
          "Tags: Main - Good",
          "",
          "![photo](Braised%20Ribs/photo.png)",
          "[external](https://example.com/doc)",
        ].join("\n")
      );
      writeFileSync(
        path.join(cardsDir, "Orphan 44444444444444444444444444444444.md"),
        "# Orphan\n\nTags: Healthy\n\nKept anyway\n"
      );

      const imgBytes = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]);
      writeFileSync(path.join(imgDir, "photo.png"), imgBytes);

      const { board, attachments } = loadNotionBoard({
        boardName: "Recipes",
        csvPath,
        cardsDir,
      });

      assert.deepEqual(
        board.columns.map((c) => c.title),
        ["Main - Good", "Healthy", "No Status"]
      );

      const mainGood = board.columns[0];
      const healthy = board.columns[1];

      const chiliGood = mainGood.cards.find((c) => c.title === "Chili");
      assert.ok(chiliGood);
      assert.equal(
        chiliGood.body,
        "Link: https://example.com/chili\n\nSpicy beef chili"
      );

      const chiliHealthy = healthy.cards.find((c) => c.title === "Chili");
      assert.ok(chiliHealthy);
      assert.equal(chiliHealthy.body, "");

      const orphan = healthy.cards.find((c) => c.title === "Orphan");
      assert.ok(orphan);
      assert.equal(orphan.body, "Kept anyway");

      const ribs = mainGood.cards.find((c) => c.title === "Braised Ribs");
      assert.ok(ribs);
      assert.equal(
        ribs.body,
        "![photo](../attachments/Braised%20Ribs/photo.png)\n[external](https://example.com/doc)"
      );

      assert.equal(attachments.length, 1);
      assert.equal(
        attachments[0].relativeDestPath,
        "Recipes/attachments/Braised Ribs/photo.png"
      );

      const outDir = path.join(tmpDir, "export");

      const dryRun = writeAttachments(attachments, outDir, { dryRun: true });
      assert.equal(dryRun.created.length, 1);
      assert.equal(existsSync(outDir), false);

      const first = writeAttachments(attachments, outDir);
      assert.equal(first.created.length, 1);
      assert.equal(first.unchanged.length, 0);

      const second = writeAttachments(attachments, outDir);
      assert.equal(second.created.length, 0);
      assert.equal(second.unchanged.length, 1);

      const destFile = path.join(outDir, attachments[0].relativeDestPath);
      writeFileSync(destFile, Buffer.from([9, 9, 9]));

      const third = writeAttachments(attachments, outDir);
      assert.equal(third.skipped.length, 1);
      assert.equal(third.overwritten.length, 0);

      const fourth = writeAttachments(attachments, outDir, { overwrite: true });
      assert.equal(fourth.skipped.length, 0);
      assert.equal(fourth.overwritten.length, 1);
      assert.equal(Buffer.compare(readFileSync(destFile), imgBytes), 0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("convert-kanban directory mode", () => {
  it("exits 0 cleanly on an empty directory and converts all direct .md boards into export/", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "convert-kanban-dir-"));
    try {
      const emptyCode = runConvertKanban([tmpDir]);
      assert.equal(emptyCode, 0);
      assert.equal(existsSync(path.join(tmpDir, "export")), false);

      writeFileSync(
        path.join(tmpDir, "Alpha.md"),
        "# Alpha\n\n## Todo\n- [ ] Task A\n"
      );
      writeFileSync(
        path.join(tmpDir, "Beta.md"),
        "# Beta\n\n## Doing\n- [ ] Task B\n"
      );
      mkdirSync(path.join(tmpDir, "nested"));
      writeFileSync(
        path.join(tmpDir, "nested", "Ignored.md"),
        "# Ignored\n\n## Todo\n- [ ] Skip\n"
      );

      const firstCode = runConvertKanban([tmpDir]);
      assert.equal(firstCode, 0);

      const exportDir = path.join(tmpDir, "export");
      assert.equal(existsSync(path.join(exportDir, "Alpha.board")), true);
      assert.equal(existsSync(path.join(exportDir, "Beta.board")), true);
      assert.equal(existsSync(path.join(exportDir, "Ignored.board")), false);

      const alphaBefore = parseBoardConfig(
        readFileSync(path.join(exportDir, "Alpha.board"), "utf8"),
        []
      );

      const secondCode = runConvertKanban([tmpDir]);
      assert.equal(secondCode, 0);

      const alphaAfter = parseBoardConfig(
        readFileSync(path.join(exportDir, "Alpha.board"), "utf8"),
        []
      );
      assert.equal(alphaAfter.id, alphaBefore.id);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

const HAS_NOTION_NOTES = discoverNotionBoards("notion notes").length > 0;

describe("loadNotionBoard on real notion notes/", { skip: !HAS_NOTION_NOTES }, () => {
  it("converts Cooking with 9 columns, 159 cards, 5 PNG attachments, disambiguated Chili, and rewritten Morimoto image", () => {
    const sources = discoverNotionBoards("notion notes");
    const cookingSource = sources.find((s) => s.boardName === "Cooking");
    assert.ok(cookingSource);

    const { board, attachments } = loadNotionBoard(cookingSource);
    const plan = planBoardConversion(board);

    assert.equal(board.columns.length, 9);
    assert.equal(plan.cards.length, 159);
    assert.equal(attachments.length, 5);
    assert.ok(
      attachments.every((a) => a.relativeDestPath.toLowerCase().endsWith(".png"))
    );

    const mainGood = board.columns.find((c) => c.title === "Main - Good");
    const healthy = board.columns.find((c) => c.title === "Healthy");
    assert.ok(mainGood);
    assert.ok(healthy);

    const chiliMain = mainGood.cards.find((c) => c.title === "Chili");
    const chiliHealthy = healthy.cards.find((c) => c.title === "Chili");
    assert.ok(chiliMain);
    assert.ok(chiliHealthy);
    assert.ok(
      chiliMain.body.includes("Link: https://preppykitchen.com/chili-recipe/")
    );
    assert.ok(chiliMain.body.includes("2 lbs of ground beef"));
    assert.equal(chiliHealthy.body, "");

    const toMake = board.columns.find((c) => c.title === "To Make");
    assert.ok(toMake);
    const morimoto = toMake.cards.find((c) => c.title === "Morimoto");
    assert.ok(morimoto);
    assert.ok(
      morimoto.body.includes("![image.png](../attachments/Morimoto/image.png)")
    );
  });
});
