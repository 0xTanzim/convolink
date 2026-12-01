import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeBrowserName } from "../../src/core/env/browser-name.js";
import { BrowserLocator } from "../../src/core/env/browser-locator.js";
import { AuthMatrixService } from "../../src/core/services/auth-matrix.service.js";
import { FirefoxExtensionInstaller } from "../../src/adapters/browsers/firefox-installer.js";
import type { LiveTargetCandidate } from "../../src/core/ports/transport-registry.port.js";

describe("Phase 2: Smart Discovery, AuthMatrix & Firefox Installer", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-p2-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("normalizes firefox-dev, firefox-beta, zen, and defaults Chromium to extension-bridge", () => {
    expect(normalizeBrowserName("chrome").transport).toBe("extension-bridge");
    expect(normalizeBrowserName("brave").transport).toBe("extension-bridge");
    expect(normalizeBrowserName("firefox-dev").id).toBe("firefox-dev");
    expect(normalizeBrowserName("Firefox Developer Edition").id).toBe("firefox-dev");
    expect(normalizeBrowserName("firefox-beta").id).toBe("firefox-beta");
    expect(normalizeBrowserName("zen").family).toBe("firefox");
  });

  it("includes Firefox Developer Edition, Beta, and Flatpak/Snap candidates on Linux", () => {
    const devPaths = BrowserLocator.getCandidatePaths("Firefox Developer Edition", { platform: "linux", env: { HOME: "/home/u" } });
    expect(devPaths.some((p) => p.includes("firefox-developer-edition"))).toBe(true);

    const zenPaths = BrowserLocator.getCandidatePaths("Zen Browser", { platform: "linux", env: { HOME: "/home/u" } });
    expect(zenPaths.some((p) => p.includes("flatpak") && p.includes("zen"))).toBe(true);
  });

  it("ranks authenticated live browser/profile candidates ahead of logged-out ones", () => {
    const live: LiveTargetCandidate[] = [
      {
        transport: "extension-bridge",
        browserId: "edge",
        clientId: "prof-edge",
        profileLabel: "Personal",
        endpoint: "ws://127.0.0.1:9224",
        isRunning: true,
        authState: { chatgpt: "logged_out", deepseek: "logged_out" },
      },
      {
        transport: "extension-bridge",
        browserId: "chrome",
        clientId: "prof-work",
        profileLabel: "Work",
        endpoint: "ws://127.0.0.1:9224",
        isRunning: true,
        authState: { chatgpt: "authenticated", claude: "authenticated" },
      },
      {
        transport: "firefox-bidi",
        browserId: "zen",
        profileId: "default-release",
        profileLabel: "Zen Main",
        endpoint: "ws://127.0.0.1:9223",
        isRunning: true,
        authState: { deepseek: "authenticated" },
      },
    ];

    const service = new AuthMatrixService();
    const ranked = service.rankCandidates(live, []);
    expect(ranked[0]?.clientId).toBe("prof-work");
    expect(ranked[0]?.authenticatedCount).toBe(2);
    expect(ranked[1]?.browserId).toBe("zen");
    expect(ranked[2]?.clientId).toBe("prof-edge");

    const cfg = service.buildProjectConfig(ranked[1]!, { chatgpt: ranked[0]! });
    expect(cfg.version).toBe(2);
    expect(cfg.default.browserId).toBe("zen");
    expect(cfg.platforms?.chatgpt?.clientId).toBe("prof-work");
  });

  it("installs unsigned .xpi + user.js on Firefox Developer Edition and rejects unsigned on Beta/Release", async () => {
    const xpiPath = path.join(tmpDir, "companion.xpi");
    fs.writeFileSync(xpiPath, "fake-xpi-zip");

    const devProfile = path.join(tmpDir, "dev-profile");
    fs.mkdirSync(devProfile, { recursive: true });
    const installer = new FirefoxExtensionInstaller();

    const okRes = await installer.installToProfile({
      channel: "firefox-dev",
      profilePath: devProfile,
      xpiPath,
      signed: false,
    });
    expect(okRes.ok).toBe(true);
    expect(fs.existsSync(path.join(devProfile, "extensions", "companion@convolink.local.xpi"))).toBe(true);
    expect(fs.readFileSync(path.join(devProfile, "user.js"), "utf8")).toContain('user_pref("xpinstall.signatures.required", false);');

    const betaProfile = path.join(tmpDir, "beta-profile");
    fs.mkdirSync(betaProfile, { recursive: true });
    const blockedRes = await installer.installToProfile({
      channel: "firefox-beta",
      profilePath: betaProfile,
      xpiPath,
      signed: false,
    });
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.reason).toContain("firefox-bidi");
  });
});
