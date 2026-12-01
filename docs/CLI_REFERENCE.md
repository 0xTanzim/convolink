# ConvoLink v2 CLI Reference

CLI-first runtime with zero setup gates. Returns concise text to terminals and structured JSON (`--json` or auto non-TTY) with HATEOAS `next_actions`.

## Global Flags

- `--json, -j` — Structured JSON envelope (`ok`, `data`, `error.elicitation`, `next_actions`)
- `--stream` — Live NDJSON phase and token deltas on `stderr`
- `--format <agent|human>` — Compact agent output (auto-enabled when `stdout` is non-TTY)
- `--max-chars <N>` — Bound reply size on `stdout`; spills full response to `.convo/last-reply.md`
- `--fields <csv>` — Filter JSON `data` fields (e.g. `text,snippets,citations,next_actions`)
- `--schema` — Print machine-readable CLI command & exit-code JSON schema

## Core Commands

- `convo discuss "<prompt>" [-p <platform>] [--session <name>] [--mode <research|critique|architect|debug|review>] [--diff] [--files <path:start-end,...>] [--think] [--search] [--research] [--tier <fast|standard|deep>] [--cadence <human|fast>] [--new] [--clean-slate] [--stream]`  
  Continue or start a sticky workspace mentor thread with automatic cross-tab handover briefs and read-only advisory `snippets[]` (`targetExists`) + `citations[]`.
- `convo context [--compact] [--if-active] [--session <name>] [--json]`  
  Read distilled workspace invariants, `Last Goal`, and active cross-platform thread pointers (`<200` tokens with `--compact`).
- `convo ask "<prompt>" [-p <platform>] [-t <targetId>] [--thread <url>] [--files <csv>] [--mode <mode>] [--tier <tier>] [--cadence <human|fast>] [--new] [--clean-slate] [--open-tab] [--transport <extension-bridge|firefox-bidi|raw-cdp>]`  
  Send a prompt to a specific AI tab or platform session and return read-only `snippets[]` & `citations[]`.
- `convo compare "<prompt>" [--platforms <csv>] [--arbitrate] [--arbiter <platform>] [--files <csv>] [--mode <mode>] [--think] [--search] [--research] [--tier <tier>] [--threads <mode>] [--continue]`  
  Query multiple models in parallel with optional Stage 2 Technical Arbiter synthesis.
- `convo init [--auto] [--json]`  
  Inspect live Auth Readiness Matrix across browsers & profiles; `--auto` binds unambiguous authenticated candidates.
- `convo use <idx> [--chatgpt <idx>] [--claude <idx>] [--deepseek <idx>] [--gemini <idx>] [--json]`  
  Bind workspace default browser/profile and per-platform routes in `.convo/config.json` (`version: 2`).
- `convo doctor [--fix] [--json]`  
  Diagnose extension pairing, native messaging host (`convo-host`), active tabs, safety governor cooldowns, `workflow` config, and locks.
- `convo list [--json]`  
  Enumerate open AI browser tabs across supported platforms.
- `convo tab <new|close|back> <target>`  
  Spawn a background tab (`chatgpt|claude|deepseek|gemini|<url>`), navigate back, or close an owned idle tab.
- `convo resume <threadId>` / `convo export <threadId> [--format <md|json>]` / `convo search <query> [--limit <N>]`  
  Re-open a bookmarked thread URL, export a live conversation, or search thread bookmarks and `.convo/CONTEXT.md` briefs.
- `convo history [targetId]` / `convo undo [targetId]`  
  Inspect timestamped tab checkpoints or roll back an accidental chat reset.
- `convo ext <pair [--rotate]|status|reload|safety-reset [-p <platform>]|install-host|install-firefox>`  
  Manage Companion Extension pairing, live extension reload, safety cooldown resets, and native messaging host registration.
- `convo skill <list|install --harness <opencode|claude|codex|antigravity|cursor|all> [--with-hooks] [--force]>`  
  Install `SKILL.md`, progressive-disclosure references, and compaction-recovery hooks.
- `convo daemon <status|start|stop|restart>` / `convo clean [--json]` / `convo mcp [--work-dir <path>]`  
  Manage the background bridge daemon (`:9224`), clean orphan locks/processes, or launch the Lean 3-Tool MCP stdio server.

## Exit Codes

`0` success · `2` configuration/argument error · `3` transport/browser offline · `4` human action required or session busy · `5` page not ready or timeout · `6` internal error
