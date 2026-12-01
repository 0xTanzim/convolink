import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { toManifestVersion } from "../../scripts/build-extension.js";
import { getCliSchema } from "../../src/entrypoints/cli.help.js";
import { EXIT_CODES } from "../../src/core/errors/convo-error.js";

const ROOT = path.resolve(import.meta.dir, "../..");

describe("AX & Harness Engineering Doc Contracts", () => {
  it("keeps SKILL.md startup description concise for progressive-disclosure budgets", () => {
    const skill = fs.readFileSync(path.join(ROOT, "skills/convolink/SKILL.md"), "utf8");
    const descMatch = skill.match(/^description:\s*(.+)$/m);
    expect(descMatch?.[1]).toBeDefined();
    expect(descMatch![1]!.length).toBeLessThanOrEqual(450);
  });

  it("keeps llms.txt, llms-full.txt, website public llms, docs, and skill refs clean of v1 context noise", () => {
    const files = [
      "README.md",
      "llms.txt",
      "llms-full.txt",
      "website/public/llms.txt",
      "website/public/llms-full.txt",
      "skills/convolink/SKILL.md",
      "skills/convolink/references/cli.md",
      "skills/convolink/references/mcp.md",
      "skills/convolink/references/browsers.md",
      "docs/CLI_REFERENCE.md",
      "docs/MCP_REFERENCE.md",
      "docs/ARCHITECTURE.md",
      "docs/ADR.md",
      "docs/AI_HARNESSES.md",
      "docs/EXTENSION_CONTROL.md",
      "docs/PROJECT_BRIEF.md",
      "docs/MASTER_SPEC.md",
    ];
    const banned = ["convo_onboard", "convo_setup", "convo_profile", "agent-browser", "SQLite FTS5", "Version: 1.3.7", "--write-files"];
    for (const rel of files) {
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      for (const term of banned) {
        expect(text).not.toContain(term);
      }
    }

    const webDocsDir = path.join(ROOT, "website/src/content/docs");
    const walkMdx = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walkMdx(full) : full.endsWith(".mdx") ? [full] : [];
      });
    for (const mdxPath of walkMdx(webDocsDir)) {
      const text = fs.readFileSync(mdxPath, "utf8");
      for (const term of banned) {
        expect(text).not.toContain(term);
      }
    }

    const llmsFull = fs.readFileSync(path.join(ROOT, "llms-full.txt"), "utf8");
    const webLlmsFull = fs.readFileSync(path.join(ROOT, "website/public/llms-full.txt"), "utf8");
    const cliRef = fs.readFileSync(path.join(ROOT, "skills/convolink/references/cli.md"), "utf8");
    const mcpRef = fs.readFileSync(path.join(ROOT, "skills/convolink/references/mcp.md"), "utf8");

    expect(llmsFull).toContain("Version: 2.0");
    expect(llmsFull).toContain("2026-07-28");
    expect(webLlmsFull).toBe(llmsFull);
    expect(cliRef).toContain("--max-chars");
    expect(cliRef).toContain("--fields");
    expect(mcpRef).toContain("server/discover");
    expect(mcpRef).toContain("outputSchema");
    expect(mcpRef).toContain("convo://context/compact");
  });

  it("converts prerelease semver into valid MV3 numeric manifest versions", () => {
    expect(toManifestVersion("2.0.0-alpha.1")).toBe("2.0.0.1");
    expect(toManifestVersion("2.0.0-beta.2")).toBe("2.0.0.2");
    expect(toManifestVersion("2.0.0")).toBe("2.0.0");
  });

  it("keeps CLI schema exitCodes consistent with ConvoError EXIT_CODES", () => {
    const schema = getCliSchema();
    const declaredCodes = new Set(Object.values(EXIT_CODES));
    for (const codeStr of Object.keys(schema.exitCodes)) {
      if (Number(codeStr) === 0) continue;
      expect(declaredCodes.has(Number(codeStr))).toBe(true);
    }
  });
});
