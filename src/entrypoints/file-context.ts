import fs from "node:fs";
import path from "node:path";
import { ConvoError } from "../core/errors/convo-error.js";

const MAX_FILE_BYTES = 24 * 1024;

function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 4096);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Loads read-only workspace files (supporting optional `path:start-end` line slices)
 * formatted with `// filepath:` headers for outbound inspection by the Web Brain.
 */
export function loadAttachedFilesContext(fileSpecs: readonly string[], workDir = process.cwd()): string[] {
  const blocks: string[] = [];
  for (const spec of fileSpecs.map((s) => s.trim()).filter(Boolean)) {
    const rangeMatch = spec.match(/^(.+?):(\d+)-(\d+)$/);
    const rel = rangeMatch ? rangeMatch[1]! : spec;
    const startLine = rangeMatch ? Math.max(1, Number(rangeMatch[2])) : undefined;
    const endLine = rangeMatch ? Math.max(startLine ?? 1, Number(rangeMatch[3])) : undefined;

    const abs = path.resolve(workDir, rel);
    if (!fs.existsSync(abs)) {
      throw new ConvoError("invalid-argument", `File not found: ${rel}`, "Pass valid workspace file paths to `--files`.");
    }
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      throw new ConvoError("invalid-argument", `Path is a directory, expected file: ${rel}`, "Specify concrete file paths.");
    }
    const buf = fs.readFileSync(abs);
    if (isBinaryBuffer(buf)) {
      throw new ConvoError("invalid-argument", `Binary file unsupported in --files: ${rel}`, "Attach only text/code files.");
    }

    let text = buf.toString("utf8");
    let headerLabel = rel;
    if (startLine !== undefined && endLine !== undefined) {
      const lines = text.split("\n");
      text = lines.slice(startLine - 1, endLine).join("\n");
      headerLabel = `${rel}:${startLine}-${endLine}`;
    }
    const sliced = text.length > MAX_FILE_BYTES ? `${text.slice(0, MAX_FILE_BYTES)}\n// [truncated at 24KB]` : text;
    blocks.push(`\`\`\`\n// filepath: ${headerLabel}\n${sliced}\n\`\`\``);
  }
  return blocks;
}
