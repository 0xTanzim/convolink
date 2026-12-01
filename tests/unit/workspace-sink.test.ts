import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkspaceFileSinkAdapter } from "../../src/adapters/storage/workspace-sink.adapter.js";
import type { WorkspaceDocRecord } from "../../src/core/ports/storage.port.js";

describe("WorkspaceFileSinkAdapter", () => {
  const tmpDir = path.join(os.tmpdir(), `convo-sink-test-${Date.now()}`);
  const sink = new WorkspaceFileSinkAdapter();

  it("writes workspace documents to disk creating nested parent directories", async () => {
    const docs: WorkspaceDocRecord[] = [
      {
        relativePath: "sessions/default/CONTEXT.md",
        language: "markdown",
        content: "# Context",
      },
      {
        relativePath: "README.md",
        language: "markdown",
        content: "# Test Project",
      },
    ];

    const result = await sink.persist(docs, { outDir: tmpDir, overwrite: true });

    expect(result.writtenFiles.length).toBe(2);
    expect(fs.existsSync(path.join(tmpDir, "sessions/default/CONTEXT.md"))).toBe(true);
    expect(fs.readFileSync(path.join(tmpDir, "sessions/default/CONTEXT.md"), "utf8")).toBe("# Context");
    expect(fs.existsSync(path.join(tmpDir, "README.md"))).toBe(true);
  });

  it("respects overwrite: false and skips existing files safely", async () => {
    const docs: WorkspaceDocRecord[] = [
      {
        relativePath: "README.md",
        language: "markdown",
        content: "# New Content",
      },
    ];

    const result = await sink.persist(docs, { outDir: tmpDir, overwrite: false });

    expect(result.skippedFiles.length).toBe(1);
    expect(result.skippedFiles[0]?.reason).toContain("already exists");
    expect(fs.readFileSync(path.join(tmpDir, "README.md"), "utf8")).toBe("# Test Project");
  });

  it("rejects path traversal attempts outside target directory", async () => {
    const docs: WorkspaceDocRecord[] = [
      {
        relativePath: "../../etc/evil.sh",
        language: "bash",
        content: "rm -rf /",
      },
      {
        relativePath: "/etc/passwd",
        language: "text",
        content: "root:x:0:0",
      },
      {
        relativePath: "safe/CONTEXT.md",
        language: "markdown",
        content: "# Safe",
      },
    ];

    const result = await sink.persist(docs, { outDir: tmpDir, overwrite: true });

    expect(result.skippedFiles.length).toBe(2);
    expect(result.skippedFiles[0]?.reason).toContain("Path traversal detected");
    expect(result.skippedFiles[1]?.reason).toContain("Path traversal detected");
    expect(result.writtenFiles.length).toBe(1);
    expect(fs.existsSync(path.join(tmpDir, "safe/CONTEXT.md"))).toBe(true);
  });
});
