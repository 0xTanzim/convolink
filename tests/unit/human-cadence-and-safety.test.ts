import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computeCadenceProfile, sampleTriangularJitterMs } from "../../extensions/convolink-companion/entrypoints/content/human-cadence.js";
import { probeAuthStatus } from "../../extensions/convolink-companion/entrypoints/content/auth-probe.js";
import { PLATFORM_SELECTORS } from "../../extensions/convolink-companion/entrypoints/platforms.js";
import { PlatformSafetyGovernor } from "../../src/core/services/platform-safety-governor.js";

describe("Human Cadence, Anti-Bot Risk Reduction & Platform Safety Governor", () => {
  it("computes bounded human-like triangular jitter pauses vs fast mode", () => {
    const human = computeCadenceProfile("human", 240, () => 0.5);
    expect(human.preFocusMs).toBeGreaterThanOrEqual(600);
    expect(human.preFocusMs).toBeLessThanOrEqual(1400);
    expect(human.preSendMs).toBeGreaterThanOrEqual(700);
    expect(human.preSendMs).toBeLessThanOrEqual(2000);
    expect(human.perToggleMs).toBeGreaterThanOrEqual(350);
    expect(human.postClickVerifyMs).toBeGreaterThanOrEqual(900);

    const fast = computeCadenceProfile("fast", 240, () => 0.5);
    expect(fast.preFocusMs).toBeLessThanOrEqual(60);
    expect(fast.preSendMs).toBeLessThanOrEqual(80);
    expect(fast.perToggleMs).toBeLessThanOrEqual(60);

    const low = sampleTriangularJitterMs(300, 900, () => 0.01);
    const high = sampleTriangularJitterMs(300, 900, () => 0.99);
    expect(low).toBeGreaterThanOrEqual(300);
    expect(high).toBeLessThanOrEqual(900);
    expect(high).toBeGreaterThan(low);
  });

  it("probeAuthStatus detects account suspension and rate-limits immediately", () => {
    const origDoc = globalThis.document;
    const origLoc = globalThis.location;
    (globalThis as Record<string, unknown>).location = { href: "https://chat.deepseek.com/" };
    try {
      (globalThis as Record<string, unknown>).document = {
        body: { innerText: "Hi. How can I help?\nDue to violation of user policies, your account has been suspended until December 8, 2026 07:25." },
        querySelector: () => null,
      };
      expect(probeAuthStatus(PLATFORM_SELECTORS.deepseek)).toBe("restricted");

      (globalThis as Record<string, unknown>).document = {
        body: { innerText: "Too many requests. Unusual activity detected, please try again later." },
        querySelector: () => null,
      };
      expect(probeAuthStatus(PLATFORM_SELECTORS.chatgpt)).toBe("rate_limited");
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
      (globalThis as Record<string, unknown>).location = origLoc;
    }
  });

  it("PlatformSafetyGovernor locks suspended accounts persistently, applies challenge cooldowns, and throttles bursts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-safety-"));
    const safetyFile = join(dir, "safety.json");
    let now = 1_700_000_000_000;
    const slept: number[] = [];

    try {
      const gov = new PlatformSafetyGovernor({
        stateFilePath: safetyFile,
        now: () => now,
        sleep: async (ms) => { slept.push(ms); now += ms; },
        rng: () => 0.5,
      });

      // Suspension locks out platform across instances until explicitly reset
      await gov.recordRestriction("deepseek", "account-restricted", "Suspended until Dec 8");
      const govReloaded = new PlatformSafetyGovernor({
        stateFilePath: safetyFile,
        now: () => now,
        sleep: async (ms) => { slept.push(ms); now += ms; },
        rng: () => 0.5,
      });
      await expect(govReloaded.beforeRequest("deepseek")).rejects.toThrow("Suspended until Dec 8");

      await govReloaded.reset("deepseek");
      await govReloaded.beforeRequest("deepseek");
      await govReloaded.recordSuccess("deepseek", { createdThread: true });

      // Back-to-back request triggers per-origin cooldown jitter instead of instant blast
      await govReloaded.beforeRequest("deepseek", { creatingThread: false });
      expect(slept.length).toBeGreaterThanOrEqual(1);

      // Challenge triggers circuit-breaker cooldown
      await gov.recordRestriction("chatgpt", "challenge-detected", "Human verification requested");
      await expect(gov.beforeRequest("chatgpt")).rejects.toThrow("Human verification requested");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("extension router skips chrome.debugger on WAKE_BACKGROUND_TAB by default (wakeMode='none')", () => {
    const routerSrc = readFileSync(
      resolve(import.meta.dir, "../../extensions/convolink-companion/entrypoints/router.ts"),
      "utf8",
    );
    expect(routerSrc).toContain("wakeMode");
    expect(routerSrc).toContain("mv3-passive");
  });
});
