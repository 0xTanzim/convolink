import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveNativeHostBinary, nativeHostPlatformKey } from "../../src/entrypoints/native-host-resolver.js";

describe("Cross-environment Rust native host binary resolution", () => {
  it("formats platform-arch binary keys cleanly for linux, darwin, and win32", () => {
    expect(nativeHostPlatformKey("linux", "x64")).toBe("linux-x64/convo-host");
    expect(nativeHostPlatformKey("darwin", "arm64")).toBe("darwin-arm64/convo-host");
    expect(nativeHostPlatformKey("win32", "x64")).toBe("win32-x64/convo-host.exe");
  });

  it("prefers packaged native/bin/<platform>-<arch> binary over cargo release target", () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-host-res-"));
    try {
      const binPath = join(dir, "native/bin/linux-x64/convo-host");
      const targetPath = join(dir, "native/convo-host/target/release/convo-host");
      mkdirSync(join(dir, "native/bin/linux-x64"), { recursive: true });
      mkdirSync(join(dir, "native/convo-host/target/release"), { recursive: true });
      writeFileSync(binPath, "bin");
      writeFileSync(targetPath, "target");

      const resolved = resolveNativeHostBinary({
        packageRoot: dir,
        platform: "linux",
        arch: "x64",
        homeDir: dir,
      });
      expect(resolved).toBe(binPath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
