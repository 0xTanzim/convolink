import type { ContextPacket } from "./compiler.port.js";
import type { ConversationTurn, PlatformId } from "./platform.port.js";

export interface ThreadRecord {
  readonly threadId: string;
  readonly platform: PlatformId;
  readonly title: string;
  readonly url: string;
  readonly lastSyncedTurnCount: number;
  readonly latestPacketHash?: string;
  readonly updatedAt: string;
}

export interface SearchResult {
  readonly threadId: string;
  readonly turnIndex: number;
  readonly role: "user" | "assistant";
  readonly snippet: string;
}

export interface MentorSessionRecord {
  readonly sessionName: string;
  readonly platform: PlatformId;
  readonly threadId: string;
  readonly threadUrl: string;
  readonly targetId?: string;
  readonly clientId?: string;
  readonly title: string;
  readonly turnCount: number;
  readonly lastTurnHash: string;
  readonly lastPromptHash: string;
  readonly lastPromptPreview?: string;
  readonly lastContextHash?: string;
  readonly updatedAt: string;
}

export interface WorkspaceSessionFile {
  readonly version: 2;
  readonly activeSession: string;
  readonly sessions: Readonly<Record<string, MentorSessionRecord>>;
}

export interface ThreadBookmarkRecord {
  readonly threadId: string;
  readonly platform: PlatformId;
  readonly title: string;
  readonly url: string;
  readonly workspacePath?: string;
  readonly clientId?: string;
  readonly updatedAt: string;
}

export interface SessionPointerStorePort {
  loadWorkspaceSessionFile(workDir?: string): Promise<WorkspaceSessionFile>;
  upsertWorkspaceSession(record: MentorSessionRecord, workDir?: string): Promise<void>;
  getActiveWorkspaceSession(sessionName?: string, workDir?: string): Promise<MentorSessionRecord | null>;
  recordBookmark(bookmark: ThreadBookmarkRecord): Promise<void>;
  listBookmarks(platform?: PlatformId): Promise<ThreadBookmarkRecord[]>;
  searchBookmarks(query: string, limit?: number): Promise<ThreadBookmarkRecord[]>;
}

/**
 * Legacy/abstract ThreadStore port kept minimal for in-memory test doubles
 * and bookmark-backed thread metadata without SQLite turn duplication.
 */
export interface ThreadStore {
  upsertThread(record: ThreadRecord): Promise<void>;
  appendTurns(threadId: string, turns: readonly ConversationTurn[]): Promise<void>;
  getTurns(threadId: string, lastNTurns?: number): Promise<ConversationTurn[]>;
  savePacket(packet: ContextPacket): Promise<void>;
  getLatestPacket(threadIdOrProjectId: string): Promise<ContextPacket | null>;
  listThreads(platform?: PlatformId): Promise<ThreadRecord[]>;
  searchTurns?(query: string, limit?: number): Promise<SearchResult[]>;
}

export interface WorkspaceDocRecord {
  readonly relativePath: string;
  readonly content: string;
  readonly language?: string;
}

export interface PersistOptions {
  readonly outDir: string;
  readonly overwrite?: boolean;
}

export interface SavedDocRecord {
  readonly path: string;
  readonly relativePath: string;
  readonly bytes: number;
}

export interface SkippedDocRecord {
  readonly path: string;
  readonly relativePath: string;
  readonly reason: string;
}

export interface PersistResult {
  readonly writtenFiles: readonly SavedDocRecord[];
  readonly skippedFiles: readonly SkippedDocRecord[];
}

export interface WorkspaceSinkPort {
  persist(docs: readonly WorkspaceDocRecord[], options: PersistOptions): Promise<PersistResult>;
}
