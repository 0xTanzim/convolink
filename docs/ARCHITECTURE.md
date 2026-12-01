# ConvoLink v2 System Architecture Specification

**Project:** ConvoLink (`convolink` / `convo`)
**Paradigm:** Hexagonal Architecture (Ports and Adapters) with Strict Inversion of Control (IoC)
**Target Environments:** Linux (`XDG` + `tmpfs`), macOS, Windows
**Runtime:** TypeScript 7+ (Strict ESM), Bun runtime, Rust (`native/convo-host`)

---

## 1. High-Level Hexagonal Topology

```text
                  INBOUND ENTRYPOINTS (Driving Adapters)
       ┌──────────────────────────┬──────────────────────────┐
       │   MCP Server (stdio)     │      Smart CLI (`convo`) │
       │ 3 Tools + Resources      │ discuss, context, init,  │
       │ (2025-11-25 / 2026-07-28)│ use, ask, compare, ext   │
       └────────────┬─────────────┴─────────────┬────────────┘
                    │                           │
                    ▼                           ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                       CONVOLINK PURE DOMAIN KERNEL                         │
│           (src/core/ — Pure TypeScript, Zero Browser/DB Imports)           │
│                                                                            │
│  ┌──────────────────────┐  ┌──────────────────────┐  ┌──────────────────┐  │
│  │ SessionOrchestrator  │  │ DiscussionSession    │  │   PolicyService  │  │
│  │ • AskPipeline        │  │ • ContextCompiler    │  │ • Secret Scrubber│  │
│  │ • ComparisonEngine   │  │ • AuthMatrixService  │  │ • Risk Tagger    │  │
│  └──────────┬───────────┘  └──────────┬───────────┘  └────────┬─────────┘  │
└─────────────┼─────────────────────────┼───────────────────────┼────────────┘
              │                         │                       │
              ▼ (BrowserPort)           ▼ (SessionPointerPort)  ▼ (PlatformPort)
┌─────────────────────────┐  ┌──────────────────────┐  ┌─────────────────────┐
│   BROWSER TRANSPORTS    │  │  WORKSPACE STORAGE   │  │  PLATFORM DRIVERS   │
│ • ExtensionBridgeAdapter│  │ • SessionPointer     │  │ • ChatGPT / Claude  │
│ • FirefoxBidiAdapter    │  │   (.convo/session)   │  │ • DeepSeek / Gemini │
│ • RawCdpAdapter         │  │ • Context Brief      │  │ • Companion Engine  │
│ • CompositeBrowser      │  │   (.convo/CONTEXT.md)│  │   (Shadow DOM + v3) │
└─────────────────────────┘  └──────────────────────┘  └─────────────────────┘
```

## 2. Architectural Boundaries

- **`src/core/` Isolation:** Zero browser automation, WebSocket, or SQLite imports; max **200 LOC** per file, **80 LOC** per function, nesting depth `<= 3`.
- **Browser-First Truth:** Conversations remain inside live authenticated browser sessions; workspace continuity uses `.convo/session.json`, cumulative `.convo/CONTEXT.md`, and bounded 100-entry bookmarks.
- **Per-Platform Split Routing:** `CompositeBrowserAdapter` routes per-platform `.convo/config.json` v2 bindings across `extension-bridge` (`:9224`), `firefox-bidi` (`:9223`), and `raw-cdp` (`:9222`).
- **Safety & Locking:** PID-aware `tmpfs` mutex locks (`$XDG_RUNTIME_DIR/convolink/`), non-blocking `PolicyService` secret redaction, and safe `disconnect()` semantics without calling `browser.close()`.
