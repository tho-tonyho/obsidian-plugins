import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dedent, hashText, splitLines, splitNote, titleOf } from "../src/sorter/chunker";
import {
  buildPrompt,
  localOllamaUrl,
  matchPrefix,
  readLetterReply,
  suggest,
} from "../src/sorter/classifier";
import { sensitiveWarnings } from "../src/sorter/sensitive";
import {
  hasFiled,
  mergeSorterSettings,
  recordCorrection,
  recordFiled,
} from "../src/sorter/state";
import {
  DEFAULT_SORTER_SETTINGS,
  INBOX_ID,
  MAX_EXAMPLES,
  MAX_LEDGER,
  withInbox,
  type Destination,
  type SorterSettings,
} from "../src/sorter/types";

function dest(id: string, overrides: Partial<Destination> = {}): Destination {
  return {
    id,
    name: id.toUpperCase(),
    description: `about ${id}`,
    target: { kind: "append", notePath: `${id}.md` },
    prefixes: [],
    examples: [],
    ...overrides,
  };
}

function settingsWith(destinations: Destination[]): SorterSettings {
  return { ...DEFAULT_SORTER_SETTINGS, destinations, filed: [] };
}

describe("hashText", () => {
  it("ignores case and whitespace runs but not content", () => {
    assert.equal(hashText("  Hello   World\n"), hashText("hello world"));
    assert.notEqual(hashText("hello world"), hashText("hello worlds"));
  });

  it("returns a stable base36 string", () => {
    assert.equal(hashText("hello world"), "w38l36pd04");
    assert.match(hashText("anything"), /^[0-9a-z]+$/);
  });
});

describe("dedent", () => {
  it("removes common indentation, trailing space, and outer blank lines", () => {
    assert.equal(dedent("\n\t\ta  \n\t\t\tb\n\n\t\tc\n\n"), "a\n\tb\n\nc");
  });

  it("compares indentation characters literally", () => {
    assert.equal(dedent("\ta\n  b"), "\ta\n  b");
  });

  it("normalizes CRLF", () => {
    assert.equal(dedent("  a\r\n  b\r\n"), "a\nb");
  });
});

describe("splitNote", () => {
  const sample = readFileSync("test/fixtures/sample.md", "utf8");
  const chunks = splitNote(sample);

  it("splits the sample into 12 chunks with these first lines", () => {
    assert.deepEqual(
      chunks.map((c) => c.text.split("\n")[0]),
      [
        "\\\\HYN1-PSS_STAGING-P-02\\Marketing_Staging\\SCANNING STATION",
        "we were the first to create a vdi environemnt",
        "you are on vacation",
        "qc'ed some filesfor hbo max early - so he gets it for free",
        "derek texts scott - 2am - wtf is this person doing ?",
        "free stuff - christmas stuff shipped in february",
        "smash a square peg into a round circle",
        "Convo with Brian",
        "T1 MSI 2024 cap",
        "lemon + matcha is a game changer",
        "ask ai about necklines",
        "Build a chart analysis or something,",
      ]
    );
  });

  it("keeps the first chunk's two lines together", () => {
    assert.equal(
      chunks[0].text,
      "\\\\HYN1-PSS_STAGING-P-02\\Marketing_Staging\\SCANNING STATION\nlocation of copied files"
    );
  });

  it("keeps nested bullets with their parent block", () => {
    const convo = chunks[7].text;
    assert.equal(convo.split("\n").length, 23);
    assert.ok(convo.endsWith("- the boys"));
    assert.ok(convo.includes("\n\t\t○ tom and he watches it together"));
    assert.ok(convo.includes("\n\t\t\t§ best buy - home theater room to listen to stuff"));
  });

  it("dedents indented blocks and ignores whitespace-only separator lines", () => {
    assert.equal(
      chunks[8].text,
      [
        "T1 MSI 2024 cap",
        "dedicated mat for my mouse + keyboard",
        "https://shop-t1-na.gg/products/2024-t1-msi-ball-cap",
        "https://shop-t1-na.gg/products/t1-logo-ball-cap-black",
      ].join("\n")
    );
  });

  it("hashes each chunk's text", () => {
    assert.equal(chunks[1].hash, hashText("we were the first to create a vdi environemnt"));
  });

  it("drops a leading frontmatter block", () => {
    const result = splitNote("---\ntitle: x\ntags: [a]\n---\n\nfirst\n\nsecond\n");
    assert.deepEqual(
      result.map((c) => c.text),
      ["first", "second"]
    );
  });

  it("keeps a horizontal rule that is not frontmatter", () => {
    assert.deepEqual(
      splitNote("intro\n\n---\n\nafter").map((c) => c.text),
      ["intro", "---", "after"]
    );
  });

  it("handles CRLF, blank runs and empty notes", () => {
    assert.deepEqual(
      splitNote("a\r\nb\r\n\r\n\r\n \t \r\nc").map((c) => c.text),
      ["a\nb", "c"]
    );
    assert.deepEqual(splitNote("\n \n"), []);
  });
});

describe("splitLines", () => {
  it("makes each non-empty line its own trimmed chunk", () => {
    const result = splitLines({ hash: "x", text: "a\n\t- b\n\n\t\tc  " });
    assert.deepEqual(
      result.map((c) => c.text),
      ["a", "- b", "c"]
    );
    assert.equal(result[1].hash, hashText("- b"));
  });

  it("returns a single-line chunk unchanged", () => {
    const chunk = { hash: "keep", text: "solo" };
    assert.equal(splitLines(chunk)[0], chunk);
    assert.equal(splitLines(chunk).length, 1);
  });
});

describe("titleOf", () => {
  it("strips list and heading markers", () => {
    assert.equal(titleOf("- buy milk"), "buy milk");
    assert.equal(titleOf("\n\n## Big plan"), "Big plan");
    assert.equal(titleOf("> - ○ nested thing"), "nested thing");
    assert.equal(titleOf("§ section"), "section");
    assert.equal(titleOf("1. first step"), "first step");
    assert.equal(titleOf("• dot"), "dot");
  });

  it("drops url schemes and illegal characters", () => {
    assert.equal(titleOf("https://shop.example.com/a"), "shop.example.coma");
    assert.equal(titleOf('a/b:c*d?e"f<g>h|i#j^k[l]m\\n'), "abcdefghijklmn");
  });

  it("keeps numbers that are not list markers", () => {
    assert.equal(titleOf("2024 plan"), "2024 plan");
  });

  it("cuts at a word boundary without trailing dots or spaces", () => {
    assert.equal(titleOf("alpha beta gamma delta", 12), "alpha beta");
    assert.equal(titleOf("alpha beta gamma", 10), "alpha beta");
    assert.equal(titleOf("abcdefghijklmnop", 5), "abcde");
    assert.equal(titleOf("end. . . . . x", 9), "end");
  });

  it("falls back to Untitled", () => {
    assert.equal(titleOf(""), "Untitled");
    assert.equal(titleOf("  \n - ## "), "Untitled");
    assert.equal(titleOf("???"), "Untitled");
  });
});

describe("localOllamaUrl", () => {
  it("accepts loopback hosts and normalizes the result", () => {
    assert.equal(localOllamaUrl("http://127.0.0.1:11434"), "http://127.0.0.1:11434");
    assert.equal(localOllamaUrl("http://localhost:11434/"), "http://localhost:11434");
    assert.equal(localOllamaUrl("https://LOCALHOST"), "https://localhost");
    assert.equal(localOllamaUrl("http://[::1]:11434//"), "http://[::1]:11434");
    assert.equal(localOllamaUrl(" http://localhost:11434 "), "http://localhost:11434");
  });

  it("rejects look-alike and remote hosts", () => {
    assert.equal(localOllamaUrl("http://localhost.evil.com"), null);
    assert.equal(localOllamaUrl("http://127.0.0.1.evil.com"), null);
    assert.equal(localOllamaUrl("http://evil.com/127.0.0.1"), null);
    assert.equal(localOllamaUrl("http://127.0.0.1@evil.com"), null);
    assert.equal(localOllamaUrl("http://192.168.1.20:11434"), null);
    assert.equal(localOllamaUrl("http://10.0.0.1"), null);
    assert.equal(localOllamaUrl("https://ollama.example.com"), null);
  });

  it("returns a URL whose host is the validated local host for backslash tricks", () => {
    const result = localOllamaUrl("http://127.0.0.1:11434\\@evil.com");
    assert.equal(result, "http://127.0.0.1:11434/@evil.com");
    assert.equal(new URL(result ?? "").hostname, "127.0.0.1");
  });

  it("rejects other protocols and garbage", () => {
    assert.equal(localOllamaUrl("ftp://localhost"), null);
    assert.equal(localOllamaUrl("file:///etc/passwd"), null);
    assert.equal(localOllamaUrl("javascript:alert(1)"), null);
    assert.equal(localOllamaUrl("localhost:11434"), null);
    assert.equal(localOllamaUrl("not a url"), null);
    assert.equal(localOllamaUrl(""), null);
  });
});

describe("matchPrefix", () => {
  const dests = [
    dest("todo", { prefixes: ["  ", " t: "] }),
    dest("wish", { prefixes: ["", "buy:"] }),
  ];

  it("matches case-insensitively and strips the prefix", () => {
    assert.deepEqual(matchPrefix("  T: call mom", dests), {
      destinationId: "todo",
      text: "call mom",
    });
    assert.deepEqual(matchPrefix("buy: a lamp", dests), { destinationId: "wish", text: "a lamp" });
  });

  it("does not match an empty remainder, an empty prefix, or no prefix", () => {
    assert.equal(matchPrefix("t:   ", dests), null);
    assert.equal(matchPrefix("something else", dests), null);
  });

  it("lets the first destination win", () => {
    const both = [dest("a", { prefixes: ["x"] }), dest("b", { prefixes: ["x"] })];
    assert.equal(matchPrefix("x one", both)?.destinationId, "a");
  });
});

describe("buildPrompt", () => {
  it("renders the exact menu, examples and snippet", () => {
    const prompt = buildPrompt("hello\nworld", [
      dest("a", { name: "Alpha", description: "first thing" }),
      dest("b", {
        name: "Beta",
        description: "second thing",
        examples: ["one\n  two", "x".repeat(150)],
      }),
    ]);
    assert.equal(
      prompt.system,
      "You file one snippet of a personal note into exactly one destination. Reply with the destination letter only."
    );
    assert.equal(
      prompt.user,
      [
        "Destinations:",
        "A. Alpha: first thing",
        "B. Beta: second thing",
        '   e.g. "one two"',
        `   e.g. "${"x".repeat(100)}"`,
        "",
        "Snippet to file:",
        "hello",
        "world",
        "",
        "Letter:",
      ].join("\n")
    );
  });

  it("truncates the snippet to 1500 characters", () => {
    const { user } = buildPrompt("y".repeat(2000), [dest("a")]);
    assert.ok(user.includes(`\n${"y".repeat(1500)}\n\nLetter:`));
  });
});

describe("readLetterReply", () => {
  const dests = [dest("a"), dest("b"), dest("c")];

  it("sums probabilities across token variants and ignores non-letters", () => {
    const reply = {
      message: { content: "B" },
      logprobs: [
        {
          top_logprobs: [
            { token: "B", logprob: Math.log(0.5) },
            { token: " B", logprob: Math.log(0.25) },
            { token: "A", logprob: Math.log(0.15) },
            { token: "The", logprob: Math.log(0.05) },
            { token: "Z", logprob: Math.log(0.03) },
            { token: "1", logprob: Math.log(0.02) },
          ],
        },
      ],
    };
    const result = readLetterReply(reply, dests);
    assert.equal(result?.destinationId, "b");
    assert.ok(Math.abs((result?.p ?? 0) - 0.75) < 1e-9);
  });

  it("lets lower-case tokens count and clamps p to 1", () => {
    const reply = {
      logprobs: [{ top_logprobs: [{ token: "c", logprob: 0 }, { token: "C", logprob: 0 }] }],
    };
    assert.deepEqual(readLetterReply(reply, dests), { destinationId: "c", p: 1 });
  });

  it("falls back to the first letter of the content with null p", () => {
    assert.deepEqual(readLetterReply({ message: { content: " b." } }, dests), {
      destinationId: "b",
      p: null,
    });
    assert.deepEqual(
      readLetterReply({ message: { content: "C" }, logprobs: [{ top_logprobs: [] }] }, dests),
      { destinationId: "c", p: null }
    );
  });

  it("returns null when nothing maps to a destination", () => {
    assert.equal(readLetterReply({ message: { content: "Z" } }, dests), null);
    assert.equal(readLetterReply({ message: { content: "" } }, dests), null);
    assert.equal(readLetterReply({}, dests), null);
    assert.equal(readLetterReply(null, dests), null);
    assert.equal(readLetterReply("A", dests), null);
  });
});

describe("suggest", () => {
  const dests = [dest("a", { prefixes: ["a:"] }), dest("b")];
  const chunk = { hash: "h", text: "some snippet" };

  it("posts a local, deterministic, one-token request and reads the letter", async () => {
    const calls: { url: string; body: any }[] = [];
    const result = await suggest(chunk, dests, {
      url: "http://localhost:11434/",
      model: "gemma4:12b",
      post: async (url, body) => {
        calls.push({ url, body });
        return { logprobs: [{ top_logprobs: [{ token: "B", logprob: Math.log(0.8) }] }] };
      },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://localhost:11434/api/chat");
    assert.equal(calls[0].body.model, "gemma4:12b");
    assert.equal(calls[0].body.think, false);
    assert.equal(calls[0].body.stream, false);
    assert.equal(calls[0].body.logprobs, true);
    assert.equal(calls[0].body.top_logprobs, 10);
    assert.deepEqual(calls[0].body.options, { temperature: 0, num_predict: 1 });
    assert.deepEqual(
      calls[0].body.messages,
      (() => {
        const { system, user } = buildPrompt("some snippet", dests);
        return [
          { role: "system", content: system },
          { role: "user", content: user },
        ];
      })()
    );
    assert.equal(result.destinationId, "b");
    assert.ok(Math.abs((result.p ?? 0) - 0.8) < 1e-9);
    assert.equal(result.via, "model");
    assert.equal(result.text, "some snippet");
  });

  it("answers from a prefix rule without calling the model", async () => {
    let called = false;
    const result = await suggest({ hash: "h", text: "a: remember this" }, dests, {
      url: "http://127.0.0.1:11434",
      model: "m",
      post: async () => {
        called = true;
        return {};
      },
    });
    assert.equal(called, false);
    assert.deepEqual(result, { destinationId: "a", p: 1, via: "rule", text: "remember this" });
  });

  it("refuses a non-local URL before posting anything", async () => {
    let called = false;
    await assert.rejects(
      suggest(chunk, dests, {
        url: "http://192.168.1.5:11434",
        model: "m",
        post: async () => {
          called = true;
          return {};
        },
      }),
      { message: "Ollama URL must be a local address so notes stay on this machine" }
    );
    assert.equal(called, false);
  });

  it("wraps post failures", async () => {
    await assert.rejects(
      suggest(chunk, dests, {
        url: "http://127.0.0.1:11434",
        model: "m",
        post: async () => {
          throw new Error("ECONNREFUSED");
        },
      }),
      { message: "Ollama is not reachable (ECONNREFUSED)" }
    );
  });

  it("throws when the reply has no usable letter", async () => {
    await assert.rejects(
      suggest(chunk, dests, {
        url: "http://127.0.0.1:11434",
        model: "m",
        post: async () => ({ message: { content: "no idea" } }),
      }),
      { message: "Ollama returned no usable answer" }
    );
  });
});

describe("sensitiveWarnings", () => {
  it("flags key-like tokens that mix case and digits", () => {
    assert.deepEqual(sensitiveWarnings("use sk1AbCdEfGhIjKlMnOpQrSt for it"), [
      "looks like a key or token",
    ]);
  });

  it("ignores URLs and plain long words", () => {
    assert.deepEqual(sensitiveWarnings("see https://example.com/aB3dEfGhIjKlMnOpQrStUv now"), []);
    assert.deepEqual(sensitiveWarnings("internationalizationandlocalization"), []);
  });

  it("flags credential words once", () => {
    assert.deepEqual(sensitiveWarnings("my Password and the API key, plus a secret"), [
      "mentions a credential",
    ]);
    assert.deepEqual(sensitiveWarnings("passwordless login"), []);
  });

  it("flags private keys", () => {
    assert.deepEqual(sensitiveWarnings("-----BEGIN RSA PRIVATE KEY-----\nMIIB"), [
      "contains a private key",
    ]);
  });

  it("combines labels in a fixed order and is empty for clean text", () => {
    assert.deepEqual(
      sensitiveWarnings("token sk1AbCdEfGhIjKlMnOpQrSt\n-----BEGIN PRIVATE KEY-----"),
      ["looks like a key or token", "mentions a credential", "contains a private key"]
    );
    assert.deepEqual(sensitiveWarnings("buy milk"), []);
  });
});

describe("filed ledger", () => {
  it("records without duplicates", () => {
    const settings = settingsWith([]);
    recordFiled(settings, "a");
    recordFiled(settings, "b");
    recordFiled(settings, "a");
    assert.deepEqual(settings.filed, ["a", "b"]);
    assert.equal(hasFiled(settings, "a"), true);
    assert.equal(hasFiled(settings, "c"), false);
  });

  it("drops the oldest entries past the cap", () => {
    const settings = settingsWith([]);
    settings.filed = Array.from({ length: MAX_LEDGER }, (_, i) => `h${i}`);
    recordFiled(settings, "new");
    assert.equal(settings.filed.length, MAX_LEDGER);
    assert.equal(settings.filed[0], "h1");
    assert.equal(settings.filed[MAX_LEDGER - 1], "new");
  });
});

describe("recordCorrection", () => {
  it("puts a one-line, truncated example first and drops duplicates", () => {
    const settings = settingsWith([dest("a", { examples: ["old", "dup"] })]);
    recordCorrection(settings, "a", "dup");
    recordCorrection(settings, "a", "line one\n  line   two");
    assert.deepEqual(settings.destinations[0].examples, ["line one line two", "dup", "old"]);

    recordCorrection(settings, "a", "z".repeat(300));
    assert.equal(settings.destinations[0].examples[0], "z".repeat(120));
  });

  it("caps the number of examples", () => {
    const settings = settingsWith([dest("a")]);
    for (let i = 0; i < MAX_EXAMPLES + 3; i++) recordCorrection(settings, "a", `ex${i}`);
    assert.equal(settings.destinations[0].examples.length, MAX_EXAMPLES);
    assert.equal(settings.destinations[0].examples[0], `ex${MAX_EXAMPLES + 2}`);
  });

  it("ignores unknown destinations and the inbox", () => {
    const settings = settingsWith([dest("a")]);
    recordCorrection(settings, "nope", "text");
    recordCorrection(settings, INBOX_ID, "text");
    assert.deepEqual(settings.destinations[0].examples, []);
    assert.equal(withInbox(settings).at(-1)?.id, INBOX_ID);
  });
});

describe("mergeSorterSettings", () => {
  it("returns fresh defaults for garbage input without sharing arrays", () => {
    for (const garbage of [null, undefined, 42, "x", [], true]) {
      const merged = mergeSorterSettings(garbage);
      assert.deepEqual(merged, DEFAULT_SORTER_SETTINGS);
      assert.notEqual(merged.destinations, DEFAULT_SORTER_SETTINGS.destinations);
      assert.notEqual(merged.filed, DEFAULT_SORTER_SETTINGS.filed);
    }
    const merged = mergeSorterSettings({});
    merged.filed.push("x");
    assert.deepEqual(DEFAULT_SORTER_SETTINGS.filed, []);
  });

  it("accepts only correctly typed fields", () => {
    const merged = mergeSorterSettings({
      ollamaUrl: 5,
      model: "qwen",
      inboxPath: null,
      archiveFolder: "Done",
      archiveAfterSort: "yes",
      filed: ["a", 1, "b", null],
    });
    assert.deepEqual(merged, {
      ...DEFAULT_SORTER_SETTINGS,
      model: "qwen",
      archiveFolder: "Done",
      filed: ["a", "b"],
    });
    assert.equal(mergeSorterSettings({ archiveAfterSort: true }).archiveAfterSort, true);
  });

  it("keeps valid destinations and cleans their fields", () => {
    const merged = mergeSorterSettings({
      destinations: [
        { id: "a", name: "A", target: { kind: "append", notePath: "a.md" } },
        {
          id: "b",
          name: "B",
          description: "desc",
          prefixes: ["p", 3],
          examples: "nope",
          target: { kind: "board", boardPath: "board.md", columnId: "todo", extra: 1 },
        },
        { id: "c", name: "C", target: { kind: "folder", folderPath: "Notes" } },
      ],
    });
    assert.deepEqual(merged.destinations, [
      {
        id: "a",
        name: "A",
        description: "",
        target: { kind: "append", notePath: "a.md" },
        prefixes: [],
        examples: [],
      },
      {
        id: "b",
        name: "B",
        description: "desc",
        target: { kind: "board", boardPath: "board.md", columnId: "todo" },
        prefixes: ["p"],
        examples: [],
      },
      {
        id: "c",
        name: "C",
        description: "",
        target: { kind: "folder", folderPath: "Notes" },
        prefixes: [],
        examples: [],
      },
    ]);
  });

  it("drops malformed, inbox, and repeated destinations", () => {
    const good = { id: "a", name: "A", target: { kind: "append", notePath: "a.md" } };
    const merged = mergeSorterSettings({
      destinations: [
        good,
        { ...good, name: "A again" },
        { ...good, id: INBOX_ID },
        { ...good, id: 7 },
        { ...good, id: "x", name: 1 },
        { ...good, id: "y", target: { kind: "append" } },
        { ...good, id: "z", target: { kind: "board", boardPath: "b.md" } },
        { ...good, id: "w", target: { kind: "weird", notePath: "w.md" } },
        { ...good, id: "v", target: null },
        "string",
        null,
      ],
    });
    assert.deepEqual(
      merged.destinations.map((d) => [d.id, d.name]),
      [["a", "A"]]
    );
    assert.deepEqual(mergeSorterSettings({ destinations: "nope" }).destinations, []);
  });
});
