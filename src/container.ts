import * as fs from "node:fs";
import * as path from "node:path";
import { RawCdpAdapter } from "./adapters/browsers/raw-cdp.adapter.js";
import { FirefoxBidiAdapter } from "./adapters/browsers/firefox-bidi.adapter.js";
import { ExtensionBridgeAdapter } from "./adapters/browsers/extension-bridge.adapter.js";
import { DeepSeekDriver } from "./adapters/platforms/deepseek.driver.js";
import { ChatGPTDriver } from "./adapters/platforms/chatgpt.driver.js";
import { GeminiDriver } from "./adapters/platforms/gemini.driver.js";
import { ClaudeDriver } from "./adapters/platforms/claude.driver.js";
import { LockService } from "./core/services/lock.service.js";
import { PolicyService } from "./core/services/policy.service.js";
import { ResponseParserService } from "./core/services/response-parser.service.js";
import { WorkspaceFileSinkAdapter } from "./adapters/storage/workspace-sink.adapter.js";
import { StateJournalService } from "./core/services/journal.service.js";
import { TabManagerService } from "./core/services/tab-manager.service.js";
import { ComparisonCoordinator } from "./core/services/comparison-coordinator.service.js";
import { SessionPointerAdapter } from "./adapters/storage/session-pointer.adapter.js";
import { TransportRegistryAdapter } from "./adapters/browsers/transport-registry.adapter.js";
import { ContextCompilerService } from "./core/services/context-compiler.service.js";
import { DiscussionSessionService } from "./core/services/discussion-session.service.js";
import { AuthMatrixService } from "./core/services/auth-matrix.service.js";
import { fileTabRegistry } from "./adapters/browsers/tab-registry.js";
import { defaultTabReadiness } from "./adapters/platforms/tab-readiness.adapter.js";
import { SessionOrchestrator } from "./core/services/orchestrator.js";
import { BridgeTokenService } from "./core/services/bridge-token.service.js";
import { normalizeBrowserName } from "./core/env/browser-name.js";
import type { BrowserPort, BrowserAdapterId } from "./core/ports/browser.port.js";
import type { ResolvedSetup } from "./core/services/setup/precedence.js";
import type { BrowserBinding } from "./core/ports/config.port.js";
import { CompositeBrowserAdapter } from "./adapters/browsers/composite-browser.adapter.js";
import { createBrowserAdapter } from "./adapters/browsers/browser-factory.js";
import type { PlatformPort } from "./core/ports/platform.port.js";
import type { ThreadStore, WorkspaceSinkPort } from "./core/ports/storage.port.js";

export interface AppContainer {
  /** Releases remote browser sessions (Firefox allows only one). */
  readonly shutdown: () => Promise<void>;
  readonly browser: BrowserPort;
  readonly transportRegistry: TransportRegistryAdapter;
  readonly drivers: readonly PlatformPort[];
  readonly lockService: LockService;
  readonly policyService: PolicyService;
  readonly responseParser: ResponseParserService;
  readonly fileSink: WorkspaceSinkPort;
  readonly journalService: StateJournalService;
  readonly threadStore: ThreadStore;
  readonly sessionPointers: SessionPointerAdapter;
  readonly contextCompiler: ContextCompilerService;
  readonly discussionService: DiscussionSessionService;
  readonly authMatrix: AuthMatrixService;
  readonly tabManager: TabManagerService;
  readonly comparisonCoordinator: ComparisonCoordinator;
  readonly orchestrator: SessionOrchestrator;
}

export interface ContainerOptions {
  /** Resolved once by the caller; the container never reads configuration. */
  readonly resolution?: ResolvedSetup;
  readonly platformBindings?: Partial<Record<import("./core/ports/platform.port.js").PlatformId, BrowserBinding>>;
  readonly cdpEndpoint?: string;
  readonly browser?: BrowserPort;
  readonly transport?: BrowserAdapterId;
  readonly browserName?: string;
  readonly threadStore?: ThreadStore;
  readonly workDir?: string;
}

export function createContainer(options?: ContainerOptions): AppContainer {
  const resolved = options?.resolution;
  let transport: BrowserAdapterId | undefined =
    resolved?.transport ?? options?.transport ?? (process.env.CONVOLINK_TRANSPORT as BrowserAdapterId | undefined);
  if (!transport && options?.browserName) {
    const norm = normalizeBrowserName(options.browserName);
    if (norm.id !== "auto") transport = norm.transport;
  }
  if (!transport) transport = "extension-bridge";

  const defaultPort = transport === "firefox-bidi" ? 9223 : (transport === "extension-bridge" ? 9224 : 9222);
  const port = resolved?.port ?? (options?.cdpEndpoint ? Number(options.cdpEndpoint.match(/:(\d+)/)?.[1] ?? defaultPort) : defaultPort);
  // A dedicated profile can bind a different interface than 127.0.0.1 (for
  // example [::1] when the default profile already owns IPv4 on that port).
  const envHost = process.env.CONVOLINK_HOST;
  const endpoint = envHost
    ? `http://${envHost}:${port}`
    : (resolved?.endpoint ?? options?.cdpEndpoint ?? `http://127.0.0.1:${port}`);

  const transportRegistry = new TransportRegistryAdapter();
  const hasMultiTransport =
    options?.platformBindings &&
    Object.values(options.platformBindings).some((b) => b && b.transport !== transport);
  const browser =
    options?.browser ??
    (hasMultiTransport && options?.platformBindings
      ? new CompositeBrowserAdapter(
          transportRegistry,
          { transport, port, host: envHost ?? "127.0.0.1" },
          options.platformBindings,
        )
      : transportRegistry.resolve({ transport, port, host: envHost ?? "127.0.0.1" }));

  const drivers: readonly PlatformPort[] = [
    new DeepSeekDriver(),
    new ChatGPTDriver(),
    new GeminiDriver(),
    new ClaudeDriver(),
  ];

  const lockService = new LockService();
  const policyService = new PolicyService();
  const responseParser = new ResponseParserService();
  const fileSink: WorkspaceSinkPort = new WorkspaceFileSinkAdapter();
  const journalService = new StateJournalService();
  const sessionPointers = new SessionPointerAdapter();
  const threadStore = options?.threadStore ?? sessionPointers;
  const contextCompiler = new ContextCompilerService();
  const discussionService = new DiscussionSessionService(sessionPointers, contextCompiler, fileSink);
  const authMatrix = new AuthMatrixService();

  const tabManager = new TabManagerService(browser, drivers, lockService, journalService, {
    tabRegistry: fileTabRegistry,
    tabReadiness: defaultTabReadiness,
  });
  const comparisonCoordinator = new ComparisonCoordinator(undefined, tabManager, fileSink);

  const orchestrator = new SessionOrchestrator({
    browser,
    drivers,
    lockService,
    policyGate: policyService,
    responseParser,
    fileSink,
    journalService,
    threadStore,
    tabManager,
    comparisonCoordinator,
  });

  const shutdown = async (): Promise<void> => {
    const port = browser as BrowserPort & { disconnect?: () => Promise<void> };
    await port.disconnect?.().catch(() => {});
    await transportRegistry.shutdownAll();
  };

  return {
    shutdown,
    browser,
    transportRegistry,
    drivers,
    lockService,
    policyService,
    responseParser,
    fileSink,
    journalService,
    threadStore,
    sessionPointers,
    contextCompiler,
    discussionService,
    authMatrix,
    tabManager,
    comparisonCoordinator,
    orchestrator,
  };
}
