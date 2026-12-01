# ConvoLink v2 CLI Reference (`convo`)

ConvoLink v2 is **CLI-first** for terminal coding agents (Codex CLI, OpenCode, Claude Code, Antigravity) and ships with a Rust Native Messaging & Unix-socket fast proxy (`convo-host`).

## Global Agent Flags & Determinism

- `--json`, `-j`: Machine-readable `{ ok, command, data, error }` envelope with HATEOAS `next_actions`.
- `--stream`: Stream live NDJSON phase/delta events on `stderr`.
- `--format <agent|human>`: Compact agent formatting (auto-enabled when `stdout` is non-TTY).
- `--max-chars <N>`: Cap stdout reply length; spills full output to `.convo/last-reply.md`.
- `--fields <csv>`: Filter `--json` data fields.
- `--schema`: Emit full CLI JSON grammar and exit codes.

| Exit Code | Meaning | Action |
|---|---|---|
| `0` | Success | Proceed |
| `2` | Config or argument error | `convo init --auto` or fix flags |
| `3` | Transport / browser offline | Start browser/extension or `convo daemon start` |
| `4` | Human login / CAPTCHA or busy lock | Resolve in browser or pass `--new` |
| `5` | Page selector timeout / not ready | Reload tab or run `convo doctor` |
| `6` | Internal unexpected error | Inspect `convo doctor` |

## Primary Commands

- `convo discuss "<prompt>" [--diff] [--files a,b] [--review] [--new] [--stream] [--max-chars N] [--fields csv] [--json]`
- `convo context [--compact] [--json]`
- `convo ask "<prompt>" [-p platform] [-t targetId] [--thread url] [--think] [--search] [-w] [--stream] [--json]`
- `convo compare "<prompt>" [--platforms chatgpt,claude,deepseek] [--arbitrate] [--arbiter platform] [--continue] [--json]`
- `convo init [--auto] [--json]`
- `convo use <idx> [--chatgpt idx] [--claude idx] [--deepseek idx] [--gemini idx]`
- `convo list [--json]` · `convo tab <new|close|back> ...` · `convo resume <threadId>` · `convo export <threadId>` · `convo search <query>`
- `convo ext <pair|status|install-host|install-firefox|exec>`
- `convo skill install --harness <opencode|claude|cursor|codex|antigravity|all> [--with-hooks]`
- `convo daemon <status|start|stop|restart>` · `convo doctor [--fix]` · `convo mcp`
