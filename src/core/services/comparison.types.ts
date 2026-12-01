import type { PlatformId, ConversationTurn, ToggleOptions } from "../ports/platform.port.js";
import type { ThreadTarget } from "./setup/thread-target.js";
import type { DiscoveredTab } from "./orchestrator.types.js";
import type { AdvisorySnippet } from "./response-parser.service.js";

export type ExecutionScheduleMode = "parallel" | "sequential";

export interface ModelExecutionResult {
  readonly platform: PlatformId;
  readonly tab: DiscoveredTab;
  readonly status: "success" | "failed" | "timeout";
  readonly elapsedMs: number;
  readonly turn?: ConversationTurn;
  readonly snippets?: readonly AdvisorySnippet[];
  readonly error?: string;
}

export interface ArbitrationResult {
  readonly arbiterPlatform: PlatformId;
  readonly status: "success" | "failed" | "timeout";
  readonly elapsedMs: number;
  readonly turn?: ConversationTurn;
  readonly snippets?: readonly AdvisorySnippet[];
  readonly error?: string;
}

export interface PlatformMetric {
  readonly platform: PlatformId;
  readonly status: "success" | "failed" | "timeout";
  readonly elapsedMs: number;
  readonly codeBlockCount: number;
  readonly totalLinesOfCode: number;
  readonly characterCount: number;
}

export interface ComparisonReport {
  readonly comparisonId: string;
  readonly prompt: string;
  readonly scheduleMode: ExecutionScheduleMode;
  readonly timestamp: string;
  readonly totalDurationMs: number;
  readonly results: readonly ModelExecutionResult[];
  readonly metrics: readonly PlatformMetric[];
  readonly fastestPlatform?: PlatformId;
  readonly arbitration?: ArbitrationResult;
  readonly markdownReport: string;
}

export interface CompareOptions {
  readonly prompt: string;
  readonly platforms?: PlatformId[];
  readonly timeoutMs?: number;
  readonly mode?: ExecutionScheduleMode;
  readonly autoSpawn?: boolean;
  readonly arbitrate?: boolean;
  readonly arbiter?: PlatformId;
  /** Per-platform conversation URLs; each one is explicitly user-named. */
  readonly threads?: Partial<Record<PlatformId, ThreadTarget>>;
  readonly continueThreads?: boolean;
  readonly toggles?: ToggleOptions;
}
