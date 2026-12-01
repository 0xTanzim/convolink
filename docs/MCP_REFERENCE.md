# ConvoLink v2 MCP Reference (Lean 3-Tool Surface)

> **Terminal Agents:** Prefer `convo discuss` + `convo context --compact` + `skills/convolink/SKILL.md`. Use `convo mcp` for non-shell MCP hosts.

## Protocol & Capabilities

- **`initialize`:** Negotiates `2025-11-25` (with `2024-11-05` fallback), returning `serverInfo.title`, `instructions`, and `{ tools: {}, resources: {} }`.
- **`server/discover` (`2026-07-28`):** Stateless discovery returning `supportedVersions: ["2026-07-28", "2025-11-25", "2024-11-05"]`, `instructions`, and capabilities.
- **Tools (JSON Schema 2020-12 `outputSchema`):**
  1. `convo_ask` — Validate, debug, review, or query a live browser AI tab and update `.convo/CONTEXT.md`.
  2. `convo_compare` — Parallel multi-model query (with per-platform split routing) + optional Stage 2 consensus arbiter.
  3. `convo_context` — Read-only lookup (`action`: `context`, `tabs`, `search`, `export`, `status`).
- **Resources (`resources/list`, `resources/read`):**
  - `convo://context/compact` (`text/markdown`)
  - `convo://context/full` (`text/markdown`)
  - `convo://session` (`application/json`)
  - Missing resource URIs return JSON-RPC `-32602` (`Invalid Params`).
