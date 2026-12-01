import * as net from "node:net";
import { toConvoError } from "../../core/errors/convo-error.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { HostEnv } from "../../core/env/host-env.js";
import type { SessionOrchestrator } from "../../core/services/orchestrator.js";
import type { IpcCommand, IpcRequest } from "./daemon-ipc.types.js";
import { ExtensionBridgeAdapter } from "../browsers/extension-bridge.adapter.js";
import { BridgeTokenService } from "../../core/services/bridge-token.service.js";
import { parseThreadUrl, parseThreadList } from "../../core/services/setup/thread-target.js";

export interface BridgeDaemonOptions {
  readonly orchestrator: SessionOrchestrator;
  readonly socketPath?: string;
  readonly pidPath?: string;
  readonly extensionPort?: number;
  readonly resolveOrchestrator?: (cwd?: string) => Promise<SessionOrchestrator>;
}

export class BridgeDaemonService {
  private readonly orchestrator: SessionOrchestrator;
  private readonly socketPath: string;
  private readonly pidPath: string;
  private readonly extensionPort?: number;
  private readonly resolveOrchestrator?: (cwd?: string) => Promise<SessionOrchestrator>;
  private extAdapter: ExtensionBridgeAdapter | null = null;
  private server: net.Server | null = null;
  private readonly activeSockets = new Set<net.Socket>();
  private isStopping = false;
  private isRestarting = false;

  constructor(options: BridgeDaemonOptions) {
    this.orchestrator = options.orchestrator;
    this.socketPath = options.socketPath ?? HostEnv.getSocketPath();
    this.pidPath = options.pidPath ?? HostEnv.getDaemonPidPath();
    this.extensionPort = options.extensionPort !== undefined ? options.extensionPort : 9224;
    this.resolveOrchestrator = options.resolveOrchestrator;
  }

  public async start(): Promise<void> {
    const dir = path.dirname(this.socketPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    await this.cleanupStaleSocket();
    // When the container already owns the extension transport, it owns port
    // 9224 too. Binding a second adapter here silently failed and left the
    // daemon talking to an adapter that was never listening.
    const containerTransport = this.orchestrator.getBrowser().id;
    if (containerTransport !== "extension-bridge" && this.extensionPort && this.extensionPort > 0) {
      try {
        this.extAdapter = new ExtensionBridgeAdapter(this.extensionPort, new BridgeTokenService());
        await this.extAdapter.start();
      } catch {}
    }

    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => this.handleClient(socket));
      this.server.on("error", (err) => reject(err));
      this.server.listen(this.socketPath, async () => {
        try {
          fs.writeFileSync(this.pidPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { mode: 0o600 });
        } catch {}
        try { await this.orchestrator.listTabs(); } catch {}
        resolve();
      });
    });
  }

  private handleClient(socket: net.Socket): void {
    this.activeSockets.add(socket);
    let buffer = "";

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line) continue;
        void this.processRequest(socket, line);
      }
    });

    socket.on("close", () => this.activeSockets.delete(socket));
    socket.on("error", () => this.activeSockets.delete(socket));
  }

  private async processRequest(socket: net.Socket, line: string): Promise<void> {
    let req: IpcRequest;
    try {
      req = JSON.parse(line) as IpcRequest;
    } catch {
      socket.write(JSON.stringify({ id: "unknown", ok: false, error: "Malformed JSON" }) + "\n");
      return;
    }

    try {
      const emitEvent = (event: string, data: unknown) => {
        if (req.stream) {
          socket.write(JSON.stringify({ id: req.id, type: "event", event, data }) + "\n");
        }
      };
      const result = await this.dispatch(req.command, req.payload, emitEvent, req.cwd);
      socket.write(JSON.stringify({ id: req.id, type: "result", ok: true, exitCode: 0, result }) + "\n");
      if (req.command === "stop") {
        const restarting = Boolean((req.payload as { restarting?: boolean } | undefined)?.restarting);
        this.isRestarting = restarting;
        setTimeout(() => this.stop(), 50);
      }
    } catch (err: unknown) {
      const failure = toConvoError(err);
      socket.write(
        JSON.stringify({
          id: req.id,
          type: "result",
          ok: false,
          exitCode: failure.exitCode,
          error: failure.message,
          code: failure.code,
          remediation: failure.remediation,
          ...(failure.elicitation ? { elicitation: failure.elicitation } : {}),
        }) + "\n",
      );
    }
  }

  private async dispatch(
    command: IpcCommand,
    payload?: Record<string, unknown>,
    emitEvent?: (event: string, data: unknown) => void,
    cwd?: string,
  ): Promise<unknown> {
    const orchestrator =
      cwd && this.resolveOrchestrator && command !== "ping" && command !== "stop"
        ? await this.resolveOrchestrator(cwd).catch(() => this.orchestrator)
        : this.orchestrator;
    switch (command) {
      case "ping":
        return "pong";
      case "doctor":
        return orchestrator.doctor();
      case "list":
        return orchestrator.listTabs();
      case "context": {
        const { SessionPointerAdapter } = await import("../storage/session-pointer.adapter.js");
        const { ContextCompilerService } = await import("../../core/services/context-compiler.service.js");
        const { DiscussionSessionService } = await import("../../core/services/discussion-session.service.js");
        const { WorkspaceFileSinkAdapter } = await import("../storage/workspace-sink.adapter.js");
        const svc = new DiscussionSessionService(new SessionPointerAdapter(), new ContextCompilerService(), new WorkspaceFileSinkAdapter());
        const session = typeof payload?.session === "string" ? payload.session : undefined;
        return { compact: await svc.buildCompactContext(cwd, session) };
      }
      case "discuss":
      case "ask": {
        const p = (payload ?? {}) as Record<string, any>;
        const rawToggles = (p.toggles ?? {}) as Record<string, any>;
        const mergedToggles = {
          ...(rawToggles.search !== undefined || p.deepSearch !== undefined ? { search: p.deepSearch ?? rawToggles.search } : {}),
          ...(rawToggles.think !== undefined || p.deepThink !== undefined ? { think: p.deepThink ?? rawToggles.think } : {}),
          ...(rawToggles.deepResearch !== undefined ? { deepResearch: rawToggles.deepResearch } : {}),
          ...(rawToggles.canvas !== undefined ? { canvas: rawToggles.canvas } : {}),
          ...(rawToggles.tier !== undefined ? { tier: rawToggles.tier } : {}),
        };
        const toggles = Object.keys(mergedToggles).length > 0 ? mergedToggles : undefined;
        let thread = p.thread;
        if (!thread && p.threadUrl) {
          const parsed = parseThreadUrl(String(p.threadUrl));
          if (parsed.ok) thread = parsed.target;
        }
        return orchestrator.ask({
          prompt: String(p.prompt ?? ""), platform: p.platform, targetId: p.targetId ? String(p.targetId) : undefined,
          timeoutMs: p.timeoutMs ? Number(p.timeoutMs) : undefined, toggles, files: Array.isArray(p.files) ? p.files : undefined,
          autoContinue: p.autoContinue !== false, newChat: Boolean(p.newChat), openTab: Boolean(p.openTab),
          ...(p.cadence === "human" || p.cadence === "fast" ? { cadence: p.cadence } : {}),
          ...(thread ? { thread } : {}),
          ...(emitEvent ? {
            progress: {
              report: (ev) => emitEvent("progress", ev),
              onDelta: (deltaText) => emitEvent("delta", { deltaText }),
            },
          } : {}),
        });
      }
      case "compare": {
        const p = (payload ?? {}) as Record<string, any>;
        let threads = p.threads;
        if (!threads && p.threadsRaw) {
          const parsed = parseThreadList(String(p.threadsRaw));
          if (parsed.ok) {
            threads = {} as Record<string, any>;
            for (const target of parsed.targets) threads[target.platform] = target;
          }
        }
        return orchestrator.compare({
          prompt: String(p.prompt ?? ""), platforms: Array.isArray(p.platforms) ? p.platforms : undefined,
          arbitrate: Boolean(p.arbitrate), arbiter: p.arbiter, mode: p.mode,
          ...(p.toggles ? { toggles: p.toggles } : {}),
          timeoutMs: p.timeoutMs ? Number(p.timeoutMs) : undefined,
          ...(threads ? { threads } : {}),
          continueThreads: Boolean(p.continueThreads),
        });
      }
      case "tab_new": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.createTab(String(p.target ?? "chatgpt"));
      }
      case "tab_close": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.closeTab(String(p.targetId));
      }
      case "tab_focus": {
        const p = (payload ?? {}) as Record<string, any>;
        const browser = orchestrator.getBrowser();
        const handle = await browser.attach(String(p.targetId));
        try {
          await browser.bringToFront(handle);
          return { active: true, targetId: String(p.targetId) };
        } finally {
          await browser.detach(handle);
        }
      }
      case "tab_back": {
        const p = (payload ?? {}) as Record<string, any>;
        await orchestrator.goBack(p.targetId ? String(p.targetId) : undefined);
        return { ok: true };
      }
      case "tab_undo": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.undo(p.targetId ? String(p.targetId) : undefined);
      }
      case "thread_resume": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.resumeThread(String(p.threadId));
      }
      case "thread_export": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.exportThread(String(p.threadId), p.format === "json" ? "json" : "markdown");
      }
      case "thread_history": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.getHistory(p.targetId ? String(p.targetId) : undefined);
      }
      case "ledger_search": {
        const p = (payload ?? {}) as Record<string, any>;
        return orchestrator.searchLedger(String(p.query), p.limit ? Number(p.limit) : undefined);
      }
      case "ext_exec": {
        const p = (payload ?? {}) as Record<string, any>;
        const browser = orchestrator.getBrowser() as {
          id?: string;
          rawCommand?: (type: string, payload?: Record<string, unknown>, targetId?: string) => Promise<unknown>;
        };
        if (typeof browser.rawCommand !== "function") {
          throw new Error(`Transport ${browser.id ?? "unknown"} has no raw command channel`);
        }
        return browser.rawCommand(String(p.type), (p.payload ?? {}) as Record<string, unknown>, p.targetId ? String(p.targetId) : undefined);
      }
      case "eval": {
        const p = (payload ?? {}) as Record<string, any>;
        const handle = await orchestrator.getBrowser().attach(String(p.targetId));
        try {
          return await orchestrator.getBrowser().evaluate(handle, String(p.expression));
        } finally {
          await orchestrator.getBrowser().detach(handle);
        }
      }
      case "stop":
        return { stopped: true };
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  }

  private async cleanupStaleSocket(): Promise<void> {
    if (!fs.existsSync(this.socketPath)) return;
    if (fs.existsSync(this.pidPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.pidPath, "utf8"));
        if (data.pid && typeof data.pid === "number") {
          try {
            process.kill(data.pid, 0);
            throw new Error(`ConvoLink daemon is already running (PID: ${data.pid})`);
          } catch (e: unknown) {
            if ((e as NodeJS.ErrnoException)?.code !== "ESRCH") throw e;
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes("already running")) throw err;
      }
    }
    try { fs.unlinkSync(this.socketPath); } catch {}
    try { fs.unlinkSync(this.pidPath); } catch {}
  }

  public async stop(): Promise<void> {
    if (this.isStopping) return;
    this.isStopping = true;
    if (this.isRestarting) {
      this.extAdapter?.broadcastRestarting(800);
      const primary = this.orchestrator.getBrowser() as { broadcastRestarting?: (ms?: number) => void };
      primary.broadcastRestarting?.(800);
      await new Promise((r) => setTimeout(r, 80));
    }
    for (const socket of this.activeSockets) {
      try { socket.destroy(); } catch {}
    }
    this.activeSockets.clear();

    if (this.extAdapter) {
      try { await this.extAdapter.stop(); } catch {}
      this.extAdapter = null;
    }

    try {
      await this.orchestrator.getBrowser().disconnect?.();
    } catch {}

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve());
      });
      this.server = null;
    }

    try { if (fs.existsSync(this.socketPath)) fs.unlinkSync(this.socketPath); } catch {}
    try { if (fs.existsSync(this.pidPath)) fs.unlinkSync(this.pidPath); } catch {}
  }
}
