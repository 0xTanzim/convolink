# ConvoLink v2 Master Specification (`v2.0.0-alpha.1`)

- **Three Pillars:**
  1. **Context Bridge:** Session-isolated `.convo/sessions/<session>/CONTEXT.md`, append-only thread bookmarks, cross-platform handover (`resolveDiscussTarget`), compaction recovery (`convo context --compact --if-active`), and read-only `--files` (`path:start-end`) + `--diff` attachments.
  2. **Intelligence Bridge:** Sticky mentor discussions (`convo discuss`), parallel multi-model arbitration (`convo compare --search --arbitrate`), cognitive modes (`research`, `critique`, `architect`, `debug`, `review`), model tiers (`fast`, `standard`, `deep`), and grounded read-only `snippets[]` (`targetExists`) + `citations[]`.
  3. **Capability Bridge:** Companion WebExtension v3 (`extension-bridge` on `:9224` with Rust `convo-host` Native Messaging), Firefox/Zen BiDi (`:9223`), Raw CDP fallback (`:9222`), `PlatformSafetyGovernor` (`cadence: "human"`, `wakeMode: "none"`), `tmpfs` PID-aware mutex locking, and Lean 3-Tool MCP (`2026-07-28`, `Tasks` + `oneOf` `outputSchema`).
- **Safety & Boundaries:**
  - Non-blocking `PolicyGatePort` redacts outbound secrets (`[REDACTED_SECRET]`) and tags risky or prompt-injection-suspect inbound payloads without halting `stdio`.
  - ConvoLink **never** overwrites workspace source files or terminates the user's browser (`browser.close()` is banned).
  - Workspace defaults live in `.convo/config.json` (`version: 2`, including per-platform browser routes and `workflow` cadence/mode defaults).
