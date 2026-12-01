import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
  MentorSessionRecord,
  SearchResult,
  SessionPointerStorePort,
  ThreadBookmarkRecord,
  ThreadRecord,
  ThreadStore,
  WorkspaceSessionFile,
} from "../../core/ports/storage.port.js";
import type { ConversationTurn, PlatformId } from "../../core/ports/platform.port.js";
import type { ContextPacket } from "../../core/ports/compiler.port.js";

const MAX_BOOKMARKS = 100;
const CONVO_DIR = ".convo";
const SESSION_FILE = "session.json";
const BOOKMARKS_FILE = "sessions.json";
const FILE_MODE = 0o600;

export interface SessionPointerOptions {
  readonly userConfigDir?: string;
}

/**
 * Browser-native session pointer store replacing SQLite turn duplication.
 * Persists lightweight workspace pointers in `.convo/session.json` and
 * bounded URL/title bookmarks in `~/.config/convolink/sessions.json`.
 */
export class SessionPointerAdapter implements SessionPointerStorePort, ThreadStore {
  private readonly userConfigDir: string;

  constructor(options: SessionPointerOptions = {}) {
    this.userConfigDir = options.userConfigDir ?? path.join(os.homedir(), ".config", "convolink");
  }

  public async loadWorkspaceSessionFile(workDir?: string): Promise<WorkspaceSessionFile> {
    const file = path.join(workDir ?? process.cwd(), CONVO_DIR, SESSION_FILE);
    try {
      const raw = await fs.promises.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as Partial<WorkspaceSessionFile>;
      if (parsed && parsed.version === 2 && parsed.sessions && typeof parsed.sessions === "object") {
        return {
          version: 2,
          activeSession: typeof parsed.activeSession === "string" ? parsed.activeSession : "default",
          sessions: parsed.sessions,
        };
      }
    } catch {}
    return { version: 2, activeSession: "default", sessions: {} };
  }

  public async upsertWorkspaceSession(
    record: MentorSessionRecord & { readonly workDir?: string; readonly preserveActiveSession?: boolean },
    workDir?: string,
  ): Promise<void> {
    const resolvedDir = workDir ?? record.workDir ?? process.cwd();
    const dir = path.join(resolvedDir, CONVO_DIR);
    const file = path.join(dir, SESSION_FILE);
    const lockPath = path.join(dir, ".session.lock");
    fs.mkdirSync(dir, { recursive: true });

    let acquired = false;
    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        fs.mkdirSync(lockPath);
        acquired = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 10));
      }
    }

    try {
      const current = await this.loadWorkspaceSessionFile(resolvedDir);
      const nextActive = record.preserveActiveSession ? current.activeSession : record.sessionName;
      const next: WorkspaceSessionFile = {
        version: 2,
        activeSession: nextActive,
        sessions: {
          ...current.sessions,
          [record.sessionName]: record,
        },
      };
      await this.writeAtomic(file, next);
      await this.ensureGitignored(dir, SESSION_FILE);
    } finally {
      if (acquired) {
        try { fs.rmSync(lockPath, { recursive: true, force: true }); } catch {}
      }
    }
  }

  public async getActiveWorkspaceSession(sessionName?: string, workDir?: string): Promise<MentorSessionRecord | null> {
    const data = await this.loadWorkspaceSessionFile(workDir);
    const key = sessionName ?? data.activeSession;
    return data.sessions[key] ?? null;
  }

  public async recordBookmark(bookmark: ThreadBookmarkRecord): Promise<void> {
    const file = path.join(this.userConfigDir, BOOKMARKS_FILE);
    const current = await this.loadBookmarksFile(file);
    const filtered = current.filter((b) => b.threadId !== bookmark.threadId);
    const next = [bookmark, ...filtered]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, MAX_BOOKMARKS);
    await this.writeAtomic(file, { version: 2, bookmarks: next });
  }

  public async listBookmarks(platform?: PlatformId): Promise<ThreadBookmarkRecord[]> {
    const file = path.join(this.userConfigDir, BOOKMARKS_FILE);
    const list = await this.loadBookmarksFile(file);
    return platform ? list.filter((b) => b.platform === platform) : list;
  }

  public async searchBookmarks(query: string, limit: number = 20): Promise<ThreadBookmarkRecord[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const list = await this.listBookmarks();
    return list
      .filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.url.toLowerCase().includes(q) ||
          b.platform.toLowerCase().includes(q) ||
          (b.workspacePath?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, limit);
  }

  // ThreadStore compatibility (metadata-only, zero SQLite turn mirroring)
  public async upsertThread(record: ThreadRecord): Promise<void> {
    await this.recordBookmark({
      threadId: record.threadId,
      platform: record.platform,
      title: record.title,
      url: record.url,
      updatedAt: record.updatedAt,
    });
  }

  public async appendTurns(_threadId: string, _turns: readonly ConversationTurn[]): Promise<void> {}
  public async getTurns(_threadId: string, _lastNTurns?: number): Promise<ConversationTurn[]> { return []; }
  public async savePacket(_packet: ContextPacket): Promise<void> {}
  public async getLatestPacket(_id: string): Promise<ContextPacket | null> { return null; }

  public async listThreads(platform?: PlatformId): Promise<ThreadRecord[]> {
    const bookmarks = await this.listBookmarks(platform);
    return bookmarks.map((b) => ({
      threadId: b.threadId,
      platform: b.platform,
      title: b.title,
      url: b.url,
      lastSyncedTurnCount: 0,
      updatedAt: b.updatedAt,
    }));
  }

  public async searchTurns(query: string, limit: number = 20): Promise<SearchResult[]> {
    const hits = await this.searchBookmarks(query, limit);
    return hits.map((b) => ({
      threadId: b.threadId,
      turnIndex: 0,
      role: "assistant",
      snippet: `${b.title} (${b.url})`,
    }));
  }

  private async loadBookmarksFile(file: string): Promise<ThreadBookmarkRecord[]> {
    try {
      const raw = await fs.promises.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as { bookmarks?: ThreadBookmarkRecord[] };
      return Array.isArray(parsed?.bookmarks) ? parsed.bookmarks : [];
    } catch {
      return [];
    }
  }

  private async writeAtomic(target: string, data: unknown): Promise<void> {
    const dir = path.dirname(target);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: FILE_MODE });
    await fs.promises.rename(tmp, target);
  }

  private async ensureGitignored(dir: string, entry: string): Promise<void> {
    const gitignore = path.join(dir, ".gitignore");
    const existing = await fs.promises.readFile(gitignore, "utf8").catch(() => "");
    if (existing.split("\n").map((l) => l.trim()).includes(entry)) return;
    await fs.promises.writeFile(gitignore, `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${entry}\n`, "utf8");
  }
}
