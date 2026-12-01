import type { ElicitationPromptSpec } from "../ports/elicitation.port.js";

export type ConvoErrorCode =
  | "configuration-required"
  | "configuration-invalid"
  | "no-browser-found"
  | "selection-unavailable"
  | "browser-unreachable"
  | "profile-locked"
  | "profile-offline"
  | "default-profile-blocked"
  | "transport-mismatch"
  | "transport-timeout"
  | "transport-disconnected"
  | "extension-unsupported"
  | "session-busy"
  | "not-owned"
  | "thread-not-found"
  | "login-required"
  | "challenge-detected"
  | "account-restricted"
  | "rate-limited"
  | "not-ready"
  | "submission-failed"
  | "daemon-required"
  | "invalid-argument"
  | "internal";

/**
 * Exit codes are part of the caller contract: a program branches on these
 * instead of parsing prose.
 */
export const EXIT_CODES: Readonly<Record<ConvoErrorCode, number>> = {
  "configuration-required": 2,
  "configuration-invalid": 2,
  "no-browser-found": 2,
  "selection-unavailable": 2,
  "invalid-argument": 2,
  "browser-unreachable": 3,
  "profile-locked": 3,
  "profile-offline": 3,
  "default-profile-blocked": 3,
  "transport-mismatch": 3,
  "transport-timeout": 3,
  "transport-disconnected": 3,
  "extension-unsupported": 3,
  "session-busy": 4,
  "not-owned": 4,
  "thread-not-found": 2,
  "login-required": 4,
  "challenge-detected": 4,
  "account-restricted": 4,
  "rate-limited": 4,
  "not-ready": 5,
  "submission-failed": 5,
  "daemon-required": 3,
  internal: 6,
};

export interface NextAction {
  readonly command: string;
  readonly description: string;
}

export interface ConvoErrorInit {
  readonly retryable?: boolean;
  readonly cause?: unknown;
  readonly nextActions?: readonly NextAction[];
  readonly elicitation?: ElicitationPromptSpec;
}

export interface ConvoErrorJson {
  readonly code: ConvoErrorCode;
  readonly message: string;
  readonly remediation: string;
  readonly retryable: boolean;
  readonly next_actions?: readonly NextAction[];
  readonly elicitation?: ElicitationPromptSpec;
}

const DEFAULT_NEXT_ACTIONS: Partial<Record<ConvoErrorCode, readonly NextAction[]>> = {
  "configuration-required": [
    { command: "convo init --json", description: "Inspect live authenticated browsers and profiles" },
    { command: "convo init --auto", description: "Auto-bind when a single authenticated browser is ready" },
  ],
  "configuration-invalid": [
    { command: "convo init --json", description: "Re-generate .convo/config.json v2" },
  ],
  "browser-unreachable": [
    { command: "convo ext status --json", description: "Check live connected companion extensions" },
    { command: "convo daemon start", description: "Ensure background bridge daemon is running" },
  ],
  "transport-disconnected": [
    { command: "convo daemon start", description: "Start the bridge daemon" },
    { command: "convo ext status --json", description: "Verify companion extension connection" },
  ],
  "profile-offline": [
    { command: "convo init --json", description: "List currently connected browser profiles" },
  ],
  "login-required": [
    { command: "convo init --json", description: "Check which browser profile is authenticated" },
  ],
  "account-restricted": [
    { command: "convo doctor --json", description: "Check which other platforms remain healthy" },
  ],
  "rate-limited": [
    { command: "convo doctor --json", description: "Wait for cooldown or switch to another platform" },
  ],
  "session-busy": [
    { command: "convo discuss --new \"<prompt>\"", description: "Start a separate discussion thread instead of waiting" },
  ],
  "thread-not-found": [
    { command: "convo list --json", description: "List open browser tabs" },
    { command: "convo discuss --new \"<prompt>\"", description: "Start a fresh mentor session" },
  ],
};

export class ConvoError extends Error {
  public readonly code: ConvoErrorCode;
  public readonly remediation: string;
  public readonly retryable: boolean;
  public readonly exitCode: number;
  public readonly nextActions?: readonly NextAction[];
  public readonly elicitation?: ElicitationPromptSpec;

  public constructor(code: ConvoErrorCode, message: string, remediation: string, init: ConvoErrorInit = {}) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "ConvoError";
    this.code = code;
    this.remediation = remediation;
    this.retryable = init.retryable ?? false;
    this.exitCode = EXIT_CODES[code];
    this.nextActions = init.nextActions ?? DEFAULT_NEXT_ACTIONS[code];
    this.elicitation = init.elicitation;
  }

  public toJSON(): ConvoErrorJson {
    return {
      code: this.code,
      message: this.message,
      remediation: this.remediation,
      retryable: this.retryable,
      ...(this.nextActions ? { next_actions: this.nextActions } : {}),
      ...(this.elicitation ? { elicitation: this.elicitation } : {}),
    };
  }
}

export function isConvoError(error: unknown): error is ConvoError {
  return error instanceof ConvoError;
}

const BRIDGE_ERROR_CODES: Readonly<Record<string, ConvoErrorCode>> = {
  ERR_BROWSER_CONNECTION: "transport-disconnected",
  ERR_LOCK_ACQUISITION: "session-busy",
  ERR_TIMEOUT: "transport-timeout",
  ERR_PLATFORM_NOT_FOUND: "selection-unavailable",
  ERR_AUTH_CHALLENGE: "challenge-detected",
  ERR_AMBIGUOUS_TAB: "selection-unavailable",
};

const REMEDIATION: Partial<Record<ConvoErrorCode, string>> = {
  "transport-disconnected": "Run `convo daemon start` or `convo ext install-host`, then retry.",
  "session-busy": "Another agent holds this tab. Wait for completion or pass `--new` to fork.",
  "not-owned": "ConvoLink only closes tabs it opened.",
  "login-required": "Sign in to the platform in that browser tab, then retry.",
  "challenge-detected": "Complete the verification challenge in the browser tab, then retry.",
  "extension-unsupported": "Reload the Companion extension so the running build matches v2.",
  "profile-offline": "Open the pinned browser profile or run `convo init` to switch profiles.",
};

export function isRetryableCode(code: ConvoErrorCode): boolean {
  return code === "session-busy" || code === "transport-timeout" || code === "transport-disconnected" || code === "not-ready";
}

export function fromIpcFailure(code?: string, message?: string, elicitation?: ElicitationPromptSpec): ConvoError {
  const known = code && code in EXIT_CODES ? (code as ConvoErrorCode) : undefined;
  const resolved = known ?? "internal";
  return new ConvoError(
    resolved,
    message || "The daemon reported a failure.",
    REMEDIATION[resolved] ?? "Re-run with CONVOLINK_DEBUG=1 for details.",
    { retryable: isRetryableCode(resolved), ...(elicitation ? { elicitation } : {}) },
  );
}

export function toConvoError(error: unknown, code?: ConvoErrorCode): ConvoError {
  if (isConvoError(error)) return error;
  const message = error instanceof Error ? error.message : String(error);
  const bridgeCode = (error as { code?: string } | null)?.code;
  const mapped = code ?? (bridgeCode ? BRIDGE_ERROR_CODES[bridgeCode] : undefined) ?? "internal";
  const challengeType = (error as { challengeType?: string } | null)?.challengeType;
  const resolved = challengeType === "login_required" ? "login-required" : mapped;
  return new ConvoError(resolved, message, REMEDIATION[resolved] ?? "Re-run with CONVOLINK_DEBUG=1 for details.", {
    cause: error,
    retryable: isRetryableCode(resolved),
  });
}
