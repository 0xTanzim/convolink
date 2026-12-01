import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveWorkspaceScope } from "../../src/core/services/workspace-scope.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";

describe("Monorepo Worktree Isolation, Decision Ledger & Session Continuity", () => {
  it("isolates worktree/package scopes and persists concurrent sessions without clobbering activeSession", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "convo-monorepo-"));
    const pkgA = path.join(tmpRoot, "packages", "auth");
    const pkgB = path.join(tmpRoot, "packages", "billing");
    fs.mkdirSync(path.join(tmpRoot, ".git"), { recursive: true });
    fs.mkdirSync(pkgA, { recursive: true });
    fs.mkdirSync(pkgB, { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, "package.json"), JSON.stringify({ name: "root" }));
    fs.writeFileSync(path.join(pkgA, "package.json"), JSON.stringify({ name: "@repo/auth" }));
    fs.writeFileSync(path.join(pkgB, "package.json"), JSON.stringify({ name: "@repo/billing" }));

    const scopeA = resolveWorkspaceScope(pkgA, "auth-debug");
    const scopeB = resolveWorkspaceScope(pkgB, "billing-critique");
    expect(scopeA.packageScope).toBe("packages/auth");
    expect(scopeB.packageScope).toBe("packages/billing");
    expect(scopeA.repoRoot).toBe(tmpRoot);

    const store = new SessionPointerAdapter();
    await Promise.all([
      store.upsertWorkspaceSession({
        sessionName: "auth-debug",
        platform: "chatgpt",
        threadId: "t-auth",
        threadUrl: "https://chatgpt.com/c/t-auth",
        targetId: "tab-1",
        title: "Auth Debug",
        turnCount: 2,
        lastPromptHash: "p1",
        lastTurnHash: "h1",
        updatedAt: new Date().toISOString(),
        workDir: pkgA,
      }),
      store.upsertWorkspaceSession({
        sessionName: "billing-critique",
        platform: "gemini",
        threadId: "t-bill",
        threadUrl: "https://gemini.google.com/app/t-bill",
        targetId: "tab-2",
        title: "Billing Critique",
        turnCount: 2,
        lastPromptHash: "p2",
        lastTurnHash: "h2",
        updatedAt: new Date().toISOString(),
        workDir: pkgB,
      }),
    ]);

    const gotA = await store.getActiveWorkspaceSession("auth-debug", pkgA);
    const gotB = await store.getActiveWorkspaceSession("billing-critique", pkgB);
    expect(gotA?.threadId).toBe("t-auth");
    expect(gotB?.threadId).toBe("t-bill");
  });

  it("buildCompactContext respects sessionName and preserves canonicalInterfaces + citations", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "convo-ctx-"));
    const store = new SessionPointerAdapter();
    const compiler = new ContextCompilerService();
    const sink = new WorkspaceFileSinkAdapter();
    const svc = new DiscussionSessionService(store, compiler, sink);

    await svc.recordExchange({
      sessionName: "arch-claude",
      workDir: tmpRoot,
      platform: "claude",
      threadId: "cl-1",
      threadUrl: "https://claude.ai/chat/cl-1",
      targetId: "tab-10",
      title: "SessionPort Review",
      prompt: "Review interface SessionPort",
      answer: [
        "Decision: Isolate worktree locks under .convo/sessions.",
        "Invariant: Never overwrite default activeSession from compare.",
        "```ts",
        "export interface SessionPort { id: string; }",
        "```",
        "Reference: https://modelcontextprotocol.io/specification/2026-07-28",
      ].join("\n"),
      codeBlocks: [{ language: "ts", code: "export interface SessionPort { id: string; }" }],
      turnHash: "h-cl",
    });

    const compact = await svc.buildCompactContext(tmpRoot, "arch-claude");
    expect(compact).toContain("arch-claude");
    expect(compact).toContain("https://claude.ai/chat/cl-1");
    expect(compact).toContain("Isolate worktree locks");
    expect(compact).toContain("SessionPort");
  });
});
