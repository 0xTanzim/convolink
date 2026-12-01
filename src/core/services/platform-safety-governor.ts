import * as fs from "node:fs";
import * as path from "node:path";
import { HostEnv } from "../env/host-env.js";
import { ConvoError } from "../errors/convo-error.js";

export type SafetyRestrictionCode = "account-restricted" | "challenge-detected" | "rate-limited";

interface PlatformSafetyEntry {
  readonly blockedUntilMs?: number;
  readonly permanentLock?: boolean;
  readonly code?: SafetyRestrictionCode;
  readonly reason?: string;
  readonly lastRequestAtMs?: number;
  readonly lastNewThreadAtMs?: number;
  readonly recentTimestamps?: number[];
}

interface SafetyStateFile {
  readonly platforms: Record<string, PlatformSafetyEntry>;
}

export interface SafetyGovernorOptions {
  readonly stateFilePath?: string;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly rng?: () => number;
  readonly minTurnGapMs?: number;
  readonly minNewThreadGapMs?: number;
  readonly maxRequestsPerMinute?: number;
}

const DEFAULT_TURN_GAP_MS = 4_500;
const DEFAULT_NEW_THREAD_GAP_MS = 16_000;
const DEFAULT_MAX_RPM = 4;
const CHALLENGE_COOLDOWN_MS = 180_000;
const RATE_LIMIT_COOLDOWN_MS = 120_000;

/**
 * Per-origin safety governor preventing runaway agent loops, rapid thread churn,
 * and repeated hammering of challenged or suspended consumer accounts.
 */
export class PlatformSafetyGovernor {
  private readonly stateFilePath: string;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly rng: () => number;
  private readonly minTurnGapMs: number;
  private readonly minNewThreadGapMs: number;
  private readonly maxRequestsPerMinute: number;

  constructor(options: SafetyGovernorOptions = {}) {
    this.stateFilePath = options.stateFilePath ?? path.join(path.dirname(HostEnv.getSocketPath()), "safety.json");
    this.now = options.now ?? (() => Date.now());
    this.sleepFn = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.rng = options.rng ?? Math.random;
    this.minTurnGapMs = options.minTurnGapMs ?? DEFAULT_TURN_GAP_MS;
    this.minNewThreadGapMs = options.minNewThreadGapMs ?? DEFAULT_NEW_THREAD_GAP_MS;
    this.maxRequestsPerMinute = options.maxRequestsPerMinute ?? DEFAULT_MAX_RPM;
  }

  public async beforeRequest(
    platform: string,
    opts?: { readonly creatingThread?: boolean; readonly cadence?: "human" | "fast" },
  ): Promise<void> {
    const state = this.loadState();
    const entry = state.platforms[platform];
    const currentMs = this.now();

    if (entry?.permanentLock) {
      throw new ConvoError(
        "account-restricted",
        entry.reason || `Platform '${platform}' is locked due to account policy restriction.`,
        `Resolve the account restriction in Chrome for '${platform}', then run \`convo ext safety-reset -p ${platform}\` or switch platforms.`,
        { retryable: false },
      );
    }

    if (entry?.blockedUntilMs && currentMs < entry.blockedUntilMs) {
      const waitSec = Math.max(1, Math.ceil((entry.blockedUntilMs - currentMs) / 1000));
      const code = entry.code === "rate-limited" ? "rate-limited" : "challenge-detected";
      throw new ConvoError(
        code,
        entry.reason || `Platform '${platform}' is in ${waitSec}s safety cooldown (${code}).`,
        `Wait ~${waitSec}s or verify manually in Chrome, or hop to another healthy platform.`,
        { retryable: false },
      );
    }

    if (opts?.cadence === "fast") return;

    const jitterRatio = 0.8 + this.rng() * 0.6;
    if (entry?.lastRequestAtMs) {
      const elapsed = currentMs - entry.lastRequestAtMs;
      const targetGap = Math.round(this.minTurnGapMs * jitterRatio);
      if (elapsed < targetGap) await this.sleepFn(targetGap - elapsed);
    }

    if (opts?.creatingThread && entry?.lastNewThreadAtMs) {
      const elapsedNew = this.now() - entry.lastNewThreadAtMs;
      const targetNewGap = Math.round(this.minNewThreadGapMs * jitterRatio);
      if (elapsedNew < targetNewGap) await this.sleepFn(targetNewGap - elapsedNew);
    }

    const recent = (entry?.recentTimestamps ?? []).filter((ts) => this.now() - ts < 60_000);
    if (recent.length >= this.maxRequestsPerMinute) {
      const oldest = recent[0]!;
      const waitMs = Math.max(1000, 60_500 - (this.now() - oldest));
      if (waitMs > 25_000) {
        throw new ConvoError(
          "rate-limited",
          `Client-side safety guard paused '${platform}' (${recent.length} requests/min) to protect account health.`,
          "Wait ~60s or hop to another healthy platform.",
          { retryable: true },
        );
      }
      await this.sleepFn(waitMs);
    }
  }

  public async recordSuccess(platform: string, opts?: { readonly createdThread?: boolean }): Promise<void> {
    const state = this.loadState();
    const prev = state.platforms[platform] ?? {};
    const currentMs = this.now();
    const recent = [...(prev.recentTimestamps ?? []).filter((ts) => currentMs - ts < 60_000), currentMs];
    state.platforms[platform] = {
      lastRequestAtMs: currentMs,
      lastNewThreadAtMs: opts?.createdThread ? currentMs : prev.lastNewThreadAtMs,
      recentTimestamps: recent,
    };
    this.saveState(state);
  }

  public async recordRestriction(platform: string, code: SafetyRestrictionCode, reason: string): Promise<void> {
    const state = this.loadState();
    const prev = state.platforms[platform] ?? {};
    const currentMs = this.now();
    const cooldownMs = code === "rate-limited" ? RATE_LIMIT_COOLDOWN_MS : CHALLENGE_COOLDOWN_MS;
    state.platforms[platform] = {
      ...prev,
      code,
      reason,
      permanentLock: code === "account-restricted",
      ...(code === "account-restricted" ? {} : { blockedUntilMs: currentMs + cooldownMs }),
    };
    this.saveState(state);
  }

  public async reset(platform?: string): Promise<void> {
    if (!platform) {
      this.saveState({ platforms: {} });
      return;
    }
    const state = this.loadState();
    delete state.platforms[platform];
    this.saveState(state);
  }

  private loadState(): SafetyStateFile {
    try {
      const raw = fs.readFileSync(this.stateFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<SafetyStateFile>;
      return parsed.platforms && typeof parsed.platforms === "object" ? { platforms: parsed.platforms } : { platforms: {} };
    } catch {
      return { platforms: {} };
    }
  }

  private saveState(state: SafetyStateFile): void {
    try {
      const dir = path.dirname(this.stateFilePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.stateFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.stateFilePath);
    } catch {
      // Non-fatal in read-only sandboxes.
    }
  }
}
