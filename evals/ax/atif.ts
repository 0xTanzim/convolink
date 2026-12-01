import * as fs from "node:fs";
import * as path from "node:path";

export interface AtifStep {
  readonly index: number;
  readonly timestamp: string;
  readonly kind: "command" | "tool_call" | "gate" | "verdict";
  readonly name: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly exitCode?: number;
  readonly durationMs: number;
}

export interface AtifTrajectory {
  readonly schemaVersion: "atif-0.1";
  readonly runId: string;
  readonly scenarioId: string;
  readonly profile: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly steps: readonly AtifStep[];
  readonly summary: {
    readonly passed: boolean;
    readonly estimatedTokens: number;
  };
}

export function writeAtifTrajectory(outDir: string, trajectory: AtifTrajectory): string {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${trajectory.scenarioId}-${trajectory.profile}-${trajectory.runId}.atif.json`);
  fs.writeFileSync(file, JSON.stringify(trajectory, null, 2), "utf8");
  return file;
}
