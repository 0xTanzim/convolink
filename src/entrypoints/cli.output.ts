import * as fs from "node:fs";
import * as path from "node:path";
import { ConvoError, toConvoError } from "../core/errors/convo-error.js";
import { isRichTty } from "./ui/theme.js";
import { renderErrorCard } from "./ui/primitives.js";

export type OutputMode = "agent" | "human";

export function hasJsonFlag(args: readonly string[]): boolean {
  return args.includes("--json") || args.includes("-j");
}

export function resolveOutputMode(args: readonly string[], isTTY = Boolean(process.stdout.isTTY)): OutputMode {
  const inline = args.find((a) => a.startsWith("--format="))?.slice("--format=".length);
  const idx = args.indexOf("--format");
  const explicit = inline ?? (idx !== -1 ? args[idx + 1] : undefined);
  if (explicit === "agent" || explicit === "human") return explicit;
  return isTTY ? "human" : "agent";
}

export function spillIfExceeds(
  markdown: string,
  maxChars: number | undefined,
  workDir = process.cwd(),
): { text: string; spilledPath?: string } {
  if (!maxChars || maxChars <= 0 || markdown.length <= maxChars) return { text: markdown };
  const dir = path.join(workDir, ".convo");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, "last-reply.md");
  fs.writeFileSync(filePath, markdown, "utf8");
  const head = markdown.slice(0, maxChars).trimEnd();
  return {
    text: `${head}\n\n[convolink: truncated at ${maxChars}/${markdown.length} chars; full reply saved to .convo/last-reply.md]`,
    spilledPath: filePath,
  };
}

export function filterFields(data: Record<string, unknown>, fieldsCsv?: string): Record<string, unknown> {
  if (!fieldsCsv?.trim()) return data;
  const wanted = new Set(fieldsCsv.split(",").map((s) => s.trim()).filter(Boolean));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (wanted.has(k)) out[k] = v;
  }
  return out;
}

export interface Envelope<T> {
  readonly ok: boolean;
  readonly command: string;
  readonly data: T | null;
  readonly error: ReturnType<ConvoError["toJSON"]> | null;
}

export function successEnvelope<T>(command: string, data: T): Envelope<T> {
  return { ok: true, command, data, error: null };
}

export function failureEnvelope(command: string, error: unknown): Envelope<never> {
  return { ok: false, command, data: null, error: toConvoError(error).toJSON() };
}

/**
 * Human form: one line of what failed, one line of what to run. Stack traces are
 * diagnostic noise for a caller, so they stay behind an env switch.
 */
export function printError(error: unknown, command = process.argv.slice(2).find((arg) => !arg.startsWith("-")) ?? "convo"): number {
  const convo = toConvoError(error);
  // `--json` is a caller contract: a machine consumer must never have to parse
  // the human form to learn the failure code.
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(failureEnvelope(command, convo), null, 2));
    return convo.exitCode;
  }
  if (isRichTty(process.argv.slice(2), Boolean(process.stderr.isTTY))) {
    console.error(renderErrorCard(convo.message, convo.remediation, true));
  } else {
    console.error(`❌ ${convo.message}`);
    console.error(`   → ${convo.remediation}`);
  }
  if (process.env.CONVOLINK_DEBUG === "1" && convo.cause instanceof Error && convo.cause.stack) {
    console.error(convo.cause.stack);
  }
  return convo.exitCode;
}

export function printJson(document: unknown): void {
  console.log(JSON.stringify(document, null, 2));
}
