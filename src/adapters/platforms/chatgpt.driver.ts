import type { BrowserPort, SessionHandle } from "../../core/ports/browser.port.js";
import type {
  CanvasDocument, CompletionResult, ContinuationTrigger, ConversationTurn,
  PlatformId, PlatformPort, PlatformStaticCapabilities, SelectorResolution, ToggleOptions, TurnFingerprint,
} from "../../core/ports/platform.port.js";
import { TimeoutError, AuthChallengeError } from "../../core/errors/bridge-errors.js";
import { buildStatusProbeExpr } from "./page-events.js";
import { submitWithRecovery, pollUntilSettled, completionText, hasNewCompletion, IS_VISIBLE_JS } from "./driver-helpers.js";
import { getTurnstileDetectionExpr, type TurnstileDetectionResult } from "../common/turnstile-detector.js";
import {
  CHATGPT_COMPOSER_SELECTOR,
  CHATGPT_RESOLVE_SELECTORS_EXPR,
  CHATGPT_SEND_SELECTOR,
  getChatGPTReadThreadExpr,
  getChatGPTFingerprintExpr,
  getChatGPTAwaitCompletionExpr,
} from "./chatgpt.scripts.js";

export class ChatGPTDriver implements PlatformPort {
  public readonly id: PlatformId = "chatgpt";

  public capabilities(): PlatformStaticCapabilities {
    return {
      deepThink: true,
      webSearch: true,
      deepResearch: true,
      canvas: true,
      modelTiers: ["auto", "fast", "thinking", "pro"],
    };
  }

  public getBaseUrl(): string { return "https://chatgpt.com/"; }
  public matchesUrl(url: string): boolean { return url.includes("chatgpt.com") || url.includes("chat.openai.com"); }
  public extractThreadId(url: string): string { return url.match(/\/c\/([a-zA-Z0-9-]+)/)?.[1] ?? "default"; }
  public async resolveSelectors(handle: SessionHandle, browser: BrowserPort): Promise<SelectorResolution> {
    return browser.evaluate<SelectorResolution>(handle, CHATGPT_RESOLVE_SELECTORS_EXPR);
  }

  public async readThread(
    handle: SessionHandle,
    browser: BrowserPort,
    options?: { lastNTurns?: number },
  ): Promise<{ layoutVariant: string; turns: ConversationTurn[] }> {
    const lastN = options?.lastNTurns ?? 50;
    return browser.evaluate<{ layoutVariant: string; turns: ConversationTurn[] }>(handle, getChatGPTReadThreadExpr(lastN));
  }

  public async startNewChat(handle: SessionHandle, browser: BrowserPort): Promise<void> {
    const expr = `(() => { /* startNewChat */
      const btn = document.querySelector('button[aria-label="New chat"], a[href="/"], button[data-testid="new-chat-button"]');
      if (btn) btn.click(); else window.location.href = "https://chatgpt.com/";
    })()`;
    await browser.evaluate(handle, expr);
  }

  public async applyToggles(handle: SessionHandle, browser: BrowserPort, toggles: ToggleOptions): Promise<void> {
    if (
      toggles.think === undefined &&
      toggles.search === undefined &&
      toggles.deepResearch === undefined &&
      toggles.canvas === undefined &&
      toggles.tier === undefined
    ) {
      return;
    }
    const wantedTools: string[] = [];
    if (toggles.deepResearch) wantedTools.push("Deep research", "Deep Research");
    else if (toggles.search) wantedTools.push("Web search", "Search");
    if (toggles.canvas) wantedTools.push("Canvas");
    const wantedTier =
      toggles.tier === "pro" ? "Pro" :
      toggles.tier === "thinking" || toggles.think ? "Thinking" :
      toggles.tier === "fast" ? "Instant" :
      toggles.tier === "auto" ? "Auto" : "";

    const contract = JSON.stringify({
      platform: "chatgpt",
      tier: wantedTier,
      tools: wantedTools,
      think: toggles.think,
      search: toggles.search,
      deepResearch: toggles.deepResearch,
      canvas: toggles.canvas,
    });
    const expr = `(() => {
      /* convolink:mode_toggles ${contract} */
      const isActive = (el) => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('data-state') === 'checked' || el.getAttribute('data-state') === 'on';
      if (${JSON.stringify(wantedTier)}) {
        const picker = document.querySelector('[data-testid="model-switcher-dropdown-button"], button[aria-label*="Model selector" i]');
        if (picker && !(picker.innerText || '').includes(${JSON.stringify(wantedTier)})) {
          picker.click();
          const opt = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], button'))
            .find(el => (el.innerText || '').trim().startsWith(${JSON.stringify(wantedTier)}));
          if (opt) opt.click();
        }
      }
      const directThink = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').trim() === 'Think');
      if (directThink && ${toggles.think !== undefined} && isActive(directThink) !== ${Boolean(toggles.think)}) {
        directThink.click();
      }
      const toolsWanted = ${JSON.stringify(wantedTools)};
      if (toolsWanted.length > 0) {
        const already = toolsWanted.some(label => Array.from(document.querySelectorAll('button[aria-pressed="true"], [data-testid*="tool-pill"]')).some(b => (b.innerText || '').includes(label)));
        if (!already) {
          const plusBtn = document.querySelector('button[data-testid="composer-plus-btn"], button[aria-label*="Add files" i], button[aria-label*="Tools" i]');
          if (plusBtn) plusBtn.click();
          for (const label of toolsWanted) {
            const item = Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], button'))
              .find(el => (el.innerText || '').toLowerCase().includes(label.toLowerCase()));
            if (item) { item.click(); break; }
          }
        }
      }
    })()`;
    await browser.evaluate(handle, expr);
  }

  public async submitPrompt(
    handle: SessionHandle,
    browser: BrowserPort,
    prompt: string,
    _files?: string[],
  ): Promise<TurnFingerprint> {
    const isLoginWall = await browser.evaluate<boolean>(handle, `(() => {
      /* authCheck */
      /* convolink:selectors {"composer": "#prompt-textarea, [contenteditable='true']"} */
      const login = document.querySelector('[data-testid="login-button"], a[href*="/auth/login"], button[data-testid*="login"]');
      const composer = document.querySelector('#prompt-textarea');
      return Boolean(login && !composer);
    })()`).catch(() => false);
    if (isLoginWall === true) throw new AuthChallengeError("login_required", this.getBaseUrl());

    const cf = await browser
      .evaluate<TurnstileDetectionResult>(handle, getTurnstileDetectionExpr())
      .catch(() => ({ detected: false, isInteractive: false }));
    if (cf.detected) {
      throw new AuthChallengeError(cf.isInteractive ? "turnstile" : "cloudflare", this.getBaseUrl());
    }

    const fingerprint = await browser
      .evaluate<TurnFingerprint>(handle, getChatGPTFingerprintExpr(prompt.length))
      .catch(() => ({ turnCount: 0, lastTurnHash: "", submittedPromptHash: String(prompt.length) }));

    await browser.evaluate(handle, `(() => {
      const cancel = document.querySelector('button[aria-label="Cancel dictation"]');
      if (cancel) cancel.click();
    })()`).catch(() => {});

    const composerSelector = CHATGPT_COMPOSER_SELECTOR;
    await browser.fillText(handle, composerSelector, prompt);

    const sendBtnSelector = CHATGPT_SEND_SELECTOR;
    await submitWithRecovery(browser, handle, composerSelector, sendBtnSelector, prompt);

    return fingerprint;
  }

  public async awaitCompletion(
    handle: SessionHandle,
    browser: BrowserPort,
    before: TurnFingerprint,
    timeoutMs: number,
    quiescenceMs: number = 400,
  ): Promise<CompletionResult> {
    const { status, elapsedMs, timedOut } = await pollUntilSettled(
      browser,
      handle,
      buildStatusProbeExpr(getChatGPTAwaitCompletionExpr(before.turnCount)),
      {
        timeoutMs,
        quiescenceMs,
        textOf: completionText,
        isNew: (candidate) => hasNewCompletion(candidate, before),
      },
    );
    if (timedOut) throw new TimeoutError("ChatGPT response timed out", timeoutMs, completionText(status) || undefined);

    const text = completionText(status);
    return {
      status: "complete",
      turn: {
        turnIndex: status.turnsCount !== undefined ? status.turnsCount - 1 : (status.turnIndex ?? 0),
        role: "assistant",
        markdownContent: text,
        codeBlocks: status.codeBlocks ?? [],
        contentHash: String(text.length),
      },
      elapsedMs,
    };
  }

  public async inspectCanvas(handle: SessionHandle, browser: BrowserPort): Promise<CanvasDocument | null> {
    const expr = `(() => { /* inspectCanvas */
      const c = document.querySelector('div[data-testid="canvas-editor"], div.canvas-content');
      if (!c) return null;
      const t = document.querySelector('div[data-testid="canvas-title"]') || document.querySelector('.canvas-header');
      return { title: t ? (t.innerText || '').trim() : "canvas-artifact", content: (c.innerText || '').trim(), language: "markdown" };
    })()`;
    return browser.evaluate<CanvasDocument | null>(handle, expr);
  }

  public async findContinuationTrigger(handle: SessionHandle, browser: BrowserPort): Promise<ContinuationTrigger> {
    const expr = `(() => { /* findContinuationTrigger */
      ${IS_VISIBLE_JS}
      const b = document.querySelector('button[aria-label*="Continue generating"], button.continue-btn');
      const hasContinuation = isVisible(b);
      return { hasContinuation, triggerSelector: 'button[aria-label*="Continue generating"]' };
    })()`;
    return browser.evaluate<ContinuationTrigger>(handle, expr);
  }

  public async triggerContinuation(handle: SessionHandle, browser: BrowserPort): Promise<void> {
    await browser.click(handle, 'button[aria-label*="Continue generating"], button.continue-btn');
  }
}
