import { PLATFORM_SELECTORS, platformForUrl, type PlatformKey } from "../platforms.js";
import { deepQuerySelector, deepQuerySelectorAll, pickVisible } from "./shadow-dom.js";
import { probeAuthStatus } from "./auth-probe.js";
import { observeStreamCompletion } from "./stream-observer.js";
import { computeCadenceProfile, simulateHumanPointerClick, simulateHumanPointerFocus, type CadenceMode } from "./human-cadence.js";

const api = ((globalThis as unknown as { browser?: typeof chrome }).browser ?? chrome) as typeof chrome;
let activeStreamRequestId: number | null = null;

function safeSendMessage(payload: Record<string, unknown>): void {
  try {
    void api.runtime.sendMessage(payload)?.catch?.(() => {});
  } catch {
    // Ignore when extension was reloaded ("Extension context invalidated").
  }
}

if (!(globalThis as Record<string, unknown>).__convolinkContentEngineReady) {
  (globalThis as Record<string, unknown>).__convolinkContentEngineReady = true;
  globalThis.addEventListener("pagehide", () => {
    if (activeStreamRequestId !== null) {
      const reqId = activeStreamRequestId;
      activeStreamRequestId = null;
      safeSendMessage({
        type: "CONTENT_STREAM_EVENT",
        frame: {
          v: 3,
          event: "GENERATION_ERROR",
          requestId: reqId,
          error: { code: "transport-disconnected", message: "Tab navigated away during generation.", retryable: true },
        },
      });
    }
  });
}

async function waitForPageReady(selectors: { composer: string; turns: string }, timeoutMs = 8000): Promise<HTMLElement | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && document.readyState !== "complete") {
    await new Promise((r) => setTimeout(r, 50));
  }
  const isThreadUrl = /\/(c|s|chat|app)\/[a-zA-Z0-9_-]{6,}/.test(location.pathname);
  const immediateComposer = pickVisible(deepQuerySelectorAll(document, selectors.composer));
  if (immediateComposer && (!isThreadUrl || deepQuerySelectorAll(document, selectors.turns).length > 0)) {
    return immediateComposer;
  }
  let lastMut = Date.now();
  const obs = new MutationObserver(() => { lastMut = Date.now(); });
  if (document.body) obs.observe(document.body, { childList: true, subtree: true });
  try {
    const hydrateDeadline = Math.min(deadline, Date.now() + (isThreadUrl ? 1800 : 800));
    while (Date.now() < deadline) {
      const composer = pickVisible(deepQuerySelectorAll(document, selectors.composer));
      if (composer) {
        const hasTurns = !isThreadUrl || deepQuerySelectorAll(document, selectors.turns).length > 0;
        const quiet = Date.now() - lastMut >= 220;
        if ((hasTurns && quiet) || Date.now() >= hydrateDeadline) {
          return composer;
        }
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    return pickVisible(deepQuerySelectorAll(document, selectors.composer));
  } finally {
    obs.disconnect();
  }
}

function findSendButtonNear(composer: HTMLElement, selector: string): HTMLButtonElement | null {
  let scope: HTMLElement | null = composer.parentElement;
  for (let depth = 0; depth < 6 && scope && scope !== document.body; depth++) {
    const match = pickVisible(deepQuerySelectorAll(scope, selector)) as HTMLButtonElement | null;
    if (match) return match;
    scope = scope.parentElement;
  }
  return pickVisible(deepQuerySelectorAll(document, selector)) as HTMLButtonElement | null;
}

function fillElement(el: HTMLElement, text: string): boolean {
  el.scrollIntoView({ block: "center", inline: "nearest" });
  el.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  } else {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    document.execCommand("delete");
    const ok = document.execCommand("insertText", false, text);
    if (!ok || (el.innerText || "").trim() !== text.trim()) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
    }
  }
  return ((el.innerText || (el as unknown as { value?: string }).value || "") as string).trim().length > 0;
}

function attachFilesToPage(composer: HTMLElement, files: Array<{ name: string; mimeType: string; base64: string }>): boolean {
  if (files.length === 0) return true;
  const dt = new DataTransfer();
  for (const f of files) {
    const bin = atob(f.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.mimeType || "application/octet-stream" }));
  }

  const fileInput = deepQuerySelector(document, "input[type='file']") as HTMLInputElement | null;
  if (fileInput) {
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
  composer.dispatchEvent(paste);
  return true;
}

function inspectCanvasInPage() {
  const panel = deepQuerySelector(
    document,
    "[data-testid*='artifact'], [class*='canvas'], [class*='artifact-panel'], aside pre",
  ) as HTMLElement | null;
  if (!panel) return null;
  const code = panel.querySelector("pre code");
  const title = (panel.querySelector("h1, h2, h3, [class*='title']")?.textContent || "Canvas").trim();
  const content = (code?.textContent ?? panel.innerText ?? "").trim();
  if (!content) return null;
  const lang = /language-([a-zA-Z0-9_-]+)/.exec(code?.className || "")?.[1];
  return { title, content, ...(lang ? { language: lang } : {}) };
}

function findDownloadsInPage() {
  return Array.from(document.querySelectorAll("a[download], a[href^='blob:']"))
    .map((a) => ({
      url: (a as HTMLAnchorElement).href,
      filename: a.getAttribute("download") || undefined,
      label: (a.textContent || "").trim() || undefined,
    }))
    .filter((d) => Boolean(d.url));
}

api.runtime.onMessage.addListener((msg: Record<string, unknown>, _sender, sendResponse) => {
  const platform = (msg.platform as PlatformKey | undefined) ?? platformForUrl(location.href);
  if (!platform) return false;
  const selectors = PLATFORM_SELECTORS[platform];

  if (msg.type === "PROBE_AUTH") {
    sendResponse({ ok: true, platform, authState: probeAuthStatus(selectors) });
    return true;
  }

  if (msg.type === "INSPECT_CANVAS") {
    sendResponse({ ok: true, canvas: inspectCanvasInPage() });
    return true;
  }

  if (msg.type === "PROBE_DOWNLOADS") {
    sendResponse({ ok: true, downloads: findDownloadsInPage() });
    return true;
  }

  if (msg.type === "CONTINUE_TURN") {
    const buttons = deepQuerySelectorAll(document, "button") as HTMLElement[];
    const btn = buttons.find((b) => /continue/i.test(b.innerText || ""));
    if (!btn) {
      sendResponse({ ok: false, found: false });
      return true;
    }
    btn.click();
    sendResponse({ ok: true, found: true });
    return true;
  }

  if (msg.type === "SUBMIT_AND_STREAM") {
    const requestId = Number(msg.requestId ?? 0);
    if (activeStreamRequestId !== null && activeStreamRequestId !== requestId) {
      void api.runtime.sendMessage({
        type: "CONTENT_STREAM_EVENT",
        frame: {
          v: 3,
          event: "GENERATION_ERROR",
          requestId,
          error: { code: "session-busy", message: "Another generation is active in this tab.", retryable: true },
        },
      });
      sendResponse({ ok: false, error: "session-busy" });
      return true;
    }
    activeStreamRequestId = requestId;
    const prompt = String(msg.prompt ?? "");
    const timeoutMs = Number(msg.timeoutMs ?? 180_000);
    const prevTurnCount = Number(msg.prevTurnCount ?? 0);
    const prevLastHash = String(msg.prevLastHash ?? "");
    const cadenceMode: CadenceMode = msg.cadence === "fast" ? "fast" : "human";
    const cadence = computeCadenceProfile(cadenceMode, prompt.length);
    const files = Array.isArray(msg.files) ? (msg.files as Array<{ name: string; mimeType: string; base64: string }>) : [];

    (async () => {
      try {
        const auth = probeAuthStatus(selectors);
        if (auth === "logged_out" || auth === "challenge" || auth === "restricted" || auth === "rate_limited") {
          const codeMap: Record<string, string> = {
            challenge: "challenge-detected",
            restricted: "account-restricted",
            rate_limited: "rate-limited",
            logged_out: "login-required",
          };
          const msgMap: Record<string, string> = {
            challenge: "Verification challenge detected in tab.",
            restricted: "Account restriction or policy suspension banner detected in tab.",
            rate_limited: "Rate limit or unusual activity warning detected in tab.",
            logged_out: "Login required in tab.",
          };
          api.runtime.sendMessage({
            type: "CONTENT_STREAM_EVENT",
            frame: {
              v: 3,
              event: "GENERATION_ERROR",
              requestId,
              error: {
                code: codeMap[auth] ?? "login-required",
                message: msgMap[auth] ?? "Login required in tab.",
                retryable: false,
              },
            },
          });
          return;
        }

        const composer = await waitForPageReady(selectors);
        if (!composer) throw new Error(`Composer not found for ${platform}`);

        await new Promise((r) => setTimeout(r, cadence.preFocusMs));
        await simulateHumanPointerFocus(composer);

        if (files.length > 0) attachFilesToPage(composer, files);
        if (!fillElement(composer, prompt)) throw new Error("Composer did not accept prompt");

        // Human-like review pause + React/ProseMirror state settle before sending
        await new Promise((r) => setTimeout(r, cadence.preSendMs));

        // Snapshot baseline turns & last answer hash using the exact same selectors
        // before clicking Send so readThread() count differences can never stall settle.
        const baselineNodes = selectors.turnRoleAttr
          ? deepQuerySelectorAll(document, `[${selectors.turnRoleAttr}]`).map((m) => m.parentElement!).filter(Boolean)
          : deepQuerySelectorAll(document, selectors.turns);
        const baselineLast = baselineNodes[baselineNodes.length - 1] as HTMLElement | undefined;
        const baselineText = (baselineLast?.innerText || baselineLast?.textContent || "").trim();

        // Wait up to 900ms for React/ProseMirror to enable the Send button near the composer
        let sendBtn: HTMLButtonElement | null = null;
        const sendDeadline = Date.now() + 900;
        while (Date.now() < sendDeadline) {
          const candidate = findSendButtonNear(composer, selectors.send);
          if (candidate && !candidate.disabled && candidate.getAttribute("aria-disabled") !== "true") {
            sendBtn = candidate;
            break;
          }
          await new Promise((r) => setTimeout(r, 40));
        }

        if (sendBtn) {
          await simulateHumanPointerClick(sendBtn);
        } else {
          composer.focus();
          composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          composer.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }

        // Wait calmly before checking whether composer actually submitted (avoids double-clicks on slow networks)
        await new Promise((r) => setTimeout(r, cadence.postClickVerifyMs));
        const stillHasText = ((composer.innerText || (composer as unknown as { value?: string }).value || "") as string).trim().length > 0;
        if (stillHasText) {
          const retryBtn = findSendButtonNear(composer, selectors.send);
          if (retryBtn && !retryBtn.disabled && retryBtn.getAttribute("aria-disabled") !== "true") {
            await simulateHumanPointerClick(retryBtn);
          } else {
            composer.focus();
            composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          }
        }
        void api.runtime.sendMessage({
          type: "CONTENT_STREAM_EVENT",
          frame: { v: 3, event: "STREAM_STATUS", requestId, phase: "submitted" },
        });

        const completion = await observeStreamCompletion(
          platform,
          selectors,
          baselineNodes.length,
          baselineText,
          timeoutMs,
          {
          onDelta: (deltaText, fullText, seq) => {
            void api.runtime.sendMessage({
              type: "CONTENT_STREAM_EVENT",
              frame: { v: 3, event: "STREAM_DELTA", requestId, seq, deltaText, fullText },
            });
          },
          onStatus: (phase) => {
            void api.runtime.sendMessage({
              type: "CONTENT_STREAM_EVENT",
              frame: { v: 3, event: "STREAM_STATUS", requestId, phase },
            });
          },
        });

        void api.runtime.sendMessage({
          type: "CONTENT_STREAM_EVENT",
          frame: {
            v: 3,
            event: "GENERATION_DONE",
            requestId,
            fullText: completion.answerMarkdown,
            codeBlocks: completion.codeBlocks,
            threadUrl: completion.threadUrl,
            turnCount: completion.turnCount,
            turnHash: completion.turnHash,
            truncated: completion.truncated,
          },
        });
      } catch (err) {
        const msgText = err instanceof Error ? err.message : String(err);
        const code = msgText === "ERR_ACCOUNT_RESTRICTED"
          ? "account-restricted"
          : msgText === "ERR_RATE_LIMITED"
            ? "rate-limited"
            : msgText === "ERR_AUTH_CHALLENGE"
              ? "challenge-detected"
              : msgText === "ERR_LOGIN_REQUIRED"
                ? "login-required"
                : "internal";
        const message = code === "account-restricted"
          ? "Account restriction or policy suspension detected in tab."
          : code === "rate-limited"
            ? "Rate limit or unusual activity detected in tab."
            : code === "challenge-detected"
              ? "Human verification challenge detected in tab. Complete it manually in Chrome and retry."
              : code === "login-required"
                ? "Login required in tab."
                : msgText;
        void api.runtime.sendMessage({
          type: "CONTENT_STREAM_EVENT",
          frame: {
            v: 3,
            event: "GENERATION_ERROR",
            requestId,
            error: { code, message, retryable: code === "internal" },
          },
        });
      } finally {
        if (activeStreamRequestId === requestId) activeStreamRequestId = null;
      }
    })();

    sendResponse({ ok: true, accepted: true });
    return true;
  }

  return false;
});
