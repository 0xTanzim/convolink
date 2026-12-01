import type { SessionOrchestrator } from "../core/services/orchestrator.js";
import { MCP_TOOLS, type McpToolDefinition } from "./mcp.schema.js";
import { createElicitationBridge, parseElicitationCapabilities } from "./mcp.elicitation.js";
import type { ApplySetupFn } from "./mcp.tools.js";
import { resolveCliVersion } from "./cli.version.js";

const MCP_INSTRUCTIONS =
  "ConvoLink connects you to the user's live authenticated browser AI sessions (ChatGPT, Claude, DeepSeek, Gemini). " +
  "Use `convo_context` (or read `convo://context/compact`) after context compaction, pin `tabId`/`threadUrl` on follow-up `convo_ask` calls, " +
  "and never call `convo_ask` concurrently on the same tab.";

const CONVO_RESOURCES = [
  { uri: "convo://context/compact", name: "Compact Mentor Context", mimeType: "text/markdown", description: "Distilled <200-token workspace invariants & active mentor thread pointer" },
  { uri: "convo://context/full", name: "Full CONTEXT.md Brief", mimeType: "text/markdown", description: "Full .convo/CONTEXT.md architectural decisions & invariants" },
  { uri: "convo://session", name: "Sticky Session Pointer", mimeType: "application/json", description: "Active .convo/session.json workspace metadata" },
] as const;

const CONVO_RESOURCE_TEMPLATES = [
  {
    uriTemplate: "convo://context/compact/{session}",
    name: "Scoped Compact Mentor Context",
    mimeType: "text/markdown",
    description: "Distilled workspace invariants & active mentor thread pointer for a named session",
  },
] as const;

interface McpTaskRecord {
  readonly id: string;
  status: "working" | "completed" | "failed" | "cancelled";
  readonly createdAt: string;
  result?: JsonRpcResult;
  error?: string;
}

export interface McpServerInfo { readonly name: string; readonly title?: string; readonly version: string; }
export interface McpCapabilities { readonly tools?: Record<string, unknown>; readonly [key: string]: unknown; }
export interface McpContentItem { readonly type: string; readonly text: string; }
export interface JsonRpcError { readonly code: number; readonly message: string; readonly data?: unknown; }
export interface McpToolCallParams { readonly name?: string; readonly arguments?: Record<string, unknown>; readonly [key: string]: unknown; }
export type JsonRpcParams = McpToolCallParams | Record<string, unknown> | unknown[];

export interface JsonRpcResult {
  readonly protocolVersion?: string;
  readonly serverInfo?: McpServerInfo;
  readonly capabilities?: McpCapabilities;
  readonly tools?: readonly McpToolDefinition[];
  readonly content?: readonly McpContentItem[];
  readonly isError?: boolean;
  readonly [key: string]: unknown;
}

export interface JsonRpcRequest {
  readonly jsonrpc: string;
  readonly id?: number | string | null;
  readonly method: string;
  readonly params?: JsonRpcParams;
}

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id?: number | string | null;
  readonly result?: JsonRpcResult;
  readonly error?: JsonRpcError;
}

export type OrchestratorProvider =
  | SessionOrchestrator
  | (() => Promise<SessionOrchestrator> | SessionOrchestrator);

export interface McpServerOptions {
  readonly orchestrator?: OrchestratorProvider;
  readonly onActivity?: () => void;
  readonly workDir?: string;
  /** Writes a JSON-RPC notification (progress) to the client. */
  readonly notify?: (message: unknown) => void;
  /** Profile discovery seam; production reads the filesystem. */
  readonly discoverProfiles?: () => Promise<import("../adapters/browsers/browser-discovery.js").DiscoveredProfile[]>;
  /** How long to wait for the human to answer an elicitation request. */
  readonly elicitationTimeoutMs?: number;
  /** Seam: setup verification launches a browser, so callers may substitute it. */
  readonly applySetupFn?: ApplySetupFn;
  /** Seam: onboarding state collection, substituted by tests. */
  readonly collectOnboardFacts?: () => Promise<import("../core/services/onboarding.service.js").OnboardFacts>;
}

export class McpServer {
  private readonly provider?: OrchestratorProvider;
  private readonly onActivity?: () => void;
  private readonly workDir?: string;
  private readonly notify?: (message: unknown) => void;
  private readonly discoverProfiles?: () => Promise<import("../adapters/browsers/browser-discovery.js").DiscoveredProfile[]>;
  private readonly elicitation?: ReturnType<typeof createElicitationBridge>;
  private readonly applySetupFn?: ApplySetupFn;
  private readonly collectOnboardFacts?: () => Promise<import("../core/services/onboarding.service.js").OnboardFacts>;
  private resolvedOrchestrator: SessionOrchestrator | null = null;
  private readonly tasks = new Map<string, McpTaskRecord>();

  public constructor(providerOrOptions?: OrchestratorProvider | McpServerOptions) {
    if (typeof providerOrOptions === "function" || (providerOrOptions && "ask" in providerOrOptions)) {
      this.provider = providerOrOptions as OrchestratorProvider;
    } else if (providerOrOptions && typeof providerOrOptions === "object") {
      this.provider = providerOrOptions.orchestrator;
      this.onActivity = providerOrOptions.onActivity;
      this.workDir = providerOrOptions.workDir;
      this.notify = providerOrOptions.notify;
      this.discoverProfiles = providerOrOptions.discoverProfiles;
      this.applySetupFn = providerOrOptions.applySetupFn;
      this.collectOnboardFacts = providerOrOptions.collectOnboardFacts;
      if (providerOrOptions.notify) {
        this.elicitation = createElicitationBridge({
          write: providerOrOptions.notify,
          ...(providerOrOptions.elicitationTimeoutMs !== undefined ? { timeoutMs: providerOrOptions.elicitationTimeoutMs } : {}),
        });
      }
    }
  }

  private async getOrchestrator(): Promise<SessionOrchestrator> {
    if (this.resolvedOrchestrator) return this.resolvedOrchestrator;
    if (!this.provider) throw new Error("McpServer: No orchestrator or orchestratorProvider configured");
    this.resolvedOrchestrator = typeof this.provider === "function" ? await this.provider() : this.provider;
    return this.resolvedOrchestrator;
  }

  public async handleMessage(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    this.onActivity?.();
    // A message without a method is the client answering a server request.
    if (!("method" in req) || typeof req.method !== "string") {
      this.elicitation?.handleResponse(req as unknown as { id?: unknown; result?: unknown; error?: unknown });
      return null;
    }
    if (req.id === undefined || req.id === null) return null;

    switch (req.method) {
      case "initialize": {
        const paramsObj = (req.params as { protocolVersion?: string; capabilities?: { elicitation?: unknown } } | undefined);
        const requested = paramsObj?.protocolVersion;
        const negotiated =
          requested === "2024-11-05"
            ? "2024-11-05"
            : requested === "2025-11-25"
            ? "2025-11-25"
            : "2026-07-28";
        this.elicitation?.setCapabilities(parseElicitationCapabilities(paramsObj?.capabilities?.elicitation));
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: negotiated,
            serverInfo: { name: "convolink", title: "ConvoLink Web-Brain Continuity Runtime", version: resolveCliVersion() },
            capabilities: {
              tools: {},
              resources: {},
              extensions: {
                "io.modelcontextprotocol/tasks": { list: false, cancel: true },
              },
            },
            instructions: MCP_INSTRUCTIONS,
          },
        };
      }

      case "server/discover":
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            resultType: "complete",
            supportedVersions: ["2026-07-28", "2025-11-25", "2024-11-05"],
            capabilities: {
              tools: {},
              resources: {},
              extensions: {
                "io.modelcontextprotocol/tasks": { list: false, cancel: true },
              },
            },
            instructions: MCP_INSTRUCTIONS,
            _meta: {
              "io.modelcontextprotocol/serverInfo": { name: "convolink", version: resolveCliVersion() },
            },
          },
        };

      case "resources/list":
        return { jsonrpc: "2.0", id: req.id, result: { resources: CONVO_RESOURCES } };

      case "resources/templates/list":
        return { jsonrpc: "2.0", id: req.id, result: { resourceTemplates: CONVO_RESOURCE_TEMPLATES } };

      case "resources/read": {
        const uri = (req.params as { uri?: string } | undefined)?.uri ?? "";
        const content = await this.readConvoResource(uri);
        if (!content) {
          return { jsonrpc: "2.0", id: req.id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } };
        }
        return { jsonrpc: "2.0", id: req.id, result: { contents: [content] } };
      }

      case "tools/list":
        return { jsonrpc: "2.0", id: req.id, result: { tools: MCP_TOOLS } };

      case "tools/call": {
        const isObj = req.params && typeof req.params === "object" && !Array.isArray(req.params);
        const params = isObj ? (req.params as McpToolCallParams) : undefined;
        const name = typeof params?.name === "string" ? params.name : "";
        const toolArgs = params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? params.arguments : {};
        const orchestrator = await this.getOrchestrator();
        const { executeMcpTool } = await import("./mcp.tools.js");
        const progressToken = progressTokenOf(params);
        if (toolArgs.async === true) {
          const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const record: McpTaskRecord = { id: taskId, status: "working", createdAt: new Date().toISOString() };
          this.tasks.set(taskId, record);
          void executeMcpTool(orchestrator, name, toolArgs, {
            workDir: this.workDir,
            ...(progressToken !== undefined && this.notify ? { onProgress: this.progressPort(progressToken) } : {}),
            ...(this.discoverProfiles ? { discoverProfiles: this.discoverProfiles } : {}),
            ...(this.elicitation ? { elicitation: this.elicitation.port } : {}),
            ...(this.applySetupFn ? { applySetupFn: this.applySetupFn } : {}),
            ...(this.collectOnboardFacts ? { collectOnboardFacts: this.collectOnboardFacts } : {}),
          })
            .then((toolResult) => {
              if (record.status === "cancelled") return;
              record.status = "completed";
              record.result = {
                content: [{ type: "text", text: toolResult.text }],
                isError: Boolean(toolResult.isError),
                ...(toolResult.structured !== undefined ? { structuredContent: toolResult.structured } : {}),
              };
            })
            .catch((err) => {
              if (record.status === "cancelled") return;
              record.status = "failed";
              record.error = err instanceof Error ? err.message : String(err);
            });
          return {
            jsonrpc: "2.0",
            id: req.id,
            result: {
              content: [{ type: "text", text: `Task ${taskId} started. Poll via tasks/get.` }],
              task: { id: taskId, status: "working", pollIntervalMs: 500 },
            },
          };
        }
        const toolResult = await executeMcpTool(orchestrator, name, toolArgs, {
          workDir: this.workDir,
          ...(progressToken !== undefined && this.notify
            ? { onProgress: this.progressPort(progressToken) }
            : {}),
          ...(this.discoverProfiles ? { discoverProfiles: this.discoverProfiles } : {}),
          ...(this.elicitation ? { elicitation: this.elicitation.port } : {}),
          ...(this.applySetupFn ? { applySetupFn: this.applySetupFn } : {}),
          ...(this.collectOnboardFacts ? { collectOnboardFacts: this.collectOnboardFacts } : {}),
        });
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [{ type: "text", text: toolResult.text }],
            isError: Boolean(toolResult.isError),
            ...(toolResult.structured !== undefined ? { structuredContent: toolResult.structured } : {}),
            ...(toolResult.riskLabels !== undefined ? { riskLabels: toolResult.riskLabels } : {}),
            ...(toolResult.redactedSecretsCount !== undefined ? { redactedSecretsCount: toolResult.redactedSecretsCount } : {}),
          },
        };
      }

      case "tasks/get": {
        const taskId = String((req.params as { taskId?: unknown } | undefined)?.taskId ?? "");
        const task = this.tasks.get(taskId);
        if (!task) {
          return { jsonrpc: "2.0", id: req.id, error: { code: -32602, message: `Unknown taskId: ${taskId}` } };
        }
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            id: task.id,
            status: task.status,
            createdAt: task.createdAt,
            ...(task.result ? { result: task.result } : {}),
            ...(task.error ? { error: task.error } : {}),
          },
        };
      }

      case "tasks/cancel": {
        const taskId = String((req.params as { taskId?: unknown } | undefined)?.taskId ?? "");
        const task = this.tasks.get(taskId);
        if (!task) {
          return { jsonrpc: "2.0", id: req.id, error: { code: -32602, message: `Unknown taskId: ${taskId}` } };
        }
        if (task.status === "working") task.status = "cancelled";
        return { jsonrpc: "2.0", id: req.id, result: { id: task.id, status: task.status } };
      }

      case "ping":
        return { jsonrpc: "2.0", id: req.id, result: {} };

      default:
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        };
    }
  }

  public async shutdown(): Promise<void> {
    const withShutdown = this.resolvedOrchestrator as { shutdown?: () => Promise<void> } | null;
    if (typeof withShutdown?.shutdown === "function") {
      await withShutdown.shutdown().catch((err) => {
        if (process.env.CONVOLINK_DEBUG === "1") process.stderr.write(`[mcp] shutdown warning: ${String(err)}\n`);
      });
    }
  }

  private async readConvoResource(uri: string): Promise<{ uri: string; mimeType: string; text: string } | null> {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = this.workDir ?? process.cwd();
    if (uri === "convo://context/compact" || uri.startsWith("convo://context/compact/")) {
      const session = uri.startsWith("convo://context/compact/")
        ? decodeURIComponent(uri.slice("convo://context/compact/".length))
        : undefined;
      const { SessionPointerAdapter } = await import("../adapters/storage/session-pointer.adapter.js");
      const { ContextCompilerService } = await import("../core/services/context-compiler.service.js");
      const { DiscussionSessionService } = await import("../core/services/discussion-session.service.js");
      const { WorkspaceFileSinkAdapter } = await import("../adapters/storage/workspace-sink.adapter.js");
      const svc = new DiscussionSessionService(new SessionPointerAdapter(), new ContextCompilerService(), new WorkspaceFileSinkAdapter());
      return { uri, mimeType: "text/markdown", text: await svc.buildCompactContext(root, session) };
    }
    if (uri === "convo://context/full") {
      const file = path.join(root, ".convo", "CONTEXT.md");
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "# ConvoLink Context\nNo .convo/CONTEXT.md generated yet.";
      return { uri, mimeType: "text/markdown", text };
    }
    if (uri === "convo://session") {
      const file = path.join(root, ".convo", "session.json");
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}";
      return { uri, mimeType: "application/json", text };
    }
    return null;
  }

  private progressPort(token: string | number) {
    let sequence = 0;
    return {
      report: (event: { stage: string; elapsedMs: number; platform?: string }) => {
        sequence += 1;
        this.notify?.({
          jsonrpc: "2.0",
          method: "notifications/progress",
          params: {
            progressToken: token,
            progress: sequence,
            message: `${event.platform ?? "browser"}:${event.stage}`,
          },
        });
      },
    };
  }
}

function progressTokenOf(params: McpToolCallParams | undefined): string | number | undefined {
  const meta = params?._meta;
  if (meta && typeof meta === "object" && "progressToken" in meta) {
    const token = (meta as { progressToken?: unknown }).progressToken;
    if (typeof token === "string" || typeof token === "number") return token;
  }
  return undefined;
}
