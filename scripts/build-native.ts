import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const MANIFEST_PATH = path.join(ROOT_DIR, "native", "convo-host", "Cargo.toml");

export interface BuildNativeResult {
  readonly success: boolean;
  readonly binaryPath: string;
  readonly sha256Path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly error?: string;
}

export function buildNativeHost(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): BuildNativeResult {
  const ext = platform === "win32" ? ".exe" : "";
  const buildProc = Bun.spawnSync(["cargo", "build", "--release", "--manifest-path", MANIFEST_PATH], {
    cwd: ROOT_DIR,
  });
  if (buildProc.exitCode !== 0) {
    return {
      success: false,
      binaryPath: "",
      sha256Path: "",
      sha256: "",
      sizeBytes: 0,
      error: buildProc.stderr.toString().trim() || "cargo build failed",
    };
  }

  const builtBin = path.join(ROOT_DIR, "native", "convo-host", "target", "release", `convo-host${ext}`);
  const outDir = path.join(ROOT_DIR, "native", "bin", `${platform}-${arch}`);
  const destBin = path.join(outDir, `convo-host${ext}`);
  const shaPath = `${destBin}.sha256`;

  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(builtBin, destBin);
  if (platform !== "win32") fs.chmodSync(destBin, 0o755);

  const bytes = fs.readFileSync(destBin);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  fs.writeFileSync(shaPath, `${sha256}  convo-host-${platform}-${arch}${ext}\n`, "utf8");

  return {
    success: true,
    binaryPath: destBin,
    sha256Path: shaPath,
    sha256,
    sizeBytes: bytes.length,
  };
}

if (import.meta.main) {
  const res = buildNativeHost();
  if (!res.success) {
    console.error(`❌ [native] Build failed: ${res.error}`);
    process.exit(1);
  }
  console.log(`✅ [native] Staged ${res.binaryPath} (${(res.sizeBytes / 1024).toFixed(1)} KB, sha256=${res.sha256.slice(0, 12)}...)`);
}
