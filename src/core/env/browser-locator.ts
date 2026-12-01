import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface BrowserLocatorOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  env?: Record<string, string | undefined>;
  fileExists?: (path: string) => boolean;
}

/**
 * Cross-platform browser executable locator with Linux ARM64, Flatpak,
 * Snap, macOS, and Windows LocalAppData/ProgramFiles support.
 */
export class BrowserLocator {
  public static findChromeExecutable(options: BrowserLocatorOptions = {}): string | null {
    return this.findBrowserExecutable("Google Chrome", options);
  }

  public static findBrowserExecutable(
    browserName = "Google Chrome",
    options: BrowserLocatorOptions = {},
  ): string | null {
    const fileExists = options.fileExists ?? fs.existsSync;
    if (browserName.toLowerCase() === "any") {
      return this.findAnyInstalledBrowser(options);
    }
    const candidates = this.getCandidatePaths(browserName, options);
    for (const candidate of candidates) {
      if (fileExists(candidate)) return candidate;
    }
    return null;
  }

  public static findAnyInstalledBrowser(options: BrowserLocatorOptions = {}): string | null {
    const browsers = ["Google Chrome", "Brave", "Microsoft Edge", "Chromium", "Firefox", "Zen Browser"];
    for (const b of browsers) {
      const found = this.findBrowserExecutable(b, options);
      if (found) return found;
    }
    return null;
  }

  public static getCandidatePaths(
    browserName: string,
    options: BrowserLocatorOptions = {},
  ): string[] {
    const platform = options.platform ?? os.platform();
    const arch = options.arch ?? os.arch();
    const env = options.env ?? process.env;
    const lower = browserName.toLowerCase();

    if (platform === "linux") {
      return this.getLinuxCandidates(lower, arch, env);
    }
    if (platform === "darwin") {
      return this.getDarwinCandidates(lower, env);
    }
    if (platform === "win32") {
      return this.getWindowsCandidates(lower, env);
    }
    return [];
  }

  private static getLinuxCandidates(
    lower: string,
    arch: string,
    env: Record<string, string | undefined>,
  ): string[] {
    const isArm = arch === "arm64" || arch === "aarch64";
    const home = env.HOME || os.homedir();
    if (lower.includes("zen")) {
      return [
        path.join(home, ".local/bin/zen"),
        "/usr/bin/zen",
        "/usr/bin/zen-browser",
        "/usr/local/bin/zen",
        path.join(home, ".zen/zen"),
        "/var/lib/flatpak/exports/bin/app.zen_browser.zen",
        path.join(home, ".local/share/flatpak/exports/bin/app.zen_browser.zen"),
        "/snap/bin/zen",
      ];
    }
    if (lower.includes("firefox") && (lower.includes("dev") || lower.includes("aurora"))) {
      return [
        "/usr/bin/firefox-developer-edition",
        "/usr/local/bin/firefox-developer-edition",
        "/opt/firefox-dev/firefox",
        "/opt/firefox-developer-edition/firefox",
        path.join(home, ".local/bin/firefox-developer-edition"),
        "/var/lib/flatpak/exports/bin/org.mozilla.firefox",
      ];
    }
    if (lower.includes("firefox") && lower.includes("beta")) {
      return [
        "/usr/bin/firefox-beta",
        "/opt/firefox-beta/firefox",
        path.join(home, ".local/bin/firefox-beta"),
        "/snap/bin/firefox",
      ];
    }
    if (lower.includes("firefox")) {
      return [
        "/usr/bin/firefox",
        "/usr/bin/firefox-esr",
        "/snap/bin/firefox",
        "/var/lib/flatpak/exports/bin/org.mozilla.firefox",
        path.join(home, ".local/share/flatpak/exports/bin/org.mozilla.firefox"),
        "/run/current-system/sw/bin/firefox",
      ];
    }
    if (lower.includes("brave")) {
      return [
        "/usr/bin/brave-browser",
        "/usr/bin/brave-browser-stable",
        "/usr/bin/brave",
        "/snap/bin/brave",
        "/var/lib/flatpak/exports/bin/com.brave.Browser",
      ];
    }
    if (lower.includes("edge")) {
      return [
        "/usr/bin/microsoft-edge",
        "/usr/bin/microsoft-edge-stable",
        "/usr/bin/microsoft-edge-dev",
        "/var/lib/flatpak/exports/bin/com.microsoft.Edge",
      ];
    }
    const chromiumList = [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
      "/run/current-system/sw/bin/chromium",
    ];
    const chromeList = [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/snap/bin/google-chrome",
      "/var/lib/flatpak/exports/bin/com.google.Chrome",
      "/run/current-system/sw/bin/google-chrome",
    ];
    return isArm ? [...chromiumList, ...chromeList] : [...chromeList, ...chromiumList];
  }

  private static getDarwinCandidates(
    lower: string,
    env: Record<string, string | undefined>,
  ): string[] {
    const home = env.HOME || os.homedir();
    const roots = ["/Applications", path.join(home, "Applications")];
    let appName = "Google Chrome.app/Contents/MacOS/Google Chrome";
    let extra: string[] = [];

    if (lower.includes("zen")) {
      appName = "Zen Browser.app/Contents/MacOS/zen";
      extra = ["/Applications/Zen.app/Contents/MacOS/zen", path.join(home, "Applications/Zen.app/Contents/MacOS/zen")];
    } else if (lower.includes("firefox")) {
      appName = "Firefox.app/Contents/MacOS/firefox";
    } else if (lower.includes("brave")) {
      appName = "Brave Browser.app/Contents/MacOS/Brave Browser";
    } else if (lower.includes("edge")) {
      appName = "Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
    } else if (lower.includes("arc")) {
      appName = "Arc.app/Contents/MacOS/Arc";
    } else if (lower.includes("chromium")) {
      appName = "Chromium.app/Contents/MacOS/Chromium";
      extra = ["/opt/homebrew/bin/chromium", "/usr/local/bin/chromium"];
    }
    return [...roots.map((r) => path.join(r, appName)), ...extra];
  }

  private static getWindowsCandidates(
    lower: string,
    env: Record<string, string | undefined>,
  ): string[] {
    const winPath = path.win32;
    const localAppData = env.LOCALAPPDATA || "C:\\Users\\Default\\AppData\\Local";
    const programFiles = env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";

    let subPath = winPath.join("Google", "Chrome", "Application", "chrome.exe");
    if (lower.includes("zen")) {
      subPath = winPath.join("Zen Browser", "zen.exe");
    } else if (lower.includes("firefox")) {
      subPath = winPath.join("Mozilla Firefox", "firefox.exe");
    } else if (lower.includes("brave")) {
      subPath = winPath.join("BraveSoftware", "Brave-Browser", "Application", "brave.exe");
    } else if (lower.includes("edge")) {
      subPath = winPath.join("Microsoft", "Edge", "Application", "msedge.exe");
    }
    return [
      winPath.join(localAppData, subPath),
      winPath.join(programFiles, subPath),
      winPath.join(programFilesX86, subPath),
    ];
  }
}
