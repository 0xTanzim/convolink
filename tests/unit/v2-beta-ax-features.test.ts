import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";
import { filterFields, resolveOutputMode, spillIfExceeds } from "../../src/entrypoints/cli.output.js";
import { McpServer } from "../../src/entrypoints/mcp.server.js";
import { MCP_TOOLS } from "../../src/entrypoints/mcp.schema.js";
import { CompositeBrowserAdapter } from "../../src/adapters/browsers/composite-browser.adapter.js";
import { TransportRegistryAdapter } from "../../src/adapters/browsers/transport-registry.adapter.js";
import type { BrowserPort } from "../../src/core/ports/browser.port.js";

describe("ConvoLink v2.0 Beta AX & Harness Features", () => {
  it("preserves prior settled decisions and invariants across multiple DiscussionSessionService turns", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "convo-cumul-"));
    try {
      const svc = new DiscussionSessionService(
        new SessionPointerAdapter({ userConfigDir: tmp }),
        new ContextCompilerService(),
        new WorkspaceFileSinkAdapter(),
      );

      await svc.recordExchange({
        workDir: tmp,
        platform: "deepseek",
        threadId: "th-1",
        threadUrl: "https://chat.deepseek.com/a/chat/s/th-1",
        title: "Arch",
        prompt: "Design storage",
        answer: "- Decision: Use append-only JSON pointers\n- Invariant: Zero browser imports in src/core/\n- Next: Wire CLI",
        codeBlocks: [],
        turnHash: "h1",
      });

      await svc.recordExchange({
        workDir: tmp,
        platform: "deepseek",
        threadId: "th-1",
        threadUrl: "https://chat.deepseek.com/a/chat/s/th-1",
        title: "Arch",
        prompt: "Fix CSS padding",
        answer: "- Decision: Use 8px grid\n- Next: Run tests",
        codeBlocks: [],
        turnHash: "h2",
      });

      const contextMd = fs.readFileSync(path.join(tmp, ".convo", "CONTEXT.md"), "utf8");
      expect(contextMd).toContain("Decision: Use append-only JSON pointers");
      expect(contextMd).toContain("Invariant: Zero browser imports in src/core/");
      expect(contextMd).toContain("Decision: Use 8px grid");
      expect(contextMd).toContain("Next: Run tests");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles non-TTY agent mode, --max-chars file spill, and --fields filtering", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "convo-spill-"));
    try {
      expect(resolveOutputMode([], false)).toBe("agent");
      expect(resolveOutputMode(["--format", "human"], false)).toBe("human");
      expect(resolveOutputMode(["--format=agent"], true)).toBe("agent");

      const longReply = "A".repeat(120);
      const spilled = spillIfExceeds(longReply, 40, tmp);
      expect(spilled.spilledPath).toBe(path.join(tmp, ".convo", "last-reply.md"));
      expect(fs.readFileSync(spilled.spilledPath!, "utf8")).toBe(longReply);
      expect(spilled.text).toContain("truncated at 40/120 chars");

      expect(filterFields({ a: 1, b: 2, c: 3 }, "a,c")).toEqual({ a: 1, c: 3 });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports MCP 2025-11-25 initialize, 2026-07-28 server/discover, outputSchema, and resources", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "convo-mcp-res-"));
    try {
      fs.mkdirSync(path.join(tmp, ".convo"), { recursive: true });
      fs.writeFileSync(path.join(tmp, ".convo", "CONTEXT.md"), "# ConvoLink Context Brief\n- Invariant: Test", "utf8");

      const server = new McpServer({ workDir: tmp, orchestrator: {} as never });

      const init = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } });
      expect(init?.result?.protocolVersion).toBe("2025-11-25");
      expect((init?.result as Record<string, unknown>)?.instructions).toBeDefined();

      const discover = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "server/discover" });
      expect((discover?.result as { supportedVersions?: string[] })?.supportedVersions).toContain("2026-07-28");

      const resList = await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "resources/list" });
      expect(((resList?.result as { resources?: unknown[] })?.resources ?? []).length).toBe(3);

      const resRead = await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "convo://context/full" } });
      expect((resRead?.result as { contents?: Array<{ text: string }> })?.contents?.[0]?.text).toContain("Invariant: Test");

      const missingRes = await server.handleMessage({ jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "convo://missing" } });
      expect(missingRes?.error?.code).toBe(-32602);

      for (const tool of MCP_TOOLS) {
        expect(tool.outputSchema).toBeDefined();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("routes tabs and createTab across per-platform transports in CompositeBrowserAdapter", async () => {
    const extStub = {
      id: "extension-bridge",
      listTabs: async () => [{ targetId: "1", url: "https://chat.deepseek.com/", title: "DS" }],
      createTab: async (url: string) => ({ targetId: "ext-9", url, title: "DS New" }),
      attach: async (id: string) => ({ sessionId: "s-ext", targetId: id, adapterId: "extension-bridge" }),
    } as unknown as BrowserPort;

    const bidiStub = {
      id: "firefox-bidi",
      listTabs: async () => [{ targetId: "ctx-1", url: "https://chatgpt.com/", title: "GPT" }],
      createTab: async (url: string) => ({ targetId: "ctx-9", url, title: "GPT New" }),
      attach: async (id: string) => ({ sessionId: "s-bidi", targetId: id, adapterId: "firefox-bidi" }),
    } as unknown as BrowserPort;

    const registry = new TransportRegistryAdapter();
    (registry as unknown as { adapters: Map<string, BrowserPort> }).adapters.set("extension-bridge", extStub);
    (registry as unknown as { adapters: Map<string, BrowserPort> }).adapters.set("firefox-bidi", bidiStub);

    const composite = new CompositeBrowserAdapter(
      registry,
      { transport: "extension-bridge" },
      { chatgpt: { browserId: "zen", transport: "firefox-bidi" } },
    );

    const tabs = await composite.listTabs();
    expect(tabs.map((t) => t.targetId)).toEqual(["extension-bridge::1", "firefox-bidi::ctx-1"]);

    const gptTab = await composite.createTab("https://chatgpt.com/");
    expect(gptTab.targetId).toBe("firefox-bidi::ctx-9");
  });

  it("redacts Anthropic, Google AI, HuggingFace, and Bearer tokens in PolicyService", () => {
    const policy = new PolicyService();
    const res = policy.sanitizeOutboundPrompt(
      "ant=sk-ant-abcdefghijklmnopqrstuvwxyz123 g=AIzaSyA123456789012345678901234567890123 hf=hf_abcdefghijklmnopqrstuvwxyz12345 Authorization: Bearer secretToken123",
    );
    expect(res.redactedCount).toBe(4);
    expect(res.cleanText).not.toContain("AIzaSy");
    expect(res.cleanText).not.toContain("hf_abc");
    expect(res.cleanText).not.toContain("secretToken123");
  });
});
