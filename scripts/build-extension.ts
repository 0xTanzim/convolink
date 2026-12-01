import fs from "node:fs";
import path from "node:path";

export interface BuildOptions {
  readonly target: "chrome" | "firefox" | "all";
  readonly outDir?: string;
  readonly zip?: boolean;
  readonly version?: string;
}

export interface BuildResult {
  readonly success: boolean;
  readonly buildId?: string;
  readonly outDir: string;
  readonly zipPath?: string;
  readonly xpiPath?: string;
  readonly versionedZipPath?: string;
  readonly version?: string;
  readonly error?: string;
}

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const EXT_ROOT = path.join(ROOT_DIR, "extensions/convolink-companion");
const CHROME_MANIFEST_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvUSyN7sqFUCpq/50vu0IY4XA1v4WtLQUyqLWHVRTOV3AUgoB2cVbNR3VIs/foFJQreKnks1xEXeCt4aLu9uGjNP0EE0j2kktRrhqudgjI2Jk6L7Ok4zqHjVW1BrwBds+Qo0ds+hfIdrwZMS5/wiCTJ1IFQ+l/vVV8riJPJ5EHBipjSlVFRR/ZMKB/AtNs8oHxzrO2BHHlbxZtP6q6/AqZ4lnuZ7MC1Pk14hTAjgFrXhLZDGl3vwDO5RDJatZZ1zNN+ofJtHnRx8ByC+wOnwKj99zbuNAeAFBU39BjFqWGokewnpFqzYKMfhS/PeKAwoEVFhMGuucH85ECwWjTWo+UwIDAQAB";

const AI_HOSTS = [
  "https://chatgpt.com/*",
  "https://chat.deepseek.com/*",
  "https://gemini.google.com/*",
  "https://claude.ai/*",
];

export function createBuildId(now = Date.now()): string {
  return now.toString(36);
}

export function getProjectVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf-8")) as { version?: string };
    if (pkg.version) return pkg.version;
  } catch {}
  return "2.0.0";
}

export function toManifestVersion(semver: string): string {
  const clean = semver.replace(/^v/, "").trim();
  const [core, pre] = clean.split("-");
  const parts = (core || "2.0.0").split(".").slice(0, 3).map((n) => parseInt(n, 10) || 0);
  if (!pre) return `${parts[0] ?? 2}.${parts[1] ?? 0}.${parts[2] ?? 0}`;
  const preNum = parseInt(pre.match(/\d+/)?.[0] ?? "1", 10) || 1;
  return `${parts[0] ?? 2}.${parts[1] ?? 0}.${parts[2] ?? 0}.${preNum}`;
}

export function buildManifest(target: "chrome" | "firefox", version: string): Record<string, unknown> {
  const manifestVersion = toManifestVersion(version);
  return {
    manifest_version: 3,
    name: "ConvoLink Companion",
    version: manifestVersion,
    ...(target === "chrome" && manifestVersion !== version ? { version_name: version } : {}),
    description: "Event-driven intelligence & context bridge for ConvoLink and local AI agents.",
    ...(target === "chrome" ? { key: CHROME_MANIFEST_KEY } : {}),
    permissions:
      target === "chrome"
        ? ["tabs", "storage", "alarms", "scripting", "debugger", "activeTab", "nativeMessaging", "sidePanel"]
        : ["tabs", "storage", "alarms", "scripting", "activeTab", "nativeMessaging"],
    host_permissions: AI_HOSTS,
    content_scripts: [
      {
        matches: AI_HOSTS,
        js: ["content-engine.js"],
        run_at: "document_idle",
      },
    ],
    background:
      target === "firefox"
        ? { scripts: ["background.js"], type: "module" }
        : { service_worker: "background.js", type: "module" },
    action: {
      default_popup: "popup.html",
      default_title: "ConvoLink Companion",
    },
    ...(target === "chrome"
      ? { side_panel: { default_path: "sidepanel.html" } }
      : {
          sidebar_action: { default_panel: "sidepanel.html", default_title: "ConvoLink Mentor" },
          browser_specific_settings: { gecko: { id: "companion@convolink.local", strict_min_version: "109.0" } },
        }),
  };
}

async function bundle(entry: string, outDir: string, naming: string): Promise<void> {
  const result = await Bun.build({ entrypoints: [entry], outdir: outDir, naming, target: "browser", minify: false });
  if (!result.success) {
    throw new Error(result.logs.map((log) => log.message).join("\n") || `Failed to build ${entry}`);
  }
}

export async function buildExtension(options: BuildOptions): Promise<BuildResult> {
  const target = options.target === "firefox" ? "firefox" : "chrome";
  const outDir = options.outDir || path.join(EXT_ROOT, ".output", `${target}-mv3`);
  const version = options.version || getProjectVersion();

  try {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    await bundle(path.join(EXT_ROOT, "entrypoints/background.ts"), outDir, "background.js");
    await bundle(path.join(EXT_ROOT, "entrypoints/content/content-engine.ts"), outDir, "content-engine.js");
    await bundle(path.join(EXT_ROOT, "entrypoints/popup/main.ts"), outDir, "popup.js");
    await bundle(path.join(EXT_ROOT, "entrypoints/sidepanel/main.ts"), outDir, "sidepanel.js");

    const buildId = createBuildId();
    fs.writeFileSync(
      path.join(outDir, "build-meta.json"),
      JSON.stringify({ version, buildId, builtAt: new Date().toISOString() }, null, 2),
    );

    const popupHtml = fs
      .readFileSync(path.join(EXT_ROOT, "entrypoints/popup/index.html"), "utf-8")
      .replace(/src=["']\.\/main\.ts["']/, 'src="./popup.js"');
    fs.writeFileSync(path.join(outDir, "popup.html"), popupHtml, "utf-8");

    const sidepanelHtml = fs
      .readFileSync(path.join(EXT_ROOT, "entrypoints/sidepanel/index.html"), "utf-8")
      .replace(/src=["']\.\/main\.ts["']/, 'src="./sidepanel.js"');
    fs.writeFileSync(path.join(outDir, "sidepanel.html"), sidepanelHtml, "utf-8");

    fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(buildManifest(target, version), null, 2), "utf-8");

    let zipPath: string | undefined;
    let xpiPath: string | undefined;
    let versionedZipPath: string | undefined;
    if (options.zip) {
      const parentDir = path.dirname(outDir);
      zipPath = path.join(parentDir, `convolink-companion-${target}.zip`);
      versionedZipPath = path.join(parentDir, `convolink-companion-${target}-v${version}.zip`);
      for (const archive of [zipPath, versionedZipPath]) {
        if (fs.existsSync(archive)) fs.unlinkSync(archive);
      }
      for (const entry of fs.readdirSync(parentDir)) {
        if (entry.startsWith(`convolink-companion-${target}-v`) && entry.endsWith(".zip")) {
          fs.unlinkSync(path.join(parentDir, entry));
        }
      }
      const zipProc = Bun.spawnSync(["zip", "-r", "-q", zipPath, "."], { cwd: outDir });
      if (zipProc.exitCode !== 0) {
        return { success: false, outDir, error: `Zip creation failed: ${zipProc.stderr.toString()}` };
      }
      fs.copyFileSync(zipPath, versionedZipPath);
      if (target === "firefox") {
        xpiPath = path.join(parentDir, "convolink-companion-firefox.xpi");
        fs.copyFileSync(zipPath, xpiPath);
      }
    }

    return { success: true, buildId, outDir, zipPath, xpiPath, versionedZipPath, version };
  } catch (error) {
    return { success: false, outDir, error: (error as Error).message };
  }
}

if (import.meta.main) {
  const zip = !process.argv.includes("--no-zip");
  const targetArg = process.argv.find((arg) => arg.startsWith("--target="));
  const target = (targetArg?.split("=")[1] ?? "all") as BuildOptions["target"];
  const version = getProjectVersion();
  const targets: Array<"chrome" | "firefox"> =
    target === "firefox" ? ["firefox"] : target === "chrome" ? ["chrome"] : ["chrome", "firefox"];

  console.log(`📦 Building ConvoLink Companion Extensions (v${version})...`);
  for (const current of targets) {
    const result = await buildExtension({ target: current, zip, version });
    if (!result.success) {
      console.error(`❌ [${current.toUpperCase()}] ${result.error}`);
      process.exit(1);
    }
    console.log(`✅ [${current.toUpperCase()}] ${result.outDir}`);
    if (result.zipPath) console.log(`   📦 ${result.zipPath}`);
    if (result.xpiPath) console.log(`   🦊 ${result.xpiPath}`);
  }
}
