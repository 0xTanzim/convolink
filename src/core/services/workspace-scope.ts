import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export interface WorkspaceScope {
  readonly workDir: string;
  readonly repoRoot: string;
  readonly worktreeKey: string;
  readonly packageScope: string;
  readonly sessionName: string;
}

const PACKAGE_MARKERS = ["package.json", "Cargo.toml", "pyproject.toml", "go.mod"] as const;

function findNearestMarkerDir(startDir: string, predicate: (dir: string) => boolean): string | null {
  let current = path.resolve(startDir);
  while (true) {
    if (predicate(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Resolves deterministic monorepo and git-worktree coordinates from `workDir`
 * so concurrent subagents in separate worktrees or packages never clobber state.
 */
export function resolveWorkspaceScope(workDir = process.cwd(), sessionName = "default"): WorkspaceScope {
  const absWorkDir = path.resolve(workDir);
  const gitRoot = findNearestMarkerDir(absWorkDir, (dir) => fs.existsSync(path.join(dir, ".git")));
  const repoRoot = gitRoot ?? absWorkDir;

  const pkgDir = findNearestMarkerDir(absWorkDir, (dir) => {
    if (dir.length < repoRoot.length) return false;
    return PACKAGE_MARKERS.some((marker) => fs.existsSync(path.join(dir, marker)));
  });

  const relPkg = pkgDir ? path.relative(repoRoot, pkgDir).replace(/\\/g, "/") : "";
  const packageScope = relPkg || ".";
  const worktreeKey = crypto.createHash("sha256").update(absWorkDir).digest("hex").slice(0, 12);

  return {
    workDir: absWorkDir,
    repoRoot,
    worktreeKey,
    packageScope,
    sessionName: sessionName.trim() || "default",
  };
}
