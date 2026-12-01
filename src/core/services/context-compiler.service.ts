import { createHash } from "node:crypto";
import type { ContextCompilerPort, ContextPacket } from "../ports/compiler.port.js";
import type { ConversationTurn, PlatformId } from "../ports/platform.port.js";

function extractBullets(turns: readonly ConversationTurn[], prefixes: readonly RegExp[], maxItems = 6): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const turn of turns) {
    if (turn.role !== "assistant") continue;
    for (const rawLine of turn.markdownContent.split("\n")) {
      const line = rawLine.replace(/^[-*•]\s*/, "").trim();
      if (!line || line.length > 220) continue;
      if (prefixes.some((rx) => rx.test(line)) && !seen.has(line)) {
        seen.add(line);
        found.push(line);
        if (found.length >= maxItems) return found;
      }
    }
  }
  return found;
}

function mergeUnique(prior: readonly string[] | undefined, fresh: readonly string[], maxItems = 8): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...(prior ?? []), ...fresh]) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    merged.push(clean);
    if (merged.length >= maxItems) break;
  }
  return merged;
}

/**
 * Deterministic compiler distilling browser mentor turns into a compact,
 * SHA-256 fingerprinted `.convo/CONTEXT.md` brief (<600 tokens) so local
 * coding agents preserve architectural invariants across context compactions.
 */
export class ContextCompilerService implements ContextCompilerPort {
  public compile(params: {
    projectId: string;
    threadId: string;
    platform: PlatformId;
    layoutVariant: string;
    turns: readonly ConversationTurn[];
    prior?: {
      readonly settledDecisions?: readonly string[];
      readonly activeInvariants?: readonly string[];
      readonly discardedApproaches?: readonly string[];
    };
  }): ContextPacket {
    const activeInvariants = mergeUnique(
      params.prior?.activeInvariants,
      extractBullets(params.turns, [
        /^invariant:/i, /^constraint:/i, /^must\b/i, /^never\b/i, /^rule:/i,
      ]),
    );
    const settledDecisions = mergeUnique(
      params.prior?.settledDecisions,
      extractBullets(params.turns, [
        /^decision:/i, /^decided:/i, /^use\b/i, /^chosen:/i, /^root cause:/i, /^verified\b/i, /^fix:/i,
        /`[a-zA-Z0-9_./-]+\.[a-z]{1,4}(?::\d+)?`/,
      ]),
    );
    const discardedApproaches = mergeUnique(
      params.prior?.discardedApproaches,
      extractBullets(params.turns, [/^rejected:/i, /^discarded:/i, /^avoid:/i]),
    );

    const canonicalInterfaces: Array<{ language: string; code: string }> = [];
    for (const turn of params.turns) {
      if (turn.role !== "assistant") continue;
      for (const block of turn.codeBlocks ?? []) {
        if (canonicalInterfaces.length >= 3) break;
        canonicalInterfaces.push({ language: block.language || "text", code: block.code.slice(0, 600) });
      }
    }

    const directives = extractBullets(params.turns, [/^next:/i, /^action:/i, /^todo:/i], 1);
    const lastAssistant = [...params.turns].reverse().find((t) => t.role === "assistant");
    const immediateDirective =
      directives[0] ??
      (lastAssistant?.markdownContent.split("\n").find((l) => l.trim().length > 0)?.slice(0, 200) || "Continue discussion.");

    const startTurn = params.turns[0]?.turnIndex ?? 0;
    const endTurn = params.turns[params.turns.length - 1]?.turnIndex ?? 0;

    const lines: string[] = [
      `# ConvoLink Context Brief`,
      `- **Platform:** \`${params.platform}\` · **Thread:** \`${params.threadId}\` · **Turns:** ${startTurn}..${endTurn}`,
      "",
    ];
    if (settledDecisions.length > 0) {
      lines.push("## Settled Decisions", ...settledDecisions.map((d) => `- ${d}`), "");
    }
    if (activeInvariants.length > 0) {
      lines.push("## Active Invariants", ...activeInvariants.map((i) => `- ${i}`), "");
    }
    if (discardedApproaches.length > 0) {
      lines.push("## Rejected Approaches", ...discardedApproaches.map((r) => `- ${r}`), "");
    }
    if (canonicalInterfaces.length > 0) {
      lines.push(
        "## Canonical Interfaces",
        ...canonicalInterfaces.map((i) => `- [${i.language}] \`${(i.code.split("\n")[0] ?? "").trim().slice(0, 140)}\``),
        "",
      );
    }
    const domUrls = [...new Set(
      params.turns.flatMap((t) => (t.citations ?? []).map((c) => c.url)).filter(Boolean),
    )].slice(0, 6);
    const urls = domUrls.length > 0
      ? domUrls
      : [...new Set(
          params.turns.flatMap((t) => Array.from(t.markdownContent.matchAll(/https?:\/\/[^\s)>\]]+/g)).map((m) => m[0])),
        )].slice(0, 6);
    if (urls.length > 0) {
      lines.push("## Key Citations", ...urls.map((u) => `- ${u}`), "");
    }
    lines.push("## Immediate Directive", `- ${immediateDirective}`, "");

    let markdownBody = lines.join("\n");
    if (markdownBody.length > 2400) {
      markdownBody = `${markdownBody.slice(0, 2360)}\n... [compact budget capped]`;
    }
    const packetHash = createHash("sha256").update(markdownBody).digest("hex");

    return {
      projectId: params.projectId,
      packetHash,
      sourceThreadId: params.threadId,
      platform: params.platform,
      sourceTurnRange: [startTurn, endTurn],
      layoutVariant: params.layoutVariant,
      compiledAt: new Date().toISOString(),
      markdownBody,
      structured: {
        activeInvariants,
        settledDecisions,
        discardedApproaches,
        canonicalInterfaces,
        immediateDirective,
      },
    };
  }
}
