/**
 * Lean 3-Tool MCP Schema for ConvoLink v2.
 * Collapses 11 v1 tools into 3 high-signal tools (convo_ask, convo_compare, convo_context)
 * for non-shell MCP clients, while terminal agents use `convo` CLI + `SKILL.md` directly.
 */

export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations?: McpToolAnnotations;
  readonly outputSchema?: Record<string, unknown>;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Record<string, unknown>;
    readonly required?: readonly string[];
    readonly additionalProperties?: boolean;
  };
}

const WORKSPACE_ROOT_PARAM = {
  type: "string",
  description: "Absolute path to the project root.",
} as const;

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "convo_ask",
    title: "Ask or Discuss with Browser AI",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    description:
      "Validate architecture, debug hard failures, review diffs, or ask a question against an authenticated browser AI tab (ChatGPT, Claude, DeepSeek, Gemini). " +
      "Auto-routes to the bound browser/profile and updates .convo/CONTEXT.md; pass `targetId` or `threadUrl` to continue an existing thread.",
    outputSchema: {
      type: "object",
      properties: {
        platform: { type: "string" },
        tabId: { type: "string" },
        threadId: { type: ["string", "null"] },
        threadUrl: { type: ["string", "null"] },
        elapsedMs: { type: "number" },
        continued: { type: "boolean" },
        text: { type: "string" },
        snippets: { type: "array" },
        mermaidBlocks: { type: "array", items: { type: "string" } },
        riskLabels: { type: "array", items: { type: "string" } },
        redactedSecretsCount: { type: "number" },
      },
      required: ["platform", "tabId", "text"],
    },
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to send." },
        platform: { type: "string", enum: ["deepseek", "chatgpt", "claude", "gemini"] },
        targetId: { type: "string", description: "Existing tab targetId from a prior convo_ask call." },
        threadUrl: { type: "string", description: "Direct conversation URL to resume." },
        files: { type: "array", items: { type: "string" }, description: "Workspace file paths (optionally path:start-end) to attach read-only for review." },
        session: { type: "string", description: "Named sticky session key (default: active)." },
        diff: { type: "boolean", description: "Attach current `git diff HEAD` automatically." },
        cleanSlate: { type: "boolean", description: "Skip prior workspace grounding when starting a new session." },
        cadence: { type: "string", enum: ["human", "fast"], description: "Browser interaction pacing profile (default: human)." },
        mode: { type: "string", enum: ["ask", "research", "critique", "architect", "debug", "review"] },
        think: { type: "boolean", description: "Enable deep thinking mode." },
        search: { type: "boolean", description: "Enable web search mode." },
        deepResearch: { type: "boolean", description: "Enable autonomous Deep Research mode (ChatGPT/Gemini/Claude)." },
        tier: { type: "string", enum: ["auto", "fast", "thinking", "pro"], description: "Target web subscription model tier." },
        async: { type: "boolean", description: "Run asynchronously and return an MCP Task handle for polling via tasks/get." },
        newChat: { type: "boolean", description: "Start a fresh chat." },
        openTab: { type: "boolean", description: "Open a new tab instead of reusing." },
        workspaceRoot: WORKSPACE_ROOT_PARAM,
      },
      required: ["prompt"],
    },
  },
  {
    name: "convo_compare",
    title: "Compare Multiple Browser AIs",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    description:
      "Compare multiple frontier browser AI models in parallel (using per-platform bindings across Chrome/Firefox/Zen) with optional Stage 2 consensus arbitration.",
    outputSchema: {
      type: "object",
      properties: {
        comparisonId: { type: "string" },
        durationMs: { type: "number" },
        platforms: { type: "array" },
        consensus: { type: ["string", "null"] },
      },
      required: ["comparisonId", "platforms"],
    },
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to broadcast." },
        platforms: { type: "array", items: { type: "string", enum: ["deepseek", "chatgpt", "claude", "gemini"] } },
        files: { type: "array", items: { type: "string" }, description: "Workspace file paths (optionally path:start-end) to attach read-only." },
        think: { type: "boolean", description: "Enable deep thinking across eligible platforms." },
        search: { type: "boolean", description: "Enable live web search across eligible platforms." },
        tier: { type: "string", enum: ["auto", "fast", "thinking", "pro"] },
        arbitrate: { type: "boolean", description: "Synthesize a consensus answer via arbiter model." },
        arbiter: { type: "string", enum: ["deepseek", "chatgpt", "claude", "gemini"] },
        threads: { type: "object", description: "Map of platform -> threadUrl to continue." },
        continue: { type: "boolean" },
        async: { type: "boolean", description: "Run asynchronously and return an MCP Task handle." },
        workspaceRoot: WORKSPACE_ROOT_PARAM,
      },
      required: ["prompt"],
    },
  },
  {
    name: "convo_context",
    title: "Inspect Session Context, Tabs & Threads",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    description:
      "Read-only workspace & browser lookup: 'context' reads .convo/CONTEXT.md & sticky session, 'tabs' lists open AI tabs, 'search' (requires query) searches thread bookmarks, 'export' (requires threadId) exports a live browser thread, 'status' checks workspace config.",
    outputSchema: {
      oneOf: [
        { type: "object", properties: { context: { type: "string" } }, required: ["context"] },
        { type: "object", properties: { tabs: { type: "array" } }, required: ["tabs"] },
        { type: "object", properties: { results: { type: "array" } }, required: ["results"] },
        { type: "object", properties: { ok: { type: "boolean" }, threadId: { type: "string" }, format: { type: "string" } }, required: ["ok", "threadId"] },
        { type: "object", properties: { ok: { type: "boolean" }, setup: { type: "object" } }, required: ["ok"] },
      ],
    },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["context", "tabs", "search", "export", "status"], description: "Lookup action. Default: 'context'." },
        session: { type: "string", description: "Named session pointer for action 'context'." },
        query: { type: "string", description: "Search query for action 'search'." },
        threadId: { type: "string", description: "Thread ID for action 'export'." },
        format: { type: "string", enum: ["markdown", "json"] },
        compact: { type: "boolean", description: "Compact <200-token output for action 'context'." },
        workspaceRoot: WORKSPACE_ROOT_PARAM,
      },
    },
  },
];
