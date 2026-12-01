import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ExtensionBridgeAdapter } from "../../src/adapters/browsers/extension-bridge.adapter.js";
import { ExtensionBridgeServer } from "../../src/adapters/browsers/extension-bridge.server.js";
import { ConvoError, fromIpcFailure } from "../../src/core/errors/convo-error.js";
import type { BrowserPort } from "../../src/core/ports/browser.port.js";
import type { PlatformPort } from "../../src/core/ports/platform.port.js";
import { ResponseParserService } from "../../src/core/services/response-parser.service.js";
import { AskPipelineService } from "../../src/core/services/ask-pipeline.service.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { TabManagerService } from "../../src/core/services/tab-manager.service.js";
import { getCliSchema } from "../../src/entrypoints/cli.help.js";
import { handleDiscuss } from "../../src/entrypoints/cli.v2.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";

function fakeDriver(id: PlatformPort["id"] = "deepseek"): PlatformPort {
  return {
    id,
    getBaseUrl: () => `https://${id}.example`,
    matchesUrl: (url) => url.includes(id),
    extractThreadId: () => "thread-xyz",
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
      throw new Error("submitPrompt should not be called when submitAndStream is used");
    },
    awaitCompletion: async () => {
      throw new Error("awaitCompletion should not be called when submitAndStream is used");
    },
  };
}

describe("ConvoLink v2 Phase 6 AX & Edge Cases", () => {
  it("uses fast BrowserPort.submitAndStream push path in AskPipelineService and emits phases", async () => {
    const baseBrowser = new FakeBrowserPort();
    const phases: string[] = [];
    let pushCalled = false;

    const browser: BrowserPort = Object.assign(baseBrowser, {
      submitAndStream: (async (_handle, opts) => {
        pushCalled = true;
        opts.onPhase?.("streaming");
        opts.onDelta?.("Hello ");
        opts.onDelta?.("world");
        return {
          answerMarkdown: "```ts\n// filepath: src/hello.ts\nexport const x = 1;\n```",
          codeBlocks: [{ language: "ts", code: "// filepath: src/hello.ts\nexport const x = 1;" }],
          threadUrl: "https://chat.deepseek.com/a/chat/s/test-123",
          turnCount: 2,
          turnHash: "hash-2",
          truncated: false,
        };
      }) satisfies NonNullable<BrowserPort["submitAndStream"]>,
    });

    const driver = fakeDriver("deepseek");
    const lockService = new LockService();
    const tabManager = new TabManagerService(browser, [driver], lockService);
    const pipeline = new AskPipelineService({
      browser,
      drivers: [driver],
      lockService,
      policyGate: new PolicyService(),
      tabManager,
      responseParser: new ResponseParserService(),
      listTabs: async () => [
        {
          targetId: "tab-1",
          platformId: "deepseek",
          threadId: "test-123",
          title: "DeepSeek",
          url: "https://chat.deepseek.com/a/chat/s/test-123",
        },
      ],
    });

    const result = await pipeline.execute({
      prompt: "Create hello.ts with token sk-proj-abcdefghijklmnopqrstuvwxyz",
      platform: "deepseek",
      progress: { report: (ev) => phases.push(ev.stage) },
    });

    expect(pushCalled).toBe(true);
    expect(result.turn.turnIndex).toBe(2);
    expect(result.turn.contentHash).toBe("hash-2");
    expect(result.redactedSecretsCount).toBe(1);
    expect(result.snippets?.length).toBe(1);
    expect(phases).toEqual(["prepare", "filling", "submitted", "generating", "generating", "done"]);
  });

  it("handles ExtensionBridgeServer AUTH_UPDATED and WebSocket mid-stream push/disconnect", async () => {
    const adapter = new ExtensionBridgeAdapter(0, undefined, { requestTimeoutMs: 2_000 });
    // Access internal server port via start() + health/status probe
    await adapter.start();
    const srv = (adapter as unknown as { server: ExtensionBridgeServer }).server;
    const port = srv.getBoundPort();

    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: "chrome-extension://test-id" } } as never);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "HANDSHAKE",
            protocolVersion: 3,
            clientId: "client-1",
            browserFamily: "chrome",
            profileLabel: "Work",
            extensionVersion: "2.0.0",
          }),
        );
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === "HANDSHAKE_ACK") resolve();
      };
      ws.onerror = (e) => reject(e);
    });

    // 1. Live AUTH_UPDATED mutation reflected in ClientHealth
    ws.send(JSON.stringify({ v: 3, event: "AUTH_UPDATED", authState: { chatgpt: "authenticated", claude: "logged_out" } }));
    await new Promise((r) => setTimeout(r, 30));
    expect(adapter.getConnectedClients()[0]?.authState).toEqual({ chatgpt: "authenticated", claude: "logged_out" });

    // 2. Push stream completion (STREAM_DELTA -> GENERATION_DONE)
    ws.onmessage = (ev) => {
      const req = JSON.parse(String(ev.data)) as Record<string, unknown>;
      if (req.type === "LIST_TABS") {
        ws.send(JSON.stringify({ v: 3, id: req.id, ok: true, result: [{ tabId: 42, url: "https://chatgpt.com/c/1", title: "GPT" }] }));
      } else if (req.type === "SUBMIT_AND_STREAM") {
        ws.send(JSON.stringify({ v: 3, id: req.id, ok: true, result: { accepted: true } }));
        ws.send(JSON.stringify({ v: 3, event: "STREAM_STATUS", requestId: req.id, phase: "streaming" }));
        ws.send(JSON.stringify({ v: 3, event: "STREAM_DELTA", requestId: req.id, seq: 1, deltaText: "Hi!" }));
        ws.send(
          JSON.stringify({
            v: 3,
            event: "GENERATION_DONE",
            requestId: req.id,
            fullText: "Hi!",
            codeBlocks: [],
            threadUrl: "https://chatgpt.com/c/1",
            turnCount: 2,
            turnHash: "h2",
            truncated: false,
          }),
        );
      }
    };

    const tabs = await adapter.listTabs();
    expect(tabs.length).toBe(1);

    const deltas: string[] = [];
    const phases: string[] = [];
    const done = await adapter.submitAndStream(
      { sessionId: "s", targetId: "42", adapterId: "extension-bridge" },
      {
        platform: "chatgpt",
        prompt: "hi",
        timeoutMs: 5_000,
        prevTurnCount: 0,
        prevLastHash: "",
        onDelta: (d) => deltas.push(d),
        onPhase: (p) => phases.push(p),
      },
    );
    expect(done.answerMarkdown).toBe("Hi!");
    expect(deltas).toEqual(["Hi!"]);
    expect(phases).toEqual(["streaming"]);

    // 3. Mid-stream WebSocket close fails immediately with transport-disconnected (does not hang 5s)
    ws.onmessage = (ev) => {
      const req = JSON.parse(String(ev.data)) as Record<string, unknown>;
      if (req.type === "SUBMIT_AND_STREAM") {
        ws.send(JSON.stringify({ v: 3, id: req.id, ok: true, result: { accepted: true } }));
        setTimeout(() => ws.close(), 15);
      }
    };

    await expect(
      adapter.submitAndStream(
        { sessionId: "s", targetId: "42", adapterId: "extension-bridge" },
        { platform: "chatgpt", prompt: "hi2", timeoutMs: 10_000, prevTurnCount: 2, prevLastHash: "h2" },
      ),
    ).rejects.toMatchObject({ code: "transport-disconnected" });

    await adapter.stop();
  });

  it("emits HATEOAS next_actions in ConvoError JSON and exposes valid v2 CLI schema", () => {
    const err = new ConvoError("configuration-required", "Missing config", "Run init");
    const json = err.toJSON();
    expect(json.next_actions?.[0]?.command).toBe("convo init --json");

    const ipcOffline = fromIpcFailure("profile-offline", "Extension sleeping");
    expect(ipcOffline.code).toBe("profile-offline");
    expect(ipcOffline.exitCode).toBe(3);

    const schema = getCliSchema();
    expect(schema.version).toBe("2.0.0");
    expect(schema.commands.discuss.flags).toContain("--stream");
    expect(schema.commands.ext.subcommands).toContain("install-firefox");
  });

  it("rejects missing, directory, and binary paths passed to handleDiscuss --files with exit code 2", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "convo-discuss-files-"));
    const subDir = path.join(tmp, "dir");
    const binFile = path.join(tmp, "image.bin");
    fs.mkdirSync(subDir);
    fs.writeFileSync(binFile, Buffer.from([0x89, 0x50, 0x00, 0x47]));

    const origCwd = process.cwd();
    const origLog = console.log;
    console.log = () => {};
    try {
      process.chdir(tmp);
      const dummyContainer = {} as never;
      expect(await handleDiscuss(dummyContainer, ["--files", "missing.ts", "Check", "--json"])).toBe(2);
      expect(await handleDiscuss(dummyContainer, ["--files", "dir", "Check", "--json"])).toBe(2);
      expect(await handleDiscuss(dummyContainer, ["--files", "image.bin", "Check", "--json"])).toBe(2);
    } finally {
      process.chdir(origCwd);
      console.log = origLog;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
