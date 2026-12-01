import { describe, expect, it } from "bun:test";
import { executeMcpTool } from "../../src/entrypoints/mcp.tools.js";
import { runMcpServer } from "../../src/entrypoints/mcp.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";
import { ChatGPTDriver } from "../../src/adapters/platforms/chatgpt.driver.js";
import { ClaudeDriver } from "../../src/adapters/platforms/claude.driver.js";
import { SessionOrchestrator } from "../../src/core/services/orchestrator.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";

describe("v2 Protocol Resilience & Context Economy", () => {
  const browser = new FakeBrowserPort();
  const orchestrator = new SessionOrchestrator({
    browser,
    drivers: [new ChatGPTDriver(), new ClaudeDriver()],
    lockService: new LockService(),
    policyGate: new PolicyService(),
  });

  it("convo_ask rejects empty/whitespace prompts upfront with invalid-argument", async () => {
    const resEmpty = await executeMcpTool(orchestrator, "convo_ask", { prompt: "" });
    expect(resEmpty.isError).toBe(true);
    expect((resEmpty.structured?.error as any).code).toBe("invalid-argument");

    const resWs = await executeMcpTool(orchestrator, "convo_ask", { prompt: "   \n\t  " });
    expect(resWs.isError).toBe(true);
    expect((resWs.structured?.error as any).code).toBe("invalid-argument");
  });

  it("convo_compare rejects empty prompts upfront with invalid-argument", async () => {
    const res = await executeMcpTool(orchestrator, "convo_compare", { prompt: "   " });
    expect(res.isError).toBe(true);
    expect((res.structured?.error as any).code).toBe("invalid-argument");
  });

  it("returns unknown-tool for invalid tool names", async () => {
    const resUnknown = await executeMcpTool(orchestrator, "invalid_tool_name", {});
    expect(resUnknown.isError).toBe(true);
    expect((resUnknown.structured?.error as any).code).toBe("unknown-tool");
  });

  it("runMcpServer handles malformed JSON with -32700 parse error", async () => {
    const { Readable, Writable } = await import("node:stream");
    const input = Readable.from(["{not-valid-json\n"]);
    let outputText = "";
    const output = new Writable({
      write(chunk, _enc, cb) {
        outputText += chunk.toString();
        cb();
      },
    });
    await runMcpServer(input, output, undefined, { exitOnTimeout: false });
    const parsed = JSON.parse(outputText.trim());
    expect(parsed.error?.code).toBe(-32700);
  });
});
