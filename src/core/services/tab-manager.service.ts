import type { BrowserPort, SessionHandle } from "../ports/browser.port.js";
import type { PlatformId, PlatformPort } from "../ports/platform.port.js";
import type { LockService } from "./lock.service.js";
import type { StateJournalService } from "./journal.service.js";
import type { DiscoveredTab } from "./orchestrator.types.js";
import { TabResolver } from "./tab-resolver.js";
import { latestManagedTab } from "./tab-plan.js";
import { ConvoError } from "../errors/convo-error.js";
import type { ThreadTarget } from "./setup/thread-target.js";
import type { TabRegistryPort } from "../ports/tab-registry.port.js";
import type { TabReadinessPort } from "../ports/tab-readiness.port.js";
import { captureTabConversation, goBackTabNavigation, resolveThreadTab, undoTabNavigation } from "./tab-thread-resolver.js";

export interface TabManagerOptions {
  /** How long a newly created tab may take to become usable. */
  readonly readinessTimeoutMs?: number;
  readonly tabRegistry?: TabRegistryPort;
  readonly tabReadiness?: TabReadinessPort;
}

const DEFAULT_READINESS_TIMEOUT_MS = process.env.NODE_ENV === "test" ? 0 : 20_000;
const noOpTabRegistry: TabRegistryPort = {
  recordManagedTab: () => {}, forgetManagedTab: () => {}, isManagedTab: () => false, isManagedTabRef: () => false,
};

export class TabManagerService {
  private static defaultRegistry: TabRegistryPort = noOpTabRegistry;

  public static setDefaultRegistry(registry: TabRegistryPort): void { this.defaultRegistry = registry; }

  private readonly browser: BrowserPort;
  private readonly drivers: readonly PlatformPort[];
  private readonly lockService: LockService;
  private readonly journalService?: StateJournalService;
  private readonly readinessTimeoutMs: number;
  private readonly tabRegistry: TabRegistryPort;
  private readonly tabReadiness?: TabReadinessPort;

  public constructor(
    browser: BrowserPort,
    drivers: readonly PlatformPort[],
    lockService: LockService,
    journalService?: StateJournalService,
    options: TabManagerOptions = {},
  ) {
    this.browser = browser;
    this.drivers = drivers;
    this.lockService = lockService;
    this.journalService = journalService;
    this.readinessTimeoutMs = options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
    this.tabRegistry = options.tabRegistry ?? TabManagerService.defaultRegistry;
    this.tabReadiness = options.tabReadiness;
  }

  private async waitUntilUsable(targetId: string, driver: PlatformPort): Promise<void> {
    if (this.readinessTimeoutMs <= 0 || !this.tabReadiness) return;
    const handle: SessionHandle = { sessionId: `ready-${targetId}`, targetId, adapterId: this.browser.id };
    await this.tabReadiness.waitUntilUsable(this.browser, handle, driver, this.readinessTimeoutMs);
  }

  public async captureConversation(
    tab: DiscoveredTab,
    driver: PlatformPort,
    handle: SessionHandle,
  ): Promise<DiscoveredTab> {
    return captureTabConversation(tab, driver, handle, this.browser, this.tabRegistry);
  }

  public async createTab(platformOrUrl: PlatformId | string, options?: { readonly clientId?: string }): Promise<DiscoveredTab> {
    if (!this.browser.createTab) {
      throw new Error(`Transport ${this.browser.id} does not support createTab`);
    }

    const trimmed = platformOrUrl.trim();
    if (!trimmed || trimmed === "about:blank" || trimmed === "about:newtab") {
      throw new ConvoError("invalid-argument", "Refusing to create a blank or empty browser tab.", "Provide a valid platform or https:// URL.");
    }
    const isUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://");
    const driver = this.drivers.find((d) => d.id === trimmed || d.matchesUrl(trimmed));
    const url = isUrl ? trimmed : (driver ? driver.getBaseUrl() : trimmed);
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      throw new ConvoError("invalid-argument", `Invalid target URL for createTab: '${trimmed}'.`, "Provide a supported platform id or https:// URL.");
    }

    const tabDesc = await this.browser.createTab(url, options);
    if (driver) {
      try {
        await this.waitUntilUsable(tabDesc.targetId, driver);
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code !== "login-required" && code !== "challenge-detected") {
          await this.browser.closeTab?.(tabDesc.targetId).catch(() => {});
        }
        throw err;
      }
    }

    const platform = driver?.id ?? null;
    const threadId = driver ? driver.extractThreadId(tabDesc.url) : null;
    this.journalService?.record({
      targetId: tabDesc.targetId, platformId: platform, url: tabDesc.url, threadId, action: "open_tab",
    });
    this.tabRegistry.recordManagedTab({
      targetId: tabDesc.targetId, platform: platform ?? "other", url: tabDesc.url, threadId, createdAt: new Date().toISOString(),
    });

    return {
      targetId: tabDesc.targetId, title: tabDesc.title, url: tabDesc.url, platformId: platform, threadId, isNewlyCreated: true,
    };
  }

  public async closeTab(targetId: string): Promise<void> {
    if (!this.browser.closeTab) {
      throw new Error(`Transport ${this.browser.id} does not support closeTab`);
    }
    await this.browser.closeTab(targetId);
    this.tabRegistry.forgetManagedTab(targetId);
  }

  public async startNewChat(tab: DiscoveredTab, driver: PlatformPort): Promise<void> {
    await this.lockService.withLock(tab.targetId, async () => {
      this.journalService?.record({
        targetId: tab.targetId, platformId: tab.platformId,
        url: tab.url, threadId: tab.threadId, action: "new_chat",
      });
      const sessionHandle = await this.browser.attach(tab.targetId);
      try {
        if (driver.startNewChat) {
          await driver.startNewChat(sessionHandle, this.browser);
          // Give SPA/full-page navigation triggered by click/location.href time to
          // start unloading before waitUntilUsable probes the composer.
          await new Promise((r) => setTimeout(r, process.env.NODE_ENV === "test" ? 0 : 450));
        } else {
          await this.browser.navigate?.(sessionHandle, driver.getBaseUrl());
        }
        await this.waitUntilUsable(tab.targetId, driver);
      } finally {
        await this.browser.detach(sessionHandle);
      }
    });
  }

  public async resolveOrAutoOpenTab(
    options: { targetId?: string; platform?: PlatformId; prompt?: string; openTab?: boolean; thread?: ThreadTarget; adoptIdleHome?: boolean },
    tabs: DiscoveredTab[],
  ): Promise<DiscoveredTab> {
    if (options.targetId && !options.thread) return TabResolver.resolveTargetTab(options, tabs);
    if (options.openTab) {
      if (!options.platform) {
        throw new ConvoError("invalid-argument", "Platform is required with --open-tab.", "Pass -p <chatgpt|claude|deepseek|gemini>.");
      }
      return this.createTab(options.platform);
    }
    if (options.thread) {
      if (options.targetId) {
        const byId = tabs.find((t) => t.targetId === options.targetId);
        if (byId && (byId.threadId === options.thread.threadId || byId.url === options.thread.url)) {
          return byId;
        }
      }
      return this.resolveThread(options.thread, tabs);
    }

    const hasDriver = options.platform ? this.drivers.some((d) => d.id === options.platform) : false;
    if (options.platform && hasDriver && this.browser.createTab) {
      const managed = latestManagedTab(tabs, options.platform, (t) => this.tabRegistry.isManagedTabRef(t));
      if (managed) return managed;
      if (options.adoptIdleHome) {
        const idleHome = tabs.find(
          (t) => t.platformId === options.platform && t.threadId === null && !this.lockService.isLocked?.(t.targetId),
        );
        if (idleHome) {
          this.tabRegistry.recordManagedTab({ targetId: idleHome.targetId, platform: idleHome.platformId ?? options.platform, url: idleHome.url, threadId: null, createdAt: new Date().toISOString() });
          return idleHome;
        }
      }
      return this.createTab(options.platform);
    }

    return TabResolver.resolveTargetTab(options, tabs);
  }

  private resolveThread(target: ThreadTarget, tabs: readonly DiscoveredTab[]): Promise<DiscoveredTab> {
    return resolveThreadTab({
      target, tabs, browser: this.browser, drivers: this.drivers, tabRegistry: this.tabRegistry,
      waitUntilUsable: (id, d) => this.waitUntilUsable(id, d), createTab: (url) => this.createTab(url), closeTab: (id) => this.closeTab(id),
    });
  }

  public undo(tab: DiscoveredTab): Promise<{ restoredUrl: string } | null> {
    return undoTabNavigation(tab, this.browser, this.lockService, this.journalService);
  }

  public goBack(targetId: string): Promise<void> {
    return goBackTabNavigation(targetId, this.browser, this.lockService);
  }
}
