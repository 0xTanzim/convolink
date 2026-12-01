import type { ModelExecutionResult } from "./comparison.types.js";

export type ArbiterMode = "architecture" | "research" | "critique" | "review";

export interface BuildArbiterPromptParams {
  readonly originalPrompt: string;
  readonly candidateResults: readonly ModelExecutionResult[];
  readonly anonymize?: boolean;
  readonly mode?: ArbiterMode;
}

export class ArbiterPromptBuilder {
  private static readonly BRAND_REGEX = /\b(OpenAI|ChatGPT|Anthropic|Claude|Google Gemini|DeepSeek)\b/gi;

  public static build(params: BuildArbiterPromptParams): string {
    const valid = params.candidateResults.filter((r) => r.status === "success" && r.turn?.markdownContent);
    if (valid.length === 0) {
      throw new Error("Cannot arbitrate without at least one successful candidate solution");
    }

    const sections: string[] = [
      "# Role: Technical Arbiter & Principal Systems Architect",
      "You are the Lead Arbiter. Below is an engineering problem alongside candidate solutions proposed independently by AI models.",
      "",
      "## Original Engineering Task",
      params.originalPrompt.trim(),
      "",
      "## Candidate Solutions for Cross-Examination",
    ];

    valid.forEach((result, idx) => {
      const header = params.anonymize
        ? `### Candidate ${String.fromCharCode(65 + idx)}`
        : `### Candidate ${idx + 1} (Platform: ${this.formatPlatformName(result.platform)})`;
      const rawContent = result.turn?.markdownContent.trim() ?? "";
      const content = params.anonymize ? rawContent.replace(this.BRAND_REGEX, "[AI Model]") : rawContent;

      sections.push(
        header,
        "```text",
        `Latency: ${result.elapsedMs}ms | Code blocks: ${result.turn?.codeBlocks?.length ?? 0}`,
        "```",
        content,
        "",
      );
    });

    const modeLabel = params.mode ?? "critique";
    sections.push(
      `## Arbitration Mandate (Mode: ${modeLabel})`,
      "Perform a rigorous multi-perspective synthesis for the local coding agent:",
      "1. **Verified Consensus Claims:** Summarize findings and design choices agreed across models that align with attached repo/source context (preserve clickable source URLs).",
      "2. **Asymmetric 1-of-N Insights & Minority Warnings:** Highlight critical risks, edge cases, or primary citations caught by only one model without averaging them away.",
      "3. **Unverified Claims & Hallucination Audit `[NEEDS_LOCAL_VERIFY]`:** Flag conflicting assumptions, race conditions, unsupported claims, or unverified file paths/APIs requiring local verification.",
      "4. **Actionable Plan for Local Agent:** Provide concrete verification steps, invariants, and small targeted `// filepath:` patch hints (do NOT dump whole files).",
    );

    return sections.join("\n");
  }

  private static formatPlatformName(platform: string): string {
    switch (platform.toLowerCase()) {
      case "chatgpt":
        return "ChatGPT";
      case "deepseek":
        return "DeepSeek";
      case "gemini":
        return "Gemini";
      default:
        return platform.toUpperCase();
    }
  }
}
