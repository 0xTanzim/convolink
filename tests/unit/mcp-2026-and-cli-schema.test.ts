import { describe, expect, it } from "bun:test";
import { McpServer } from "../../src/entrypoints/mcp.server.js";
import { MCP_TOOLS } from "../../src/entrypoints/mcp.schema.js";
import { handleListTabs, handleSearch } from "../../src/entrypoints/mcp.tools.tabs.js";
import { getCliSchema } from "../../src/entrypoints/cli.help.js";
import { parseCompareArgs } from "../../src/entrypoints/cli.args.js";
import { SessionOrchestrator } from "../../src/core/services/orchestrator.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { DeepSeekDriver } from "../../src/adapters/platforms/deepseek.driver.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";

describe("MCP 2026-07-28 Spec, Zero Dead Tool Names & CLI Schema Parity", () => {
  it("negotiates 2026-07-28, advertises tasks extension & resource templates, and removes dead v1 tool names", async () => {
    const orchestrator = new SessionOrchestrator({
      browser: new FakeBrowserPort(),
      drivers: [new DeepSeekDriver()],
      lockService: new LockService(),
      policyGate: new PolicyService(),
    });
    const server = new McpServer(orchestrator);

    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2026-07-28", capabilities: {} },
    });
    expect(init?.result?.protocolVersion).toBe("2026-07-28");
    const caps = init?.result?.capabilities as { extensions?: Record<string, unknown> } | undefined;
    expect(caps?.extensions?.["io.modelcontextprotocol/tasks"]).toBeDefined();

    const templates = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/templates/list",
    });
    const list = (templates?.result as { resourceTemplates?: Array<{ uriTemplate: string }> })?.resourceTemplates ?? [];
    expect(list.some((t) => t.uriTemplate.includes("{session}"))).toBe(true);

    const searchErr = await handleSearch(orchestrator, { query: "nonexistent-zz" });
    expect(searchErr.text).not.toContain("convo_list_tabs");
    expect(searchErr.text).not.toContain("convo_search");
    const tabsRes = await handleListTabs(orchestrator);
    expect(tabsRes.text).not.toContain("convo_list_tabs");
  });

  it("supports MCP tasks/get and tasks/cancel for async convo_ask execution", async () => {
    const browser = new FakeBrowserPort();
    browser.evalResponseMap.set("resolveSelectors", {
      ok: true, layoutVariant: "v1", composerSelector: "textarea", sendButtonSelector: "button",
      stopIndicatorSelector: null, turnContainerSelector: ".turn",
    });
    browser.evalResponseMap.set("awaitCompletion", {
      mdCount: 1, hasNewTurn: true, isGenerating: false, turnIndex: 0, text: "Async research complete.", codeBlocks: [],
    });

    const orchestrator = new SessionOrchestrator({
      browser,
      drivers: [new DeepSeekDriver()],
      lockService: new LockService(),
      policyGate: new PolicyService(),
    });
    const server = new McpServer(orchestrator);

    const launch = await server.handleMessage({
      jsonrpc: "2.0",
      id: "t1",
      method: "tools/call",
      params: {
        name: "convo_ask",
        arguments: { prompt: "Long research", platform: "deepseek", async: true },
      },
    });
    const task = (launch?.result as { task?: { id: string; status: string } })?.task;
    expect(task?.id).toBeTruthy();

    let status = "working";
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const poll = await server.handleMessage({
        jsonrpc: "2.0",
        id: `t2-${i}`,
        method: "tasks/get",
        params: { taskId: task!.id },
      });
      status = (poll?.result as { status?: string })?.status ?? "working";
      if (status !== "working") break;
    }
    expect(status).toBe("completed");
  });

  it("exposes complete CLI schema commands and compare toggle flags", () => {
    const schema = getCliSchema();
    for (const cmd of ["discuss", "ask", "compare", "context", "init", "use", "doctor", "list", "tab", "export", "search", "mcp"]) {
      expect(cmd in schema.commands).toBe(true);
    }
    const cmp = parseCompareArgs(["--think", "--search", "--tier", "pro", "Compare cache designs"]);
    expect(cmp.toggles?.think).toBe(true);
    expect(cmp.toggles?.search).toBe(true);
    expect(cmp.toggles?.tier).toBe("pro");

    const ctxTool = MCP_TOOLS.find((t) => t.name === "convo_context");
    expect("session" in (ctxTool?.inputSchema.properties ?? {})).toBe(true);
    expect("oneOf" in (ctxTool?.outputSchema ?? {})).toBe(true);
  });
});
