import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MCP_TOOLS, executeMcpTool } from "../../src/entrypoints/mcp.tools.js";
import { handleContext } from "../../src/entrypoints/cli.v2.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";

describe("Phase 5: Lean 3-Tool MCP & v2 CLI Commands", () => {
  let tmpDir: string;
  let userDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-p5-"));
    userDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-p5-u-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(userDir, { recursive: true, force: true });
  });

  it("exposes exactly 3 lean MCP tools (convo_ask, convo_compare, convo_context)", () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toEqual(["convo_ask", "convo_compare", "convo_context"]);
    for (const tool of MCP_TOOLS) {
      expect(typeof tool.title).toBe("string");
      expect(tool.annotations).toBeDefined();
    }
  });

  it("convo_context handles context & tabs actions cleanly", async () => {
    const store = new SessionPointerAdapter({ userConfigDir: userDir });
    const svc = new DiscussionSessionService(store, new ContextCompilerService(), new WorkspaceFileSinkAdapter());
    await svc.recordExchange({
      workDir: tmpDir,
      platform: "deepseek",
      threadId: "t-mcp-1",
      threadUrl: "https://chat.deepseek.com/a/chat/s/t-mcp-1",
      title: "MCP Test",
      prompt: "Ping",
      answer: "Decision: Keep MCP lean.",
      codeBlocks: [],
      turnHash: "h1",
    });

    const fakeOrch = {
      listTabs: async () => [{ targetId: "1", title: "DeepSeek", url: "https://chat.deepseek.com", platformId: "deepseek", threadId: "t-mcp-1" }],
      searchLedger: async () => [],
      exportThread: async () => "# Exported",
    } as any;

    const ctxRes = await executeMcpTool(fakeOrch, "convo_context", { action: "context", compact: true, workspaceRoot: tmpDir });
    expect(ctxRes.isError).not.toBe(true);
    expect(ctxRes.text).toContain("t-mcp-1");

    const tabsRes = await executeMcpTool(fakeOrch, "convo_context", { action: "tabs", workspaceRoot: tmpDir });
    expect(tabsRes.isError).not.toBe(true);
    expect(tabsRes.text).toContain("DeepSeek");
  });

  it("handleContext outputs compact brief for harness hooks", async () => {
    const exit = await handleContext(["--compact"], tmpDir);
    expect(exit).toBe(0);
  });
});
