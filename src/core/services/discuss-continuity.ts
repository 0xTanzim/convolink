import { isContinuableThread } from "./setup/thread-target.js";
import type { PlatformId } from "../ports/platform.port.js";
import type { DiscussionSessionService } from "./discussion-session.service.js";

export interface ResolveDiscussTargetInput {
  readonly svc: DiscussionSessionService;
  readonly workDir?: string;
  readonly sessionName: string;
  readonly requestedPlatform?: PlatformId;
  readonly isNew: boolean;
  readonly cleanSlate?: boolean;
  readonly prompt: string;
}

export interface ResolvedDiscussTarget {
  readonly platform?: PlatformId;
  readonly targetId?: string;
  readonly threadUrl?: string;
  readonly effectiveSessionName: string;
  readonly preservePrimaryActive: boolean;
  readonly hoppedFrom?: PlatformId;
  readonly enrichedPrompt: string;
}

/**
 * Pure session-continuity guard preventing cross-platform thread mixups
 * (e.g. sending ChatGPT threadUrl to DeepSeek) and accidental --new amnesia
 * after agent context compaction.
 */
export async function resolveDiscussTarget(input: ResolveDiscussTargetInput): Promise<ResolvedDiscussTarget> {
  const dir = input.workDir ?? process.cwd();
  const primary = await input.svc.getSession(input.sessionName, dir);
  const targetPlatform = input.requestedPlatform ?? primary?.platform;

  const isHoppingPlatform = Boolean(
    primary && input.requestedPlatform && input.requestedPlatform !== primary.platform,
  );
  const effectiveSessionName = isHoppingPlatform
    ? `${input.sessionName}::${input.requestedPlatform}`
    : input.sessionName;

  const activeRecord = input.isNew
    ? null
    : isHoppingPlatform
    ? await input.svc.getSession(effectiveSessionName, dir)
    : primary;

  const continuableUrl =
    activeRecord && isContinuableThread(activeRecord.platform, activeRecord.threadId)
      ? activeRecord.threadUrl
      : undefined;

  let enrichedPrompt = input.prompt;
  if (isHoppingPlatform && primary && !input.cleanSlate) {
    const compact = await input.svc.buildCompactContext(dir, input.sessionName);
    enrichedPrompt = [
      `[ConvoLink Handover from ${primary.platform} (thread=${primary.threadId})]:`,
      compact,
      "",
      input.prompt,
    ].join("\n");
  } else if (input.isNew && primary && !input.cleanSlate) {
    const compact = await input.svc.buildCompactContext(dir, input.sessionName);
    enrichedPrompt = [
      `[ConvoLink Prior Workspace Grounding (prev=${primary.platform}:${primary.threadId})]:`,
      compact,
      "",
      input.prompt,
    ].join("\n");
  }

  return {
    ...(targetPlatform ? { platform: targetPlatform } : {}),
    ...(activeRecord?.targetId ? { targetId: activeRecord.targetId } : {}),
    ...(continuableUrl ? { threadUrl: continuableUrl } : {}),
    effectiveSessionName,
    preservePrimaryActive: isHoppingPlatform,
    ...(isHoppingPlatform && primary ? { hoppedFrom: primary.platform } : {}),
    enrichedPrompt,
  };
}
