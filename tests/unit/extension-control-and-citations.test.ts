import { describe, expect, it } from "bun:test";
import { ChatGPTDriver } from "../../src/adapters/platforms/chatgpt.driver.js";
import { ClaudeDriver } from "../../src/adapters/platforms/claude.driver.js";
import { GeminiDriver } from "../../src/adapters/platforms/gemini.driver.js";
import { ComparisonEngineService } from "../../src/core/services/comparison-engine.service.js";
import { McpServer } from "../../src/entrypoints/mcp.server.js";
import { SessionOrchestrator } from "../../src/core/services/orchestrator.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { DeepSeekDriver } from "../../src/adapters/platforms/deepseek.driver.js";
import { translateExpression } from "../../src/adapters/browsers/extension-bridge.translator.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";
import type { ToggleOptions } from "../../src/core/ports/platform.port.js";

describe("Normal Desktop Browser Control, Toggle Translation & Arbiter Speed", () => {
  it("translates ChatGPT, Gemini, and Claude applyToggles expressions into extension commands without throwing extension-unsupported", async () => {
    const expressions: string[] = [];
    const capturingBrowser = Object.assign(new FakeBrowserPort(), {
      evaluate: async <T>(_h: unknown, expr: string) => {
        expressions.push(expr);
        return undefined as T;
      },
    });
    const h = await capturingBrowser.attach("t1");

    await new ChatGPTDriver().applyToggles(h, capturingBrowser, { search: true, tier: "thinking" });
    await new GeminiDriver().applyToggles(h, capturingBrowser, { deepResearch: true, tier: "pro" });
    await new ClaudeDriver().applyToggles(h, capturingBrowser, { think: true, search: true, tier: "pro" });

    expect(expressions.length).toBe(3);
    for (const expr of expressions) {
      const translated = translateExpression("t1", expr);
      expect(translated.type).toBe("APPLY_MODE_AND_TOGGLES");
    }
  });

  it("propagates toggles in ComparisonEngineService parallel runs and disables search on Stage 2 Arbiter", async () => {
    const calls: Array<{ platform: string; toggles?: ToggleOptions }> = [];
    const engine = new ComparisonEngineService(async (tab, prompt, _timeoutMs, toggles) => {
      calls.push({ platform: tab.platformId ?? "chatgpt", toggles });
      return {
        tab,
        turn: {
          turnIndex: 1,
          role: "assistant",
          markdownContent: prompt.includes("Technical Arbiter") ? "Arbitrated summary" : "Candidate text",
          codeBlocks: [],
          contentHash: "h1",
        },
        elapsedMs: 100,
        riskLabels: [],
        redactedSecretsCount: 0,
      };
    });

    await engine.executeComparisonWithArbitration({
      prompt: "Compare designs",
      tabs: [
        { targetId: "t1", title: "DeepSeek", url: "https://chat.deepseek.com/a/chat/s/1", platformId: "deepseek", threadId: "1" },
        { targetId: "t2", title: "Gemini", url: "https://gemini.google.com/app", platformId: "gemini", threadId: "default" },
      ],
      toggles: { search: true },
      arbitrate: true,
      arbiter: "deepseek",
    });

    expect(calls.length).toBe(3);
    expect(calls[0]?.toggles).toEqual({ search: true });
    expect(calls[1]?.toggles).toEqual({ search: true });
    expect(calls[2]?.toggles).toEqual({ search: false });
  });

  it("keeps MCP task status as 'completed' when tool returns isError: true per 2026-07-28 spec", async () => {
    const orchestrator = new SessionOrchestrator({
      browser: new FakeBrowserPort(),
      drivers: [new DeepSeekDriver()],
      lockService: new LockService(),
      policyGate: new PolicyService(),
    });
    const server = new McpServer(orchestrator);

    const launch = await server.handleMessage({
      jsonrpc: "2.0",
      id: "err-task-1",
      method: "tools/call",
      params: { name: "convo_ask", arguments: { prompt: "   ", async: true } },
    });
    const taskId = (launch?.result as { task?: { id: string } })?.task?.id;
    expect(taskId).toBeTruthy();

    let status = "working";
    let isError = false;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 15));
      const poll = await server.handleMessage({
        jsonrpc: "2.0",
        id: `poll-${i}`,
        method: "tasks/get",
        params: { taskId },
      });
      const res = poll?.result as { status?: string; result?: { isError?: boolean } } | undefined;
      if (res?.status && res.status !== "working") {
        status = res.status;
        isError = Boolean(res.result?.isError);
        break;
      }
    }
    expect(status).toBe("completed");
    expect(isError).toBe(true);
  });
});
