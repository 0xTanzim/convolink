# ConvoLink v2 — Master Specification

## 1. Runtime & Transports

- **Extension Bridge (`:9224`, Protocol v3):** Primary transport for everyday Chromium browsers and Firefox Developer Edition (`.xpi`), with Rust `convo-host` Native Messaging auto-wake, pre-open tab injection, and push streaming (`SUBMIT_AND_STREAM`).
- **Firefox BiDi (`:9223`):** Persistent W3C WebDriver BiDi transport for Firefox Release, Firefox Beta, and Zen Browser.
- **Raw CDP (`:9222`):** Direct DevTools transport for dedicated dev profiles.
- **Per-Platform Split Routing:** `CompositeBrowserAdapter` routes `.convo/config.json` v2 per-platform bindings across transports simultaneously.

## 2. Continuity & Agent Experience (AX)

- **Sticky Sessions & Cumulative Briefs:** `DiscussionSessionService` + `ContextCompilerService` preserve settled decisions, invariants, and rejected approaches across turns in `.convo/CONTEXT.md`.
- **Non-TTY Agent Mode:** `stdout` auto-switches to clean `agent` output when non-TTY; `--stream` writes NDJSON phase/delta frames to `stderr`; `--max-chars` spills long replies to `.convo/last-reply.md`; `--fields` projects JSON fields.
- **Deterministic Exit Codes:** `0` success, `2` config/argument error, `3` transport offline, `4` human login/CAPTCHA/busy, `5` page timeout, `6` internal error.
- **AX Evaluations:** `evals/ax/` tracks mechanical gates, `SKILL.md` / `llms.txt` token footprint, and ATIF trajectories.
