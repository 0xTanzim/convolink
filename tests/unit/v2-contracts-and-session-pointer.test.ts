import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { ProjectConfigAdapter } from "../../src/adapters/config/project-config.adapter.js";
import { resolveSetup } from "../../src/core/services/setup/precedence.js";
import type { ConvoProjectConfigV2 } from "../../src/core/ports/config.port.js";

describe("Phase 1: v2 SessionPointerAdapter & Config v2 Contracts", () => {
  let tmpDir: string;
  let userDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-v2-p1-"));
    userDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-v2-user-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(userDir, { recursive: true, force: true });
  });

  it("persists workspace sticky mentor session in .convo/session.json atomically", async () => {
    const adapter = new SessionPointerAdapter({ userConfigDir: userDir });
    await adapter.upsertWorkspaceSession(
      {
        sessionName: "default",
        platform: "deepseek",
        threadId: "ds-abc-123",
        threadUrl: "https://chat.deepseek.com/a/chat/s/ds-abc-123",
        targetId: "prof-1::42",
        clientId: "prof-1",
        title: "Architecture Discussion",
        turnCount: 3,
        lastTurnHash: "hash-3",
        lastPromptHash: "prompt-3",
        updatedAt: "2026-11-30T12:00:00.000Z",
      },
      tmpDir,
    );

    const loaded = await adapter.loadWorkspaceSessionFile(tmpDir);
    expect(loaded.version).toBe(2);
    expect(loaded.activeSession).toBe("default");
    expect(loaded.sessions.default?.threadUrl).toBe("https://chat.deepseek.com/a/chat/s/ds-abc-123");
    expect(loaded.sessions.default?.clientId).toBe("prof-1");
  });

  it("caps global thread bookmarks at 100 LRU entries and searches by title/url/platform", async () => {
    const adapter = new SessionPointerAdapter({ userConfigDir: userDir });
    for (let i = 0; i < 105; i++) {
      await adapter.recordBookmark({
        threadId: `t-${i}`,
        platform: i % 2 === 0 ? "deepseek" : "claude",
        title: `Topic ${i} ${i === 104 ? "Redis Cache" : "General"}`,
        url: `https://chat.deepseek.com/a/chat/s/t-${i}`,
        updatedAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
      });
    }

    const all = await adapter.listBookmarks();
    expect(all.length).toBe(100);
    expect(all[0]?.threadId).toBe("t-104");

    const hits = await adapter.searchBookmarks("Redis");
    expect(hits.length).toBe(1);
    expect(hits[0]?.threadId).toBe("t-104");
  });

  it("upcasts v1 .convo/config.json to v2 and resolves per-platform split routing", async () => {
    const convoDir = path.join(tmpDir, ".convo");
    fs.mkdirSync(convoDir, { recursive: true });
    fs.writeFileSync(
      path.join(convoDir, "config.json"),
      JSON.stringify({
        version: 1,
        browserId: "zen",
        transport: "firefox-bidi",
        profileId: "default-release",
        port: 9223,
      }),
    );

    const store = new ProjectConfigAdapter({ userConfigDir: userDir });
    const res = await store.load(tmpDir);
    expect(res.status).toBe("ok");
    expect(res.config?.browserId).toBe("zen");
    expect(res.config?.transport).toBe("firefox-bidi");

    const v2: ConvoProjectConfigV2 = {
      version: 2,
      default: {
        browserId: "zen",
        transport: "firefox-bidi",
        profileId: "default-release",
        port: 9223,
      },
      platforms: {
        chatgpt: {
          browserId: "chrome",
          transport: "extension-bridge",
          clientId: "prof-work-1",
          profileLabel: "Work",
          port: 9224,
        },
      },
    };
    await store.saveV2(v2, tmpDir);

    const loadedV2 = await store.loadV2(tmpDir);
    expect(loadedV2.status).toBe("ok");
    expect(loadedV2.config?.platforms?.chatgpt?.clientId).toBe("prof-work-1");

    const chatgptResolved = resolveSetup({
      overrides: {},
      project: loadedV2.config,
      user: null,
      platform: "chatgpt",
    });
    expect(chatgptResolved.ok).toBe(true);
    if (chatgptResolved.ok) {
      expect(chatgptResolved.value.browserId).toBe("chrome");
      expect(chatgptResolved.value.transport).toBe("extension-bridge");
      expect(chatgptResolved.value.clientId).toBe("prof-work-1");
    }

    const deepseekResolved = resolveSetup({
      overrides: {},
      project: loadedV2.config,
      user: null,
      platform: "deepseek",
    });
    expect(deepseekResolved.ok).toBe(true);
    if (deepseekResolved.ok) {
      expect(deepseekResolved.value.browserId).toBe("zen");
      expect(deepseekResolved.value.transport).toBe("firefox-bidi");
    }
  });
});
