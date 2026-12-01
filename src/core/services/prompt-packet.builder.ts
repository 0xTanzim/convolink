import type { ReasoningMode } from "../ports/platform.port.js";

export interface PromptPacketParams {
  readonly prompt: string;
  readonly mode?: ReasoningMode;
  readonly repoContext?: string;
  readonly sharedInvariants?: readonly string[];
  readonly attachedBlocks?: readonly string[];
}

const MODE_INSTRUCTIONS: Record<ReasoningMode, string> = {
  ask: "Answer concisely and accurately. Cite exact file paths or verifiable sources when applicable.",
  research:
    "Mode: Deep Research. Ground claims in current primary sources with clickable URLs. Explicitly distinguish verified facts from unverified inference.",
  critique:
    "Mode: Adversarial Critique. Challenge assumptions, surface hidden edge cases, concurrency/security risks, and rejected alternatives.",
  architect:
    "Mode: Systems Architecture. Evaluate boundaries, data ownership, failure modes, and trade-offs. Do NOT dump full code files; give concrete invariants and small targeted patches if needed.",
  debug:
    "Mode: Root-Cause Debugging. Identify the exact failure mechanism, minimal reproduction, and targeted `// filepath:` patch hints (no full-file rewrites).",
  review:
    "Mode: Pre-Delivery Review. Audit the attached diff/files for regressions, contract drift, missing error handling, and test gaps.",
};

/**
 * Pure domain builder that elevates sparse local-agent queries into structured,
 * context-rich packets tailored for paid frontier web AI subscriptions.
 */
export class PromptPacketBuilder {
  public static build(params: PromptPacketParams): string {
    const mode = params.mode ?? "ask";
    const sections: string[] = [];

    if (mode !== "ask") {
      sections.push(`[ConvoLink ${MODE_INSTRUCTIONS[mode]}]`);
    }

    if (params.repoContext?.trim()) {
      sections.push(`Workspace Context: ${params.repoContext.trim()}`);
    }

    if (params.sharedInvariants && params.sharedInvariants.length > 0) {
      sections.push(
        "Active Repo Invariants:",
        ...params.sharedInvariants.slice(0, 8).map((inv) => `- ${inv}`),
      );
    }

    sections.push("", params.prompt.trim());

    if (params.attachedBlocks && params.attachedBlocks.length > 0) {
      sections.push(
        "",
        "Grounding Rule: Reference only observed file paths/lines or URLs from the attached context; tag any unverified assumption as [INFERRED].",
        ...params.attachedBlocks,
      );
    }

    return sections.join("\n").trim();
  }
}
