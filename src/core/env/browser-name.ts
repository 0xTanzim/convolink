import type { BrowserAdapterId, BrowserFamily } from "../ports/browser.port.js";

export type CanonicalBrowserId =
  | "chrome"
  | "chromium"
  | "firefox"
  | "firefox-dev"
  | "firefox-beta"
  | "zen"
  | "brave"
  | "edge"
  | "companion"
  | "auto";

export interface CanonicalBrowserInfo {
  readonly id: CanonicalBrowserId;
  readonly displayName: string;
  readonly family: BrowserFamily;
  readonly transport: BrowserAdapterId;
  readonly defaultPort: number;
}

export function normalizeBrowserName(input?: string): CanonicalBrowserInfo {
  const raw = (input || "").trim().toLowerCase();
  if (!raw || raw === "auto" || raw === "any" || raw === "default") {
    return {
      id: "auto",
      displayName: "Auto (Extension Bridge / Best Available)",
      family: "chromium",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  if (raw.includes("zen")) {
    return {
      id: "zen",
      displayName: "Zen Browser",
      family: "firefox",
      transport: "firefox-bidi",
      defaultPort: 9223,
    };
  }

  if (raw.includes("firefox") && (raw.includes("dev") || raw.includes("aurora"))) {
    return {
      id: "firefox-dev",
      displayName: "Firefox Developer Edition",
      family: "firefox",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  if (raw.includes("firefox") && raw.includes("beta")) {
    return {
      id: "firefox-beta",
      displayName: "Firefox Beta",
      family: "firefox",
      transport: "firefox-bidi",
      defaultPort: 9223,
    };
  }

  if (raw.includes("firefox")) {
    return {
      id: "firefox",
      displayName: "Mozilla Firefox",
      family: "firefox",
      transport: "firefox-bidi",
      defaultPort: 9223,
    };
  }

  if (raw.includes("brave")) {
    return {
      id: "brave",
      displayName: "Brave Browser",
      family: "chromium",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  if (raw.includes("edge") || raw.includes("msedge")) {
    return {
      id: "edge",
      displayName: "Microsoft Edge",
      family: "chromium",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  if (raw.includes("chromium")) {
    return {
      id: "chromium",
      displayName: "Chromium",
      family: "chromium",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  if (raw.includes("companion") || raw.includes("ext")) {
    return {
      id: "companion",
      displayName: "ConvoLink Companion Extension",
      family: "extension",
      transport: "extension-bridge",
      defaultPort: 9224,
    };
  }

  return {
    id: "chrome",
    displayName: "Google Chrome",
    family: "chromium",
    transport: "extension-bridge",
    defaultPort: 9224,
  };
}

export function isGeckoBrowser(name?: string): boolean {
  return normalizeBrowserName(name).family === "firefox";
}

export function isChromiumBrowser(name?: string): boolean {
  return normalizeBrowserName(name).family === "chromium";
}
