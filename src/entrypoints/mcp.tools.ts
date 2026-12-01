import type { SessionOrchestrator } from "../core/services/orchestrator.js";
import { toConvoError } from "../core/errors/convo-error.js";
import { handleAsk, handleCompare } from "./mcp.tools.ask.js";
import { handleListTabs, handleSearch, handleThread } from "./mcp.tools.tabs.js";
import { handleStatus } from "./mcp.tools.diagnostics.js";
import { SessionPointerAdapter } from "../adapters/storage/session-pointer.adapter.js";
import { ContextCompilerService } from "../core/services/context-compiler.service.js";
import { DiscussionSessionService } from "../core/services/discussion-session.service.js";
import { WorkspaceFileSinkAdapter } from "../adapters/storage/workspace-sink.adapter.js";
import { NEXT_TOOL_HINTS, type ExecuteToolOptions, type McpToolExecutionResult } from "./mcp.tools.types.js";

export { MCP_TOOLS, type McpToolDefinition } from "./mcp.schema.js";
export * from "./mcp.tools.types.js";

async function handleContextTool(
  orchestrator: SessionOrchestrator,
  args: Record<string, unknown>,
  workDir?: string,
): Promise<McpToolExecutionResult> {
  const action = typeof args.action === "string" ? args.action : "context";
  if (action === "tabs") return handleListTabs(orchestrator);
  if (action === "search") {
    if (typeof args.query !== "string" || !args.query.trim()) {
      return {
        text: "Error: 'query' is required when action='search'.",
        isError: true,
        structured: { error: { code: "invalid-argument", message: "'query' is required for action='search'." } },
      };
    }
    return handleSearch(orchestrator, args);
  }
  if (action === "export") {
    if (typeof args.threadId !== "string" || !args.threadId.trim()) {
      return {
        text: "Error: 'threadId' is required when action='export'.",
        isError: true,
        structured: { error: { code: "invalid-argument", message: "'threadId' is required for action='export'." } },
      };
    }
    return handleThread(orchestrator, { ...args, action: "export" });
  }
  if (action === "status") return handleStatus(workDir);

  const svc = new DiscussionSessionService(
    new SessionPointerAdapter(),
    new ContextCompilerService(),
    new WorkspaceFileSinkAdapter(),
  );
  const session = typeof args.session === "string" && args.session.trim() ? args.session.trim() : undefined;
  const compact = await svc.buildCompactContext(workDir, session);
  return { text: compact, structured: { context: compact } };
}

export async function executeMcpTool(
  orchestrator: SessionOrchestrator,
  name: string,
  args: Record<string, unknown> = {},
  options?: ExecuteToolOptions,
): Promise<McpToolExecutionResult> {
  const workspaceRoot =
    typeof args.workspaceRoot === "string" && args.workspaceRoot.trim() ? args.workspaceRoot.trim() : undefined;
  const workDir = workspaceRoot ?? options?.workDir;

  try {
    switch (name) {
      case "convo_ask":
        return await handleAsk(orchestrator, args, workDir, options);
      case "convo_compare":
        return await handleCompare(orchestrator, args, workDir, options);
      case "convo_context":
        return await handleContextTool(orchestrator, args, workDir);
      default:
        return {
          text: `Unknown tool: ${name}. Available v2 tools: convo_ask, convo_compare, convo_context.`,
          isError: true,
          structured: {
            error: {
              code: "unknown-tool",
              message: `Unknown tool: ${name}. Available v2 tools: convo_ask, convo_compare, convo_context.`,
            },
          },
        };
    }
  } catch (err: unknown) {
    const error = toConvoError(err);
    const nextToolHint = NEXT_TOOL_HINTS[error.code];
    return {
      text: `[${error.code}] ${error.message} — ${error.remediation}`,
      isError: true,
      structured: {
        ...(error.elicitation ? { elicitation: error.elicitation } : {}),
        error: {
          code: error.code,
          message: error.message,
          remediation: error.remediation,
          retryable: error.retryable,
          ...(error.elicitation ? { elicitation: error.elicitation } : {}),
          ...(nextToolHint ? { nextTool: nextToolHint.tool, nextArgs: nextToolHint.args } : {}),
        },
      },
    };
  }
}
