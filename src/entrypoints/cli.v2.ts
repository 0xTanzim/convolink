import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { createContainer } from "../container.js";
import { BrowserDiscoveryService } from "../adapters/browsers/browser-discovery.js";
import { ProjectConfigAdapter } from "../adapters/config/project-config.adapter.js";
import { SessionPointerAdapter } from "../adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../adapters/storage/workspace-sink.adapter.js";
import { DaemonClient } from "../adapters/daemon/daemon-client.js";
import { parseThreadUrl } from "../core/services/setup/thread-target.js";
import { loadAttachedFilesContext } from "./file-context.js";
import { ConvoError, fromIpcFailure } from "../core/errors/convo-error.js";
import type { PlatformId, ReasoningMode, ToggleOptions } from "../core/ports/platform.port.js";
import { PromptPacketBuilder } from "../core/services/prompt-packet.builder.js";
import { resolveDiscussTarget } from "../core/services/discuss-continuity.js";
import type { AskResult } from "../core/services/orchestrator.types.js";
import { printJson, printError, successEnvelope, failureEnvelope, hasJsonFlag, resolveOutputMode, spillIfExceeds, filterFields } from "./cli.output.js";
import { readStdin } from "./cli.args.js";
import { buildPlatformChoiceElicitation } from "../core/services/elicitation-contract.js";
import { createPalette, isRichTty } from "./ui/theme.js";
import { renderBadge, renderCard, renderMarkdownAnsi } from "./ui/primitives.js";
import { createPhaseSpinner } from "./ui/spinner.js";
import { promptInteractiveOptions } from "./ui/interactive-prompt.js";

type Container = ReturnType<typeof createContainer>;
const MAX_DIFF_BYTES = 48_000;
const MAX_FILE_BYTES = 24_000;

function flagVal(args: readonly string[], flag: string): string | undefined {
  const inline = args.find((a) => a.startsWith(`${flag}=`));
  if (inline) return inline.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 512));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return true;
  }
  return false;
}

export async function handleInit(container: Container, args: string[]): Promise<number> {
  const json = hasJsonFlag(args);
  const auto = args.includes("--auto");
  const live = await container.transportRegistry.listLiveCandidates();
  const disk = await new BrowserDiscoveryService().discoverProfiles().catch(() => []);
  const ranked = container.authMatrix.rankCandidates(live, disk);

  if (ranked.length === 0) {
    const err = new ConvoError(
      "no-browser-found",
      "No browsers or profiles discovered.",
      "Open Chrome/Brave/Zen with ConvoLink Companion or remote debugging.",
    );
    if (json) printJson(failureEnvelope("init", err));
    else printError(err, "init");
    return err.exitCode;
  }

  const authReady = ranked.filter((c) => c.authenticatedCount > 0);
  if (auto && (authReady.length === 1 || ranked.length === 1)) {
    const chosen = authReady[0] ?? ranked[0]!;
    const cfg = container.authMatrix.buildProjectConfig(chosen);
    await new ProjectConfigAdapter().saveV2(cfg);
    if (json) printJson(successEnvelope("init", { bound: true, config: cfg }));
    else console.log(`✅ Bound workspace to [${chosen.index}] ${chosen.browserId} (${chosen.profileLabel}) via ${chosen.transport}`);
    return 0;
  }

  if (json) {
    printJson(
      successEnvelope("init", {
        bound: false,
        candidates: ranked,
        next_actions: [{ command: "convo use 1 --json", description: "Bind the top-ranked authenticated browser/profile" }],
      }),
    );
    return 0;
  }

  if (isRichTty(args)) {
    const p = createPalette(true);
    const live = ranked.filter((c) => c.isRunning);
    const offline = ranked.filter((c) => !c.isRunning);
    const lines: string[] = [];
    if (live.length > 0) {
      lines.push(p.bold("Live Connected Browsers"));
      for (const c of live) {
        const pills = (["deepseek", "chatgpt", "claude", "gemini"] as const)
          .map((id) =>
            c.authenticatedPlatforms.includes(id) ? p.green(`● ${id}`) : p.slate(`○ ${id}`),
          )
          .join("  ");
        lines.push(`  ${p.cyan(`${c.index})`)} ${p.bold(c.browserId)} [${c.profileLabel}] ${p.slate(`(${c.transport})`)}`);
        lines.push(`     ${pills}`);
      }
    }
    if (offline.length > 0) {
      if (lines.length > 0) lines.push("");
      lines.push(p.dim("Offline Disk Profiles"));
      for (const c of offline) {
        lines.push(`  ${p.slate(`${c.index})`)} ${c.browserId} [${c.profileLabel}] ${p.slate(`(${c.transport})`)}`);
      }
    }
    console.log(renderCard("ConvoLink Auth Readiness Matrix", lines, { rich: true }));
    if (process.stdin.isTTY && !args.includes("--no-prompt")) {
      const picked = await promptInteractiveOptions(
        "Bind workspace to which browser profile? (Esc to skip)",
        ranked.map((c) => ({
          value: String(c.index),
          label: `${c.index}) ${c.browserId} [${c.profileLabel}] · ${
            c.authenticatedPlatforms.length > 0 ? `Ready: ${c.authenticatedPlatforms.join(", ")}` : c.isRunning ? "Connected" : "Offline"
          }`,
        })),
      );
      if (picked?.[0]) {
        return handleUse(container, [picked[0]]);
      }
    }
    console.log(p.slate("\nBind anytime: convo use <index> [--chatgpt <index>] [--claude <index>]\n"));
    return 0;
  }

  console.log("ConvoLink Auth Readiness Matrix:");
  for (const c of ranked) {
    const ready = c.authenticatedPlatforms.length > 0 ? `Ready: ${c.authenticatedPlatforms.join(", ")}` : "No live AI logins detected";
    console.log(`  ${c.index}) ${c.browserId} [${c.profileLabel}] (${c.transport}) · ${ready}`);
  }
  console.log("\nBind in 1 step: convo use <index> [--chatgpt <index>] [--claude <index>]");
  return 0;
}

export async function handleUse(container: Container, args: string[]): Promise<number> {
  const json = hasJsonFlag(args);
  const primaryIdx = Number(args.find((a) => /^\d+$/.test(a)) ?? "1");
  const live = await container.transportRegistry.listLiveCandidates();
  const disk = await new BrowserDiscoveryService().discoverProfiles().catch(() => []);
  const ranked = container.authMatrix.rankCandidates(live, disk);

  const primary = ranked.find((c) => c.index === primaryIdx);
  if (!primary) {
    const err = new ConvoError("invalid-argument", `Candidate #${primaryIdx} not found.`, "Run `convo init --json` to list valid candidates.");
    if (json) printJson(failureEnvelope("use", err));
    else printError(err, "use");
    return err.exitCode;
  }

  const perPlatform: Partial<Record<PlatformId, typeof primary>> = {};
  for (const p of ["chatgpt", "claude", "deepseek", "gemini"] as const) {
    const val = flagVal(args, `--${p}`);
    if (val) {
      const hit = ranked.find((c) => c.index === Number(val));
      if (!hit) {
        const err = new ConvoError("invalid-argument", `Candidate #${val} for --${p} not found.`, "Run `convo init --json` to view indices.");
        if (json) printJson(failureEnvelope("use", err));
        else printError(err, "use");
        return err.exitCode;
      }
      perPlatform[p] = hit;
    }
  }

  const cfg = container.authMatrix.buildProjectConfig(primary, perPlatform);
  await new ProjectConfigAdapter().saveV2(cfg);
  if (json) printJson(successEnvelope("use", { bound: true, config: cfg }));
  else console.log(`✅ Saved .convo/config.json v2 -> default: ${primary.browserId} [${primary.profileLabel}] (${primary.transport})`);
  return 0;
}

export async function handleContext(args: string[], workDir = process.cwd()): Promise<number> {
  const compact = args.includes("--compact");
  const ifActive = args.includes("--if-active");
  const json = hasJsonFlag(args);
  const svc = new DiscussionSessionService(new SessionPointerAdapter(), new ContextCompilerService(), new WorkspaceFileSinkAdapter());

  if (ifActive) {
    const active = await svc.getSession(flagVal(args, "--session"), workDir);
    const hasBrief = fs.existsSync(path.join(workDir, ".convo", "CONTEXT.md"));
    if (!active && !hasBrief) {
      if (json) printJson(successEnvelope("context", { active: false, compact: "" }));
      return 0;
    }
  }

  const sessionArg = flagVal(args, "--session");
  if (compact) {
    const text = await svc.buildCompactContext(workDir, sessionArg);
    if (json) printJson(successEnvelope("context", { compact: text }));
    else console.log(text);
    return 0;
  }

  const session = await svc.getSession(sessionArg, workDir);
  const resolvedName = session?.sessionName ?? sessionArg;
  const scopedPath = resolvedName ? path.join(workDir, ".convo", "sessions", resolvedName.replace(/[^a-zA-Z0-9._-]/g, "_"), "CONTEXT.md") : "";
  const contextPath = scopedPath && fs.existsSync(scopedPath) ? scopedPath : path.join(workDir, ".convo", "CONTEXT.md");
  const brief = fs.existsSync(contextPath) ? fs.readFileSync(contextPath, "utf8") : "";
  if (json) printJson(successEnvelope("context", { session, brief }));
  else console.log(brief || (await svc.buildCompactContext(workDir, sessionArg)));
  return 0;
}

const DISCUSS_VALUE_FLAGS = new Set([
  "--session", "--files", "--platform", "-p", "--format",
  "--max-chars", "--fields", "--mode", "--tier", "--timeout",
  "--target", "--cadence",
]);

export function parseDiscussFlags(args: readonly string[]): {
  readonly prompt: string;
  readonly timeoutMs?: number;
  readonly cadence?: "human" | "fast";
  readonly targetId?: string;
} {
  const promptParts: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token.startsWith("-")) {
      const eqIdx = token.indexOf("=");
      const flagName = eqIdx !== -1 ? token.slice(0, eqIdx) : token;
      if (eqIdx === -1 && DISCUSS_VALUE_FLAGS.has(flagName)) i++;
      continue;
    }
    promptParts.push(token);
  }
  const timeoutRaw = flagVal(args, "--timeout");
  const timeoutMs = timeoutRaw && Number(timeoutRaw) > 0 ? Number(timeoutRaw) : undefined;
  const cadenceRaw = flagVal(args, "--cadence");
  const cadence = cadenceRaw === "fast" || cadenceRaw === "human" ? cadenceRaw : undefined;
  const targetId = flagVal(args, "--target");
  return {
    prompt: promptParts.join(" ").trim(),
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(cadence ? { cadence } : {}),
    ...(targetId ? { targetId } : {}),
  };
}

export async function handleDiscuss(container: Container, args: string[]): Promise<number> {
  const json = hasJsonFlag(args);
  const stream = args.includes("--stream");
  const isNew = args.includes("--new");
  const cleanSlate = args.includes("--clean-slate");
  const includeDiff = args.includes("--diff");
  const isReview = args.includes("--review");
  const thinkFlag = args.includes("--think") ? true : args.includes("--no-think") ? false : undefined;
  const searchFlag = args.includes("--search") ? true : args.includes("--no-search") ? false : undefined;
  const deepResearchFlag = args.includes("--research") ? true : undefined;
  const tierFlag = flagVal(args, "--tier") as ToggleOptions["tier"];
  const modeFlag = (flagVal(args, "--mode") as ReasoningMode | undefined) ?? (isReview ? "review" : undefined);
  const toggles: ToggleOptions = {
    ...(thinkFlag !== undefined ? { think: thinkFlag } : {}),
    ...(searchFlag !== undefined ? { search: searchFlag } : {}),
    ...(deepResearchFlag !== undefined ? { deepResearch: deepResearchFlag } : {}),
    ...(tierFlag !== undefined ? { tier: tierFlag } : {}),
  };
  const sessionName = flagVal(args, "--session") ?? "default";
  const filesArg = flagVal(args, "--files");
  const maxCharsRaw = flagVal(args, "--max-chars");
  const maxChars = maxCharsRaw && Number(maxCharsRaw) > 0 ? Number(maxCharsRaw) : undefined;
  const fieldsCsv = flagVal(args, "--fields");
  const outputMode = resolveOutputMode(args);
  const platformArg = (flagVal(args, "--platform") ?? flagVal(args, "-p")) as PlatformId | undefined;
  const parsedFlags = parseDiscussFlags(args);
  const cadenceFlag = args.includes("--fast") ? "fast" : parsedFlags.cadence;

  let prompt = parsedFlags.prompt;
  if (!prompt) {
    const piped = await readStdin();
    if (piped) prompt = piped;
  }
  if (!prompt && isReview) prompt = "Review these changes for correctness, edge cases, and regressions.";
  if (!prompt) {
    const err = new ConvoError("invalid-argument", "Prompt is required for `convo discuss`.", "Pass a prompt string, pipe via stdin, or pass `--review`.");
    if (json) printJson(failureEnvelope("discuss", err));
    else printError(err, "discuss");
    return err.exitCode;
  }

  const contextBlocks: string[] = [];
  if (includeDiff || isReview) {
    const diffProc = Bun.spawnSync(["git", "diff", "HEAD"], { cwd: process.cwd() });
    if (diffProc.exitCode === 0) {
      const rawDiff = diffProc.stdout.toString();
      const truncated = rawDiff.length > MAX_DIFF_BYTES ? `${rawDiff.slice(0, MAX_DIFF_BYTES)}\n... [diff truncated at 48KB]` : rawDiff;
      if (truncated.trim()) contextBlocks.push(`\`\`\`diff\n${truncated.trim()}\n\`\`\``);
    } else if (stream) {
      process.stderr.write(`${JSON.stringify({ event: "warning", message: "git diff unavailable (not a git repository or no HEAD)" })}\n`);
    }
  }

  if (filesArg) {
    try {
      contextBlocks.push(...loadAttachedFilesContext(filesArg.split(",").map((s) => s.trim()).filter(Boolean), process.cwd()));
    } catch (err) {
      if (json) printJson(failureEnvelope("discuss", err));
      else printError(err, "discuss");
      return err instanceof ConvoError ? err.exitCode : 2;
    }
  }

  const continuity = await resolveDiscussTarget({
    svc: container.discussionService,
    workDir: process.cwd(),
    sessionName,
    requestedPlatform: platformArg,
    isNew,
    cleanSlate,
    prompt,
  });
  const basePrompt = continuity.enrichedPrompt;
  const fullPrompt = PromptPacketBuilder.build({
    prompt: basePrompt,
    mode: modeFlag,
    attachedBlocks: contextBlocks,
  });
  const parsedThread = continuity.threadUrl ? parseThreadUrl(continuity.threadUrl) : null;
  let platform: PlatformId | undefined = continuity.platform;
  if (!platform) {
    const liveTabs = await container.orchestrator.listTabs().catch(() => []);
    const livePlatforms = [...new Set(liveTabs.map((t) => t.platformId).filter((id): id is PlatformId => Boolean(id)))];
    if (livePlatforms.length === 1) {
      platform = livePlatforms[0]!;
    } else {
      const spec = buildPlatformChoiceElicitation({
        multiSelect: false,
        ...(livePlatforms.length > 1 ? { available: livePlatforms } : {}),
      });
      if (!json && process.stdin.isTTY && process.stdout.isTTY) {
        const picked = await promptInteractiveOptions(spec.message, spec.options ?? []);
        if (!picked?.[0]) return 0;
        platform = picked[0] as PlatformId;
      } else {
        const err = new ConvoError(
          "selection-unavailable",
          "No active mentor session or unambiguous AI platform is open.",
          "Prompt the user with `elicitation` options and pass `-p <chatgpt|claude|deepseek|gemini>`.",
          { elicitation: spec },
        );
        if (json) printJson(failureEnvelope("discuss", err));
        else printError(err, "discuss");
        return err.exitCode;
      }
    }
  }

  const richTty = !json && isRichTty(args);
  const spinner = createPhaseSpinner(process.stderr, Boolean(stream && richTty && process.stderr.isTTY));
  try {
    let res: AskResult;
    const daemon = new DaemonClient();
    if (await daemon.isAlive()) {
      try {
        const ipc = await daemon.sendRequest<AskResult>(
          "discuss",
          {
            prompt: fullPrompt,
            platform,
            ...(Object.keys(toggles).length > 0 ? { toggles } : {}),
            ...(parsedFlags.targetId || continuity.targetId ? { targetId: parsedFlags.targetId ?? continuity.targetId } : {}),
            ...(parsedFlags.timeoutMs ? { timeoutMs: parsedFlags.timeoutMs } : {}),
            ...(cadenceFlag ? { cadence: cadenceFlag } : {}),
            ...(parsedThread?.ok ? { thread: parsedThread.target } : {}),
            newChat: isNew && !continuity.targetId,
          },
          parsedFlags.timeoutMs ?? 300_000,
          {
            stream,
            cwd: process.cwd(),
            onEvent: (ev, data) => {
              if (!stream) return;
              if (ev === "delta") {
                if (!richTty || !process.stderr.isTTY) process.stderr.write(`${JSON.stringify({ event: "delta", ...(data as Record<string, unknown>) })}\n`);
                return;
              }
              const d = data as { stage?: string; platform?: string; elapsedMs?: number };
              if (richTty && process.stderr.isTTY) spinner.update(d.stage ?? "working", d.platform, d.elapsedMs);
              else process.stderr.write(`${JSON.stringify({ event: "phase", ...(data as Record<string, unknown>) })}\n`);
            },
          },
        );
        if (!ipc.ok) throw fromIpcFailure(ipc.code, ipc.error, (ipc as { elicitation?: import("../core/ports/elicitation.port.js").ElicitationPromptSpec }).elicitation);
        res = ipc.result!;
      } finally {
        daemon.disconnect();
      }
    } else {
      res = await container.orchestrator.ask({
        prompt: fullPrompt,
        platform,
        ...(Object.keys(toggles).length > 0 ? { toggles } : {}),
        ...(parsedFlags.targetId || continuity.targetId ? { targetId: parsedFlags.targetId ?? continuity.targetId } : {}),
        ...(parsedFlags.timeoutMs ? { timeoutMs: parsedFlags.timeoutMs } : {}),
        ...(cadenceFlag ? { cadence: cadenceFlag } : {}),
        ...(parsedThread?.ok ? { thread: parsedThread.target } : {}),
        newChat: isNew && !continuity.targetId,
        progress: stream
          ? {
              report: (ev) => {
                if (richTty && process.stderr.isTTY) spinner.update(ev.stage, ev.platform, ev.elapsedMs);
                else process.stderr.write(`${JSON.stringify({ event: "phase", ...ev })}\n`);
              },
            }
          : undefined,
      });
    }
    spinner.clear();

    const recorded = await container.discussionService.recordExchange({
      sessionName: continuity.effectiveSessionName,
      workDir: process.cwd(),
      platform: res.tab.platformId ?? platform,
      threadId: res.tab.threadId ?? res.tab.targetId,
      threadUrl: res.tab.url,
      targetId: res.tab.targetId,
      title: res.tab.title,
      prompt,
      answer: res.turn.markdownContent,
      codeBlocks: res.turn.codeBlocks,
      turnHash: res.turn.contentHash,
      riskLabels: res.riskLabels,
      ...(res.truncated ? { truncated: true } : {}),
      ...(continuity.preservePrimaryActive ? { preserveActiveSession: true } : {}),
    });

    const spilled = spillIfExceeds(res.turn.markdownContent, maxChars, process.cwd());
    if (json) {
      const payload = filterFields(
        {
          session: recorded,
          text: spilled.text,
          ...(spilled.spilledPath ? { spilledPath: spilled.spilledPath } : {}),
          turnProof: {
            turnCount: recorded.turnCount,
            turnHash: recorded.lastTurnHash,
            threadUrl: recorded.threadUrl,
          },
          next_actions: [{ command: `convo discuss --session ${sessionName} -p ${recorded.platform} "<follow-up>"`, description: "Continue this mentor thread" }],
        },
        fieldsCsv,
      );
      printJson(successEnvelope("discuss", payload));
    } else if (outputMode === "agent") {
      console.log(spilled.text);
      console.log(`\n[convolink: session=${recorded.sessionName} platform=${recorded.platform} thread=${recorded.threadId} turn=${recorded.turnCount} hash=${recorded.lastTurnHash}]`);
    } else {
      const p = createPalette(richTty);
      console.log(renderMarkdownAnsi(spilled.text, richTty));
      console.log(
        p.slate(
          `\n[convolink: session=${recorded.sessionName} platform=${recorded.platform} thread=${recorded.threadId} turn=${recorded.turnCount} hash=${recorded.lastTurnHash} context=.convo/CONTEXT.md]`,
        ),
      );
    }
    return 0;
  } catch (err) {
    spinner.clear();
    if (json) {
      printJson(failureEnvelope("discuss", err));
      return err instanceof ConvoError ? err.exitCode : 6;
    }
    return printError(err, "discuss");
  }
}

function resolveRepoAsset(relPath: string): string {
  for (const up of ["..", "../.."]) {
    const candidate = path.resolve(import.meta.dir, up, relPath);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.resolve(import.meta.dir, "..", relPath);
}

export async function handleInstallHost(): Promise<number> {
  const home = os.homedir();
  const { ensureNativeHostBinary, resolvePackageRoot } = await import("./native-host-resolver.js");
  const pkgRoot = resolvePackageRoot(import.meta.dir);
  const hostPath = await ensureNativeHostBinary({ packageRoot: pkgRoot, homeDir: home });
  const cliEntry = path.join(pkgRoot, "dist", "cli.js");
  if (fs.existsSync(cliEntry)) {
    const binDir = path.join(home, ".convo", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(binDir, "cli-entry.txt"), `${cliEntry}\n`, "utf8");
  }
  const chromeManifest = {
    name: "com.convolink.bridge",
    description: "ConvoLink Native Messaging Host",
    path: hostPath,
    type: "stdio",
    allowed_origins: ["chrome-extension://ekphllhfkdmlbfjkkdldpccmkdjkjklg/"],
  };
  const geckoManifest = {
    name: "com.convolink.bridge",
    description: "ConvoLink Native Messaging Host",
    path: hostPath,
    type: "stdio",
    allowed_extensions: ["companion@convolink.local"],
  };

  const targets: Array<{ dir: string; body: unknown; winRegKey?: string }> =
    process.platform === "linux"
      ? [
          { dir: path.join(home, ".config/google-chrome/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, ".config/chromium/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, ".config/microsoft-edge/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, ".mozilla/native-messaging-hosts"), body: geckoManifest },
          { dir: path.join(home, ".zen/native-messaging-hosts"), body: geckoManifest },
        ]
      : process.platform === "darwin"
      ? [
          { dir: path.join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, "Library/Application Support/Chromium/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, "Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, "Library/Application Support/Microsoft Edge/NativeMessagingHosts"), body: chromeManifest },
          { dir: path.join(home, "Library/Application Support/Mozilla/NativeMessagingHosts"), body: geckoManifest },
          { dir: path.join(home, "Library/Application Support/zen/NativeMessagingHosts"), body: geckoManifest },
        ]
      : process.platform === "win32"
      ? [
          { dir: path.join(process.env.APPDATA ?? home, "ConvoLink/NativeMessagingHosts/chrome"), body: chromeManifest, winRegKey: "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.convolink.bridge" },
          { dir: path.join(process.env.APPDATA ?? home, "ConvoLink/NativeMessagingHosts/edge"), body: chromeManifest, winRegKey: "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.convolink.bridge" },
          { dir: path.join(process.env.APPDATA ?? home, "ConvoLink/NativeMessagingHosts/gecko"), body: geckoManifest, winRegKey: "HKCU\\Software\\Mozilla\\NativeMessagingHosts\\com.convolink.bridge" },
        ]
      : [];

  for (const t of targets) {
    fs.mkdirSync(t.dir, { recursive: true });
    const manifestFile = path.join(t.dir, "com.convolink.bridge.json");
    fs.writeFileSync(manifestFile, `${JSON.stringify(t.body, null, 2)}\n`, { mode: 0o644 });
    if (process.platform === "win32" && t.winRegKey) {
      Bun.spawnSync(["reg", "add", t.winRegKey, "/ve", "/t", "REG_SZ", "/d", manifestFile, "/f"]);
    }
  }
  console.log(`✅ Installed Native Messaging host manifests (${targets.length} browser targets) -> ${hostPath}`);
  return 0;
}

export async function handleInstallFirefox(args: string[]): Promise<number> {
  const { FirefoxExtensionInstaller } = await import("../adapters/browsers/firefox-installer.js");
  type FxChannel = import("../adapters/browsers/firefox-installer.js").FirefoxChannel;
  const channel = (flagVal(args, "--channel") ?? "firefox-dev") as FxChannel;
  const signed = args.includes("--signed");
  let profilePath = flagVal(args, "--profile");

  if (!profilePath) {
    const profiles = await new BrowserDiscoveryService().discoverProfiles().catch(() => []);
    const match = profiles.find((p) => p.browser.toLowerCase().includes("dev") || p.browser.toLowerCase().includes("firefox") || p.browser.toLowerCase().includes("zen"));
    profilePath = match?.userDataDir;
  }

  if (!profilePath) {
    printError(new ConvoError("configuration-required", "No Firefox/Gecko profile directory found.", "Pass `--profile <path>` or open Firefox Developer Edition once."), "ext");
    return 2;
  }

  const defaultXpi = resolveRepoAsset("extensions/convolink-companion/.output/convolink-companion-firefox.xpi");
  const xpiPath = flagVal(args, "--xpi") ?? defaultXpi;
  const result = await new FirefoxExtensionInstaller().installToProfile({ channel, profilePath, xpiPath, signed });
  if (!result.ok) {
    printError(new ConvoError("configuration-required", result.reason ?? "Firefox extension install failed.", "Build extension first (`bun run build:extension`) or use `--transport firefox-bidi`."), "ext");
    return 2;
  }
  console.log(`✅ Installed ConvoLink Companion XPI -> ${result.installedPath}${result.userJsUpdated ? " (updated user.js)" : ""}`);
  return 0;
}
