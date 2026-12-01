import type { PlatformKey, PlatformSelectors } from "../platforms.js";
import { deepQuerySelector, deepQuerySelectorAll } from "./shadow-dom.js";
import { probeAuthStatus } from "./auth-probe.js";

export interface StreamCallbacks {
  readonly onDelta: (deltaText: string, fullText: string, seq: number) => void;
  readonly onStatus: (phase: "thinking" | "streaming" | "settling") => void;
}

export interface StreamCompletion {
  readonly answerMarkdown: string;
  readonly reasoningSummary?: string;
  readonly codeBlocks: Array<{ language: string; code: string }>;
  readonly threadUrl: string;
  readonly turnCount: number;
  readonly turnHash: string;
  readonly truncated: boolean;
}

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function extractCodeBlocks(root: Element): Array<{ language: string; code: string }> {
  return Array.from(root.querySelectorAll("pre")).map((pre) => {
    const codeEl = pre.querySelector("code");
    const code = (codeEl?.textContent ?? pre.textContent ?? "").replace(/\n$/, "");
    const language = /language-([a-zA-Z0-9_-]+)/.exec(codeEl?.className || "")?.[1] || "text";
    return { language, code };
  });
}

function isVisible(el: Element | null): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
}

function extractAnswer(node: HTMLElement, thinkingSelector?: string): { answer: string; reasoningSummary?: string } {
  const rootClone = node.cloneNode(true) as HTMLElement;

  let reasoningSummary: string | undefined;
  if (thinkingSelector) {
    const thinkTexts: string[] = [];
    rootClone.querySelectorAll(thinkingSelector).forEach((el) => {
      const txt = (el.textContent || "").trim();
      if (txt) thinkTexts.push(txt);
      el.remove();
    });
    if (thinkTexts.length > 0) reasoningSummary = thinkTexts.join("\n").slice(0, 1200);
  }

  const mdMatches = rootClone.querySelectorAll(
    ".ds-assistant-message-main-content, .standard-markdown, .markdown, [data-markdown-text-style='assistant-message'], [class*='markdown']",
  );
  // On DeepSeek (.ds-message), if no markdown block exists outside thinkingSelector yet,
  // only the "Thinking" header label is mounted; wait for the real answer markdown.
  if (mdMatches.length === 0 && node.classList?.contains("ds-message")) {
    return { answer: "", ...(reasoningSummary ? { reasoningSummary } : {}) };
  }
  const clone = (mdMatches.length > 0 ? (mdMatches[0] as HTMLElement) : rootClone);

  clone.querySelectorAll("style, script, noscript, .sr-only, button, .md-code-block-banner-wrap, .code-block-header").forEach((el) => el.remove());

  clone.querySelectorAll('a[href^="http"]').forEach((anchor) => {
    const a = anchor as HTMLAnchorElement;
    let url = a.href;
    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes("google.com") || parsed.hostname.includes("vertexaisearch.cloud.google.com")) {
        const inner = parsed.searchParams.get("q") || parsed.searchParams.get("url");
        if (inner && /^https?:\/\//i.test(inner)) {
          url = inner;
        }
      }
      const cleanParsed = new URL(url);
      for (const key of Array.from(cleanParsed.searchParams.keys())) {
        if (key.startsWith("utm_") || key.endsWith("_page") || key === "fbclid" || key === "gclid") {
          cleanParsed.searchParams.delete(key);
        }
      }
      url = cleanParsed.toString();
    } catch {}
    const label = (a.innerText || a.textContent || "").trim();
    if (!label || /^[+-]?\d+$/.test(label)) {
      a.replaceWith(document.createTextNode(` [${url}] `));
    } else if (!label.includes(url)) {
      a.replaceWith(document.createTextNode(` [${label}](${url}) `));
    }
  });

  clone.querySelectorAll("pre").forEach((pre) => {
    const codeEl = pre.querySelector("code");
    const lang = /language-([a-zA-Z0-9_-]+)/.exec(codeEl?.className || "")?.[1] || "text";
    const code = (codeEl?.textContent ?? pre.textContent ?? "").replace(/\n$/, "");
    const fenced = document.createTextNode(`\n\`\`\`${lang}\n${code}\n\`\`\`\n`);
    pre.replaceWith(fenced);
  });

  let answer = (clone.innerText || clone.textContent || "")
    .replace(/[\uE000-\uF8FF]/g, "")
    .replace(/^(You said:|ChatGPT said:|You:|Assistant:)\s*/i, "")
    .trim();
  if (/^(Thinking\.{0,3}\s*)+$/i.test(answer)) answer = "";
  return { answer, ...(reasoningSummary ? { reasoningSummary } : {}) };
}

export async function observeStreamCompletion(
  platform: PlatformKey,
  selectors: PlatformSelectors,
  prevTurnCount: number,
  prevLastHash: string,
  timeoutMs: number,
  callbacks: StreamCallbacks,
): Promise<StreamCompletion> {
  const start = Date.now();
  const quiescenceMs = 450;

  return new Promise<StreamCompletion>((resolve, reject) => {
    let settled = false;
    let lastText = "";
    let lastChangeAt = Date.now();
    let lastHeartbeatAt = 0;
    let seq = 0;
    let lastPhase: "thinking" | "streaming" | "settling" | null = null;

    const cleanup = (obs: MutationObserver, timer: ReturnType<typeof setInterval>) => {
      obs.disconnect();
      clearInterval(timer);
    };

    const evaluate = () => {
      if (settled) return;
      const elapsed = Date.now() - start;
      if (elapsed >= timeoutMs) {
        settled = true;
        cleanup(observer, watchdog);
        const nodes = deepQuerySelectorAll(document, selectors.turns);
        const last = nodes[nodes.length - 1] as HTMLElement | undefined;
        const extracted = last ? extractAnswer(last, selectors.thinking) : { answer: "" };
        resolve({
          answerMarkdown: extracted.answer,
          ...(extracted.reasoningSummary ? { reasoningSummary: extracted.reasoningSummary } : {}),
          codeBlocks: last ? extractCodeBlocks(last) : [],
          threadUrl: location.href,
          turnCount: nodes.length,
          turnHash: hashText(extracted.answer),
          truncated: true,
        });
        return;
      }

      const auth = probeAuthStatus(selectors);
      if (auth === "restricted") {
        settled = true;
        cleanup(observer, watchdog);
        reject(new Error("ERR_ACCOUNT_RESTRICTED"));
        return;
      }
      if (auth === "rate_limited") {
        settled = true;
        cleanup(observer, watchdog);
        reject(new Error("ERR_RATE_LIMITED"));
        return;
      }
      if (auth === "login_required" as string || auth === "logged_out" || auth === "challenge") {
        settled = true;
        cleanup(observer, watchdog);
        reject(new Error(auth === "challenge" ? "ERR_AUTH_CHALLENGE" : "ERR_LOGIN_REQUIRED"));
        return;
      }

      const roleAttr = selectors.turnRoleAttr;
      let nodes = roleAttr
        ? deepQuerySelectorAll(document, `[${roleAttr}]`).map((m) => m.parentElement!).filter(Boolean)
        : deepQuerySelectorAll(document, selectors.turns);

      if (platform === "deepseek" && nodes.length === 0) {
        nodes = deepQuerySelectorAll(document, ".ds-assistant-message-main-content");
      }

      const last = nodes[nodes.length - 1] as HTMLElement | undefined;
      const isAssistant = last
        ? roleAttr
          ? last.querySelector(`[${roleAttr}]`)?.getAttribute(roleAttr) === "assistant"
          : Boolean(last.matches(selectors.assistant) || last.querySelector(selectors.assistant))
        : false;

      const assistantNode = isAssistant ? last : undefined;
      const extracted = assistantNode ? extractAnswer(assistantNode, selectors.thinking) : { answer: "" };
      const answer = extracted.answer;
      const currentHash = hashText(answer);

      const stopBtn = deepQuerySelector(document, selectors.stop) as (HTMLElement & { disabled?: boolean }) | null;
      const isGenerating = Boolean(stopBtn && isVisible(stopBtn) && stopBtn.disabled !== true && stopBtn.getAttribute("aria-disabled") !== "true");
      const thinkingEl = deepQuerySelector(document, selectors.thinking);
      const isThinking = Boolean(isVisible(thinkingEl) && thinkingEl?.querySelector('[class*="spin"], [class*="animate"], [role="progressbar"]'));
      const turnScope = assistantNode?.closest?.(".ds-message") ?? assistantNode;
      const actionSelector =
        "button[aria-label*='Copy' i], button[data-testid*='copy' i], button[data-testid='good-response-turn-action-button'], button[aria-label*='Regenerate' i], .ds-icon-button";
      const hasActionToolbar = Boolean(
        turnScope?.querySelector(actionSelector) ??
        turnScope?.nextElementSibling?.querySelector(actionSelector) ??
        turnScope?.parentElement?.querySelector(actionSelector),
      );
      const requiredQuiescenceMs = !hasActionToolbar && elapsed < 25_000 ? 1_200 : quiescenceMs;

      if (answer.length !== lastText.length) {
        const delta = answer.startsWith(lastText) ? answer.slice(lastText.length) : answer;
        lastText = answer;
        lastChangeAt = Date.now();
        if (delta) callbacks.onDelta(delta, answer, ++seq);
      }

      const phase: "thinking" | "streaming" | "settling" = isThinking ? "thinking" : isGenerating ? "streaming" : "settling";
      if (phase !== lastPhase || elapsed - lastHeartbeatAt >= 5_000) {
        lastPhase = phase;
        lastHeartbeatAt = elapsed;
        callbacks.onStatus(phase);
      }

      const hasNewTurn =
        (nodes.length > prevTurnCount || (answer.length > 0 && answer !== prevLastHash && !prevLastHash.includes(answer))) &&
        isAssistant &&
        currentHash !== prevLastHash;
      const stableFor = Date.now() - lastChangeAt;
      if (hasNewTurn && answer.length > 0 && !isGenerating && !isThinking && stableFor >= requiredQuiescenceMs) {
        settled = true;
        cleanup(observer, watchdog);
        resolve({
          answerMarkdown: answer,
          ...(extracted.reasoningSummary ? { reasoningSummary: extracted.reasoningSummary } : {}),
          codeBlocks: assistantNode ? extractCodeBlocks(assistantNode) : [],
          threadUrl: location.href,
          turnCount: nodes.length,
          turnHash: currentHash,
          truncated: false,
        });
      }
    };

    const observer = new MutationObserver(() => evaluate());
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    const watchdog = setInterval(() => evaluate(), 200);
    evaluate();
  });
}
