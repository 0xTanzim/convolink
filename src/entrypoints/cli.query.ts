import type { createContainer } from "../container.js";
import { parseAskArgs, parseCompareArgs, readStdin } from "./cli.args.js";
import { BrowserLauncherService } from "../adapters/browsers/browser-launcher.js";
import { DaemonClient } from "../adapters/daemon/daemon-client.js";
import type { AskResult } from "../core/services/orchestrator.types.js";
import type { ComparisonReport } from "../core/services/comparison.types.js";
import { printJson, printError, successEnvelope, failureEnvelope } from "./cli.output.js";
import { ConvoError, fromIpcFailure } from "../core/errors/convo-error.js";
import { isContinuableThread, parseThreadList, parseThreadUrl, type ThreadTarget } from "../core/services/setup/thread-target.js";
import type { PlatformId } from "../core/ports/platform.port.js";
import { buildPlatformChoiceElicitation } from "../core/services/elicitation-contract.js";
import { promptInteractiveOptions } from "./ui/interactive-prompt.js";
import { SessionPointerAdapter } from "../adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../adapters/storage/workspace-sink.adapter.js";
import { loadAttachedFilesContext } from "./file-context.js";

type Orchestrator = ReturnType<typeof createContainer>["orchestrator"];
export interface OutputFlags {
  readonly json: boolean;
}

export async function handleAsk(
  orchestrator: Orchestrator,
  args: string[],
  flags: OutputFlags = { json: false },
): Promise<number> {
  const parsed = parseAskArgs(args);
  const prompt = parsed.prompt || (await readStdin());

  if (!prompt.trim()) return fail(flags, "ask", new ConvoError("internal", "Prompt is required.", "Pass the prompt as an argument or pipe it via stdin."));

  if (parsed.launch) {
    await new BrowserLauncherService().ensureBrowserRunning({
      profilePath: parsed.profile,
      browser: parsed.browser,
    });
  }

  const thread = parsed.threadRaw ? requireThread(parsed.threadRaw) : undefined;
  const attachedBlocks = parsed.files?.length ? loadAttachedFilesContext(parsed.files) : [];
  const fullPrompt = attachedBlocks.length > 0 ? `${prompt}\n\n${attachedBlocks.join("\n\n")}` : prompt;

  if (await shouldUseDaemon(parsed.launch)) {
    const daemonClient = new DaemonClient();
    try {
      const res = await daemonClient.sendRequest<AskResult>("ask", {
        prompt: fullPrompt, platform: parsed.platform, targetId: parsed.targetId,
        timeoutMs: parsed.timeoutMs, toggles: parsed.toggles,
        autoContinue: parsed.autoContinue, newChat: parsed.newChat, openTab: parsed.openTab,
        threadUrl: parsed.threadRaw,
      }, Math.max((parsed.timeoutMs ?? 180_000) + 60_000, 300_000));
      if (!res.ok) throw fromIpcFailure(res.code, res.error);
      return emitAsk(res.result!, flags);
    } catch (error) {
      return fail(flags, "ask", error);
    }
  }

  try {
    const result = await orchestrator.ask({
      prompt: fullPrompt,
      platform: parsed.platform,
      targetId: parsed.targetId,
      timeoutMs: parsed.timeoutMs,
      toggles: Object.keys(parsed.toggles).length > 0 ? parsed.toggles : undefined,
      autoContinue: parsed.autoContinue,
      newChat: parsed.newChat,
      openTab: parsed.openTab,
      ...(thread ? { thread } : {}),
      progress: { report: (event) => process.stderr.write(`${JSON.stringify({ type: "progress", ...event })}\n`) },
    });
    return emitAsk(result, flags);
  } catch (error) {
    return fail(flags, "ask", error);
  }
}

function emitAsk(result: AskResult, flags: OutputFlags): number {
  if (flags.json) {
    printJson(successEnvelope("ask", {
      platform: result.tab.platformId,
      tabId: result.tab.targetId,
      text: result.turn.markdownContent,
      elapsedMs: result.elapsedMs,
      snippets: result.snippets ?? [],
      mermaidBlocks: result.mermaidBlocks ?? [],
      riskLabels: result.riskLabels,
      redactedSecretsCount: result.redactedSecretsCount,
    }));
    return 0;
  }

  if (result.redactedSecretsCount > 0) {
    console.error(`🛡️ [PolicyGate] Redacted ${result.redactedSecretsCount} secret(s) from outbound prompt.`);
  }
  if (result.riskLabels.includes("contains_destructive_command")) {
    console.error("⚠️ [PolicyGate Warning] Inbound response contains potentially destructive shell command(s).");
  }
  console.log(result.turn.markdownContent);
  if (result.canvasDocument) console.log(`\n🎨 [Canvas Document] ${result.canvasDocument.title}`);
  return 0;
}

export async function handleCompare(
  orchestrator: Orchestrator,
  args: string[],
  flags: OutputFlags = { json: false },
): Promise<number> {
  const parsed = parseCompareArgs(args);
  const prompt = parsed.prompt || (await readStdin());
  if (!prompt.trim()) return fail(flags, "compare", new ConvoError("internal", "Prompt is required for comparison.", "Pass the prompt as an argument."));

  let platforms = parsed.platforms;
  if (!platforms || platforms.length === 0) {
    const spec = buildPlatformChoiceElicitation({ multiSelect: true });
    if (!flags.json && process.stdin.isTTY && process.stdout.isTTY) {
      const picked = await promptInteractiveOptions(spec.message, spec.options ?? [], { multiSelect: true, minItems: 2 });
      if (!picked || picked.length < 2) return 0;
      platforms = picked as PlatformId[];
    } else {
      return fail(
        flags,
        "compare",
        new ConvoError(
          "selection-unavailable",
          "No platforms specified for comparison.",
          "Prompt the user with `elicitation` options and pass `--platforms <csv>`.",
          { elicitation: spec },
        ),
      );
    }
  }

  if (parsed.launch) {
    await new BrowserLauncherService().ensureBrowserRunning({ profilePath: parsed.profile, browser: parsed.browser });
  }

  try {
    let report: ComparisonReport;
    const threads = parsed.threadsRaw ? requireThreadMap(parsed.threadsRaw) : undefined;
    const attachedBlocks = parsed.files?.length ? loadAttachedFilesContext(parsed.files) : [];
    const fullPrompt = attachedBlocks.length > 0 ? `${prompt}\n\n${attachedBlocks.join("\n\n")}` : prompt;

    if (await shouldUseDaemon(parsed.launch)) {
      const res = await new DaemonClient().sendRequest<ComparisonReport>("compare", {
        prompt: fullPrompt, platforms, mode: parsed.mode,
        timeoutMs: parsed.timeoutMs,
        arbitrate: parsed.arbitrate, arbiter: parsed.arbiter,
        toggles: parsed.toggles,
        threadsRaw: parsed.threadsRaw,
        continueThreads: parsed.continueThreads,
      }, Math.max((parsed.timeoutMs ?? 180_000) * 3, 600_000));
      if (!res.ok) throw fromIpcFailure(res.code, res.error, (res as { elicitation?: import("../core/ports/elicitation.port.js").ElicitationPromptSpec }).elicitation);
      report = res.result!;
    } else {
      report = await orchestrator.compare({
        prompt: fullPrompt, platforms, mode: parsed.mode, timeoutMs: parsed.timeoutMs,
        arbitrate: parsed.arbitrate, arbiter: parsed.arbiter,
        toggles: parsed.toggles,
        ...(threads ? { threads } : {}),
        continueThreads: parsed.continueThreads,
      });
    }
    const svc = new DiscussionSessionService(new SessionPointerAdapter(), new ContextCompilerService(), new WorkspaceFileSinkAdapter());
    for (const r of report.results) {
      if (r.status === "success" && r.turn && isContinuableThread(r.platform, r.tab.threadId)) {
        await svc.recordExchange({
          sessionName: r.platform,
          workDir: process.cwd(),
          platform: r.platform,
          threadId: r.tab.threadId ?? r.tab.targetId,
          threadUrl: r.tab.url,
          targetId: r.tab.targetId,
          title: r.tab.title,
          prompt,
          answer: r.turn.markdownContent,
          codeBlocks: r.turn.codeBlocks,
          turnHash: r.turn.contentHash,
          preserveActiveSession: true,
        }).catch(() => {});
      }
    }
    return emitCompare(report, flags);
  } catch (error) {
    return fail(flags, "compare", error);
  }
}

function emitCompare(report: ComparisonReport, flags: OutputFlags): number {
  const continuableUrls = report.results
    .filter((r) => r.status === "success" && isContinuableThread(r.platform, r.tab.threadId))
    .map((r) => r.tab.url);
  const nextActions = [
    ...report.results
      .filter((r) => r.status === "success" && isContinuableThread(r.platform, r.tab.threadId))
      .map((r) => ({
        command: `convo discuss --session ${r.platform} "<follow-up>" --diff`,
        description: `Continue ${r.platform} thread without re-sending architecture`,
      })),
    ...(continuableUrls.length > 0
      ? [{ command: `convo compare "<follow-up>" --threads ${continuableUrls.join(",")}`, description: "Continue all compared threads together" }]
      : []),
  ];
  if (flags.json) {
    printJson(successEnvelope("compare", {
      comparisonId: report.comparisonId,
      scheduleMode: report.scheduleMode,
      totalDurationMs: report.totalDurationMs,
      fastestPlatform: report.fastestPlatform ?? null,
      arbitration: report.arbitration
        ? {
            arbiterPlatform: report.arbitration.arbiterPlatform,
            status: report.arbitration.status,
            elapsedMs: report.arbitration.elapsedMs,
            text: report.arbitration.turn?.markdownContent ?? null,
            error: report.arbitration.error ?? null,
          }
        : null,
      results: report.results.map((result) => ({
        platform: result.platform,
        status: result.status,
        elapsedMs: result.elapsedMs,
        threadId: result.tab.threadId ?? null,
        threadUrl: isContinuableThread(result.platform, result.tab.threadId) ? result.tab.url : null,
        text: result.turn?.markdownContent ?? null,
        error: result.error ?? null,
      })),
      next_actions: nextActions,
    }));
  } else {
    console.log(report.markdownReport);
  }
  return report.results.some((result) => result.status === "success") ? 0 : 5;
}

async function shouldUseDaemon(launch: boolean): Promise<boolean> {
  if (launch) return false;
  if (await new DaemonClient().isAlive()) return true;
  try {
    const { loadResolution } = await import("./config-context.js");
    const res = await loadResolution();
    if (res.ok && (res.value.transport === "firefox-bidi" || res.value.transport === "extension-bridge")) {
      const { ensureDaemonRunning } = await import("./cli.daemon.js");
      return await ensureDaemonRunning();
    }
  } catch {}
  return false;
}

function fail(flags: OutputFlags, command: string, error: unknown): number {
  if (flags.json) {
    printJson(failureEnvelope(command, error));
    return error instanceof ConvoError ? error.exitCode : 6;
  }
  return printError(error);
}

function requireThread(raw: string): ThreadTarget {
  const parsed = parseThreadUrl(raw);
  if (!parsed.ok) throw new ConvoError(parsed.error.code, parsed.error.message, parsed.error.remediation);
  return parsed.target;
}

function requireThreadMap(raw: string): Partial<Record<PlatformId, ThreadTarget>> {
  const parsed = parseThreadList(raw);
  if (!parsed.ok) throw new ConvoError(parsed.error.code, parsed.error.message, parsed.error.remediation);
  const map: Partial<Record<PlatformId, ThreadTarget>> = {};
  for (const target of parsed.targets) map[target.platform] = target;
  return map;
}
