import type { BrowserPort, SessionHandle } from "../ports/browser.port.js";
import type { PlatformPort } from "../ports/platform.port.js";
import type { PolicyGatePort } from "../ports/policy.port.js";
import type { ThreadStore, WorkspaceSinkPort } from "../ports/storage.port.js";
import type { LockService } from "./lock.service.js";
import type { ResponseParserService } from "./response-parser.service.js";
import type { StateJournalService } from "./journal.service.js";
import type { TabManagerService } from "./tab-manager.service.js";
import type { PlatformSafetyGovernor, SafetyRestrictionCode } from "./platform-safety-governor.js";
import { TabResolver } from "./tab-resolver.js";
import { PlatformDriverNotFoundError } from "../errors/bridge-errors.js";
import type { AskOptions, AskResult, DiscoveredTab } from "./orchestrator.types.js";
import {
  withHostDeadline,
  findDuplicateTurn,
  autoContinueTurn,
  persistTurns,
  recordDuplicateInStore,
  buildDuplicateResult,
} from "./ask-pipeline.helpers.js";

export interface AskPipelineDependencies {
  readonly browser: BrowserPort;
  readonly drivers: readonly PlatformPort[];
  readonly lockService: LockService;
  readonly policyGate: PolicyGatePort;
  readonly tabManager: TabManagerService;
  readonly responseParser?: ResponseParserService;
  readonly fileSink?: WorkspaceSinkPort;
  readonly journalService?: StateJournalService;
  readonly threadStore?: ThreadStore;
  readonly safetyGovernor?: PlatformSafetyGovernor;
  readonly listTabs: () => Promise<DiscoveredTab[]>;
}

export class AskPipelineService {
  constructor(private readonly deps: AskPipelineDependencies) {}

  public async execute(options: AskOptions): Promise<AskResult> {
    const debug = (msg: string) => {
      if (process.env.CONVOLINK_DEBUG === "1") process.stderr.write(`[ask] ${msg}\n`);
    };
    const cadence = options.cadence ?? (process.env.NODE_ENV === "test" ? "fast" : "human");
    if (options.platform) {
      await this.deps.safetyGovernor?.beforeRequest(options.platform, { creatingThread: Boolean(options.newChat || options.openTab), cadence });
    }
    debug("start");
    const tabs = await this.deps.listTabs();
    const targetTab = await this.deps.tabManager.resolveOrAutoOpenTab({ ...options, adoptIdleHome: true }, tabs);
    debug(`tab ${targetTab.targetId}`);

    const driver = TabResolver.findDriver(targetTab.url, this.deps.drivers);
    if (!driver) throw new PlatformDriverNotFoundError(targetTab.url);

    const platform = targetTab.platformId ?? undefined;
    const startedAt = Date.now();
    const report = (stage: "prepare" | "filling" | "submitted" | "generating" | "done") =>
      options.progress?.report({ stage, elapsedMs: Date.now() - startedAt, ...(platform ? { platform } : {}) });
    report("prepare");

    if (options.newChat) {
      await this.deps.tabManager.startNewChat(targetTab, driver);
    }

    const sanitized = this.deps.policyGate.sanitizeOutboundPrompt(options.prompt);
    try {
      return await this.deps.lockService.withLock(targetTab.targetId, async (lockHandle) => {
        let sessionHandle: SessionHandle | null = null;
        try {
          debug("lock acquired");
          sessionHandle = await withHostDeadline(
            this.deps.browser.attach(targetTab.targetId), 15_000, "Attaching to the tab did not complete.",
          );
          await withHostDeadline(
            this.deps.browser.keepAliveInBackground(sessionHandle), 5_000, "Background keep-alive did not complete.",
          );

          debug("attached");
          debug("duplicate-check");
          const duplicate = targetTab.isNewlyCreated
            ? null
            : await findDuplicateTurn(this.deps.browser, sessionHandle, driver, sanitized.cleanText);
          if (duplicate) {
            debug("duplicate-found");
            report("done");
            await recordDuplicateInStore(this.deps.threadStore, targetTab, duplicate, sanitized.cleanText);
            return buildDuplicateResult(this.deps, targetTab, duplicate, sanitized, options);
          }

          if (options.toggles && driver.applyToggles) {
            await driver.applyToggles(sessionHandle, this.deps.browser, options.toggles);
          }

          report("filling");
          debug("submitting");
          let currentTurn: import("../ports/platform.port.js").ConversationTurn | undefined;
          let elapsedMs = 0;
          let wasTruncated = false;
          const timeoutMs = options.timeoutMs ?? 300_000;

          if (this.deps.browser.submitAndStream && !options.files?.length) {
            try {
              const beforeState = targetTab.isNewlyCreated
                ? { turns: [] }
                : await driver.readThread(sessionHandle, this.deps.browser, { lastNTurns: 2 }).catch(() => ({ turns: [] }));
              const prevTurns = beforeState.turns;
              const lastAssistant = [...prevTurns].reverse().find((t) => t.role === "assistant");
              report("submitted");
              report("generating");
              let notifiedSubmitted = false;
              const notifySubmitted = () => {
                if (notifiedSubmitted) return;
                notifiedSubmitted = true;
                options.onSubmitted?.();
              };
              const streamed = await this.deps.browser.submitAndStream(sessionHandle, {
                platform: driver.id, prompt: sanitized.cleanText, timeoutMs, cadence,
                prevTurnCount: prevTurns.length, prevLastHash: lastAssistant?.contentHash ?? "",
                onPhase: (phase) => {
                  if (phase === "submitted" || phase === "thinking" || phase === "streaming") notifySubmitted();
                  options.progress?.report({ stage: phase === "thinking" || phase === "streaming" ? "generating" : "submitted", elapsedMs: Date.now() - startedAt, ...(platform ? { platform } : {}) });
                },
                onDelta: (delta) => options.progress?.onDelta?.(delta),
              });
              notifySubmitted();
              elapsedMs = Date.now() - startedAt;
              wasTruncated = Boolean(streamed.truncated);
              currentTurn = { turnIndex: streamed.turnCount, role: "assistant", markdownContent: streamed.answerMarkdown, codeBlocks: streamed.codeBlocks, contentHash: streamed.turnHash };
              if (options.autoContinue !== false) {
                currentTurn = await autoContinueTurn(this.deps, sessionHandle, driver, currentTurn, timeoutMs, lockHandle);
              }
              report("done");
            } catch (pushErr) {
              if ((pushErr as { code?: string })?.code !== "extension-unsupported") throw pushErr;
            }
          }
          if (!currentTurn) {
            const fingerprint = await driver.submitPrompt(sessionHandle, this.deps.browser, sanitized.cleanText);
            debug("submitted");
            report("submitted");
            report("generating");
            debug("awaiting-completion");
            const completion = await withHostDeadline(
              driver.awaitCompletion(sessionHandle, this.deps.browser, fingerprint, timeoutMs),
              timeoutMs + 10_000,
              "Model generation did not settle in time.",
            );
            debug("completed");
            report("done");
            elapsedMs = completion.elapsedMs;
            currentTurn = options.autoContinue !== false
              ? await autoContinueTurn(this.deps, sessionHandle, driver, completion.turn, timeoutMs, lockHandle)
              : completion.turn;
          }

          const resolvedTab = await this.deps.tabManager.captureConversation(targetTab, driver, sessionHandle);

          const canvasDocument = driver.inspectCanvas ? await driver.inspectCanvas(sessionHandle, this.deps.browser) : null;
          const parsedExtras = this.deps.responseParser
            ? this.deps.responseParser.parse(currentTurn.markdownContent, currentTurn.codeBlocks)
            : { snippets: [], mermaidBlocks: [] };

          this.deps.journalService?.record({
            targetId: resolvedTab.targetId, platformId: resolvedTab.platformId,
            url: resolvedTab.url, threadId: resolvedTab.threadId, action: "ask",
          });

          await persistTurns(this.deps.threadStore, resolvedTab, sanitized.cleanText, currentTurn);
          await this.deps.safetyGovernor?.recordSuccess(driver.id, { createdThread: Boolean(targetTab.isNewlyCreated || options.newChat) });

          return {
            tab: resolvedTab, turn: currentTurn, elapsedMs,
            riskLabels: this.deps.policyGate.classifyInboundResponse(currentTurn.markdownContent),
            redactedSecretsCount: sanitized.redactedCount,
            ...(parsedExtras.snippets.length > 0 ? { snippets: parsedExtras.snippets } : {}),
            ...(parsedExtras.mermaidBlocks.length > 0 ? { mermaidBlocks: parsedExtras.mermaidBlocks } : {}),
            ...(wasTruncated ? { truncated: true } : {}),
            canvasDocument,
          };
        } finally {
          if (sessionHandle) await this.deps.browser.detach(sessionHandle);
        }
      });
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "account-restricted" || code === "challenge-detected" || code === "rate-limited") {
        await this.deps.safetyGovernor?.recordRestriction(driver.id, code as SafetyRestrictionCode, (err as Error).message);
      } else if (targetTab.isNewlyCreated) {
        await this.deps.tabManager.closeTab(targetTab.targetId).catch(() => {});
      }
      throw err;
    }
  }
}
