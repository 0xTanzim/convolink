import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkTs(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("AGENTS.md §2.1 & §2.2 Codebase Hygiene Contracts", () => {
  it("keeps every file in src/core/ at or below 200 lines", () => {
    const coreDir = resolve(import.meta.dir, "../../src/core");
    const violations = walkTs(coreDir)
      .map((f) => ({ file: f, lines: readFileSync(f, "utf8").split("\n").length }))
      .filter((x) => x.lines > 200);
    expect(violations).toEqual([]);
  });

  it("forbids explicit any in src/core/ and src/entrypoints/", () => {
    const root = resolve(import.meta.dir, "../../src");
    const files = [...walkTs(join(root, "core")), ...walkTs(join(root, "entrypoints"))];
    const hits: string[] = [];
    for (const f of files) {
      const content = readFileSync(f, "utf8");
      if (/:\s*any\b|\bas\s+any\b/.test(content)) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});
