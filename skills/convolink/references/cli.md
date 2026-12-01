# ConvoLink v2 CLI Reference (`convo`)

ConvoLink v2 is **CLI-first** for terminal coding agents (Codex CLI, OpenCode, Claude Code, Antigravity) and ships with a Rust fast-path Native Messaging & Unix-socket proxy (`convo-host`).

## Global Agent Flags & Determinism

- `--json`, `-j`: Emit structured JSON envelope `{ ok, command, data, error }` with HATEOAS `next_actions`.
- `--stream`: Stream live NDJSON phase & token-delta events on `stderr` while keeping `stdout` clean for the final response.
- `--format <agent|human>`: Compact agent formatting (auto-enabled when `stdout` is non-TTY).
- `--max-chars <N>`: Cap stdout length; spills full reply to `.convo/last-reply.md` and prints bounded summary + path.
- `--fields <csv>`: Filter `--json` `data` fields (e.g., `text,turnProof,next_actions`).
- `--schema`: Print complete CLI machine grammar, commands, and exit codes.

| Exit Code | Meaning | Remediation Action |
|---|---|---|
| `0` | Success | Proceed |
| `2` | Configuration or argument error | `convo init --auto` or fix CLI flags |
| `3` | Browser or daemon offline | Start browser/extension or `convo daemon start` |
| `4` | Human login / CAPTCHA required or session busy | Ask user to resolve in browser tab or retry shortly |
| `5` | Page selector timeout / not ready | Reload tab or run `convo doctor` |
| `6` | Internal unexpected error | Inspect `convo doctor` |

---

## Command Catalog

### 1. `convo discuss` (Primary Agent Mentor Loop)
Maintains a sticky thread pointer per workspace session in `.convo/session.json` and updates `.convo/CONTEXT.md` automatically.

```bash
convo discuss "Validate our hexagonal boundary split" --stream
convo discuss --diff "Why does stream settlement stall?" --stream
convo discuss --files src/a.ts,src/b.ts "Check concurrency invariants"
convo discuss --review
convo discuss --new -p claude --session arch "Fresh thread for DB migration"
```

**Options:** `-p, --platform <chatgpt|claude|deepseek|gemini>`, `--session <name>`, `--diff`, `--files <a,b>`, `--review`, `--new`, `--stream`, `--max-chars <N>`, `--fields <csv>`, `--format <agent|human>`, `--json`. Supports reading prompts from `stdin`.

### 2. `convo context`
Outputs the distilled workspace context brief (`.convo/CONTEXT.md`) and active session pointers without launching a browser.

```bash
convo context --compact      # <200-token recovery brief (used by harness hooks)
convo context --json         # Structured active session + full brief
```

### 3. `convo ask`
Single-shot or explicit-tab AI query (stateless unless `--target` or `--thread` is passed).

```bash
convo ask "Explain MV3 SW alarms" -p gemini --think --search --stream
convo ask "Review auth lock" -p deepseek --files src/core/services/lock.service.ts:1-80
```

**Options:** `-p, --platform`, `-t, --target <tabId>`, `--thread <url>`, `--files <csv>`, `--think`, `--no-think`, `--search`, `--no-search`, `--no-continue`, `-n, --new`, `--open-tab`, `--transport <extension-bridge|firefox-bidi|raw-cdp>`, `--timeout <ms>`, `--stream`, `--json`.

### 4. `convo compare`
Fan-out across multiple models in parallel using workspace per-platform bindings, with optional Stage 2 arbiter synthesis.

```bash
convo compare "Compare RocksDB vs Pebble" \
  --platforms chatgpt,claude,deepseek \
  --search --arbitrate --arbiter claude --continue --json
```

**Options:** `--platforms <list>`, `--files <csv>`, `--think`, `--search`, `--tier <auto|fast|thinking|pro>`, `--arbitrate`, `--arbiter <platform>`, `--continue`, `--threads <map>`, `--mode <parallel|sequential>`, `--transport`.

### 5. `convo init` & `convo use`
Live Auth Readiness Matrix and 1-command multi-browser workspace binding (`.convo/config.json` v2).

```bash
convo init --json            # Inspect live browser extensions & authenticated platforms
convo init --auto --json     # Auto-bind if unambiguous authenticated candidate exists
convo use 1 --chatgpt 2      # Bind default candidate #1, override chatgpt -> #2
```

### 6. `convo list`, `convo tab`, `convo resume`, `convo export`, `convo search`
Thread state lives in the browser and `.convo/session.json` bookmarks:

```bash
convo list --json
convo tab new deepseek | close <id> | back <id>
convo resume <threadId>
convo export <threadId> --format markdown
convo search "auth matrix"
```

### 7. `convo ext`, `convo daemon`, `convo doctor`, `convo skill`

```bash
convo ext status [--json]
convo ext pair [--rotate]
convo ext install-host       # Register native-messaging manifests for Chrome/Brave/Edge/Firefox/Zen
convo ext install-firefox    # Install sideload .xpi into Firefox Dev / Nightly / ESR
convo daemon status | start | stop
convo doctor [--fix]         # Non-destructive check; --fix reclaims stale tmpfs locks
convo skill list
convo skill install --harness <opencode|claude|cursor|codex|antigravity|all> --with-hooks
```
