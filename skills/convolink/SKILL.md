---
name: convolink
description: Connect local terminal agents (Codex, OpenCode, Claude Code, Antigravity) to the user's authenticated frontier web AI sessions (ChatGPT, Claude, DeepSeek, Gemini) via CLI. Use for architecture validation, 2-strike debugging escalation, multi-model comparison, and pre-delivery diff reviews without API keys.
license: MIT
compatibility: codex, opencode, claude-code, antigravity, cursor
metadata:
  version: 2.0.0
  package: convolink
  interface: cli-first
---

# ConvoLink v2 — Cross-Brain Intelligence Sharing

Your browser session is the durable source of truth. Invoke `convo` directly from the terminal—zero SQLite duplication, zero setup gates, deterministic JSON (`--json` / auto non-TTY), and HATEOAS `next_actions`.

## Core Commands (Zero-Ceremony)

| Goal | Command |
|---|---|
| Discuss / continue sticky mentor thread | `convo discuss "<question>" --mode critique --stream` |
| Discuss with `git diff HEAD` attached | `convo discuss --diff "<question>"` |
| Discuss with workspace file slices attached | `convo discuss --files src/a.ts:1-80,src/b.ts "<question>"` |
| Pre-delivery code review | `convo discuss --review` |
| Start a fresh mentor thread | `convo discuss --new -p deepseek "<question>"` |
| Read distilled workspace brief (`<200` tokens) | `convo context --compact` |
| Multi-model consensus comparison | `convo compare "<prompt>" --platforms chatgpt,claude,deepseek --search --arbitrate` |
| Discover CLI JSON grammar & exit codes | `convo --schema` |
| Bind browser/profile (if `configuration-required`) | `convo init --json` then `convo use 1 [--chatgpt 2]` |

## When to Consult Your Frontier Web Mentor

1. **Anti-Amnesia First Check:** Before starting work or after **any context compaction**, run `convo context --compact --if-active` to see your active threads, `Last Goal`, settled decisions, and `Other Active Threads`. **Never guess or spawn disconnected chats.**
2. **Design Gate:** Before multi-file architecture changes, run `convo discuss --mode architect "<proposal>" --stream`.
3. **2-Strike Escalation:** After 2 failed local debugging attempts, run `convo discuss --mode debug --diff --files path/to/file.ts:1-80 "<error>"`.
4. **Seamless Cross-Tab Hopping:** Run `convo discuss -p <platform> "<question>"` to hop across platforms (e.g. `chatgpt -> deepseek -> chatgpt`)—ConvoLink preserves each platform's own tab/thread and injects the handover brief automatically. Accidental `--new` also preserves prior workspace grounding unless `--clean-slate` is passed.
5. **Read-Only Advisory Workflow & Grounding:** Web AIs return structured `snippets[]` (`targetFile`, `targetExists`, `kind`, `code`) and clickable `citations[]`—verify `[NEEDS_LOCAL_VERIFY]` claims and file paths locally before editing; never trust unverified paths blindly.
6. **Account Safety Circuit-Breaker:** If a platform returns `challenge-detected`, `rate-limited`, or `account-restricted`, stop calling that platform immediately (ConvoLink locks cooldowns automatically to protect consumer accounts). Resolve manually in Chrome and clear with `convo ext safety-reset -p <platform>`.

## Zero-Guess Elicitation Rule

- ConvoLink **never** guesses a browser, profile, tab, or platform when ambiguous or unconfigured.
- Whenever a command returns `error.elicitation` (`--json`) or `structuredContent.elicitation` (MCP), **immediately prompt the user** using your harness's native interactive UI (`ask_question`, `AskUserQuestion`, or multi-select prompt) with the exact `question` and `options`, then re-run using the chosen value or `applyCommandTemplate`.

## Progressive Disclosure References

- CLI Flags, Exit Codes & Agent Envelopes: [references/cli.md](references/cli.md)
- Multi-Browser Routing & Native Messaging: [references/browsers.md](references/browsers.md)
- Sticky Mentor Workflow & Compaction Hooks: [references/mentor-workflow.md](references/mentor-workflow.md)
- Lean 3-Tool MCP Server (`mcp` subcommand): [references/mcp.md](references/mcp.md)
