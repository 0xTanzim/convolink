import { describe, expect, it } from "bun:test";
import type { BrowserPort } from "../../src/core/ports/browser.port.js";
import type { PlatformPort } from "../../src/core/ports/platform.port.js";
import { AskPipelineService } from "../../src/core/services/ask-pipeline.service.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { TabManagerService } from "../../src/core/services/tab-manager.service.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";
import { ExtensionBridgeAdapter } from "../../src/adapters/browsers/extension-bridge.adapter.js";

function fakeDriver(): PlatformPort {
  return {
    id: "chatgpt",
    getBaseUrl: () => "https://chatgpt.com/",
    matchesUrl: (u) => u.includes("chatgpt.com"),
    extractThreadId: () => "t-1",
    resolveSelectors: async () => ({
      ok: true,
      layoutVariant: "v2",
      composerSelector: "textarea",
      sendButtonSelector: "button",
      stopIndicatorSelector: null,
      turnContainerSelector: ".turn",
    }),
    readThread: async () => ({ layoutVariant: "v2", turns: [] }),
    applyToggles: async () => {},
    submitPrompt: async () => {
      throw new Error("should use submitAndStream");
    },
    awaitCompletion: async () => {
      throw new Error("should use submitAndStream");
    },
  };
}

describe("Streaming Delta Forwarding, Background Tab & Watchdog Resilience", () => {
  it("forwards live STREAM_DELTA chunks from BrowserPort.submitAndStream to ProgressPort.onDelta", async () => {
    const baseBrowser = new FakeBrowserPort();
    const deltas: string[] = [];
    const browser: BrowserPort = Object.assign(baseBrowser, {
      submitAndStream: (async (_h, opts) => {
        opts.onPhase?.("streaming");
        opts.onDelta?.("Chunk 1 ");
        opts.onDelta?.("Chunk 2");
        return {
          answerMarkdown: "Chunk 1 Chunk 2",
          codeBlocks: [],
          threadUrl: "https://chatgpt.com/c/t-1",
          turnCount: 2,
          turnHash: "h2",
          truncated: false,
        };
      }) satisfies NonNullable<BrowserPort["submitAndStream"]>,
    });

    const driver = fakeDriver();
    const lockService = new LockService();
    const pipeline = new AskPipelineService({
      browser,
      drivers: [driver],
      lockService,
      policyGate: new PolicyService(),
      tabManager: new TabManagerService(browser, [driver], lockService),
      listTabs: async () => [{ targetId: "tab-1", platformId: "chatgpt", threadId: "t-1", title: "ChatGPT", url: "https://chatgpt.com/c/t-1" }],
    });

    await pipeline.execute({
      prompt: "Stream test",
      platform: "chatgpt",
      progress: {
        report: () => {},
        onDelta: (d: string) => deltas.push(d),
      },
    });

    expect(deltas).toEqual(["Chunk 1 ", "Chunk 2"]);
  });

  it("fails fast with transport-timeout if extension never acknowledges submission within submitAckTimeoutMs", async () => {
    const adapter = new ExtensionBridgeAdapter(0, undefined, { requestTimeoutMs: 2_000 });
    await adapter.start();
    const srv = (adapter as unknown as { server: import("../../src/adapters/browsers/extension-bridge.server.js").ExtensionBridgeServer }).server;
    const port = srv.getBoundPort();

    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: "chrome-extension://test-id" } } as never);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({
          type: "HANDSHAKE",
          protocolVersion: 3,
          clientId: "c1",
          browserFamily: "chrome",
          profileLabel: "T",
          extensionVersion: "2.0.0.1",
        }));
      });
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data)) as { type?: string; id?: number };
        if (msg.type === "HANDSHAKE_ACK") resolve();
        if (msg.type === "LIST_TABS") {
          ws.send(JSON.stringify({ v: 3, id: msg.id, ok: true, result: [{ tabId: 101, url: "https://chatgpt.com/c/1", title: "GPT" }] }));
        }
        if (msg.type === "SUBMIT_AND_STREAM") {
          // Ack command receipt, but deliberately never send STREAM_STATUS/GENERATION_DONE
          ws.send(JSON.stringify({ v: 3, id: msg.id, ok: true, result: { accepted: true } }));
        }
      });
      ws.addEventListener("error", reject);
    });

    const start = Date.now();
    await expect(
      adapter.submitAndStream(
        { sessionId: "s1", targetId: "c1::101", adapterId: "extension-bridge" },
        {
          platform: "chatgpt",
          prompt: "hang",
          timeoutMs: 30_000,
          submitAckTimeoutMs: 120,
          prevTurnCount: 0,
          prevLastHash: "",
        },
      ),
    ).rejects.toThrow(/ack|timed out|stalled/i);
    expect(Date.now() - start).toBeLessThan(2000);

    ws.close();
    await adapter.stop();
  });
});
