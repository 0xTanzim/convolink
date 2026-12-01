import type { ElicitationOption, ElicitationPromptSpec } from "../ports/elicitation.port.js";
import type { PlatformId } from "../ports/platform.port.js";

export interface ClientChoiceCandidate {
  readonly clientId: string;
  readonly browserFamily: string;
  readonly profileLabel: string;
  readonly readyPlatforms?: readonly string[];
}

export function buildClientChoiceElicitation(
  candidates: readonly ClientChoiceCandidate[],
  message = "Multiple connected browsers are ready. Which browser profile should ConvoLink use?",
): ElicitationPromptSpec {
  const options: ElicitationOption[] = candidates.map((c, idx) => {
    const ready = c.readyPlatforms?.length ? `Ready: ${c.readyPlatforms.join(", ")}` : "Connected";
    return {
      value: c.clientId,
      label: `${c.browserFamily} [${c.profileLabel}] (${ready})`,
      description: `Client ${c.clientId}`,
      command: `convo use ${idx + 1} --json`,
    };
  });
  return {
    id: "choose-browser-client",
    mode: "form",
    message,
    multiSelect: false,
    allowOther: false,
    options,
    applyCommandTemplate: "convo use <index> --json",
  };
}

const ALL_PLATFORMS: ReadonlyArray<{ id: PlatformId; label: string }> = [
  { id: "chatgpt", label: "ChatGPT (chatgpt.com)" },
  { id: "claude", label: "Claude (claude.ai)" },
  { id: "deepseek", label: "DeepSeek (chat.deepseek.com)" },
  { id: "gemini", label: "Gemini (gemini.google.com)" },
];

export function buildPlatformChoiceElicitation(options: {
  readonly multiSelect: boolean;
  readonly available?: readonly PlatformId[];
  readonly message?: string;
}): ElicitationPromptSpec {
  const allowed = options.available?.length
    ? ALL_PLATFORMS.filter((p) => options.available!.includes(p.id))
    : ALL_PLATFORMS;
  return {
    id: options.multiSelect ? "choose-compare-platforms" : "choose-platform",
    mode: "form",
    message:
      options.message ??
      (options.multiSelect
        ? "Select at least 2 AI platforms to compare in parallel:"
        : "Which AI platform should ConvoLink use?"),
    multiSelect: options.multiSelect,
    allowOther: false,
    options: allowed.map((p) => ({ value: p.id, label: p.label })),
    applyCommandTemplate: options.multiSelect ? "--platforms <csv>" : "-p <platform>",
  };
}

export function buildTabChoiceElicitation(
  tabs: ReadonlyArray<{ readonly targetId: string; readonly title: string; readonly url: string; readonly platformId: string | null }>,
  message = "Multiple matching browser tabs are open. Choose the exact tab:",
): ElicitationPromptSpec {
  return {
    id: "choose-target-tab",
    mode: "form",
    message,
    multiSelect: false,
    allowOther: false,
    options: tabs.map((t) => ({
      value: t.targetId,
      label: `${t.platformId ? `[${t.platformId.toUpperCase()}] ` : ""}${t.title || t.url}`,
      description: t.url,
      command: `--target ${t.targetId}`,
    })),
    applyCommandTemplate: "--target <targetId>",
  };
}

export function buildAuthUrlElicitation(url: string, platform: string, reason: "login" | "challenge"): ElicitationPromptSpec {
  return {
    id: reason === "login" ? "auth-login-required" : "auth-challenge-required",
    mode: "url",
    message:
      reason === "login"
        ? `Please sign in to ${platform} in your browser, then confirm to resume.`
        : `Please complete the ${platform} verification challenge in your browser, then confirm to resume.`,
    url,
    options: [
      { value: "done", label: "Done — I have completed it in the browser" },
      { value: "cancel", label: "Cancel" },
    ],
  };
}
