import { describe, expect, it } from "bun:test";
import { ConvoError, fromIpcFailure } from "../../src/core/errors/convo-error.js";
import {
  buildClientChoiceElicitation,
  buildPlatformChoiceElicitation,
} from "../../src/core/services/elicitation-contract.js";
import { createElicitationBridge } from "../../src/entrypoints/mcp.elicitation.js";
import { executeMcpTool } from "../../src/entrypoints/mcp.tools.js";
import type { SessionOrchestrator } from "../../src/core/services/orchestrator.js";

describe("Zero-Guess Elicitation Contract & MCP 2026 Bridge", () => {
  it("preserves structured elicitation spec across ConvoError and fromIpcFailure", () => {
    const spec = buildClientChoiceElicitation([
      { clientId: "prof-1", browserFamily: "chrome", profileLabel: "Work", readyPlatforms: ["deepseek"] },
      { clientId: "prof-2", browserFamily: "firefox", profileLabel: "Personal", readyPlatforms: ["claude"] },
    ]);
    const err = new ConvoError("selection-unavailable", "Multiple browsers connected.", "Choose one.", {
      elicitation: spec,
    });
    expect(err.toJSON().elicitation?.id).toBe("choose-browser-client");
    expect(err.toJSON().elicitation?.options).toHaveLength(2);

    const restored = fromIpcFailure(err.code, err.message, err.toJSON().elicitation);
    expect(restored.elicitation?.options?.[1]?.value).toBe("prof-2");
  });

  it("supports MCP 2026 form multi-select and gates url mode on client capability", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const bridge = createElicitationBridge({
      write: (msg) => sent.push(msg as Record<string, unknown>),
      timeoutMs: 5_000,
    });

    bridge.setCapabilities({ form: true, url: false });
    expect(bridge.port.supported).toBe(true);
    expect(bridge.port.supportsUrl).toBe(false);

    // URL mode rejected cleanly when client only advertised form capability
    const urlDenied = await bridge.port.request({
      mode: "url",
      message: "Sign in to Claude",
      url: "https://claude.ai/",
    });
    expect(urlDenied.action).toBe("decline");
    expect(sent).toHaveLength(0);

    // Form multi-select array request succeeds
    const reqPromise = bridge.port.request({
      mode: "form",
      message: "Select models to compare:",
      requestedSchema: {
        type: "object",
        properties: {
          platforms: {
            type: "array",
            title: "AI Platforms",
            minItems: 2,
            items: { type: "string", enum: ["chatgpt", "claude", "deepseek", "gemini"] },
          },
        },
        required: ["platforms"],
      },
    });
    expect(sent).toHaveLength(1);
    const id = String(sent[0]!.id);
    expect(bridge.handleResponse({ id, result: { action: "accept", content: { platforms: ["claude", "deepseek"] } } })).toBe(true);
    const res = await reqPromise;
    expect(res.action).toBe("accept");
    expect(res.content?.platforms).toEqual(["claude", "deepseek"]);
  });

  it("convo_compare elicits platforms via multi-select instead of guessing when omitted", async () => {
    let calledPlatforms: string[] = [];
    const fakeOrch = {
      compare: async (opts: { platforms?: string[] }) => {
        calledPlatforms = opts.platforms ?? [];
        return {
          comparisonId: "cmp-1",
          totalDurationMs: 10,
          markdownReport: "ok",
          results: [],
        };
      },
    } as unknown as SessionOrchestrator;

    // 1) Without MCP elicitation support -> returns structured elicitation fallback
    const noSupport = await executeMcpTool(fakeOrch, "convo_compare", { prompt: "Compare X" });
    expect(noSupport.isError).toBe(true);
    expect((noSupport.structured?.elicitation as { multiSelect?: boolean })?.multiSelect).toBe(true);
    expect(calledPlatforms).toEqual([]);

    // 2) With MCP elicitation support -> asks user and runs compare with selected platforms
    const withSupport = await executeMcpTool(fakeOrch, "convo_compare", { prompt: "Compare X" }, {
      elicitation: {
        supported: true,
        supportsUrl: false,
        request: async () => ({ action: "accept", content: { platforms: ["chatgpt", "deepseek"] } }),
      },
    });
    expect(withSupport.isError).toBeFalsy();
    expect(calledPlatforms).toEqual(["chatgpt", "deepseek"]);

    // 3) User cancels elicitation -> returns clean cancelled result without retrying
    const cancelled = await executeMcpTool(fakeOrch, "convo_compare", { prompt: "Compare X" }, {
      elicitation: {
        supported: true,
        supportsUrl: false,
        request: async () => ({ action: "cancel" }),
      },
    });
    expect(cancelled.isError).toBeFalsy();
    expect((cancelled.structured as { cancelled?: boolean })?.cancelled).toBe(true);
  });

  it("builds multi-select platform elicitation spec cleanly", () => {
    const spec = buildPlatformChoiceElicitation({ multiSelect: true });
    expect(spec.multiSelect).toBe(true);
    expect(spec.options?.length).toBe(4);
  });
});
