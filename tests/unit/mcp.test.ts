import { describe, expect, it } from "bun:test";
import { McpServer } from "../../src/entrypoints/mcp.server.js";
import { SessionOrchestrator } from "../../src/core/services/orchestrator.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";
import { DeepSeekDriver } from "../../src/adapters/platforms/deepseek.driver.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";

function createTestServer() {
  const browser = new FakeBrowserPort();
  browser.evalResponseMap.set("resolveSelectors", {
    ok: true, layoutVariant: "v1", composerSelector: "textarea", sendButtonSelector: "button",
    stopIndicatorSelector: null, turnContainerSelector: ".turn",
  });
  browser.evalResponseMap.set("awaitCompletion", {
    mdCount: 1, hasNewTurn: true, isGenerating: false, turnIndex: 0, text: "MCP Answer", codeBlocks: [],
  });
  const orchestrator = new SessionOrchestrator({
    browser,
    drivers: [new DeepSeekDriver()],
    lockService: new LockService(),
    policyGate: new PolicyService(),
  });
  return new McpServer({ orchestrator });
}

describe("McpServer v2 Lean 3-Tool JSON-RPC 2.0", () => {
  it("handles initialize handshake cleanly", async () => {
    const server = createTestServer();
    const res = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(res?.id).toBe(1);
    expect(res?.result?.serverInfo?.name).toBe("convolink");
    expect(res?.result?.capabilities?.tools).toBeDefined();
  });

  it("exposes exactly 3 lean tools on tools/list", async () => {
    const server = createTestServer();
    const res = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = res?.result?.tools ?? [];
    expect(tools.length).toBe(3);
    expect(tools.map((t) => t.name)).toEqual(["convo_ask", "convo_compare", "convo_context"]);
  });

  it("handles convo_ask directly without pre-flight doctor()", async () => {
    const server = createTestServer();
    const res = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "convo_ask", arguments: { prompt: "Hello v2", platform: "deepseek" } },
    });
    expect(res?.result?.isError).toBe(false);
    expect(res?.result?.content?.[0]?.text).toContain("MCP Answer");
  });

  it("handles convo_context tabs & context actions", async () => {
    const server = createTestServer();
    const tabsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "convo_context", arguments: { action: "tabs" } },
    });
    expect(tabsRes?.result?.isError).toBe(false);
    expect(tabsRes?.result?.content?.[0]?.text).toContain("DeepSeek");
  });

  it("returns unknown-tool error for removed v1 tools", async () => {
    const server = createTestServer();
    const res = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "convo_onboard", arguments: {} },
    });
    expect(res?.result?.isError).toBe(true);
    expect((res?.result?.structuredContent as any)?.error?.code).toBe("unknown-tool");
  });
});
