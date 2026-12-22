import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { BOARD_FILE_EXTENSION, parseBoardConfig } from "../src/types";
import {
  planBoardConversion,
  sanitizeName,
  writeBoardConversion,
} from "./kanban-converter";
import {
  discoverNotionBoards,
  loadNotionBoard,
  writeAttachments,
} from "./notion-converter";

const DEFAULT_INPUT_DIR = "notion notes";

const USAGE =
  "Usage: npm run convert-notion -- [input-dir] [--out <dir>] [--vault-folder <path>] [--group-by <col>] [--status-property <key>] [--dry-run] [--overwrite]";

interface CliArgs {
  inputPath: string;
  outDir?: string;
  vaultFolder: string;
  groupBy?: string;
  statusProperty: string;
  dryRun: boolean;
  overwrite: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  let inputPath = "";
  let outDir: string | undefined;
  let vaultFolder = "";
  let groupBy: string | undefined;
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
    if (
      arg === "--out" ||
      arg === "--vault-folder" ||
      arg === "--group-by" ||
      arg === "--status-property"
    ) {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new Error(`Missing value for ${arg}`);
      }
      i++;
      if (arg === "--out") outDir = value;
      else if (arg === "--vault-folder") vaultFolder = value;
      else if (arg === "--group-by") groupBy = value;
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
    inputPath: inputPath || DEFAULT_INPUT_DIR,
    outDir,
    vaultFolder,
    groupBy,
    statusProperty,
    dryRun,
    overwrite,
    help,
  };
}

export function runConvertNotion(argv: string[]): number {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}\n${USAGE}`);
    return 1;
  }

  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  const resolvedInput = path.resolve(args.inputPath);
  if (!existsSync(resolvedInput)) {
    console.error(`Error: input path not found: "${args.inputPath}"\n${USAGE}`);
    return 1;
  }

  const outDir = args.outDir
    ? path.resolve(args.outDir)
    : path.join(resolvedInput, "export");

  const sources = discoverNotionBoards(resolvedInput);
  if (sources.length === 0) {
    console.log(`No Notion boards found in "${resolvedInput}"`);
    return 0;
  }

  const prefix = args.dryRun ? "[dry-run] " : "";

  for (const source of sources) {
    const { board, attachments } = loadNotionBoard(source, {
      groupBy: args.groupBy,
    });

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

    const attachmentResult = writeAttachments(attachments, outDir, {
      dryRun: args.dryRun,
      overwrite: args.overwrite,
    });

    console.log(
      `${prefix}Board "${plan.boardName}": ${plan.boardConfig.columns.length} columns, ${plan.cards.length} cards, ${attachments.length} attachments`
    );
    console.log(
      `${prefix}  cards - created: ${result.created.length}, unchanged: ${result.unchanged.length}, overwritten: ${result.overwritten.length}, skipped: ${result.skipped.length}`
    );
    if (attachments.length > 0) {
      console.log(
        `${prefix}  attachments - created: ${attachmentResult.created.length}, unchanged: ${attachmentResult.unchanged.length}, overwritten: ${attachmentResult.overwritten.length}, skipped: ${attachmentResult.skipped.length}`
      );
    }
    console.log(`${prefix}  output: ${result.boardPath}`);

    if (result.skipped.length > 0) {
      console.log(
        `${prefix}  Skipped cards (modified locally; pass --overwrite to replace):`
      );
      for (const relPath of result.skipped) {
        console.log(`    - ${relPath}`);
      }
    }
    if (attachmentResult.skipped.length > 0) {
      console.log(
        `${prefix}  Skipped attachments (modified locally; pass --overwrite to replace):`
      );
      for (const relPath of attachmentResult.skipped) {
        console.log(`    - ${relPath}`);
      }
    }
  }

  return 0;
}

const isCliEntry =
  typeof process.argv[1] === "string" &&
  path.basename(process.argv[1]).startsWith("convert-notion");

if (isCliEntry) {
  const exitCode = runConvertNotion(process.argv.slice(2));
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}
