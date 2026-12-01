import { describe, expect, it } from "bun:test";
import { ChatGPTDriver } from "../../src/adapters/platforms/chatgpt.driver.js";
import { ClaudeDriver } from "../../src/adapters/platforms/claude.driver.js";
import { DeepSeekDriver } from "../../src/adapters/platforms/deepseek.driver.js";
import { GeminiDriver } from "../../src/adapters/platforms/gemini.driver.js";
import { getGeminiReadThreadExpr } from "../../src/adapters/platforms/gemini.scripts.js";
import { unwrapCitationUrl } from "../../src/adapters/platforms/citation-utils.js";
import { FakeBrowserPort } from "../fakes/fake-browser.js";

describe("Platform Superpower Capabilities & Citations", () => {
  it("declares accurate December 2026 static capabilities per platform", () => {
    const deepseek = new DeepSeekDriver().capabilities();
    expect(deepseek.deepThink).toBe(true);
    expect(deepseek.webSearch).toBe(true);
    expect(deepseek.deepResearch).toBe(false);
    expect(deepseek.canvas).toBe(false);
    expect(deepseek.conflicts).toContain("deepthink+search");

    const chatgpt = new ChatGPTDriver().capabilities();
    expect(chatgpt.deepResearch).toBe(true);
    expect(chatgpt.canvas).toBe(true);
    expect(chatgpt.modelTiers).toContain("pro");

    const gemini = new GeminiDriver().capabilities();
    expect(gemini.deepResearch).toBe(true);
    expect(gemini.canvas).toBe(true);
    expect(gemini.modelTiers).toContain("pro");

    const claude = new ClaudeDriver().capabilities();
    expect(claude.deepResearch).toBe(true);
    expect(claude.canvas).toBe(true);
    expect(claude.webSearch).toBe(true);
  });

  it("unwraps Google/Vertex redirect URLs into real citation origins", () => {
    const wrapped = "https://www.google.com/url?q=https%3A%2F%2Fmodelcontextprotocol.io%2Fspecification%2F2026-07-28&sa=U";
    expect(unwrapCitationUrl(wrapped)).toBe("https://modelcontextprotocol.io/specification/2026-07-28");

    const vertex = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc?url=https%3A%2F%2Fbun.sh%2Fdocs";
    expect(unwrapCitationUrl(vertex)).toBe("https://bun.sh/docs");

    expect(unwrapCitationUrl("https://docs.anthropic.com/en/docs")).toBe("https://docs.anthropic.com/en/docs");
    expect(unwrapCitationUrl("https://blog.modelcontextprotocol.io/posts/2026-07-28/?utm_source=chatgpt.com")).toBe(
      "https://blog.modelcontextprotocol.io/posts/2026-07-28/",
    );
  });

  it("preserves .citation and .source-wrapper nodes in Gemini readThread script", () => {
    const expr = getGeminiReadThreadExpr(10);
    expect(expr).not.toContain("'.citation, button");
    expect(expr).not.toContain(".source-wrapper");
    expect(expr).toContain("citations");
  });

  it("executes real non-empty toggle script on GeminiDriver and warns/rejects unsupported DeepResearch on DeepSeekDriver", async () => {
    const gemini = new GeminiDriver();
    const browser = new FakeBrowserPort();
    const handle = await browser.attach("tab-1");
    const evals: string[] = [];
    const origEval = browser.evaluate.bind(browser);
    browser.evaluate = async <T>(h: typeof handle, expr: string) => {
      evals.push(expr);
      return origEval<T>(h, expr);
    };

    await gemini.applyToggles(handle, browser, { deepResearch: true, tier: "pro" });
    expect(evals.length).toBeGreaterThan(0);
    expect(evals[0]).not.toBe("(() => {})()");

    const deepseek = new DeepSeekDriver();
    await expect(deepseek.applyToggles(handle, browser, { deepResearch: true })).rejects.toThrow(/deepResearch/i);
  });
});
