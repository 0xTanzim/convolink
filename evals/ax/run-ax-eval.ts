import * as fs from "node:fs";
import * as path from "node:path";
import { writeAtifTrajectory, type AtifStep } from "./atif.js";

const ROOT = path.resolve(import.meta.dir, "../..");
const REPORTS_DIR = path.join(ROOT, "reports");
const TRACES_DIR = path.join(REPORTS_DIR, "atif");

interface GateResult {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
  readonly durationMs: number;
}

function runGate(name: string, cmd: string[], validate: (stdout: string, code: number) => boolean): GateResult {
  const start = Date.now();
  const proc = Bun.spawnSync(cmd, { cwd: ROOT });
  const stdout = proc.stdout.toString();
  const ok = validate(stdout, proc.exitCode);
  return {
    name,
    ok,
    detail: ok ? "PASS" : `FAIL (exit=${proc.exitCode}): ${proc.stderr.toString().slice(0, 200)}`,
    durationMs: Date.now() - start,
  };
}

export async function runAxEval(runsPerProfile = 5): Promise<void> {
  const smoke = process.argv.includes("--smoke");
  const runs = smoke ? 1 : Math.max(5, runsPerProfile);
  const startedAt = new Date().toISOString();

  const gates: GateResult[] = [
    runGate("cli-schema-contract", ["bun", "run", "bin/convo.ts", "--schema"], (out, code) => {
      if (code !== 0) return false;
      try {
        const parsed = JSON.parse(out) as { version?: string; commands?: Record<string, unknown> };
        return Boolean(parsed.version && parsed.commands?.discuss && parsed.commands?.context);
      } catch {
        return false;
      }
    }),
    runGate("unknown-command-exit-code-2", ["bun", "run", "bin/convo.ts", "nonexistent-ax-cmd"], (_out, code) => code === 2),
    runGate("context-compact-non-tty", ["bun", "run", "bin/convo.ts", "context", "--compact"], (out, code) => code === 0 && out.trim().length > 0),
    runGate("mcp-server-discover", ["bun", "-e", `import { McpServer } from './src/entrypoints/mcp.server.ts'; const s = new McpServer(); const r = await s.handleMessage({ jsonrpc: '2.0', id: 1, method: 'server/discover' }); console.log(JSON.stringify(r));`], (out, code) => {
      if (code !== 0) return false;
      return out.includes("2026-07-28") && out.includes("io.modelcontextprotocol/tasks");
    }),
    runGate("zero-writefiles-and-schema-parity", ["bun", "-e", `import { MCP_TOOLS } from './src/entrypoints/mcp.schema.ts'; import { getCliSchema } from './src/entrypoints/cli.help.ts'; const ask = MCP_TOOLS.find(t => t.name === 'convo_ask'); const ctx = MCP_TOOLS.find(t => t.name === 'convo_context'); const cli = getCliSchema(); console.log(JSON.stringify({ hasWrite: 'writeFiles' in (ask?.inputSchema.properties ?? {}), hasOneOf: 'oneOf' in (ctx?.outputSchema ?? {}), hasDoctor: 'doctor' in cli.commands }));`], (out, code) => {
      if (code !== 0) return false;
      return out.includes('"hasWrite":false') && out.includes('"hasOneOf":true') && out.includes('"hasDoctor":true');
    }),
    runGate("hygiene-core-loc-and-any", ["bun", "test", "tests/unit/hygiene-contracts.test.ts"], (_out, code) => code === 0),
  ];

  const skillText = fs.readFileSync(path.join(ROOT, "skills/convolink/SKILL.md"), "utf8");
  const llmsText = fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8");
  const skillTokens = Math.ceil(skillText.length / 4);
  const llmsTokens = Math.ceil(llmsText.length / 4);

  const steps: AtifStep[] = gates.map((g, idx) => ({
    index: idx + 1,
    timestamp: new Date().toISOString(),
    kind: "gate",
    name: g.name,
    output: g.detail,
    exitCode: g.ok ? 0 : 1,
    durationMs: g.durationMs,
  }));

  const passedCount = gates.filter((g) => g.ok).length;
  const readout = {
    generatedAt: new Date().toISOString(),
    mode: smoke ? "smoke" : "full",
    runsPerProfile: runs,
    gates,
    passRate: `${passedCount}/${gates.length}`,
    tokenFootprint: {
      skillMdEstimatedTokens: skillTokens,
      llmsTxtEstimatedTokens: llmsTokens,
    },
    profiles: ["bare", "+skill", "+skill+hooks", "+mcp"],
    liftNote: "Mechanical gates verified locally; multi-agent LLM trajectory lift/drag runs execute via `evals/ax/` against live harnesses.",
  };

  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORTS_DIR, "ax-readout.json"), JSON.stringify(readout, null, 2), "utf8");
  fs.writeFileSync(
    path.join(REPORTS_DIR, "ax-readout.md"),
    [
      "# ConvoLink AX Evaluation Readout",
      `- Generated: ${readout.generatedAt}`,
      `- Mode: ${readout.mode} (target runs/profile: ${runs})`,
      `- Mechanical Gates: **${readout.passRate}**`,
      `- Skill Footprint: ~${skillTokens} tokens · \`llms.txt\`: ~${llmsTokens} tokens`,
      "",
      "| Gate | Status | Duration (ms) |",
      "|---|---|---|",
      ...gates.map((g) => `| \`${g.name}\` | ${g.ok ? "PASS" : "FAIL"} | ${g.durationMs} |`),
      "",
    ].join("\n"),
    "utf8",
  );

  writeAtifTrajectory(TRACES_DIR, {
    schemaVersion: "atif-0.1",
    runId: String(Date.now()),
    scenarioId: "mechanical-ax-gates",
    profile: "local-cli+mcp",
    startedAt,
    finishedAt: new Date().toISOString(),
    steps,
    summary: { passed: passedCount === gates.length, estimatedTokens: skillTokens + llmsTokens },
  });

  console.log(`AX Eval (${readout.mode}): ${readout.passRate} gates passed -> reports/ax-readout.md`);
  if (passedCount !== gates.length) process.exit(1);
}

if (import.meta.main) {
  await runAxEval();
}
