import type { SessionOrchestrator } from "../core/services/orchestrator.js";
import type { PlatformId, ReasoningMode, ToggleOptions } from "../core/ports/platform.port.js";
import { PromptPacketBuilder } from "../core/services/prompt-packet.builder.js";
import { isContinuableThread, parseThreadUrl, type ThreadTarget } from "../core/services/setup/thread-target.js";
import { SessionPointerAdapter } from "../adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../adapters/storage/workspace-sink.adapter.js";
import type { ExecuteToolOptions, McpToolExecutionResult } from "./mcp.tools.types.js";
import { buildPlatformChoiceElicitation } from "../core/services/elicitation-contract.js";
import { ConvoError } from "../core/errors/convo-error.js";
import { loadAttachedFilesContext } from "./file-context.js";
import { resolveDiscussTarget } from "../core/services/discuss-continuity.js";

export function threadFrom(raw: unknown): ThreadTarget | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const parsed = parseThreadUrl(raw);
  if (!parsed.ok) throw new Error(`${parsed.error.message} ${parsed.error.remediation}`);
  return parsed.target;
}

export function threadsFrom(raw: unknown): Partial<Record<PlatformId, ThreadTarget>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const map: Partial<Record<PlatformId, ThreadTarget>> = {};
  for (const [platform, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const parsed = parseThreadUrl(value);
    if (!parsed.ok) throw new Error(`${parsed.error.message} ${parsed.error.remediation}`);
    if (parsed.target.platform !== platform) {
      throw new Error(`${value} is a ${parsed.target.platform} URL, not ${platform}.`);
    }
    map[platform as PlatformId] = parsed.target;
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

export async function handleAsk(
  orchestrator: SessionOrchestrator,
  args: Record<string, unknown>,
  workDir: string | undefined,
  options?: ExecuteToolOptions,
): Promise<McpToolExecutionResult> {
  const prompt = typeof args.prompt === "string" ? args.prompt : String(args.prompt ?? "");
  if (!prompt.trim()) {
    return {
      text: "Error: 'prompt' must not be empty.",
      isError: true,
      structured: {
        error: {
          code: "invalid-argument",
          message: "'prompt' must not be empty.",
          remediation: "Provide a non-empty prompt string.",
        },
      },
    };
  }
  const platform = typeof args.platform === "string" ? (args.platform as PlatformId) : undefined;
  const targetId = typeof args.targetId === "string" ? args.targetId : undefined;
  const files = Array.isArray(args.files) ? (args.files.filter((f): f is string => typeof f === "string")) : undefined;
  const sessionName = typeof args.session === "string" && args.session.trim() ? args.session.trim() : "default";
  const includeDiff = args.diff === true;
  const cleanSlate = args.cleanSlate === true;
  const cadence = args.cadence === "fast" || args.cadence === "human" ? args.cadence : undefined;
  const newChat = typeof args.newChat === "boolean" ? args.newChat : undefined;
  const openTab = typeof args.openTab === "boolean" ? args.openTab : undefined;
  const think = typeof args.think === "boolean" ? args.think : undefined;
  const search = typeof args.search === "boolean" ? args.search : undefined;
  const deepResearch = typeof args.deepResearch === "boolean" ? args.deepResearch : undefined;
  const tier = typeof args.tier === "string" ? (args.tier as ToggleOptions["tier"]) : undefined;
  const mode = typeof args.mode === "string" ? (args.mode as ReasoningMode) : undefined;

  const attachedBlocks = files?.length ? loadAttachedFilesContext(files, workDir) : [];
  if (includeDiff && workDir) {
    const diffProc = Bun.spawnSync(["git", "diff", "HEAD"], { cwd: workDir });
    if (diffProc.exitCode === 0) {
      const rawDiff = diffProc.stdout.toString().trim();
      if (rawDiff) attachedBlocks.unshift(`\`\`\`diff\n${rawDiff.slice(0, 48_000)}\n\`\`\``);
    }
  }

  const svc = workDir
    ? new DiscussionSessionService(new SessionPointerAdapter(), new ContextCompilerService(), new WorkspaceFileSinkAdapter())
    : undefined;
  const continuity = svc && workDir
    ? await resolveDiscussTarget({
        svc,
        workDir,
        sessionName,
        requestedPlatform: platform,
        isNew: Boolean(newChat),
        cleanSlate,
        prompt,
      })
    : undefined;

  const fullPrompt = PromptPacketBuilder.build({
    prompt: continuity?.enrichedPrompt ?? prompt,
    mode,
    attachedBlocks,
  });

  const toggles: ToggleOptions = {
    ...(think !== undefined ? { think } : {}),
    ...(search !== undefined ? { search } : {}),
    ...(deepResearch !== undefined ? { deepResearch } : {}),
    ...(tier !== undefined ? { tier } : {}),
  };

  const explicitThread = threadFrom(args.threadUrl);
  const continuityThread = !explicitThread && continuity?.threadUrl ? threadFrom(continuity.threadUrl) : undefined;
  const thread = explicitThread ?? continuityThread;
  const res = await orchestrator.ask({
    prompt: fullPrompt,
    platform: platform ?? continuity?.platform,
    targetId: targetId ?? continuity?.targetId,
    newChat: Boolean(newChat) && !continuity?.targetId,
    openTab,
    ...(cadence ? { cadence } : {}),
    toggles: Object.keys(toggles).length > 0 ? toggles : undefined,
    ...(thread ? { thread } : {}),
    ...(options?.onProgress ? { progress: options.onProgress } : {}),
  });
  if (svc && workDir) {
    await svc.recordExchange({
      sessionName: continuity?.effectiveSessionName ?? sessionName,
      workDir,
      platform: res.tab.platformId ?? platform ?? continuity?.platform ?? "deepseek",
      threadId: res.tab.threadId ?? res.tab.targetId,
      threadUrl: res.tab.url,
      targetId: res.tab.targetId,
      title: res.tab.title,
      prompt,
      answer: res.turn.markdownContent,
      codeBlocks: res.turn.codeBlocks,
      turnHash: res.turn.contentHash,
      riskLabels: res.riskLabels,
      ...(res.truncated ? { truncated: true } : {}),
      ...(continuity?.preservePrimaryActive ? { preserveActiveSession: true } : {}),
    }).catch((err) => {
      if (process.env.CONVOLINK_DEBUG === "1") process.stderr.write(`[mcp] recordExchange failed: ${String(err)}\n`);
    });
  }
  return {
    text: res.turn.markdownContent,
    riskLabels: res.riskLabels,
    redactedSecretsCount: res.redactedSecretsCount,
    structured: {
      platform: res.tab.platformId,
      tabId: res.tab.targetId,
      threadId: res.tab.threadId,
      threadUrl: res.tab.platformId && isContinuableThread(res.tab.platformId, res.tab.threadId) ? res.tab.url : null,
      elapsedMs: res.elapsedMs,
      continued: Boolean(thread) || !newChat,
      text: res.turn.markdownContent,
      snippets: res.snippets ?? [],
      mermaidBlocks: res.mermaidBlocks ?? [],
      riskLabels: res.riskLabels,
      redactedSecretsCount: res.redactedSecretsCount,
    },
  };
}

export async function handleCompare(
  orchestrator: SessionOrchestrator,
  args: Record<string, unknown>,
  _workDir: string | undefined,
  options?: ExecuteToolOptions,
): Promise<McpToolExecutionResult> {
  const prompt = typeof args.prompt === "string" ? args.prompt : String(args.prompt ?? "");
  if (!prompt.trim()) {
    return {
      text: "Error: 'prompt' must not be empty.",
      isError: true,
      structured: {
        error: {
          code: "invalid-argument",
          message: "'prompt' must not be empty.",
          remediation: "Provide a non-empty prompt string.",
        },
      },
    };
  }
  let platforms = Array.isArray(args.platforms) ? (args.platforms as PlatformId[]) : undefined;
  if (!platforms || platforms.length === 0) {
    const spec = buildPlatformChoiceElicitation({ multiSelect: true });
    if (options?.elicitation?.supported) {
      const answer = await options.elicitation.request({
        mode: "form",
        message: spec.message,
        requestedSchema: {
          type: "object",
          properties: {
            platforms: {
              type: "array",
              title: "AI Platforms",
              minItems: 2,
              items: {
                type: "string",
                oneOf: (spec.options ?? []).map((o) => ({ const: o.value, title: o.label })),
              },
            },
          },
          required: ["platforms"],
        },
      });
      if (answer.action !== "accept") {
        return { text: "Comparison cancelled by user.", structured: { cancelled: true } };
      }
      const chosen = Array.isArray(answer.content?.platforms)
        ? (answer.content!.platforms as string[]).filter(Boolean)
        : [];
      if (chosen.length < 2) {
        return { text: "Comparison cancelled: select at least 2 platforms.", structured: { cancelled: true } };
      }
      platforms = chosen as PlatformId[];
    } else {
      throw new ConvoError(
        "selection-unavailable",
        "No platforms specified for comparison.",
        "Prompt the user with the multiple-choice options in `elicitation` and pass `platforms`.",
        { elicitation: spec },
      );
    }
  }
  const arbitrate = typeof args.arbitrate === "boolean" ? args.arbitrate : undefined;
  const arbiter = typeof args.arbiter === "string" ? (args.arbiter as PlatformId) : undefined;
  const files = Array.isArray(args.files) ? args.files.filter((f): f is string => typeof f === "string") : undefined;
  const think = typeof args.think === "boolean" ? args.think : undefined;
  const search = typeof args.search === "boolean" ? args.search : undefined;
  const tier = typeof args.tier === "string" ? (args.tier as ToggleOptions["tier"]) : undefined;
  const attachedBlocks = files?.length ? loadAttachedFilesContext(files, _workDir) : [];
  const fullPrompt = attachedBlocks.length > 0 ? `${prompt}\n\n${attachedBlocks.join("\n\n")}` : prompt;
  const toggles: ToggleOptions = {
    ...(think !== undefined ? { think } : {}),
    ...(search !== undefined ? { search } : {}),
    ...(tier !== undefined ? { tier } : {}),
  };
  const threads = threadsFrom(args.threads);
  const report = await orchestrator.compare({
    prompt: fullPrompt,
    platforms,
    arbitrate,
    arbiter,
    ...(Object.keys(toggles).length > 0 ? { toggles } : {}),
    ...(threads ? { threads } : {}),
    continueThreads: args.continue === true,
  });
  return {
    text: report.markdownReport,
    structured: {
      comparisonId: report.comparisonId,
      durationMs: report.totalDurationMs,
      consensus: report.arbitration?.turn?.markdownContent ?? null,
      platforms: report.results.map((result) => ({
        platform: result.platform,
        status: result.status,
        elapsedMs: result.elapsedMs,
        threadId: result.tab.threadId,
        threadUrl: isContinuableThread(result.platform, result.tab.threadId) ? result.tab.url : null,
      })),
    },
  };
}
