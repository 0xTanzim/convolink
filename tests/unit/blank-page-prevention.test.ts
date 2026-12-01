import { describe, expect, it } from "bun:test";
import { TabManagerService } from "../../src/core/services/tab-manager.service.js";
import { LockService } from "../../src/core/services/lock.service.js";
import { FirefoxBidiAdapter } from "../../src/adapters/browsers/firefox-bidi.adapter.js";
import type { BrowserPort } from "../../src/core/ports/browser.port.js";
import type { PlatformPort } from "../../src/core/ports/platform.port.js";

const deepseekDriver = {
  id: "deepseek",
  getBaseUrl: () => "https://chat.deepseek.com/",
  matchesUrl: (url: string) => url.includes("chat.deepseek.com"),
  extractThreadId: (url: string) => url.match(/\/a\/chat\/s\/([^/?#]+)/)?.[1] ?? null,
} as unknown as PlatformPort;

describe("Blank Page & Duplicate Tab Prevention", () => {
  it("rejects about:blank and empty URLs upfront in TabManagerService.createTab", async () => {
    let createdCount = 0;
    const browser = {
      id: "extension-bridge",
      createTab: async (url: string) => {
        createdCount++;
        return { targetId: "1", url, title: "New" };
      },
    } as unknown as BrowserPort;

    const mgr = new TabManagerService(browser, [deepseekDriver], new LockService());
    await expect(mgr.createTab("about:blank")).rejects.toThrow(/blank|invalid/i);
    await expect(mgr.createTab("")).rejects.toThrow(/blank|invalid/i);
    expect(createdCount).toBe(0);
  });

  it("rolls back orphan newly-created tab when waitUntilUsable fails", async () => {
    const closed: string[] = [];
    const browser = {
      id: "extension-bridge",
      createTab: async (url: string) => ({ targetId: "99", url, title: "Loading" }),
      closeTab: async (id: string) => { closed.push(id); },
    } as unknown as BrowserPort;

    const mgr = new TabManagerService(browser, [deepseekDriver], new LockService(), undefined, {
      readinessTimeoutMs: 500,
      tabReadiness: {
        waitUntilUsable: async () => {
          throw new Error("Navigation failed on about:blank");
        },
      },
    });

    await expect(mgr.createTab("deepseek")).rejects.toThrow(/Navigation failed/i);
    expect(closed).toEqual(["99"]);
  });

  it("adopts an idle unthreaded AI homepage tab when adoptIdleHome is enabled while protecting active threads", async () => {
    let createCalls = 0;
    const browser = {
      id: "extension-bridge",
      createTab: async (url: string) => {
        createCalls++;
        return { targetId: "200", url, title: "New" };
      },
    } as unknown as BrowserPort;

    const mgr = new TabManagerService(browser, [deepseekDriver], new LockService());
    const openHome = {
      targetId: "101",
      title: "DeepSeek - Into the Unknown",
      url: "https://chat.deepseek.com/",
      platformId: "deepseek" as const,
      threadId: null,
    };
    const picked = await mgr.resolveOrAutoOpenTab({ platform: "deepseek", adoptIdleHome: true }, [openHome]);
    expect(picked.targetId).toBe("101");
    expect(createCalls).toBe(0);

    // Active foreign thread (threadId !== null) stays protected
    const activeForeign = {
      targetId: "102",
      title: "Existing User Chat",
      url: "https://chat.deepseek.com/a/chat/s/user-thread-9",
      platformId: "deepseek" as const,
      threadId: "user-thread-9",
    };
    const pickedNew = await mgr.resolveOrAutoOpenTab({ platform: "deepseek", adoptIdleHome: true }, [activeForeign]);
    expect(pickedNew.targetId).toBe("200");
    expect(createCalls).toBe(1);
  });

  it("FirefoxBidiAdapter closes orphan context on navigation failure and filters about:blank in listTabs", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const bidi = new FirefoxBidiAdapter(9223, async (method, params) => {
      calls.push({ method, params });
      if (method === "browsingContext.create") return { context: "ctx-blank-1" };
      if (method === "browsingContext.navigate") throw new Error("net::ERR_ABORTED");
      if (method === "browsingContext.getTree") {
        return {
          contexts: [
            { context: "ctx-1", url: "about:blank" },
            { context: "ctx-2", url: "https://claude.ai/new" },
          ],
        };
      }
      if (method === "script.evaluate") return { result: { value: "Claude" } };
      return {};
    });

    await expect(bidi.createTab("https://claude.ai/")).rejects.toThrow(/ERR_ABORTED/);
    expect(calls.some((c) => c.method === "browsingContext.close" && c.params.context === "ctx-blank-1")).toBe(true);

    const tabs = await bidi.listTabs();
    expect(tabs.map((t) => t.targetId)).toEqual(["ctx-2"]);
  });
});
