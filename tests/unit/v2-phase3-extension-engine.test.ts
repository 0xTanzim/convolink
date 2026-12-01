import { describe, it, expect } from "bun:test";
import { buildManifest } from "../../scripts/build-extension.js";
import { deepQuerySelector, deepQuerySelectorAll } from "../../extensions/convolink-companion/entrypoints/content/shadow-dom.js";

describe("Phase 3: Companion Extension v2 Manifest & Shadow DOM", () => {
  it("pins deterministic key, content_scripts, sidePanel, and nativeMessaging in Chrome MV3 manifest", () => {
    const manifest = buildManifest("chrome", "2.0.0") as Record<string, any>;
    expect(typeof manifest.key).toBe("string");
    expect(manifest.key.length).toBeGreaterThan(100);
    expect(manifest.permissions).toContain("nativeMessaging");
    expect(manifest.permissions).toContain("sidePanel");
    expect(manifest.side_panel?.default_path).toBe("sidepanel.html");
    expect(Array.isArray(manifest.content_scripts)).toBe(true);
    expect(manifest.content_scripts[0]?.js).toContain("content-engine.js");
  });

  it("configures Firefox MV3 manifest with Gecko ID, nativeMessaging, sidebar_action, and content_scripts", () => {
    const manifest = buildManifest("firefox", "2.0.0") as Record<string, any>;
    expect(manifest.browser_specific_settings?.gecko?.id).toBe("companion@convolink.local");
    expect(manifest.permissions).toContain("nativeMessaging");
    expect(manifest.sidebar_action?.default_panel).toBe("sidepanel.html");
    expect(manifest.content_scripts[0]?.js).toContain("content-engine.js");
  });

  it("deepQuerySelector pierces nested shadowRoot trees (Gemini pattern)", () => {
    const button = { tagName: "BUTTON", id: "send-btn", matches: (s: string) => s === "button#send-btn", children: [], shadowRoot: null };
    const innerHost = { tagName: "INNER-HOST", matches: () => false, children: [], shadowRoot: { querySelectorAll: () => [], children: [button] } };
    const outerHost = { tagName: "RICH-TEXTAREA", matches: () => false, children: [], shadowRoot: { querySelectorAll: () => [], children: [innerHost] } };
    const root = {
      querySelector: () => null,
      querySelectorAll: () => [],
      children: [outerHost],
    };

    const found = deepQuerySelector(root as any, "button#send-btn");
    expect(found).toBe(button as any);

    const all = deepQuerySelectorAll(root as any, "button#send-btn");
    expect(all.length).toBe(1);
    expect(all[0]).toBe(button as any);
  });
});
