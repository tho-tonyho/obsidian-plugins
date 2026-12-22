import { readFileSync } from "node:fs";
import { splitNote } from "../src/sorter/chunker";
import { suggest } from "../src/sorter/classifier";
import {
  DEFAULT_SORTER_SETTINGS,
  withInbox,
  type Destination,
} from "../src/sorter/types";

interface Cases {
  destinations: { id: string; name: string; description: string }[];
  accepted: string[][];
}

// Run from the repo root (npm run eval), so paths are relative to cwd.
const model = process.argv[2] ?? "gemma4:12b";
const notePath = process.argv[3] ?? "test/fixtures/sample.md";
const url = process.env.OLLAMA_URL ?? DEFAULT_SORTER_SETTINGS.ollamaUrl;

async function post(target: string, body: unknown): Promise<unknown> {
  const res = await fetch(target, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

async function main(): Promise<void> {
  const cases: Cases = JSON.parse(readFileSync("eval/cases.json", "utf8"));
  const destinations: Destination[] = withInbox({
    ...DEFAULT_SORTER_SETTINGS,
    destinations: cases.destinations.map((d) => ({
      ...d,
      target: { kind: "append", notePath: `${d.name}.md` },
      prefixes: [],
      examples: [],
    })),
  });
  const names = new Map(destinations.map((d) => [d.id, d.name]));

  const chunks = splitNote(readFileSync(notePath, "utf8"));
  if (chunks.length !== cases.accepted.length) {
    throw new Error(`expected ${cases.accepted.length} chunks, got ${chunks.length}`);
  }

  const config = { url, model, post };
  await suggest(chunks[0], destinations, config);

  const started = Date.now();
  let right = 0;
  const rows: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const result = await suggest(chunks[i], destinations, config);
    const ok = cases.accepted[i].includes(result.destinationId);
    if (ok) right++;
    const p = result.p === null ? "n/a " : result.p.toFixed(2);
    const first = chunks[i].text.split("\n")[0].trim().slice(0, 40);
    rows.push(`  ${ok ? "ok " : "BAD"} p=${p} ${(names.get(result.destinationId) ?? "?").padEnd(22)} ${first}`);
  }
  const perChunk = Math.round((Date.now() - started) / chunks.length);

  console.log(`\n${model}`);
  console.log(rows.join("\n"));
  console.log(`\n${right}/${chunks.length} ok, ${perChunk}ms/chunk`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
