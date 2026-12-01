import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectConfigAdapter } from "../../src/adapters/config/project-config.adapter.js";
import { resolveSetup } from "../../src/core/services/setup/precedence.js";

describe("Workflow configuration schema, precedence, and test registry hygiene", () => {
  it("preserves workflow settings across ProjectConfigAdapter saveV2/loadV2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-cfg-"));
    try {
      const adapter = new ProjectConfigAdapter({ userConfigDir: join(dir, "user") });
      await adapter.saveV2(
        {
          version: 2,
          default: { browserId: "chrome", transport: "extension-bridge" },
          workflow: {
            defaultPlatform: "chatgpt",
            defaultMode: "architect",
            defaultTier: "pro",
            cadence: "human",
            timeoutMs: 180_000,
            wakeMode: "none",
          },
        },
        dir,
      );
      const loaded = await adapter.loadV2(dir);
      expect(loaded.status).toBe("ok");
      expect(loaded.config?.workflow?.defaultPlatform).toBe("chatgpt");
      expect(loaded.config?.workflow?.defaultMode).toBe("architect");
      expect(loaded.config?.workflow?.cadence).toBe("human");
      expect(loaded.config?.workflow?.timeoutMs).toBe(180_000);
      expect(loaded.config?.workflow?.wakeMode).toBe("none");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves workflow precedence: env > project > user > safe defaults", () => {
    const res = resolveSetup({
      overrides: {},
      project: {
        version: 2,
        default: { browserId: "chrome", transport: "extension-bridge" },
        workflow: { cadence: "fast", timeoutMs: 120_000, defaultPlatform: "gemini" },
      },
      user: {
        version: 2,
        default: { browserId: "chrome", transport: "extension-bridge" },
        workflow: { cadence: "human", timeoutMs: 240_000, defaultMode: "debug" },
      },
      env: { CONVOLINK_CADENCE: "human", CONVOLINK_DEFAULT_PLATFORM: "claude" },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.workflow?.cadence).toBe("human");
    expect(res.value.workflow?.defaultPlatform).toBe("claude");
    expect(res.value.workflow?.timeoutMs).toBe(120_000);
    expect(res.value.workflow?.defaultMode).toBe("debug");
  });
});
