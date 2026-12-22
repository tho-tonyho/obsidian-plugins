import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { BOARD_FILE_EXTENSION, parseBoardConfig } from "../src/types";
import {
  parseLegacyKanban,
  planBoardConversion,
  sanitizeName,
  writeBoardConversion,
} from "./kanban-converter";

const USAGE =
  "Usage: npm run convert-kanban -- <input.md> [--out <dir>] [--vault-folder <path>] [--status-property <key>] [--dry-run] [--overwrite]";

interface CliArgs {
  inputPath: string;
  outDir?: string;
  vaultFolder: string;
  statusProperty: string;
  dryRun: boolean;
  overwrite: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  let inputPath = "";
  let outDir: string | undefined;
  let vaultFolder = "";
  let statusProperty = "status";
  let dryRun = false;
  let overwrite = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--overwrite") {
      overwrite = true;
      continue;
    }
    if (arg === "--out" || arg === "--vault-folder" || arg === "--status-property") {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new Error(`Missing value for ${arg}`);
      }
      i++;
      if (arg === "--out") outDir = value;
      else if (arg === "--vault-folder") vaultFolder = value;
      else statusProperty = value;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (!inputPath) {
      inputPath = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  return {
    inputPath,
    outDir,
    vaultFolder,
    statusProperty,
    dryRun,
    overwrite,
    help,
  };
}

function main(): void {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}\n${USAGE}`);
    process.exit(1);
  }

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (!args.inputPath) {
    console.error(`Error: missing <input.md>\n${USAGE}`);
    process.exit(1);
  }

  const resolvedInput = path.resolve(args.inputPath);
  let markdown: string;
  try {
    markdown = readFileSync(resolvedInput, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error reading "${args.inputPath}": ${message}\n${USAGE}`);
    process.exit(1);
  }

  const outDir = args.outDir
    ? path.resolve(args.outDir)
    : path.dirname(resolvedInput);
  const fallbackName = path.basename(resolvedInput, path.extname(resolvedInput));
  const board = parseLegacyKanban(markdown, fallbackName);

  const boardFileName = `${sanitizeName(board.name, "Board")}.${BOARD_FILE_EXTENSION}`;
  const existingBoardPath = path.join(outDir, boardFileName);
  const existingBoard = existsSync(existingBoardPath)
    ? parseBoardConfig(readFileSync(existingBoardPath, "utf8"), [])
    : undefined;

  const plan = planBoardConversion(board, {
    vaultFolder: args.vaultFolder,
    statusProperty: args.statusProperty,
    existingBoard,
  });

  const result = writeBoardConversion(plan, outDir, {
    dryRun: args.dryRun,
    overwrite: args.overwrite,
  });

  const prefix = args.dryRun ? "[dry-run] " : "";
  console.log(
    `${prefix}Board "${plan.boardName}": ${plan.boardConfig.columns.length} columns, ${plan.cards.length} cards`
  );
  console.log(
    `${prefix}created: ${result.created.length}, unchanged: ${result.unchanged.length}, overwritten: ${result.overwritten.length}, skipped: ${result.skipped.length}`
  );
  console.log(`${prefix}output: ${result.boardPath}`);

  if (result.skipped.length > 0) {
    console.log(`${prefix}Skipped (modified locally; pass --overwrite to replace):`);
    for (const relPath of result.skipped) {
      console.log(`  - ${relPath}`);
    }
  }
}

main();
