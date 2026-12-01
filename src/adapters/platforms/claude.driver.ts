import type { BrowserPort, SessionHandle } from "../../core/ports/browser.port.js";
import type {
  PlatformPort,
  PlatformId,
  PlatformStaticCapabilities,
  SelectorResolution,
  ConversationTurn,
  ToggleOptions,
  TurnFingerprint,
  CompletionResult,
  ContinuationTrigger,
  DownloadLinkDescriptor,
} from "../../core/ports/platform.port.js";
import { TimeoutError, AuthChallengeError } from "../../core/errors/bridge-errors.js";
import { getTurnstileDetectionExpr, type TurnstileDetectionResult } from "../common/turnstile-detector.js";
import { buildStatusProbeExpr } from "./page-events.js";
import { submitWithRecovery, pollUntilSettled, completionText, hasNewCompletion, IS_VISIBLE_JS } from "./driver-helpers.js";
import { getClaudeResolveSelectorsExpr, getClaudeReadThreadExpr, getClaudeFingerprintExpr, getClaudeAwaitCompletionExpr } from "./claude.scripts.js";

export class ClaudeDriver implements PlatformPort {
  public readonly id: PlatformId = "claude";

  public capabilities(): PlatformStaticCapabilities {
    return {
      deepThink: true,
      webSearch: true,
      deepResearch: true,
      canvas: true,
      modelTiers: ["fast", "thinking", "pro"],
    };
  }

  public matchesUrl(url: string): boolean { return url.includes("claude.ai"); }
  public getBaseUrl(): string { return "https://claude.ai/new"; }
  public extractThreadId(url: string): string { return url.match(/claude\.ai\/chat\/([a-zA-Z0-9_-]+)/)?.[1] ?? ""; }
  public async resolveSelectors(handle: SessionHandle, browser: BrowserPort): Promise<SelectorResolution> {
    return browser.evaluate<SelectorResolution>(handle, getClaudeResolveSelectorsExpr());
  }

  public async readThread(
    handle: SessionHandle, browser: BrowserPort, options?: { lastNTurns?: number },
  ): Promise<{ layoutVariant: string; turns: ConversationTurn[] }> {
    return browser.evaluate<{ layoutVariant: string; turns: ConversationTurn[] }>(handle, getClaudeReadThreadExpr(options?.lastNTurns ?? 50));
  }

  public async startNewChat(handle: SessionHandle, browser: BrowserPort): Promise<void> {
    const expr = `(() => {
      const btn = document.querySelector('a[href="/new"], button[aria-label="New chat"], button[data-testid="new-chat-button"]');
      if (btn) btn.click(); else window.location.href = "https://claude.ai/new";
    })()`;
    await browser.evaluate(handle, expr);
  }

  public async applyToggles(handle: SessionHandle, browser: BrowserPort, toggles: ToggleOptions): Promise<void> {
    if (
      toggles.think === undefined &&
      toggles.search === undefined &&
      toggles.deepResearch === undefined &&
      toggles.tier === undefined
    ) {
      return;
    }
    const wantedTier =
      toggles.tier === "pro" ? "Opus" :
      toggles.tier === "fast" ? "Haiku" :
      toggles.tier === "thinking" ? "Sonnet" : "";
    const wantedTools: string[] = [];
    if (toggles.deepResearch) wantedTools.push("Research");
    else if (toggles.search) wantedTools.push("Web search");

    const contract = JSON.stringify({
      platform: "claude",
      tier: wantedTier,
      tools: wantedTools,
      think: toggles.think,
      search: toggles.search,
      deepResearch: toggles.deepResearch,
    });
    const expr = `(() => {
      /* convolink:mode_toggles ${contract} */
      if (${JSON.stringify(wantedTier)}) {
        const picker = document.querySelector('button[data-testid="model-selector-dropdown"], button[aria-label*="Model" i]');
        if (picker && !(picker.innerText || '').includes(${JSON.stringify(wantedTier)})) {
          picker.click();
          const opt = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], button'))
            .find(el => (el.innerText || '').includes(${JSON.stringify(wantedTier)}));
          if (opt) opt.click();
        }
      }
      if (${toggles.think !== undefined}) {
        const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').toLowerCase().includes('thinking'));
        if (btn) {
          const isOn = btn.getAttribute('aria-pressed') === 'true' || btn.getAttribute('data-state') === 'checked';
          if (isOn !== ${Boolean(toggles.think)}) btn.click();
        }
      }
      if (${JSON.stringify(wantedTools)}.length > 0) {
        const plusBtn = document.querySelector('button[aria-label*="Add" i], button[data-testid="input-menu-plus"]');
        if (plusBtn) plusBtn.click();
        for (const label of ${JSON.stringify(wantedTools)}) {
          const item = Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], button'))
            .find(el => (el.innerText || '').toLowerCase().includes(label.toLowerCase()));
          if (item) item.click();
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
      /* convolink:selectors {"composer": "div.ProseMirror[contenteditable='true'], div[contenteditable='true'], #prompt-textarea"} */
      const login = document.querySelector('a[href*="/login"], button[data-testid*="login"], input[type="email"]');
      const composer = document.querySelector('div.ProseMirror[contenteditable="true"], div[contenteditable="true"], #prompt-textarea');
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
      .evaluate<TurnFingerprint>(handle, getClaudeFingerprintExpr(prompt.length))
      .catch(() => ({ turnCount: 0, lastTurnHash: "", submittedPromptHash: String(prompt.length) }));

    const composerSelector = 'div.ProseMirror[contenteditable="true"], div[contenteditable="true"], #prompt-textarea';
    await browser.fillText(handle, composerSelector, prompt);

    const sendBtnSelector = 'button[aria-label="Send Message"], button[aria-label*="Send"]';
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
      buildStatusProbeExpr(getClaudeAwaitCompletionExpr(before.turnCount)),
      {
        timeoutMs,
        quiescenceMs,
        textOf: completionText,
        isNew: (candidate) => hasNewCompletion(candidate, before),
      },
    );
    if (timedOut) throw new TimeoutError("Claude response timed out", timeoutMs, completionText(status) || undefined);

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

  public async findContinuationTrigger(handle: SessionHandle, browser: BrowserPort): Promise<ContinuationTrigger> {
    const expr = `(() => {
      /* findContinuationTrigger */
      ${IS_VISIBLE_JS}
      const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('Continue'));
      const hasContinuation = isVisible(btn);
      return { hasContinuation, triggerSelector: 'button[aria-label*="Continue"]' };
    })()`;
    return browser.evaluate<ContinuationTrigger>(handle, expr);
  }

  public async triggerContinuation(handle: SessionHandle, browser: BrowserPort): Promise<void> {
    await browser.evaluate(handle, `(() => {
      /* triggerContinuation */
      const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('Continue'));
      if (btn) btn.click();
    })()`);
  }

  public async findDownloadLinks(handle: SessionHandle, browser: BrowserPort): Promise<DownloadLinkDescriptor[]> {
    const expr = `(() => Array.from(document.querySelectorAll('a[download], a[href^="blob:"]')).map(a => ({ url: a.href, filename: a.getAttribute('download') || undefined })))()`;
    return browser.evaluate<DownloadLinkDescriptor[]>(handle, expr);
  }
}
