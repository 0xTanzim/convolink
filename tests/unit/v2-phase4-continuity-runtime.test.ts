import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TransportRegistryAdapter } from "../../src/adapters/browsers/transport-registry.adapter.js";
import { ContextCompilerService } from "../../src/core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../../src/core/services/discussion-session.service.js";
import { SessionPointerAdapter } from "../../src/adapters/storage/session-pointer.adapter.js";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";

describe("Phase 4: TransportRegistry, ContextCompiler & DiscussionSession", () => {
  let tmpDir: string;
  let userDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-p4-"));
    userDir = fs.mkdtempSync(path.join(os.tmpdir(), "convolink-p4-u-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(userDir, { recursive: true, force: true });
  });

  it("TransportRegistry resolves extension-bridge, firefox-bidi, and raw-cdp independently", async () => {
    const registry = new TransportRegistryAdapter();
    const ext = registry.resolve({ transport: "extension-bridge", port: 9224 });
    const bidi = registry.resolve({ transport: "firefox-bidi", port: 9223 });
    const cdp = registry.resolve({ transport: "raw-cdp", port: 9222 });

    expect(ext.id).toBe("extension-bridge");
    expect(bidi.id).toBe("firefox-bidi");
    expect(cdp.id).toBe("raw-cdp");
    await registry.shutdownAll();
  });

  it("ContextCompilerService produces deterministic SHA-256 packet and compact markdown", () => {
    const compiler = new ContextCompilerService();
    const packet = compiler.compile({
      projectId: "convolink",
      threadId: "ds-123",
      platform: "deepseek",
      layoutVariant: "v3",
      turns: [
        {
          turnIndex: 0,
          role: "user",
          markdownContent: "Should we remove SQLite and keep sessions in the browser?",
          codeBlocks: [],
          contentHash: "h0",
        },
        {
          turnIndex: 1,
          role: "assistant",
          markdownContent: [
            "Decision: Remove SqliteLedgerAdapter and keep browser as the single source of truth.",
            "Invariant: Never duplicate message turns onto disk.",
            "Rejected: Keeping WAL SQLite FTS5 mirror.",
            "Next: Implement SessionPointerAdapter for `.convo/session.json`.",
          ].join("\n"),
          codeBlocks: [{ language: "ts", code: "export interface SessionPointer { threadUrl: string; }" }],
          contentHash: "h1",
        },
      ],
    });

    expect(packet.packetHash.length).toBe(64);
    expect(packet.structured.settledDecisions.length).toBeGreaterThan(0);
    expect(packet.structured.activeInvariants.length).toBeGreaterThan(0);
    expect(packet.structured.discardedApproaches.length).toBeGreaterThan(0);
    expect(packet.structured.canonicalInterfaces.length).toBe(1);
    expect(packet.markdownBody).toContain("# ConvoLink Context Brief");
  });

  it("DiscussionSessionService persists sticky session, compiles .convo/CONTEXT.md, and emits compact summary", async () => {
    const store = new SessionPointerAdapter({ userConfigDir: userDir });
    const compiler = new ContextCompilerService();
    const sink = new WorkspaceFileSinkAdapter();
    const service = new DiscussionSessionService(store, compiler, sink);

    await service.recordExchange({
      sessionName: "default",
      workDir: tmpDir,
      platform: "deepseek",
      threadId: "ds-999",
      threadUrl: "https://chat.deepseek.com/a/chat/s/ds-999",
      targetId: "prof-1::10",
      clientId: "prof-1",
      title: "v2 Architecture",
      prompt: "How to optimize?",
      answer: "Decision: Use content-script push instead of 120ms polling.",
      codeBlocks: [],
      turnHash: "th-1",
    });

    const active = await service.getSession("default", tmpDir);
    expect(active?.threadUrl).toBe("https://chat.deepseek.com/a/chat/s/ds-999");
    expect(active?.turnCount).toBe(1);
    expect(fs.existsSync(path.join(tmpDir, ".convo", "CONTEXT.md"))).toBe(true);

    const compact = await service.buildCompactContext(tmpDir);
    expect(compact).toContain("deepseek");
    expect(compact).toContain("ds-999");
    expect(compact.length).toBeLessThan(1200);
  });
});
