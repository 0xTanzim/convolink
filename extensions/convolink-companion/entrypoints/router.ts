import { PLATFORM_SELECTORS, type PlatformKey } from "./platforms.js";
import type { ExtensionApi, JsonRecord, OwnershipPort } from "./extension-api.js";
import { focusTab, handleTabCommand, isTabCommand } from "./tab-commands.js";
import {
  bodyIncludesOp,
  clickOp,
  fillTextOp,
  focusOp,
  getLastTextOp,
  getTextOp,
  getUrlOp,
  pressKeyOp,
  probeComposerTextOp,
  probeMountedOp,
  probeQuietOp,
  probeReadyOp,
  probeSelectorsOp,
  readThreadOp,
  reloadOp,
  startNewChatOp,
  statusOp,
} from "./operations.js";
import {
  applyModeAndTogglesOp,
  applyTogglesOp,
  diagnoseOp,
  triggerContinuationOp,
  getHtmlOp,
  hoverOp,
  scrollOp,
  scrollToElementOp,
  focusEndOp,
  selectOptionOp,
  typeTextOp,
  waitForSelectorOp,
} from "./page-actions.js";
import { sendTrustedKey, sendTrustedText, wakeBackgroundTabCdp } from "./trusted-input.js";

export interface RouterContext {
  readonly api: ExtensionApi;
  readonly ownership: OwnershipPort;
  readonly loadOwnedTabs: () => Promise<void>;
  readonly saveOwnedTabs: () => Promise<void>;
  readonly runInTab: <T>(tabId: number, func: (...args: never[]) => T, args: unknown[]) => Promise<T>;
  readonly sendResult: (id: number, result: unknown) => void;
  readonly sendError: (id: number, code: string, message: string, retryable?: boolean) => void;
  buildId: string;
}

export async function sendToTabContent(
  api: ExtensionApi,
  tabId: number,
  message: JsonRecord,
): Promise<JsonRecord> {
  if (!api.tabs.sendMessage) throw new Error("tabs.sendMessage unavailable");
  try {
    return await api.tabs.sendMessage(tabId, message);
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (!text.includes("Receiving end") && !text.includes("Could not establish connection") && !text.includes("Extension context invalidated")) throw err;
    await api.scripting.executeScript({ target: { tabId }, files: ["content-engine.js"] });
    return await api.tabs.sendMessage(tabId, message);
  }
}

export async function handleCommand(message: JsonRecord & { id: number; type: string }, ctx: RouterContext): Promise<void> {
  const { id, type } = message;
  const { api, ownership } = ctx;
  const targetId = Number(message.targetId);
  const platform = typeof message.platform === "string" ? (message.platform as PlatformKey) : null;
  const selectors = platform ? PLATFORM_SELECTORS[platform] : null;

  const objectResult = <T>(label: string, value: T | null | undefined): T => {
    if (value === null || value === undefined) {
      throw new Error(`${label} returned no value (the injected page function threw or did not return).`);
    }
    return value;
  };

  try {
    if (isTabCommand(type)) {
      await handleTabCommand(message, ctx);
      return;
    }
    switch (type) {
      case "PING":
        ctx.sendResult(id, { pong: true, version: api.runtime.getManifest().version, protocol: 3, buildId: ctx.buildId });
        return;

      case "RELOAD_EXTENSION":
        ctx.sendResult(id, { ok: true, reloading: true });
        setTimeout(() => api.runtime.reload(), 50);
        return;

      case "PROBE_AUTH": {
        const res = await sendToTabContent(api, targetId, { type: "PROBE_AUTH", platform }).catch(() => ({ authState: "unknown" }));
        ctx.sendResult(id, res);
        return;
      }

      case "SUBMIT_AND_STREAM": {
        const res = await sendToTabContent(api, targetId, {
          type: "SUBMIT_AND_STREAM",
          requestId: id,
          platform,
          prompt: message.prompt,
          timeoutMs: message.timeoutMs,
          prevTurnCount: message.prevTurnCount,
          prevLastHash: message.prevLastHash,
          ...(message.cadence ? { cadence: message.cadence } : {}),
          files: message.files,
        });
        ctx.sendResult(id, res);
        return;
      }

      case "CONTINUE_TURN": {
        const res = await sendToTabContent(api, targetId, { type: "CONTINUE_TURN", platform }).catch(() => ({ ok: false }));
        ctx.sendResult(id, res);
        return;
      }

      case "PIN_MENTOR_TAB": {
        ownership.add(targetId);
        await ctx.saveOwnedTabs();
        ctx.sendResult(id, { ok: true, targetId });
        return;
      }

      case "GET_URL":
        ctx.sendResult(id, await ctx.runInTab(targetId, getUrlOp, []));
        return;

      case "GET_LAST_TEXT":
        ctx.sendResult(id, await ctx.runInTab(targetId, getLastTextOp, [String(message.selector ?? "")]));
        return;

      case "GET_TEXT":
        ctx.sendResult(id, await ctx.runInTab(targetId, getTextOp, [String(message.selector ?? "")]));
        return;

      case "GET_HTML": {
        const result = objectResult("GET_HTML", await ctx.runInTab(targetId, getHtmlOp, [String(message.selector ?? "")]));
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "GET_BODY_INCLUDES":
        ctx.sendResult(id, await ctx.runInTab(targetId, bodyIncludesOp, [String(message.text)]));
        return;

      case "PROBE_SELECTORS":
        if (!selectors) throw new Error(`Unknown platform: ${String(platform)}`);
        ctx.sendResult(id, await ctx.runInTab(targetId, probeSelectorsOp, [selectors]));
        return;

      case "PROBE_MOUNTED":
        ctx.sendResult(id, await ctx.runInTab(targetId, probeMountedOp, [String(message.composer)]));
        return;

      case "PROBE_READY":
        ctx.sendResult(id, await ctx.runInTab(targetId, probeReadyOp, [String(message.composer), String(message.send)]));
        return;

      case "PROBE_QUIET":
        ctx.sendResult(id, await ctx.runInTab(targetId, probeQuietOp, []));
        return;

      case "PROBE_COMPOSER_TEXT":
        ctx.sendResult(id, await ctx.runInTab(targetId, probeComposerTextOp, [String(message.selector)]));
        return;

      case "DIAGNOSE": {
        if (!selectors) throw new Error(`Unknown platform: ${String(platform)}`);
        const result = objectResult("DIAGNOSE", await ctx.runInTab(targetId, diagnoseOp, [selectors]));
        let windowState: string | null = null;
        try {
          const tab = await api.tabs.get(targetId);
          if (tab.windowId !== undefined) {
            const window = await api.windows.get(tab.windowId, { populate: false });
            windowState = window.state ?? null;
          }
        } catch {
          windowState = null;
        }
        const webMcpAvailable = await ctx
          .runInTab(targetId, () => typeof (document as unknown as { modelContext?: unknown }).modelContext !== "undefined", [])
          .catch(() => false);
        ctx.sendResult(id, { ...result, windowState, buildId: ctx.buildId, webMcpAvailable });
        return;
      }

      case "READ_THREAD": {
        if (!selectors) throw new Error(`Unknown platform: ${String(platform)}`);
        ctx.sendResult(id, objectResult("READ_THREAD", await ctx.runInTab(targetId, readThreadOp, [selectors, Number(message.lastN) || 20])));
        return;
      }

      case "PROBE_STATUS": {
        if (!selectors) throw new Error(`Unknown platform: ${String(platform)}`);
        const status = objectResult(
          "PROBE_STATUS",
          await ctx.runInTab(targetId, statusOp, [selectors, Number(message.beforeTurnCount) || 0]),
        ) as JsonRecord;
        if (status.probeError) throw new Error(`Status probe failed in page: ${String(status.probeError)}`);
        ctx.sendResult(id, status);
        return;
      }

      case "FOCUS":
        ctx.sendResult(id, await ctx.runInTab(targetId, focusOp, [String(message.selector)]));
        return;

      case "CLICK":
        ctx.sendResult(id, await ctx.runInTab(targetId, clickOp, [String(message.selector)]));
        return;

      case "HOVER": {
        const result = objectResult("HOVER", await ctx.runInTab(targetId, hoverOp, [String(message.selector)]));
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "SCROLL": {
        const result = objectResult(
          "SCROLL",
          await ctx.runInTab(targetId, scrollOp, [String(message.mode ?? "by"), Number(message.amount) || 0]),
        );
        ctx.sendResult(id, result);
        return;
      }

      case "SCROLL_TO": {
        const result = objectResult("SCROLL_TO", await ctx.runInTab(targetId, scrollToElementOp, [String(message.selector)]));
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "WAIT_FOR_SELECTOR": {
        const timeout = Math.min(Number(message.timeoutMs) || 8_000, 10_000);
        const result = objectResult(
          "WAIT_FOR_SELECTOR",
          await ctx.runInTab(targetId, waitForSelectorOp, [String(message.selector), timeout]),
        );
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "SELECT_OPTION": {
        const result = objectResult(
          "SELECT_OPTION",
          await ctx.runInTab(targetId, selectOptionOp, [String(message.selector), String(message.value)]),
        );
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "RELOAD":
        await ctx.runInTab(targetId, reloadOp, []);
        ctx.sendResult(id, { ok: true });
        return;

      case "PROBE_CONTINUATION": {
        const res = await sendToTabContent(api, targetId, { type: "CONTINUE_TURN", platform }).catch(() => ({ found: false }));
        ctx.sendResult(id, { hasContinuation: Boolean(res?.found), triggerSelector: null });
        return;
      }

      case "PROBE_DOWNLOADS": {
        const res = await sendToTabContent(api, targetId, { type: "PROBE_DOWNLOADS", platform }).catch(() => ({ downloads: [] }));
        ctx.sendResult(id, res?.downloads ?? []);
        return;
      }

      case "INSPECT_CANVAS": {
        const res = await sendToTabContent(api, targetId, { type: "INSPECT_CANVAS", platform }).catch(() => ({ canvas: null }));
        ctx.sendResult(id, res?.canvas ?? null);
        return;
      }

      case "START_NEW_CHAT": {
        const result = objectResult("START_NEW_CHAT", await ctx.runInTab(targetId, startNewChatOp, [String(message.baseUrl || "")]));
        ctx.sendResult(id, result);
        return;
      }

      case "FILL_TEXT": {
        const result = objectResult(
          "FILL_TEXT",
          await ctx.runInTab(targetId, fillTextOp, [String(message.selector), String(message.text)]),
        );
        if (!result?.ok) ctx.sendError(id, "not-ready", result?.error || "Composer did not accept the text", true);
        else ctx.sendResult(id, result);
        return;
      }

      case "TYPE_TEXT": {
        const result = objectResult(
          "TYPE_TEXT",
          await ctx.runInTab(targetId, typeTextOp, [String(message.selector), String(message.text), Boolean(message.submit)]),
        );
        if (result.ok === false) throw new Error(String(result.error));
        ctx.sendResult(id, result);
        return;
      }

      case "TRIGGER_CONTINUATION":
        ctx.sendResult(id, objectResult("TRIGGER_CONTINUATION", await ctx.runInTab(targetId, triggerContinuationOp, [])));
        return;

      case "APPLY_TOGGLES": {
        const selector = String(message.selector ?? "");
        const selectedClass = String(message.selectedClass ?? "");
        const toggles = (message.toggles ?? {}) as Record<string, { label: string; selected: boolean }>;
        const result = objectResult(
          "APPLY_TOGGLES",
          await ctx.runInTab(targetId, applyTogglesOp, [selector, selectedClass, toggles]),
        );
        ctx.sendResult(id, result);
        return;
      }

      case "APPLY_MODE_AND_TOGGLES": {
        const payload = {
          platform: typeof message.platform === "string" ? message.platform : undefined,
          tier: typeof message.tier === "string" ? message.tier : undefined,
          tools: Array.isArray(message.tools) ? (message.tools as string[]) : [],
          think: typeof message.think === "boolean" ? message.think : undefined,
          search: typeof message.search === "boolean" ? message.search : undefined,
        };
        const result = objectResult(
          "APPLY_MODE_AND_TOGGLES",
          await ctx.runInTab(targetId, applyModeAndTogglesOp, [payload]),
        );
        ctx.sendResult(id, result);
        return;
      }

      case "WAKE_BACKGROUND_TAB": {
        const wakeMode = message.wakeMode === "cdp" ? "cdp" : "none";
        if (wakeMode === "cdp") {
          await wakeBackgroundTabCdp(api, targetId);
          ctx.sendResult(id, { ok: true, mode: "cdp-zero-focus" });
          return;
        }
        await api.tabs.update(targetId, { autoDiscardable: false } as never).catch(() => undefined);
        ctx.sendResult(id, { ok: true, mode: "mv3-passive" });
        return;
      }

      case "PRESS_KEY":
        ctx.sendResult(id, await ctx.runInTab(targetId, pressKeyOp, [String(message.selector), String(message.key)]));
        return;

      case "TRUSTED_FILL": {
        // Rich-text editors ignore DOM-only text injection for submit gating:
        // the visible text changes but the editor state stays empty. Clear via
        // the DOM, place the caret, then type through the browser input pipeline.
        const selector = String(message.selector);
        const text = String(message.text ?? "");

        const inject = async (): Promise<boolean> => {
          await sendTrustedText(api, targetId, text);
          return Boolean(await ctx.runInTab(targetId, probeComposerTextOp, [selector]));
        };

        await ctx.runInTab(targetId, fillTextOp, [selector, ""]);
        await ctx.runInTab(targetId, focusEndOp, [selector]);
        let injected = await inject();

        if (!injected && text.length > 0) {
          // A background tab can refuse browser-level injection. Activating is
          // the only way to prove the composer accepts trusted input, so it is
          // a retry rather than the default path.
          await focusTab(api, targetId);
          await ctx.runInTab(targetId, fillTextOp, [selector, ""]);
          await ctx.runInTab(targetId, focusEndOp, [selector]);
          injected = await inject();
        }

        if (!injected && text.length > 0) {
          const fallback = objectResult("TRUSTED_FILL", await ctx.runInTab(targetId, typeTextOp, [selector, text, false]));
          ctx.sendResult(id, { ok: fallback.ok !== false, trusted: false, fellBack: true });
          return;
        }

        ctx.sendResult(id, { ok: true, trusted: true });
        return;
      }

      case "TRUSTED_KEY":
        await sendTrustedKey(api, targetId, String(message.key || "Enter"));
        ctx.sendResult(id, { ok: true, trusted: true, key: String(message.key || "Enter") });
        return;

      case "TRUSTED_TYPE":
        await sendTrustedText(api, targetId, String(message.text ?? ""));
        ctx.sendResult(id, { ok: true, trusted: true });
        return;

      default:
        ctx.sendError(id, "unsupported", `Unknown command: ${type}`, false);
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    const code = text.includes("not found")
      ? "tab-not-found"
      : text.includes("timed out")
        ? "timeout"
        : text.includes("debugger")
          ? "unsupported"
          : "internal";
    ctx.sendError(id, code, text, code === "timeout");
  }
}
