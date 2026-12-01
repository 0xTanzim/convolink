import { describe, expect, it } from "bun:test";
import { SessionOrchestrator } from "../../src/core/services/orchestrator.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";
import { DeepSeekDriver } from "../../src/adapters/platforms/deepseek.driver.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { PolicyService } from "../../src/core/services/policy.service.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

process.env.XDG_RUNTIME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "convo-runtime-"));

describe("SessionOrchestrator Browser-Native Session Pointers (Bookmarks & Resume)", () => {
  it("records lightweight thread bookmark during ask without duplicating turns to SQLite", async () => {
    const browser = new FakeBrowserPort();
    browser.evalResponseMap.set("resolveSelectors", {
      ok: true, layoutVariant: "v1", composerSelector: "textarea", sendButtonSelector: "button",
      stopIndicatorSelector: null, turnContainerSelector: ".turn",
    });
    browser.evalResponseMap.set("awaitCompletion", {
      mdCount: 1, hasNewTurn: true, isGenerating: false, turnIndex: 0,
      text: "Browser-native turn output", codeBlocks: [{ language: "ts", code: "const x = 1;" }],
    });

    const userConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "convo-user-"));
    const store = new SessionPointerAdapter({ userConfigDir });
    const orchestrator = new SessionOrchestrator({
      browser,
      drivers: [new DeepSeekDriver()],
      lockService: new LockService(),
      policyGate: new PolicyService(),
      threadStore: store,
    });

    await orchestrator.ask({ prompt: "Hello browser session", platform: "deepseek" });

    const threads = await store.listThreads("deepseek");
    expect(threads.length).toBe(1);
    expect(threads[0]?.title).toContain("chat.deepseek.com");
    fs.rmSync(userConfigDir, { recursive: true, force: true });
  });

  it("resumes a thread by re-opening its saved thread URL", async () => {
    const browser = new FakeBrowserPort();
    const userConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "convo-user-"));
    const store = new SessionPointerAdapter({ userConfigDir });

    await store.upsertThread({
      threadId: "t-resume-2",
      platform: "deepseek",
      title: "Distributed Lock Session",
      url: "https://chat.deepseek.com/a/chat/s/t-resume-2",
      lastSyncedTurnCount: 1,
      updatedAt: new Date().toISOString(),
    });

    const orchestrator = new SessionOrchestrator({
      browser,
      drivers: [new DeepSeekDriver()],
      lockService: new LockService(),
      policyGate: new PolicyService(),
      threadStore: store,
    });

    const tab = await orchestrator.resumeThread("t-resume-2");
    expect(tab.url).toBe("https://chat.deepseek.com/a/chat/s/t-resume-2");
    expect(browser.createdTabs).toContain("https://chat.deepseek.com/a/chat/s/t-resume-2");
    fs.rmSync(userConfigDir, { recursive: true, force: true });
  });
});
