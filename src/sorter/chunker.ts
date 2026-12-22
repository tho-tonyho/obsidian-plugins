import type { Chunk } from "./types";

export function hashText(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ").toLowerCase();
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function leadingWhitespace(line: string): string {
  return line.slice(0, line.length - line.trimStart().length);
}

export function dedent(text: string): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd());

  let common: string | null = null;
  for (const line of lines) {
    if (line === "") continue;
    const indent = leadingWhitespace(line);
    if (common === null) {
      common = indent;
      continue;
    }
    let n = 0;
    while (n < common.length && n < indent.length && common[n] === indent[n]) n++;
    common = common.slice(0, n);
  }

  const strip = common?.length ?? 0;
  const out = lines.map((line) => (line === "" ? line : line.slice(strip)));
  while (out.length > 0 && out[0] === "") out.shift();
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

function toChunk(text: string): Chunk {
  return { hash: hashText(text), text };
}

function stripFrontmatter(note: string): string {
  const match = note.match(/^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/);
  return match ? note.slice(match[0].length) : note;
}

export function splitNote(note: string): Chunk[] {
  const body = stripFrontmatter(note.replace(/\r\n?/g, "\n"));
  const chunks: Chunk[] = [];
  let block: string[] = [];

  const flush = () => {
    const text = dedent(block.join("\n"));
    if (text !== "") chunks.push(toChunk(text));
    block = [];
  };

  for (const line of body.split("\n")) {
    if (line.trim() === "") flush();
    else block.push(line);
  }
  flush();
  return chunks;
}

export function splitLines(chunk: Chunk): Chunk[] {
  const lines = chunk.text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length <= 1) return [chunk];
  return lines.map(toChunk);
}

export function titleOf(text: string, max = 60): string {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";

  let title = first.trim();
  let previous: string;
  do {
    previous = title;
    title = title.replace(/^(?:[-*>#○§•]+|\d+[.)](?=\s))\s*/, "");
  } while (title !== previous);

  title = title
    .replace(/\bhttps?:\/\//gi, "")
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (title.length > max) {
    const slice = title.slice(0, max);
    const atBoundary = title[max] === " ";
    const lastSpace = slice.lastIndexOf(" ");
    title = atBoundary || lastSpace <= 0 ? slice : slice.slice(0, lastSpace);
  }

  title = title.replace(/[. ]+$/, "");
  return title === "" ? "Untitled" : title;
}
