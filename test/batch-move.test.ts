import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  type OrderedCardRef,
  computeShiftRangePaths,
  normalizeRect,
  planBatchCardOrder,
  rectsIntersect,
} from "../src/services/batchMove";

function ref(col: string, name: string): OrderedCardRef {
  return { path: `${col}/${name}`, fileName: name };
}

describe("rectsIntersect and normalizeRect", () => {
  it("normalizes drag coordinates regardless of drag direction and detects overlap", () => {
    const marquee = normalizeRect(200, 300, 80, 100);
    assert.deepEqual(marquee, { left: 80, top: 100, right: 200, bottom: 300 });

    assert.equal(
      rectsIntersect(marquee, { left: 50, top: 120, right: 250, bottom: 170 }),
      true
    );
    assert.equal(
      rectsIntersect(marquee, { left: 50, top: 20, right: 250, bottom: 90 }),
      false
    );
  });
});

describe("computeShiftRangePaths", () => {
  const col = ["todo/a.md", "todo/b.md", "todo/c.md", "todo/d.md"];

  it("selects inclusive range downward and upward within the same column", () => {
    assert.deepEqual(
      computeShiftRangePaths({
        columnPaths: col,
        anchorPath: "todo/b.md",
        clickedPath: "todo/d.md",
      }),
      ["todo/b.md", "todo/c.md", "todo/d.md"]
    );
    assert.deepEqual(
      computeShiftRangePaths({
        columnPaths: col,
        anchorPath: "todo/d.md",
        clickedPath: "todo/a.md",
      }),
      ["todo/a.md", "todo/b.md", "todo/c.md", "todo/d.md"]
    );
  });

  it("falls back to single clicked card when anchor is missing or in another column", () => {
    assert.deepEqual(
      computeShiftRangePaths({
        columnPaths: col,
        anchorPath: "done/x.md",
        clickedPath: "todo/c.md",
      }),
      ["todo/c.md"]
    );
    assert.deepEqual(
      computeShiftRangePaths({
        columnPaths: col,
        anchorPath: null,
        clickedPath: "todo/c.md",
      }),
      ["todo/c.md"]
    );
  });
});

describe("planBatchCardOrder", () => {
  const columns = [{ id: "todo" }, { id: "doing" }, { id: "done" }];

  it("reorders multiple non-adjacent cards downward within the same column accurately", () => {
    const cardsByColumnId = {
      todo: [
        ref("todo", "A.md"),
        ref("todo", "B.md"),
        ref("todo", "C.md"),
        ref("todo", "D.md"),
        ref("todo", "E.md"),
      ],
      doing: [],
      done: [],
    };

    const result = planBatchCardOrder({
      columns,
      cardsByColumnId,
      movingPaths: new Set(["todo/B.md", "todo/D.md"]),
      targetColumnId: "todo",
      dropTarget: { kind: "card", targetPath: "todo/E.md", position: "before" },
    });

    assert.deepEqual(result, {
      todo: ["A.md", "C.md", "B.md", "D.md", "E.md"],
    });
  });

  it("reorders multiple cards upward within the same column accurately", () => {
    const cardsByColumnId = {
      todo: [
        ref("todo", "A.md"),
        ref("todo", "B.md"),
        ref("todo", "C.md"),
        ref("todo", "D.md"),
        ref("todo", "E.md"),
      ],
      doing: [],
      done: [],
    };

    const result = planBatchCardOrder({
      columns,
      cardsByColumnId,
      movingPaths: new Set(["todo/E.md", "todo/C.md"]),
      targetColumnId: "todo",
      dropTarget: { kind: "card", targetPath: "todo/B.md", position: "before" },
    });

    assert.deepEqual(result, {
      todo: ["A.md", "C.md", "E.md", "B.md", "D.md"],
    });
  });

  it("moves selected cards across multiple source columns into a target column with renamed duplicates", () => {
    const cardsByColumnId = {
      todo: [ref("todo", "Divider.md"), ref("todo", "Keep.md")],
      doing: [ref("doing", "Stay.md"), ref("doing", "Divider.md")],
      done: [ref("done", "Divider.md"), ref("done", "Last.md")],
    };

    const finalNames = new Map<string, string>([
      ["todo/Divider.md", "Divider (1).md"],
      ["doing/Divider.md", "Divider (2).md"],
    ]);

    const result = planBatchCardOrder({
      columns,
      cardsByColumnId,
      movingPaths: new Set(["doing/Divider.md", "todo/Divider.md"]),
      targetColumnId: "done",
      dropTarget: {
        kind: "card",
        targetPath: "done/Last.md",
        position: "before",
      },
      finalFileNameByOldPath: finalNames,
    });

    assert.deepEqual(result, {
      todo: ["Keep.md"],
      doing: ["Stay.md"],
      done: ["Divider.md", "Divider (1).md", "Divider (2).md", "Last.md"],
    });
  });
});
