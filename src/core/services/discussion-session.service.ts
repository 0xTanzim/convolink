import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { CodeBlock, ConversationTurn, PlatformId } from "../ports/platform.port.js";
import type { MentorSessionRecord, SessionPointerStorePort, WorkspaceSinkPort } from "../ports/storage.port.js";
import type { ContextCompilerPort } from "../ports/compiler.port.js";
import { resolveWorkspaceScope } from "./workspace-scope.js";

export interface RecordExchangeInput {
  readonly sessionName?: string;
  readonly workDir?: string;
  readonly platform: PlatformId;
  readonly threadId: string;
  readonly threadUrl: string;
  readonly targetId?: string;
  readonly clientId?: string;
  readonly title: string;
  readonly prompt: string;
  readonly answer: string;
  readonly codeBlocks: readonly CodeBlock[];
  readonly turnHash: string;
  readonly truncated?: boolean;
  readonly riskLabels?: readonly string[];
  readonly preserveActiveSession?: boolean;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function parsePriorContext(markdown: string): {
  settledDecisions: string[];
  activeInvariants: string[];
  discardedApproaches: string[];
} {
  const result = { settledDecisions: [] as string[], activeInvariants: [] as string[], discardedApproaches: [] as string[] };
  let section: keyof typeof result | null = null;
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (line === "## Settled Decisions") section = "settledDecisions";
    else if (line === "## Active Invariants") section = "activeInvariants";
    else if (line === "## Rejected Approaches") section = "discardedApproaches";
    else if (line.startsWith("## ")) section = null;
    else if (section && line.startsWith("- ")) result[section].push(line.slice(2).trim());
  }
  return result;
}

/**
 * Manages sticky workspace mentor sessions (`.convo/session.json`) and keeps
 * `.convo/CONTEXT.md` synchronized so terminal agents survive compactions.
 */
export class DiscussionSessionService {
  constructor(
    private readonly store: SessionPointerStorePort,
    private readonly compiler: ContextCompilerPort & {
      compile(params: Parameters<ContextCompilerPort["compile"]>[0] & {
        prior?: {
          readonly settledDecisions?: readonly string[];
          readonly activeInvariants?: readonly string[];
          readonly discardedApproaches?: readonly string[];
        };
      }): ReturnType<ContextCompilerPort["compile"]>;
    },
    private readonly sink: WorkspaceSinkPort,
  ) {}

  public async getSession(sessionName?: string, workDir?: string): Promise<MentorSessionRecord | null> {
    return this.store.getActiveWorkspaceSession(sessionName, workDir);
  }

  public async recordExchange(input: RecordExchangeInput): Promise<MentorSessionRecord> {
    const sessionName = input.sessionName ?? "default";
    const workDir = input.workDir ?? process.cwd();
    const existing = await this.store.getActiveWorkspaceSession(sessionName, workDir);
    const turnCount = (existing?.turnCount ?? 0) + 1;
    const now = new Date().toISOString();
    const existingContext = await fs.promises
      .readFile(this.sessionContextPath(workDir, sessionName), "utf8")
      .catch(() =>
        sessionName === "default"
          ? fs.promises.readFile(path.join(workDir, ".convo", "CONTEXT.md"), "utf8").catch(() => "")
          : "",
      );
    const prior = existingContext ? parsePriorContext(existingContext) : undefined;

    const quarantined = Boolean(input.truncated || input.riskLabels?.includes("potential_prompt_injection"));
    const turns: ConversationTurn[] = [
      { turnIndex: turnCount * 2 - 2, role: "user", markdownContent: input.prompt, codeBlocks: [], contentHash: sha256(input.prompt) },
      { turnIndex: turnCount * 2 - 1, role: "assistant", markdownContent: input.answer, codeBlocks: [...input.codeBlocks], contentHash: input.turnHash },
    ];

    let contextHash = existing?.lastContextHash ?? "";
    if (!quarantined) {
      const packet = this.compiler.compile({
        projectId: path.basename(workDir),
        threadId: input.threadId,
        platform: input.platform,
        layoutVariant: "v3",
        turns,
        ...(prior ? { prior } : {}),
      });

      const scope = resolveWorkspaceScope(workDir, sessionName);
      await this.sink.persist(
        [
          { relativePath: path.join("sessions", scope.sessionName, "CONTEXT.md"), language: "markdown", content: packet.markdownBody },
          { relativePath: "CONTEXT.md", language: "markdown", content: packet.markdownBody },
        ],
        { outDir: path.join(workDir, ".convo"), overwrite: true },
      );
      contextHash = packet.packetHash;
    }

    const record: MentorSessionRecord = {
      sessionName,
      platform: input.platform,
      threadId: input.threadId,
      threadUrl: input.threadUrl,
      ...(input.targetId ? { targetId: input.targetId } : {}),
      ...(input.clientId ? { clientId: input.clientId } : {}),
      title: input.title,
      turnCount,
      lastTurnHash: input.turnHash,
      lastPromptHash: sha256(input.prompt),
      lastPromptPreview: input.prompt.trim().replace(/\s+/g, " ").slice(0, 140),
      lastContextHash: contextHash,
      updatedAt: now,
    };

    await this.store.upsertWorkspaceSession(
      { ...record, ...(input.preserveActiveSession ? { preserveActiveSession: true } : {}) } as MentorSessionRecord,
      workDir,
    );
    await this.store.recordBookmark({
      threadId: input.threadId,
      platform: input.platform,
      title: input.title,
      url: input.threadUrl,
      workspacePath: workDir,
      ...(input.clientId ? { clientId: input.clientId } : {}),
      updatedAt: now,
    });

    return record;
  }

  public async buildCompactContext(workDir?: string, sessionName?: string): Promise<string> {
    const dir = workDir ?? process.cwd();
    const sessionFile = await this.store.loadWorkspaceSessionFile(dir);
    const session = await this.store.getActiveWorkspaceSession(sessionName, dir);
    const resolvedSessionName = session?.sessionName ?? sessionName ?? "default";
    const scopedFile = this.sessionContextPath(dir, resolvedSessionName);
    const contextFile = fs.existsSync(scopedFile) ? scopedFile : path.join(dir, ".convo", "CONTEXT.md");
    const brief = await fs.promises.readFile(contextFile, "utf8").catch(() => "");

    if (!session && !brief) {
      return "ConvoLink: No active mentor session in this workspace. Start one with `convo discuss \"<question>\"`.";
    }

    const parts: string[] = [];
    parts.push(
      session
        ? `[ConvoLink Mentor] session=${session.sessionName} platform=${session.platform} thread=${session.threadId} turns=${session.turnCount} url=${session.threadUrl}`
        : `[ConvoLink Mentor] session=${resolvedSessionName}`,
    );
    if (session?.lastPromptPreview) {
      parts.push(`Last Goal: ${session.lastPromptPreview}`);
    }
    const others = Object.values(sessionFile.sessions)
      .filter((s) => s.sessionName !== resolvedSessionName)
      .slice(0, 4);
    if (others.length > 0) {
      parts.push(
        `Other Active Threads: ${others.map((s) => `${s.sessionName}(${s.platform}:${s.threadId})`).join(", ")}`,
      );
    }

    const compactBrief = brief.trim().slice(0, 1200);
    if (compactBrief) parts.push(compactBrief);
    return parts.join("\n");
  }

  private sessionContextPath(workDir: string, sessionName: string): string {
    const scope = resolveWorkspaceScope(workDir, sessionName);
    return path.join(workDir, ".convo", "sessions", scope.sessionName, "CONTEXT.md");
  }
}
