import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface ResolveNativeHostOptions {
  readonly packageRoot?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly homeDir?: string;
}

export function nativeHostPlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const ext = platform === "win32" ? ".exe" : "";
  return `${platform}-${arch}/convo-host${ext}`;
}

export function resolvePackageRoot(fromDir: string = import.meta.dir): string {
  for (const up of [".", "..", "../.."]) {
    const candidate = path.resolve(fromDir, up);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
  }
  return path.resolve(fromDir, "../..");
}

export function resolveNativeHostBinary(opts: ResolveNativeHostOptions = {}): string | null {
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const root = opts.packageRoot ?? resolvePackageRoot();
  const home = opts.homeDir ?? os.homedir();
  const ext = platform === "win32" ? ".exe" : "";

  const candidates = [
    path.join(root, "native", "bin", nativeHostPlatformKey(platform, arch)),
    path.join(root, "native", "convo-host", "target", "release", `convo-host${ext}`),
    path.join(home, ".convo", "bin", `convo-host${ext}`),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function ensureNativeHostBinary(opts: ResolveNativeHostOptions & { readonly version?: string } = {}): Promise<string> {
  const existing = resolveNativeHostBinary(opts);
  if (existing) return existing;

  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const root = opts.packageRoot ?? resolvePackageRoot();
  const home = opts.homeDir ?? os.homedir();
  const ext = platform === "win32" ? ".exe" : "";
  const cargoToml = path.join(root, "native", "convo-host", "Cargo.toml");

  if (fs.existsSync(cargoToml)) {
    const cargoCheck = Bun.spawnSync(["cargo", "--version"]);
    if (cargoCheck.exitCode === 0) {
      const build = Bun.spawnSync(["cargo", "build", "--release", "--manifest-path", cargoToml], { cwd: root });
      if (build.exitCode === 0) {
        const built = path.join(root, "native", "convo-host", "target", "release", `convo-host${ext}`);
        if (fs.existsSync(built)) return built;
      }
    }
  }

  const version = opts.version ?? readPackageVersion(root);
  const assetName = `convo-host-${platform}-${arch}${ext}`;
  const tag = `v${version.replace(/^v/, "")}`;
  const baseUrl = `https://github.com/0xTanzim/convolink/releases/download/${tag}`;
  const destDir = path.join(home, ".convo", "bin");
  const destPath = path.join(destDir, `convo-host${ext}`);

  const binRes = await fetch(`${baseUrl}/${assetName}`);
  if (!binRes.ok) {
    throw new Error(
      `Native host binary not found locally and release download failed (${binRes.status} from ${baseUrl}/${assetName}). ` +
      `Install Rust (cargo) and run \`cargo build --release --manifest-path native/convo-host/Cargo.toml\`.`,
    );
  }
  const bytes = Buffer.from(await binRes.arrayBuffer());
  const shaRes = await fetch(`${baseUrl}/${assetName}.sha256`).catch(() => null);
  if (shaRes?.ok) {
    const expected = (await shaRes.text()).trim().split(/\s+/)[0]?.toLowerCase();
    const actual = crypto.createHash("sha256").update(bytes).digest("hex").toLowerCase();
    if (expected && expected !== actual) {
      throw new Error(`SHA-256 mismatch downloading ${assetName}: expected ${expected}, got ${actual}`);
    }
  }

  fs.mkdirSync(destDir, { recursive: true, mode: 0o755 });
  fs.writeFileSync(destPath, bytes, { mode: 0o755 });
  return destPath;
}

function readPackageVersion(root: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "2.0.0-alpha.1";
  } catch {
    return "2.0.0-alpha.1";
  }
}
