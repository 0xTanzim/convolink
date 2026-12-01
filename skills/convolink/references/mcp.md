# ConvoLink v2 MCP Reference (Lean 3-Tool Surface)

> **Terminal Agents:** If you have shell access (Codex CLI, OpenCode, Claude Code, Antigravity), prefer `convo discuss` / `convo context --compact` + `SKILL.md` directly. Use MCP for non-shell clients (`convo mcp`).

Register in MCP client config:
```json
{ "convolink": { "command": "convo", "args": ["mcp"] } }
```

---

## Tool Index (3 Tools)

| Tool | Annotations | Purpose | Blocking? |
|---|---|---|---|
| `convo_ask` | `openWorldHint: true` | Submit prompt to a browser AI tab & stream/await completion | **Yes (10–180 s)** |
| `convo_compare` | `openWorldHint: true` | Query multiple browser AI models in parallel + optional Stage 2 arbiter | **Yes (60–300 s)** |
| `convo_context` | `readOnlyHint: true`, `idempotentHint: true` | Inspect `.convo/CONTEXT.md`, list open AI tabs, search bookmarks, export threads, check status | No (<1 s) |

---

## Protocol, Discovery & Resources (`2025-11-25` / `2026-07-28`)

- **`initialize`:** Negotiates `2025-11-25` (with `2024-11-05` fallback), returns `serverInfo.title`, `instructions`, and `capabilities: { tools: {}, resources: {} }`.
- **`server/discover` (`2026-07-28`):** Returns `supportedVersions: ["2026-07-28", "2025-11-25", "2024-11-05"]`, `instructions`, and server capabilities in one stateless RPC call.
- **JSON Schema `outputSchema`:** Every tool declares a JSON Schema 2020-12 `outputSchema` matching its `structuredContent` payload.
- **MCP Resources (`resources/list`, `resources/read`):**
  - `convo://context/compact` (`text/markdown`) — `<200`-token workspace brief & active mentor thread pointer
  - `convo://context/full` (`text/markdown`) — Full `.convo/CONTEXT.md`
  - `convo://session` (`application/json`) — `.convo/session.json`
  - Unknown URIs return JSON-RPC `-32602` (`Invalid Params`).

---

## Structured Output & Error Envelope

All tools return `structuredContent` alongside `content` text, emit `notifications/progress` when the client provides `_meta.progressToken`, and attach HATEOAS `nextTool` / CLI remediation hints on errors (`isError: true`).

| Error Code | Meaning | Recommended Next Action |
|---|---|---|
| `configuration-required` | Missing `.convo/config.json` | Run `convo init --auto` or `convo use <index>` in terminal |
| `profile-offline` | Bound extension/browser not connected | Open browser with ConvoLink Companion |
| `transport-disconnected` | Daemon/extension bridge unreachable | Run `convo ext status` or `convo daemon start` |
| `session-busy` | Tab locked in `$XDG_RUNTIME_DIR/convolink/` | Wait briefly and retry `convo_ask` |
| `login-required` / `challenge-detected` | Platform requires human login or CAPTCHA | Notify user to solve in browser window |
| `extension-unsupported` | Needs Companion Extension | Install/pair ConvoLink Companion v2 |

---

## Tool Contracts

### 1. `convo_ask`
```typescript
convo_ask({
  prompt: string,               // required
  platform?: "deepseek" | "chatgpt" | "claude" | "gemini",
  session?: string,             // named session pointer
  targetId?: string,            // reuse existing tabId
  threadUrl?: string,           // direct thread URL to resume
  files?: string[],             // workspace file paths (path or path:start-end) for read-only review
  mode?: "ask" | "research" | "critique" | "architect" | "debug" | "review",
  think?: boolean,              // enable reasoning mode
  search?: boolean,             // enable web search
  deepResearch?: boolean,       // enable Deep Research (ChatGPT/Gemini/Claude)
  tier?: "auto" | "fast" | "thinking" | "pro",
  async?: boolean,              // return MCP Task handle for polling via tasks/get
  newChat?: boolean,            // start a fresh conversation
  openTab?: boolean,            // spawn a new tab
  workspaceRoot?: string,
})
```

### 2. `convo_compare`
```typescript
convo_compare({
  prompt: string,               // required
  platforms?: Array<"deepseek" | "chatgpt" | "claude" | "gemini">,
  arbitrate?: boolean,
  arbiter?: "deepseek" | "chatgpt" | "claude" | "gemini",
  threads?: Record<string, string>,
  continue?: boolean,
  workspaceRoot?: string,
})
```

### 3. `convo_context`
```typescript
convo_context({
  action?: "context" | "tabs" | "search" | "export" | "status", // default: "context"
  query?: string,               // required for action: "search"
  threadId?: string,            // required for action: "export"
  format?: "markdown" | "json",
  compact?: boolean,            // <200-token brief for action: "context"
  workspaceRoot?: string,
})
```
