# ConvoLink v2 MCP Reference (`2026-07-28`)

ConvoLink exposes a **Lean 3-Tool MCP server** over `stdio` (`convo mcp` or `convolink-mcp`) compliant with MCP `2026-07-28`:

- **Capabilities:** `server/discover`, `io.modelcontextprotocol/tasks` (`async: true`, `tasks/get`, `tasks/cancel`), `oneOf` `outputSchema`, and `convo://context/compact` read-only resource.
- **Zero-Guess Elicitation:** When workspace config or target tabs are ambiguous, tools return structured `elicitation` prompts so the client can ask the user cleanly before retrying.
- **Read-Only Advisory Output:** Never writes repo files; returns `snippets[]` (`targetFile`, `targetExists`, `kind`, `code`), `citations[]`, `riskLabels`, and `redactedSecretsCount`.

## Tools

| Tool | Role | Key Input Parameters |
| :--- | :--- | :--- |
| **`convo_ask`** | Sticky mentor discussion, code review, and cross-tab continuity with `.convo/CONTEXT.md` sync | `prompt`, `platform?`, `targetId?`, `threadUrl?`, `files?`, `session?`, `diff?`, `cleanSlate?`, `cadence?`, `mode?`, `think?`, `search?`, `deepResearch?`, `tier?`, `async?`, `newChat?`, `openTab?`, `workspaceRoot?` |
| **`convo_compare`** | Parallel multi-model query with per-platform routing and Stage 2 Arbiter synthesis | `prompt`, `platforms?`, `arbitrate?`, `arbiter?`, `mode?`, `think?`, `search?`, `deepResearch?`, `tier?`, `async?`, `threads?`, `continue?`, `workspaceRoot?` |
| **`convo_context`** | Read-only workspace brief, live tab list, bookmark search, live export, or config status | `action?` (`context \| tabs \| search \| export \| status`), `session?`, `query?`, `threadId?`, `format?`, `compact?`, `workspaceRoot?` |
