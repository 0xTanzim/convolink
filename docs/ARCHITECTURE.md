# ConvoLink v2 Architecture (`v2.0.0-alpha.1`)

ConvoLink follows **Hexagonal Architecture (Ports & Adapters)** with strict inversion of control.

```text
[Inbound Entrypoints]  cli.ts / mcp.server.ts (Lean 3-Tool MCP 2026-07-28)
         │
         ▼
[Pure Domain Kernel]   src/core/  (0 browser/network imports, <= 200 LOC/file)
  ├── services/        orchestrator, tab-thread-resolver, prompt-packet-builder,
  │                    response-parser, platform-safety-governor, human-cadence,
  │                    comparison-engine, context-compiler, lock.service, policy.service
  └── ports/           BrowserPort, PlatformPort, ThreadStore, PolicyGatePort,
                       ContextCompilerPort
         │
         ▼
[Infrastructure]       src/adapters/
  ├── browsers/        extension-bridge.adapter, firefox-bidi.adapter, raw-cdp.adapter
  ├── platforms/       chatgpt, claude, deepseek, gemini + settling-detector
  └── storage/         workspace-sink, session-pointer, bookmark-store
```

## Architectural Invariants

1. **Zero-Import Domain Isolation:** Files in `src/core/` must never import Playwright, Puppeteer, WebSocket, or browser transport libraries.
2. **Browser-Native Durable Truth:** Live authenticated browser threads remain canonical; workspace state stores lightweight JSONL session pointers, bookmarks, and `.convo/sessions/<session>/CONTEXT.md` briefs (no SQLite duplication).
3. **MV3 Passive Default & Account Safety:** Companion Extension defaults to `wakeMode: "none"` (`autoDiscardable: false` + `MutationObserver`) without attaching `chrome.debugger`. `PlatformSafetyGovernor` enforces `cadence: "human"` pacing, idle-tab reuse, and instant cooldown lockouts on challenge/rate-limit signals.
4. **Anti-Hallucination & Quarantine:** `ResponseParserService` extracts read-only `snippets[]` with local `targetExists` verification and DOM-grounded `citations[]`. Truncated or `potential_prompt_injection`-flagged replies are quarantined from `.convo/CONTEXT.md`.
5. **Safe Detach & `tmpfs` Mutex:** ConvoLink never calls `browser.close()`. Per-tab locks live in `$XDG_RUNTIME_DIR/convolink/` with PID liveness checks and heartbeat renewal.
