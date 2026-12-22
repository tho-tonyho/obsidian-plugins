import type { Chunk, Destination, Suggestion } from "./types";

export type Post = (url: string, body: unknown) => Promise<unknown>;

export interface OllamaConfig {
  url: string;
  model: string;
  post: Post;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MAX_SNIPPET = 1500;
const MAX_EXAMPLE = 100;

const SYSTEM_PROMPT =
  "You file one snippet of a personal note into exactly one destination. Reply with the destination letter only.";

export function localOllamaUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!LOCAL_HOSTS.has(url.hostname)) return null;
  return url.href.replace(/\/+$/, "");
}

export function matchPrefix(
  text: string,
  destinations: Destination[]
): { destinationId: string; text: string } | null {
  const trimmed = text.trimStart();
  const lowered = trimmed.toLowerCase();
  for (const destination of destinations) {
    for (const raw of destination.prefixes) {
      const prefix = raw.trim().toLowerCase();
      if (prefix === "" || !lowered.startsWith(prefix)) continue;
      const remainder = trimmed.slice(prefix.length).trim();
      if (remainder !== "") return { destinationId: destination.id, text: remainder };
    }
  }
  return null;
}

export function buildPrompt(
  text: string,
  destinations: Destination[]
): { system: string; user: string } {
  const menu = destinations
    .map((destination, i) => {
      const head = destination.description
        ? `${LETTERS[i]}. ${destination.name}: ${destination.description}`
        : `${LETTERS[i]}. ${destination.name}`;
      const examples = destination.examples.map(
        (example) => `\n   e.g. "${example.replace(/\s+/g, " ").trim().slice(0, MAX_EXAMPLE)}"`
      );
      return head + examples.join("");
    })
    .join("\n");

  return {
    system: SYSTEM_PROMPT,
    user: `Destinations:\n${menu}\n\nSnippet to file:\n${text.slice(0, MAX_SNIPPET)}\n\nLetter:`,
  };
}

function destinationIndex(token: string, destinations: Destination[]): number {
  const trimmed = token.trim().toUpperCase();
  if (trimmed.length !== 1) return -1;
  const index = LETTERS.indexOf(trimmed);
  return index < destinations.length ? index : -1;
}

export function readLetterReply(
  reply: unknown,
  destinations: Destination[]
): { destinationId: string; p: number | null } | null {
  const data = reply as {
    logprobs?: { top_logprobs?: { token?: unknown; logprob?: unknown }[] }[];
    message?: { content?: unknown };
  } | null;

  const top = data?.logprobs?.[0]?.top_logprobs;
  if (Array.isArray(top)) {
    const sums = new Map<number, number>();
    for (const entry of top) {
      if (typeof entry?.token !== "string" || typeof entry.logprob !== "number") continue;
      const index = destinationIndex(entry.token, destinations);
      if (index >= 0) sums.set(index, (sums.get(index) ?? 0) + Math.exp(entry.logprob));
    }
    let best: [number, number] | null = null;
    for (const [index, sum] of sums) if (!best || sum > best[1]) best = [index, sum];
    if (best) return { destinationId: destinations[best[0]].id, p: Math.min(best[1], 1) };
  }

  const content = data?.message?.content;
  if (typeof content === "string") {
    const index = destinationIndex(content.trimStart().charAt(0), destinations);
    if (index >= 0) return { destinationId: destinations[index].id, p: null };
  }
  return null;
}

export async function suggest(
  chunk: Chunk,
  destinations: Destination[],
  config: OllamaConfig
): Promise<Suggestion> {
  const rule = matchPrefix(chunk.text, destinations);
  if (rule) return { destinationId: rule.destinationId, p: 1, via: "rule", text: rule.text };

  const base = localOllamaUrl(config.url);
  if (!base) throw new Error("Ollama URL must be a local address so notes stay on this machine");

  const { system, user } = buildPrompt(chunk.text, destinations);
  let reply: unknown;
  try {
    reply = await config.post(`${base}/api/chat`, {
      model: config.model,
      stream: false,
      think: false,
      logprobs: true,
      top_logprobs: 10,
      options: { temperature: 0, num_predict: 1 },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Ollama is not reachable (${message})`);
  }

  const picked = readLetterReply(reply, destinations);
  if (!picked) throw new Error("Ollama returned no usable answer");
  return { destinationId: picked.destinationId, p: picked.p, via: "model", text: chunk.text };
}
