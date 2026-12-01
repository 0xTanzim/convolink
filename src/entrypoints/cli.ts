import { createContainer } from "../container.js";
import { printHelp, getCliSchema } from "./cli.help.js";
import { parseAskArgs, parseCompareArgs, readStdin } from "./cli.args.js";
import { runMcpServer } from "./mcp.js";
import { handleFirefoxConnect } from "./cli.firefox.js";
import { ensureConfigured } from "./cli.setup.js";
import { loadResolution, loadPlatformBindings } from "./config-context.js";
import { handleVersionCommand } from "./cli.version.js";
import { hasJsonFlag, printError } from "./cli.output.js";
import type { BrowserId, TransportId } from "../core/ports/config.port.js";
import {
  handleDoctor,
  handleList,
  handleTab,
  handleUndo,
  handleHistory,
  handleResume,
  handleExport,
  handleSearch,
  handleClean,
} from "./cli.ops.js";
import { handleExt } from "./cli.ext.js";
import { handleDaemon } from "./cli.daemon.js";
import { handleAsk, handleCompare } from "./cli.query.js";
import { handleSkill } from "./cli.skill.js";
import { handleInit, handleUse, handleDiscuss, handleContext } from "./cli.v2.js";

const BROWSER_COMMANDS = new Set(["list", "ask", "compare", "tab", "discuss"]);

export async function runCli(args: string[]): Promise<number> {
  const command = args[0] || "doctor";
  const json = hasJsonFlag(args);

  if (args.includes("--schema")) {
    console.log(JSON.stringify(getCliSchema(), null, 2));
    return 0;
  }

  const versionExit = handleVersionCommand(command);
  if (versionExit !== null) return versionExit;

  if (command === "skill") return await handleSkill(args.slice(1));
  if (command === "context") return await handleContext(args.slice(1));
  if (command === "mcp" || command === "clean" || command === "ext" || command === "daemon") {
    return await dispatch(command, undefined, args);
  }

  if (command === "ask" || command === "compare") {
    // Resolve the prompt before the setup gate: a missing prompt is a caller
    // error and must not be reported as a configuration problem.
    const parsedPrompt = command === "ask" ? parseAskArgs(args.slice(1)).prompt : parseCompareArgs(args.slice(1)).prompt;
    const prompt = parsedPrompt.trim() ? parsedPrompt : await readStdin();
    if (!prompt.trim()) {
      console.error(`❌ Prompt is required for ${command === "ask" ? "ask" : "comparison"}.`);
      console.error("   → Pass the prompt as an argument or pipe it via stdin.");
      return 6;
    }
    if (!parsedPrompt.trim()) args = [...args, prompt];
  }

  try {
    if (command === "history" || command === "search") {
      const container = createContainer();
      const release = guardSignals(() => container.shutdown());
      try {
        return await dispatch(command, container, args);
      } finally {
        release();
        await container.shutdown();
      }
    }

    const browserId = flagValue(args, "--browser") ?? flagValue(args, "-b");
    const profilePath = flagValue(args, "--profile");
    const transport = flagValue(args, "--transport");

    const lenient = command === "doctor" || command === "init" || command === "use" || command === "discuss" || command === "list" || command === "ask" || command === "compare";
    let resolution = lenient
      ? await loadResolution(
          {
            ...(browserId ? { browserId: browserId as BrowserId } : {}),
            ...(profilePath ? { profilePath } : {}),
            ...(transport ? { transport: transport as TransportId } : {}),
          },
          undefined,
        ).then((result) => (result.ok ? result.value : undefined))
      : BROWSER_COMMANDS.has(command)
      ? await ensureConfigured({
          ...(browserId ? { browserId: browserId as BrowserId } : {}),
          ...(profilePath ? { profilePath } : {}),
          ...(transport ? { transport: transport as TransportId } : {}),
        })
      : undefined;

    if (!resolution && lenient && !transport && !browserId) {
      resolution = await probeLiveTransportFallback();
    }

    if (resolution && (command === "ask" || command === "compare" || command === "discuss" || command === "list" || command === "tab")) {
      await assertDaemonMatches(resolution);
    }
    const platformBindings = await loadPlatformBindings().catch(() => undefined);
    const container = createContainer({
      ...(resolution ? { resolution } : {}),
      ...(platformBindings ? { platformBindings } : {}),
    });
    const release = guardSignals(() => container.shutdown());
    try {
      return await dispatch(command, container, args, { json });
    } finally {
      release();
      await container.shutdown();
    }
  } catch (error) {
    return printError(error);
  }
}

/**
 * A daemon started for Chrome cannot serve a project that switched to Firefox.
 * Saying so beats a silent hang or a transport error from the wrong endpoint.
 */
async function assertDaemonMatches(_resolution: { transport: string }): Promise<void> {
  // Multi-transport daemon resolves per-cwd config dynamically; no restart required.
}

/**
 * A killed process never reaches `finally`, and Gecko keeps the session until
 * the holder ends it. Release on signals before exiting.
 */
function guardSignals(shutdown: () => Promise<void>): () => void {
  const handler = () => {
    void shutdown().finally(() => process.exit(130));
  };
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return () => {
    process.removeListener("SIGINT", handler);
    process.removeListener("SIGTERM", handler);
  };
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  const inline = args.find((arg) => arg.startsWith(`${flag}=`));
  if (inline) return inline.slice(flag.length + 1);
  const index = args.indexOf(flag);
  return index !== -1 && index + 1 < args.length ? args[index + 1] : undefined;
}

async function dispatch(
  command: string,
  container: ReturnType<typeof createContainer> | undefined,
  args: string[],
  flags: { json: boolean } = { json: false },
): Promise<number> {
  if (!container) {
    switch (command) {
      case "mcp":
        await runMcpServer();
        return 0;
      case "connect":
        return await handleFirefoxConnect(args.slice(1));
      case "clean":
        return await handleClean();
      case "ext":
        return await handleExt(args.slice(1));
      case "daemon":
        return await handleDaemon(args.slice(1));
      default:
        return await dispatchWithHelp(command);
    }
  }

  switch (command) {
    case "doctor":
      return await handleDoctor(container.orchestrator, args.slice(1), flags);
    case "init":
      return await handleInit(container, args.slice(1));
    case "use":
      return await handleUse(container, args.slice(1));
    case "discuss":
      return await handleDiscuss(container, args.slice(1));
    case "context":
      return await handleContext(args.slice(1));
    case "list":
      return await handleList(container.orchestrator, flags);
    case "ask":
      return await handleAsk(container.orchestrator, args.slice(1), flags);
    case "compare":
      return await handleCompare(container.orchestrator, args.slice(1), flags);
    case "tab":
      return await handleTab(container.orchestrator, args.slice(1), flags);
    case "back":
      await container.orchestrator.goBack(args[1]);
      if (!flags.json) console.log(`⬅️ Navigated back in browser history.`);
      return 0;
    case "undo":
      return await handleUndo(container.orchestrator, args[1]);
    case "history":
      return await handleHistory(container, args[1]);
    case "resume":
      return await handleResume(container.orchestrator, args[1]);
    case "export":
      return await handleExport(container.orchestrator, args.slice(1));
    case "search":
      return await handleSearch(container.orchestrator, args.slice(1).join(" "));
    case "connect":
      return await handleFirefoxConnect(args.slice(1));
    case "clean":
      return await handleClean();
    case "ext":
      return await handleExt(args.slice(1));
    case "daemon":
      return await handleDaemon(args.slice(1));
    default:
      return await dispatchWithHelp(command);
  }
}

async function probeLiveTransportFallback(): Promise<import("../core/services/setup/precedence.js").ResolvedSetup | undefined> {
  const probe = async (url: string): Promise<Response | null> =>
    fetch(url, { signal: AbortSignal.timeout(150) }).catch(() => null);

  const extRes = await probe("http://127.0.0.1:9224/status");
  if (extRes?.ok) {
    const body = (await extRes.json().catch(() => ({}))) as { clients?: Array<{ browserFamily?: string; clientId?: string }> };
    if (Array.isArray(body.clients) && body.clients.length === 1) {
      const fam = (body.clients[0]?.browserFamily ?? "chrome") as BrowserId;
      return {
        browserId: fam,
        ...(body.clients[0]?.clientId ? { clientId: body.clients[0].clientId } : {}),
        transport: "extension-bridge",
        port: 9224,
        host: "127.0.0.1",
        endpoint: "http://127.0.0.1:9224",
        sources: { browserId: "derived", profileId: "derived", profilePath: "derived", transport: "derived", port: "derived" },
      };
    }
  }
  const bidiRes = await probe("http://127.0.0.1:9223/session");
  if (bidiRes) {
    return {
      browserId: "firefox",
      transport: "firefox-bidi",
      port: 9223,
      host: "127.0.0.1",
      endpoint: "http://127.0.0.1:9223",
      sources: { browserId: "derived", profileId: "derived", profilePath: "derived", transport: "derived", port: "derived" },
    };
  }
  const cdpRes = await probe("http://127.0.0.1:9222/json/version");
  if (cdpRes?.ok) {
    return {
      browserId: "chrome",
      transport: "raw-cdp",
      port: 9222,
      host: "127.0.0.1",
      endpoint: "http://127.0.0.1:9222",
      sources: { browserId: "derived", profileId: "derived", profilePath: "derived", transport: "derived", port: "derived" },
    };
  }
  return undefined;
}

async function dispatchWithHelp(command: string): Promise<number> {
  if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return 0;
  }
  console.error(`Unknown command: ${command}`);
  printHelp();
  return 2;
}

if (import.meta.main) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exit(exitCode);
}
