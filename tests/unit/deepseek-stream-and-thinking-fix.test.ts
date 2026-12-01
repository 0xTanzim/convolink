import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PLATFORM_SELECTORS } from "../../extensions/convolink-companion/entrypoints/platforms.js";
import { readThreadOp, statusOp } from "../../extensions/convolink-companion/entrypoints/operations.js";
import { probeAuthStatus } from "../../extensions/convolink-companion/entrypoints/content/auth-probe.js";
import { getDeepSeekAwaitCompletionExpr, getDeepSeekReadThreadExpr } from "../../src/adapters/platforms/deepseek.scripts.js";

interface MockNode {
  classes: string[];
  tag: string;
  text: string;
  href?: string;
  children: MockNode[];
  parent: MockNode | null;
  removed?: boolean;
  matches(sel: string): boolean;
  closest(sel: string): MockNode | null;
  querySelector(sel: string): MockNode | null;
  querySelectorAll(sel: string): MockNode[];
  cloneNode(deep?: boolean): MockNode;
  remove(): void;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { width: number; height: number };
  readonly innerText: string;
  readonly textContent: string;
}

function makeNode(opts: { tag?: string; classes?: string[]; text?: string; href?: string; children?: MockNode[] }): MockNode {
  const node: MockNode = {
    tag: opts.tag ?? "div",
    classes: opts.classes ?? [],
    text: opts.text ?? "",
    ...(opts.href ? { href: opts.href } : {}),
    children: opts.children ?? [],
    parent: null,
    matches(sel: string) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (s.startsWith(".")) return this.classes.includes(s.slice(1));
        if (s.includes("class*='thinking'") || s.includes('class*="thinking"')) {
          return this.classes.some((c) => c.includes("thinking"));
        }
        if (s.startsWith("a[href")) return this.tag === "a" && Boolean(this.href?.startsWith("http"));
        return false;
      });
    },
    closest(sel: string) {
      let cur: MockNode | null = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parent;
      }
      return null;
    },
    querySelector(sel: string) {
      return this.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel: string) {
      const out: MockNode[] = [];
      const visit = (n: MockNode) => {
        for (const ch of n.children) {
          if (ch.removed) continue;
          if (ch.matches(sel)) out.push(ch);
          visit(ch);
        }
      };
      visit(this);
      return out;
    },
    cloneNode(deep = false) {
      const cloned = makeNode({
        tag: this.tag,
        classes: [...this.classes],
        text: this.text,
        ...(this.href ? { href: this.href } : {}),
        children: deep ? this.children.filter((c) => !c.removed).map((c) => c.cloneNode(true)) : [],
      });
      return cloned;
    },
    remove() {
      this.removed = true;
      if (this.parent) {
        this.parent.children = this.parent.children.filter((c) => c !== this);
      }
    },
    getAttribute() {
      return null;
    },
    getBoundingClientRect() {
      return { width: 100, height: 20 };
    },
    get innerText(): string {
      const parts = [this.text, ...this.children.filter((c) => !c.removed).map((c) => c.innerText)].filter(Boolean);
      return parts.join("\n");
    },
    get textContent(): string {
      return this.innerText;
    },
  };
  for (const c of node.children) c.parent = node;
  return node;
}

describe("DeepSeek stream stability & thinking-trace isolation", () => {
  it("never calls location.reload() inside observeStreamCompletion (prevents self-inflicted pagehide aborts)", () => {
    const src = readFileSync(
      resolve(import.meta.dir, "../../extensions/convolink-companion/entrypoints/content/stream-observer.ts"),
      "utf8",
    );
    expect(src).not.toContain("location.reload()");
    expect(src).toContain(".ds-assistant-message-main-content");
  });

  it("readThreadOp & statusOp exclude DeepSeek .ds-think-content / 'Thought for X seconds' and strip tracking params from citations", () => {
    const root = makeNode({
      children: [
        makeNode({
          classes: ["ds-message"],
          children: [
            makeNode({
              classes: ["_74c0879"],
              children: [
                makeNode({ text: "Thought for 1 second" }),
                makeNode({
                  classes: ["ds-think-content"],
                  children: [
                    makeNode({ classes: ["ds-markdown"], text: "Internal chain of thought reasoning leak." }),
                  ],
                }),
              ],
            }),
            makeNode({
              classes: ["ds-markdown", "ds-assistant-message-main-content"],
              text: "Yes. Invariant-X verified.",
              children: [
                makeNode({ tag: "a", text: "Docs", href: "https://example.com/docs?utm_source=deepseek&utm_medium=web" }),
              ],
            }),
          ],
        }),
      ],
    });

    const origDocument = globalThis.document;
    const origGetComputedStyle = globalThis.getComputedStyle;
    (globalThis as Record<string, unknown>).document = root;
    (globalThis as Record<string, unknown>).getComputedStyle = () => ({
      display: "block",
      visibility: "visible",
      opacity: "1",
    });

    try {
      const readRes = readThreadOp(PLATFORM_SELECTORS.deepseek, 5);
      expect(readRes.turns.length).toBe(1);
      const md = readRes.turns[0]?.markdownContent ?? "";
      expect(md).toContain("Yes. Invariant-X verified.");
      expect(md).not.toContain("Internal chain of thought reasoning leak.");
      expect(md).not.toContain("Thought for 1 second");
      expect((readRes.turns[0] as { citations?: Array<{ url: string }> })?.citations?.[0]?.url).toBe("https://example.com/docs");

      const statusRes = statusOp(PLATFORM_SELECTORS.deepseek, 0);
      expect(statusRes.assistantText).toContain("Yes. Invariant-X verified.");
      expect(statusRes.assistantText).not.toContain("Internal chain of thought reasoning leak.");
    } finally {
      (globalThis as Record<string, unknown>).document = origDocument;
      (globalThis as Record<string, unknown>).getComputedStyle = origGetComputedStyle;
    }
  });

  it("deepseek.scripts.ts filters .ds-markdown inside .ds-think-content", () => {
    const readExpr = getDeepSeekReadThreadExpr(1);
    const awaitExpr = getDeepSeekAwaitCompletionExpr(0);
    expect(readExpr).toContain(".ds-think-content");
    expect(awaitExpr).toContain(".ds-think-content");
  });

  it("probeAuthStatus detects 'Please verify you\\'re human to continue.' as 'challenge' immediately", () => {
    const origDocument = globalThis.document;
    const origLocation = globalThis.location;
    (globalThis as Record<string, unknown>).location = { href: "https://chat.deepseek.com/a/chat/s/test" };
    (globalThis as Record<string, unknown>).document = {
      body: { innerText: "New chat\nID: d7b5696d\nPlease verify you're human to continue." },
      querySelector: () => null,
    };
    try {
      expect(probeAuthStatus(PLATFORM_SELECTORS.deepseek)).toBe("challenge");
    } finally {
      (globalThis as Record<string, unknown>).document = origDocument;
      (globalThis as Record<string, unknown>).location = origLocation;
    }
  });

  it("content-engine.ts maps ERR_AUTH_CHALLENGE and ERR_LOGIN_REQUIRED to structured error codes", () => {
    const src = readFileSync(
      resolve(import.meta.dir, "../../extensions/convolink-companion/entrypoints/content/content-engine.ts"),
      "utf8",
    );
    expect(src).toContain("ERR_AUTH_CHALLENGE");
    expect(src).toContain("challenge-detected");
    expect(src).toContain("ERR_LOGIN_REQUIRED");
    expect(src).toContain("login-required");
  });
});
