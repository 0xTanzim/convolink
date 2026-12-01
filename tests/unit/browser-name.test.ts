import { describe, expect, it } from "bun:test";
import { normalizeBrowserName, isGeckoBrowser, isChromiumBrowser } from "../../src/core/env/browser-name.js";

describe("Browser Name Normalization & Protocol Resolution (browser-name v2)", () => {
  it("normalizes Chrome variants to canonical chrome/chromium descriptors with extension-bridge default", () => {
    const variants = ["chrome", "Google Chrome", "google-chrome", "CHROME"];
    for (const v of variants) {
      const res = normalizeBrowserName(v);
      expect(res.id).toBe("chrome");
      expect(res.family).toBe("chromium");
      expect(res.transport).toBe("extension-bridge");
      expect(res.defaultPort).toBe(9224);
      expect(isChromiumBrowser(v)).toBe(true);
      expect(isGeckoBrowser(v)).toBe(false);
    }
    expect(normalizeBrowserName("chromium").id).toBe("chromium");
  });

  it("normalizes Firefox variants to canonical firefox and firefox-dev descriptors", () => {
    const variants = ["firefox", "Firefox", "Mozilla Firefox", "mozilla-firefox"];
    for (const v of variants) {
      const res = normalizeBrowserName(v);
      expect(res.id).toBe("firefox");
      expect(res.family).toBe("firefox");
      expect(res.transport).toBe("firefox-bidi");
      expect(res.defaultPort).toBe(9223);
      expect(isGeckoBrowser(v)).toBe(true);
      expect(isChromiumBrowser(v)).toBe(false);
    }

    const dev = normalizeBrowserName("firefox-dev");
    expect(dev.id).toBe("firefox-dev");
    expect(dev.family).toBe("firefox");
    expect(dev.transport).toBe("extension-bridge");
    expect(dev.defaultPort).toBe(9224);
  });

  it("normalizes Zen Browser variants to canonical zen descriptor", () => {
    const variants = ["zen", "Zen Browser", "zen-browser", "ZEN"];
    for (const v of variants) {
      const res = normalizeBrowserName(v);
      expect(res.id).toBe("zen");
      expect(res.family).toBe("firefox");
      expect(res.transport).toBe("firefox-bidi");
      expect(res.defaultPort).toBe(9223);
      expect(isGeckoBrowser(v)).toBe(true);
      expect(isChromiumBrowser(v)).toBe(false);
    }
  });

  it("normalizes Brave and Edge variants with extension-bridge transport", () => {
    const brave = normalizeBrowserName("Brave Browser");
    expect(brave.id).toBe("brave");
    expect(brave.family).toBe("chromium");
    expect(brave.transport).toBe("extension-bridge");
    expect(brave.defaultPort).toBe(9224);

    const edge = normalizeBrowserName("msedge");
    expect(edge.id).toBe("edge");
    expect(edge.family).toBe("chromium");
    expect(edge.transport).toBe("extension-bridge");
    expect(edge.defaultPort).toBe(9224);
  });

  it("normalizes extension bridge companion variants", () => {
    const companionVariants = ["companion", "extension", "ext", "convolink-ext"];
    for (const v of companionVariants) {
      const res = normalizeBrowserName(v);
      expect(res.id).toBe("companion");
      expect(res.family).toBe("extension");
      expect(res.transport).toBe("extension-bridge");
      expect(res.defaultPort).toBe(9224);
    }
  });

  it("normalizes empty or auto inputs to extension-bridge auto fallback descriptor", () => {
    const autoVariants = [undefined, "", "auto", "any", "default"];
    for (const v of autoVariants) {
      const res = normalizeBrowserName(v);
      expect(res.id).toBe("auto");
      expect(res.family).toBe("chromium");
      expect(res.transport).toBe("extension-bridge");
      expect(res.defaultPort).toBe(9224);
    }
  });
});
