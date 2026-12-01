# ConvoLink v2 — Product Brief

ConvoLink connects local terminal coding agents (Codex, OpenCode, Claude Code, Antigravity, Cursor) to the developer's authenticated web AI sessions (ChatGPT, Claude, DeepSeek, Gemini) with zero API fees.

## Core Design Principles

1. **Browser-First Truth:** Conversations live inside the user's real authenticated browser tabs; workspace continuity uses `.convo/session.json` and cumulative `.convo/CONTEXT.md`.
2. **CLI-First + Lean 3-Tool MCP:** Terminal agents use `convo discuss`, `convo context --compact`, `convo init`, `convo use`, and `convo --schema`. Non-shell MCP hosts use `convo_ask`, `convo_compare`, and `convo_context` (`2025-11-25` / `2026-07-28` `server/discover`, `outputSchema`, and `convo://` resources).
3. **Multi-Browser & Per-Platform Split Routing:** Companion Extension v2 (`:9224`, Chrome/Edge/Brave/Firefox Dev `.xpi`), WebDriver BiDi (`:9223`, Firefox/Zen), and Raw CDP (`:9222`) run concurrently behind `CompositeBrowserAdapter`.
4. **Native Speed & Safety:** Rust `convo-host` Native Messaging + sub-millisecond socket proxy, PID-aware `tmpfs` mutex locking, and `PolicyService` secret redaction.
