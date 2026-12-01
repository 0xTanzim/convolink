import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { PromptPacketBuilder } from "../../src/core/services/prompt-packet.builder.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";
import { BridgeDaemonService } from "../../src/adapters/daemon/bridge-daemon.service.js";
import { MCP_TOOLS } from "../../src/entrypoints/mcp.schema.js";
import { parseDiscussFlags, handleContext } from "../../src/entrypoints/cli.v2.js";

describe("Context isolation, Daemon toggle preservation, CLI flag safety & MCP parity", () => {
  it("isolates named sessions so session-beta never inherits session-alpha root CONTEXT.md", async () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-iso-"));
    try {
      const svc = new DiscussionSessionService(
        new SessionPointerAdapter(),
        new ContextCompilerService(),
        new WorkspaceFileSinkAdapter(),
      );
      await svc.recordExchange({
        sessionName: "alpha",
        workDir: dir,
        platform: "chatgpt",
        threadId: "t-alpha",
        threadUrl: "https://chatgpt.com/c/t-alpha",
        title: "Alpha",
        prompt: "Alpha goal",
        answer: "- Invariant: Alpha secret rule only",
        codeBlocks: [],
        turnHash: "h1",
      });

      await svc.recordExchange({
        sessionName: "beta",
        workDir: dir,
        platform: "gemini",
        threadId: "t-beta",
        threadUrl: "https://gemini.google.com/app",
        title: "Beta",
        prompt: "Beta goal",
        answer: "- Decision: Beta independent choice",
        codeBlocks: [],
        turnHash: "h2",
      });

      const betaCompact = await svc.buildCompactContext(dir, "beta");
      expect(betaCompact).toContain("Beta independent choice");
      expect(betaCompact).not.toContain("Alpha secret rule only");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ContextCompilerService extracts grounded constraints without rigid prefixes and caps bloat", () => {
    const compiler = new ContextCompilerService();
    const packet = compiler.compile({
      projectId: "proj",
      threadId: "t1",
      platform: "chatgpt",
      layoutVariant: "v3",
      turns: [
        {
          turnIndex: 1,
          role: "assistant",
          markdownContent: [
            "Root cause: `src/adapters/daemon/bridge-daemon.service.ts:156` dropped `tier`.",
            "- Constraint: Never attach `chrome.debugger` on active user tabs.",
            "- Verified `bun test` passes after isolating `tabs.json`.",
          ].join("\n"),
          codeBlocks: [],
          contentHash: "c1",
        },
      ],
    });
    expect(packet.markdownBody).toContain("bridge-daemon.service.ts:156");
    expect(packet.markdownBody).toContain("chrome.debugger");
    expect(packet.markdownBody.length).toBeLessThanOrEqual(2400);
  });

  it("PromptPacketBuilder reinforces anti-hallucination grounding when files are attached", () => {
    const out = PromptPacketBuilder.build({
      prompt: "Review this",
      mode: "review",
      attachedBlocks: ["```ts\n// src/a.ts:1-2\nconst x = 1;\n```"],
    });
    expect(out).toContain("[INFERRED]");
  });

  it("BridgeDaemonService preserves tier, deepResearch, canvas, and cadence in IPC ask/discuss", async () => {
    const captured: Array<Record<string, unknown>> = [];
    const fakeOrch = {
      getBrowser: () => ({ id: "extension-bridge" }),
      ask: async (opts: Record<string, unknown>) => {
        captured.push(opts);
        return { ok: true };
      },
    } as never;
    const daemon = new BridgeDaemonService({ orchestrator: fakeOrch });
    await (daemon as unknown as { dispatch(cmd: string, payload: Record<string, unknown>): Promise<unknown> }).dispatch(
      "discuss",
      {
        prompt: "Hello",
        toggles: { search: true, think: false, deepResearch: true, tier: "pro", canvas: true },
        cadence: "fast",
      },
    );
    expect(captured[0]?.toggles).toEqual({
      search: true,
      think: false,
      deepResearch: true,
      tier: "pro",
      canvas: true,
    });
    expect(captured[0]?.cadence).toBe("fast");
  });

  it("parseDiscussFlags never leaks --timeout / --cadence / --target values into prompt", () => {
    const parsed = parseDiscussFlags(["--timeout", "120000", "--cadence", "fast", "--target", "t9", "Inspect", "auth"]);
    expect(parsed.prompt).toBe("Inspect auth");
    expect(parsed.timeoutMs).toBe(120000);
    expect(parsed.cadence).toBe("fast");
  });

  it("MCP convo_ask schema exposes session, diff, cleanSlate, and cadence", () => {
    const ask = MCP_TOOLS.find((t) => t.name === "convo_ask");
    const props = (ask?.inputSchema.properties ?? {}) as Record<string, unknown>;
    expect(props.session).toBeDefined();
    expect(props.diff).toBeDefined();
    expect(props.cleanSlate).toBeDefined();
    expect(props.cadence).toBeDefined();
  });

  it("handleContext --session X reads scoped session brief rather than root CONTEXT.md", async () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-ctx-"));
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => logs.push(a.map(String).join(" "));
    try {
      const svc = new DiscussionSessionService(
        new SessionPointerAdapter(),
        new ContextCompilerService(),
        new WorkspaceFileSinkAdapter(),
      );
      await svc.recordExchange({
        sessionName: "feat-a",
        workDir: dir,
        platform: "chatgpt",
        threadId: "ta",
        threadUrl: "https://chatgpt.com/c/ta",
        title: "A",
        prompt: "A",
        answer: "- Decision: Keep feat-a isolated",
        codeBlocks: [],
        turnHash: "ha",
      });
      await svc.recordExchange({
        sessionName: "feat-b",
        workDir: dir,
        platform: "gemini",
        threadId: "tb",
        threadUrl: "https://gemini.google.com/app",
        title: "B",
        prompt: "B",
        answer: "- Decision: Keep feat-b isolated",
        codeBlocks: [],
        turnHash: "hb",
      });
      await handleContext(["--session", "feat-a", "--json"], dir);
      const out = JSON.parse(logs.join("\n")) as { data: { brief: string } };
      expect(out.data.brief).toContain("Keep feat-a isolated");
      expect(out.data.brief).not.toContain("Keep feat-b isolated");
    } finally {
      console.log = origLog;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
