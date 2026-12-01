import type { BrowserPort, SessionHandle } from "../ports/browser.port.js";
import type { PlatformPort } from "../ports/platform.port.js";
import type { LockService } from "./lock.service.js";
import type { StateJournalService } from "./journal.service.js";
import type { DiscoveredTab } from "./orchestrator.types.js";
import { findThreadTab, latestManagedTab } from "./tab-plan.js";
import { ConvoError } from "../errors/convo-error.js";
import type { ThreadTarget } from "./setup/thread-target.js";
import type { TabRegistryPort } from "../ports/tab-registry.port.js";

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([
    promise.catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms)),
  ]);
}

export async function captureTabConversation(
  tab: DiscoveredTab,
  driver: PlatformPort,
  handle: SessionHandle,
  browser: BrowserPort,
  tabRegistry: TabRegistryPort,
): Promise<DiscoveredTab> {
  const initialHref = await withDeadline(browser.evaluate<unknown>(handle, "location.href"), 5000);
  if (typeof initialHref !== "string" || !initialHref.startsWith("http")) return tab;

  let href = initialHref;
  let threadId = driver.extractThreadId(href);
  if ((!threadId || threadId === "default") && process.env.NODE_ENV !== "test") {
    const settleDeadline = Date.now() + 1200;
    while (Date.now() < settleDeadline) {
      await new Promise((r) => setTimeout(r, 200));
      const nextHref = await withDeadline(browser.evaluate<unknown>(handle, "location.href"), 1500);
      if (typeof nextHref === "string" && nextHref.startsWith("http")) {
        const nextId = driver.extractThreadId(nextHref);
        if (nextId && nextId !== "default") {
          href = nextHref;
          threadId = nextId;
          break;
        }
      }
    }
  }
  tabRegistry.recordManagedTab({
    targetId: tab.targetId,
    platform: tab.platformId ?? "other",
    url: href,
    threadId,
    createdAt: new Date().toISOString(),
  });
  return { ...tab, url: href, threadId };
}

export async function resolveThreadTab(params: {
  readonly target: ThreadTarget;
  readonly tabs: readonly DiscoveredTab[];
  readonly browser: BrowserPort;
  readonly drivers: readonly PlatformPort[];
  readonly tabRegistry: TabRegistryPort;
  readonly waitUntilUsable: (targetId: string, driver: PlatformPort) => Promise<void>;
  readonly createTab: (url: string) => Promise<DiscoveredTab>;
  readonly closeTab: (targetId: string) => Promise<void>;
}): Promise<DiscoveredTab> {
  const { target, tabs, browser, drivers, tabRegistry } = params;
  const existing = findThreadTab(tabs, target);
  if (existing) return existing;

  const managed = latestManagedTab(tabs, target.platform, (t) => tabRegistry.isManagedTabRef(t));
  if (managed && browser.navigate) {
    const handle = await browser.attach(managed.targetId);
    try {
      await browser.navigate(handle, target.url);
    } finally {
      await browser.detach(handle);
    }
    const driver = drivers.find((d) => d.id === target.platform);
    if (driver) await params.waitUntilUsable(managed.targetId, driver);
    return { ...managed, url: target.url, threadId: target.threadId };
  }

  const created = await params.createTab(target.url);
  if (created.threadId !== null && created.threadId !== target.threadId) {
    await params.closeTab(created.targetId).catch(() => {});
    throw new ConvoError(
      "thread-not-found",
      `Opened ${target.url} but landed on thread '${created.threadId ?? "none"}'.`,
      "Check the conversation URL is still valid and that you are signed in for this profile.",
    );
  }
  return created;
}

export async function undoTabNavigation(
  tab: DiscoveredTab,
  browser: BrowserPort,
  lockService: LockService,
  journalService?: StateJournalService,
): Promise<{ restoredUrl: string } | null> {
  if (!journalService || !browser.navigate) return null;
  const previous = journalService.getPrevious(tab.targetId);
  if (!previous?.url) return null;
  return lockService.withLock(tab.targetId, async () => {
    const handle = await browser.attach(tab.targetId);
    try {
      await browser.navigate!(handle, previous.url!);
      return { restoredUrl: previous.url! };
    } finally {
      await browser.detach(handle);
    }
  });
}

export async function goBackTabNavigation(
  targetId: string,
  browser: BrowserPort,
  lockService: LockService,
): Promise<void> {
  if (!browser.goBack) return;
  await lockService.withLock(targetId, async () => {
    const handle = await browser.attach(targetId);
    try {
      await browser.goBack!(handle);
    } finally {
      await browser.detach(handle);
    }
  });
}
