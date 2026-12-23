import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compileHiddenCss,
  escapeCssAttrValue,
  matchesPath,
  parseRule,
} from "../src/rules";
import { DEFAULT_SETTINGS, parseSettings } from "../src/types";

describe("parseRule", () => {
  it("parses exact paths and trims leading/trailing slashes", () => {
    const rule = parseRule(" /z_assets/ ");
    assert.deepEqual(rule, {
      kind: "exact",
      raw: "z_assets",
      path: "z_assets",
    });
  });

  it("parses name-anywhere patterns", () => {
    const rule = parseRule("**/z_assets");
    assert.deepEqual(rule, {
      kind: "nameAnywhere",
      raw: "**/z_assets",
      name: "z_assets",
    });
  });

  it("parses extension patterns with or without wildcard", () => {
    assert.deepEqual(parseRule("*.png"), {
      kind: "extension",
      raw: "*.png",
      ext: ".png",
    });
    assert.deepEqual(parseRule(".jpg"), {
      kind: "extension",
      raw: ".jpg",
      ext: ".jpg",
    });
  });

  it("parses substring contains patterns", () => {
    assert.deepEqual(parseRule("*secret*"), {
      kind: "contains",
      raw: "*secret*",
      fragment: "secret",
    });
  });

  it("returns null for empty patterns", () => {
    assert.equal(parseRule("   "), null);
    assert.equal(parseRule("///"), null);
  });
});

describe("matchesPath", () => {
  it("matches exact, nameAnywhere, extension, and contains rules", () => {
    const exact = parseRule("z_assets")!;
    assert.equal(matchesPath(exact, "z_assets"), true);
    assert.equal(matchesPath(exact, "Archive/z_assets"), false);

    const anywhere = parseRule("**/z_assets")!;
    assert.equal(matchesPath(anywhere, "z_assets"), true);
    assert.equal(matchesPath(anywhere, "Archive/z_assets"), true);
    assert.equal(matchesPath(anywhere, "Archive/other_z_assets"), false);

    const ext = parseRule("*.png")!;
    assert.equal(matchesPath(ext, "z_assets/pic.PNG"), true);
    assert.equal(matchesPath(ext, "note.md"), false);

    const contains = parseRule("*draft*")!;
    assert.equal(matchesPath(contains, "notes/my-draft-1.md"), true);
    assert.equal(matchesPath(contains, "notes/final.md"), false);
  });
});

describe("compileHiddenCss", () => {
  it("scopes rules to the file explorer and generates active + revealed blocks", () => {
    const css = compileHiddenCss(["z_assets", "*.png"]);
    assert.match(
      css,
      /body\.file-hider-active \.workspace-leaf-content\[data-type="file-explorer"\] \.tree-item:has\(> \.tree-item-self\[data-path="z_assets"\]\)/,
    );
    assert.match(css, /\[data-path\$="\.png" i\]/);
    assert.match(css, /display: none !important;/);
    assert.match(css, /body\.file-hider-revealed/);
    assert.match(css, /opacity: 0\.45;/);
  });

  it("escapes quotes and backslashes in paths", () => {
    assert.equal(escapeCssAttrValue('a"b\\c'), 'a\\"b\\\\c');
  });

  it("returns empty string when no valid patterns exist", () => {
    assert.equal(compileHiddenCss(["", "   "]), "");
  });
});

describe("parseSettings", () => {
  it("falls back to defaults on invalid data", () => {
    assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
    assert.deepEqual(parseSettings("bad"), DEFAULT_SETTINGS);
  });

  it("normalizes and deduplicates stored patterns", () => {
    const parsed = parseSettings({
      hiddenPatterns: [" z_assets/ ", "z_assets", "", 123],
      hidingEnabled: false,
      dimWhenRevealed: false,
      showRibbonIcon: true,
    });
    assert.deepEqual(parsed, {
      hiddenPatterns: ["z_assets"],
      hidingEnabled: false,
      dimWhenRevealed: false,
      showRibbonIcon: true,
    });
  });
});
