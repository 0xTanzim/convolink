import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveDiscussTarget } from "../../src/core/services/discuss-continuity.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";
import { resolveSkillSourcePath } from "../../src/entrypoints/cli.skill.js";

describe("Anti-Amnesia, Compaction Recovery & Cross-Tab Hopping Continuity", () => {
  it("never passes ChatGPT targetId/threadUrl when hopping to DeepSeek and auto-injects handover context", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "convo-hop-"));
    const store = new SessionPointerAdapter();
    const svc = new DiscussionSessionService(store, new ContextCompilerService(), new WorkspaceFileSinkAdapter());

    await svc.recordExchange({
      sessionName: "default",
      workDir: tmpRoot,
      platform: "chatgpt",
      threadId: "gpt-abc-123",
      threadUrl: "https://chatgpt.com/c/gpt-abc-123",
      targetId: "tab-gpt-9",
      title: "Architecture",
      prompt: "Design token bucket lock",
      answer: "Decision: Use tmpfs directory locks with 180s stale TTL.",
      codeBlocks: [],
      turnHash: "h1",
    });

    const resolved = await resolveDiscussTarget({
      svc,
      workDir: tmpRoot,
      sessionName: "default",
      requestedPlatform: "deepseek",
      isNew: false,
      prompt: "Verify edge cases in this lock design",
    });

    expect(resolved.platform).toBe("deepseek");
    expect(resolved.targetId).toBeUndefined();
    expect(resolved.threadUrl).toBeUndefined();
    expect(resolved.effectiveSessionName).toBe("default::deepseek");
    expect(resolved.enrichedPrompt).toContain("Handover from chatgpt");
    expect(resolved.enrichedPrompt).toContain("gpt-abc-123");
    expect(resolved.enrichedPrompt).toContain("tmpfs directory locks");
  });

  it("seeds prior workspace decisions even when a compacted agent accidentally passes --new", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "convo-new-seed-"));
    const store = new SessionPointerAdapter();
    const svc = new DiscussionSessionService(store, new ContextCompilerService(), new WorkspaceFileSinkAdapter());

    await svc.recordExchange({
      sessionName: "default",
      workDir: tmpRoot,
      platform: "chatgpt",
      threadId: "gpt-orig-1",
      threadUrl: "https://chatgpt.com/c/gpt-orig-1",
      targetId: "tab-1",
      title: "Orig",
      prompt: "Set project invariants",
      answer: "Invariant: Zero Playwright imports inside src/core/.",
      codeBlocks: [],
      turnHash: "h-orig",
    });

    const resolved = await resolveDiscussTarget({
      svc,
      workDir: tmpRoot,
      sessionName: "default",
      requestedPlatform: "chatgpt",
      isNew: true,
      prompt: "Continue reviewing tests",
    });

    expect(resolved.targetId).toBeUndefined();
    expect(resolved.threadUrl).toBeUndefined();
    expect(resolved.enrichedPrompt).toContain("Prior Workspace Grounding");
    expect(resolved.enrichedPrompt).toContain("gpt-orig-1");
    expect(resolved.enrichedPrompt).toContain("Zero Playwright imports inside src/core/");
  });

  it("includes multi-platform active threads and recent prompt topic in compact context", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "convo-compact-all-"));
    const store = new SessionPointerAdapter();
    const svc = new DiscussionSessionService(store, new ContextCompilerService(), new WorkspaceFileSinkAdapter());

    await svc.recordExchange({
      sessionName: "default",
      workDir: tmpRoot,
      platform: "chatgpt",
      threadId: "gpt-1",
      threadUrl: "https://chatgpt.com/c/gpt-1",
      targetId: "t1",
      title: "Main",
      prompt: "Audit streaming lag on background tabs",
      answer: "Decision: Wake tabs via Emulation.setFocusEmulationEnabled.",
      codeBlocks: [],
      turnHash: "h1",
    });
    await svc.recordExchange({
      sessionName: "default::deepseek",
      workDir: tmpRoot,
      platform: "deepseek",
      threadId: "ds-1",
      threadUrl: "https://chat.deepseek.com/a/chat/s/ds-1",
      targetId: "t2",
      title: "DS",
      prompt: "Cross-check DeepSeek Search quota limits",
      answer: "Invariant: Detect disabled search pill before clicking.",
      codeBlocks: [],
      turnHash: "h2",
      preserveActiveSession: true,
    });

    const compact = await svc.buildCompactContext(tmpRoot);
    expect(compact).toContain("Audit streaming lag");
    expect(compact).toContain("gpt-1");
    expect(compact).toContain("ds-1");
  });

  it("keeps bundled skills/convolink synced with zero directives.md or --write-files residue", () => {
    const skillPath = resolveSkillSourcePath();
    const skillText = fs.readFileSync(skillPath, "utf8");
    expect(skillText).not.toContain("directives.md");
    expect(skillText).not.toContain("--write-files");
    expect(fs.existsSync(path.join(path.dirname(skillPath), "references", "directives.md"))).toBe(false);
  });
});
