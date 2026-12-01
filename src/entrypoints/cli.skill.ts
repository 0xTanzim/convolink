import fs from "node:fs";
import path from "node:path";

/**
 * Harness-specific destinations. Only layouts that are documented and stable are
 * listed; anything else goes through `--dir` so we never guess a path into a
 * tool we cannot verify.
 */
export const SKILL_TARGETS = {
  opencode: ".opencode/skills/convolink/SKILL.md",
  claude: ".claude/skills/convolink/SKILL.md",
  cursor: ".cursor/rules/convolink.mdc",
  codex: ".codex/skills/convolink/SKILL.md",
  antigravity: ".agents/skills/convolink/SKILL.md",
} as const;

export type SkillHarness = keyof typeof SKILL_TARGETS;

export interface SkillInstallDeps {
  readonly readSource?: () => string;
}

const SKILL_RELATIVE_PATH = path.join("skills", "convolink", "SKILL.md");
const EXIT_CONFIG = 2;
const EXIT_NEEDS_FORCE = 4;

/**
 * The same file resolves from two depths: `src/entrypoints` while developing, and
 * the package root next to `dist/cli.js` once installed from npm.
 */
export function resolveSkillSourcePath(bases: readonly string[] = [import.meta.dir]): string {
  for (const base of bases) {
    for (const candidate of [
      path.resolve(base, SKILL_RELATIVE_PATH),              // dist/ itself
      path.resolve(base, "..", SKILL_RELATIVE_PATH),        // dist/ -> package root
      path.resolve(base, "..", "..", SKILL_RELATIVE_PATH),  // src/entrypoints -> repo root
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error(`Bundled skill not found. Expected ${SKILL_RELATIVE_PATH} next to dist/ or two levels above src/.`);
}

function readBundledSkill(): string {
  return fs.readFileSync(resolveSkillSourcePath(), "utf-8");
}

function valueOf(args: readonly string[], flag: string): string | undefined {
  const inline = args.find((arg) => arg.startsWith(`${flag}=`));
  if (inline) return inline.slice(flag.length + 1);
  const index = args.indexOf(flag);
  return index !== -1 && index + 1 < args.length ? args[index + 1] : undefined;
}

function isHarness(value: string): value is SkillHarness {
  return value in SKILL_TARGETS;
}

function installOneHarness(
  harnessName: SkillHarness,
  root: string,
  source: string,
  force: boolean,
  withHooks: boolean,
): number {
  const destination = path.join(root, SKILL_TARGETS[harnessName]);
  if (fs.existsSync(destination) && !force) {
    console.error(`Refusing to overwrite ${destination}. Re-run with --force once you have checked your edits.`);
    return EXIT_NEEDS_FORCE;
  }

  const content = destination.endsWith(".mdc")
    ? `---\ndescription: ConvoLink v2 browser-native AI mentor CLI (convo discuss, convo context, convo compare)\nalwaysApply: false\n---\n\n${source}`
    : source;

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content, "utf-8");

  if (destination.endsWith("SKILL.md")) {
    try {
      const skillPath = resolveSkillSourcePath();
      const srcRefDir = path.join(path.dirname(skillPath), "references");
      if (fs.existsSync(srcRefDir)) {
        fs.cpSync(srcRefDir, path.join(path.dirname(destination), "references"), { recursive: true, force: true });
      }
      if (withHooks) {
        installHooksForHarness(harnessName, root, path.join(path.dirname(skillPath), "harnesses"));
      }
    } catch {
      // Non-fatal if references/harnesses are omitted in custom test doubles
    }
  }
  console.log(`✅ Installed the ConvoLink skill for ${harnessName}: ${destination}`);
  return 0;
}

function installHooksForHarness(harnessName: SkillHarness, root: string, harnessDir: string): void {
  if (harnessName === "opencode" && fs.existsSync(path.join(harnessDir, "opencode-plugin.ts"))) {
    const dest = path.join(root, ".opencode/plugins/convolink.ts");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(harnessDir, "opencode-plugin.ts"), dest);
  } else if (harnessName === "claude" && fs.existsSync(path.join(harnessDir, "claude-hooks.json"))) {
    const dest = path.join(root, ".claude/hooks/convolink.json");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(harnessDir, "claude-hooks.json"), dest);
  } else if ((harnessName === "codex" || harnessName === "antigravity") && fs.existsSync(path.join(harnessDir, "agents-snippet.md"))) {
    const agentsFile = path.join(root, "AGENTS.md");
    const snippet = fs.readFileSync(path.join(harnessDir, "agents-snippet.md"), "utf-8");
    const existing = fs.existsSync(agentsFile) ? fs.readFileSync(agentsFile, "utf-8") : "";
    if (!existing.includes("convolink:mentor-protocol:v2")) {
      fs.writeFileSync(agentsFile, `${existing}${existing && !existing.endsWith("\n") ? "\n\n" : ""}${snippet}`, "utf-8");
    }
  }
}

export async function handleSkill(args: string[], deps: SkillInstallDeps = {}): Promise<number> {
  const sub = args[0] ?? "list";

  if (sub === "list") {
    console.log("\nInstallable agent skill targets:");
    for (const [harness, target] of Object.entries(SKILL_TARGETS)) {
      console.log(`  ${harness.padEnd(12)} ${target}`);
    }
    console.log("\n  convo skill install --harness <name|all> [--dir <project>] [--with-hooks] [--force]\n");
    return 0;
  }

  if (sub !== "install") {
    console.error(`Unknown skill command: ${sub}. Use: list, install`);
    return EXIT_CONFIG;
  }

  const harnessName = valueOf(args, "--harness") ?? valueOf(args, "-h");
  const root = path.resolve(valueOf(args, "--dir") ?? process.cwd());
  const force = args.includes("--force");
  const withHooks = args.includes("--with-hooks");

  if (harnessName === "all") {
    const source = (deps.readSource ?? readBundledSkill)();
    for (const key of Object.keys(SKILL_TARGETS) as SkillHarness[]) {
      const code = installOneHarness(key, root, source, force, withHooks);
      if (code !== 0) return code;
    }
    return 0;
  }

  if (!harnessName || !isHarness(harnessName)) {
    console.error(`Unknown harness: ${harnessName ?? "(none)"}. Known: all, ${Object.keys(SKILL_TARGETS).join(", ")}`);
    return EXIT_CONFIG;
  }

  const source = (deps.readSource ?? readBundledSkill)();
  return installOneHarness(harnessName, root, source, force, withHooks);
}
