import { describe, expect, it } from "bun:test";
import { ResponseParserService } from "../../src/core/services/response-parser.service.js";
import { MCP_TOOLS } from "../../src/entrypoints/mcp.schema.js";
import { parseAskArgs } from "../../src/entrypoints/cli.args.js";
import { getCliSchema } from "../../src/entrypoints/cli.help.js";

describe("ResponseParserService (read-only advisory parsing)", () => {
  const parser = new ResponseParserService();

  it("extracts targetFile hints from // filepath: and diff headers without inventing fallback filenames", () => {
    const markdown = [
      "Fix the lock check:",
      "```ts",
      "// filepath: src/core/services/lock.service.ts",
      "export function checkLock() { return true; }",
      "```",
      "",
      "General helper example:",
      "```ts",
      "console.log('example');",
      "```",
      "",
      "```mermaid",
      "flowchart TD",
      "  A --> B",
      "```",
    ].join("\n");

    const parsed = parser.parse(markdown);
    expect(parsed.snippets).toHaveLength(3);
    expect(parsed.snippets[0]).toMatchObject({
      targetFile: "src/core/services/lock.service.ts",
      language: "ts",
      kind: "snippet",
    });
    expect(parsed.snippets[0]?.code).not.toContain("// filepath:");
    expect(parsed.snippets[1]?.targetFile).toBeUndefined();
    expect(parsed.snippets[2]).toMatchObject({
      language: "mermaid",
      kind: "mermaid",
    });
    expect(parsed.mermaidBlocks).toHaveLength(1);
    expect(parsed.mermaidBlocks[0]).toContain("flowchart TD");
  });

  it("handles CRLF line endings cleanly", () => {
    const crlf = "```ts\r\n// filepath: src/crlf.ts\r\nexport const ok = true;\r\n```";
    const parsed = parser.parse(crlf);
    expect(parsed.snippets).toHaveLength(1);
    expect(parsed.snippets[0]).toMatchObject({
      targetFile: "src/crlf.ts",
      language: "ts",
      code: "export const ok = true;",
    });
  });

  it("sanitizes path traversal in advisory targetFile and detects diff patches", () => {
    const markdown = [
      "```diff",
      "--- a/../../etc/passwd",
      "+++ b/src/safe.ts",
      "@@ -1,1 +1,1 @@",
      "-old()",
      "+new()",
      "```",
    ].join("\n");

    const parsed = parser.parse(markdown);
    expect(parsed.snippets).toHaveLength(1);
    expect(parsed.snippets[0]).toMatchObject({
      targetFile: "src/safe.ts",
      language: "diff",
      kind: "patch",
    });
  });

  it("exposes zero writeFiles/writtenFiles flags across MCP and CLI schemas", () => {
    const askTool = MCP_TOOLS.find((t) => t.name === "convo_ask");
    expect(askTool).toBeDefined();
    expect("writeFiles" in (askTool?.inputSchema.properties ?? {})).toBe(false);
    expect("outDir" in (askTool?.inputSchema.properties ?? {})).toBe(false);

    const parsedArgs = parseAskArgs(["--write-files", "--files", "src/a.ts:1-20", "check"]);
    expect("writeFiles" in parsedArgs).toBe(false);
    expect(parsedArgs.files).toEqual(["src/a.ts:1-20"]);

    const schema = getCliSchema();
    expect(schema.commands.ask.flags).not.toContain("-w|--write-files");
  });
});
