export function printHelp(): void {
  console.log(`ConvoLink CLI (v2.0.0) — Browser-Native Cross-Brain Continuity Runtime
Usage:
  convo discuss "<prompt>"       Continue sticky mentor thread (--diff, --files, --review, --new, --stream)
  convo ask "<prompt>"           Send prompt to browser AI (--platform, --think, --search, --files, --new, -n, --open-tab)
                                 Transport & continuation: --no-continue, --transport <extension-bridge|firefox-bidi|raw-cdp>
  convo compare "<prompt>"       Query multiple models in parallel (--platforms, --arbitrate, --arbiter <platform>)
  convo context [--compact]      Print distilled .convo/CONTEXT.md & active session state (<200 tokens compact)
  convo init [--auto] [--json]   Inspect live Auth Readiness Matrix across browsers & profiles
  convo use <idx> [overrides]    Bind workspace browser/profile in 1 step (supports --chatgpt <idx> etc.)
  convo list [--json]            List currently open AI browser tabs
  convo tab new <platform>       Open a new tab (--transport: extension-bridge | firefox-bidi | raw-cdp)
  convo tab <close|back>         Manage owned browser tabs
  convo resume <threadId>        Re-open a bookmarked thread URL in the browser
  convo export <threadId>        Export live browser conversation as Markdown or JSON
  convo search <query>           Search thread bookmarks and workspace briefs
  convo history                  Show recent session checkpoints
  convo undo [targetId]          Restore previous tab checkpoint
  convo doctor [--fix]           Diagnose transport sockets, tabs, and locks
  convo ext pair [--rotate]      Show pairing token & setup instructions (extension-bridge)
  convo ext <status|install-host|install-firefox> Manage Companion Extension v2 & Native Messaging Host
  convo skill install --harness <name|all> [--with-hooks] Install progressive-disclosure SKILL.md & hooks
  convo daemon <status|start|stop> Manage background singleton bridge daemon
  convo mcp                      Launch Lean 3-Tool MCP JSON-RPC server (stdio)
  convo --schema                 Emit machine-readable CLI command & exit-code schema (JSON)

Global Agent Flags:
  --json, -j                     Machine-readable JSON envelope with HATEOAS next_actions
  --stream                       Emit live NDJSON phase/delta events on stderr
  --format <agent|human>         Compact agent output (auto-enabled when stdout is non-TTY)
  --max-chars <N>                Bound reply size on stdout and spill full text to .convo/last-reply.md
  --fields <csv>                 Filter JSON data fields (e.g. text,turnProof,next_actions)
  --schema                       Print JSON grammar for agents
`);
}

export function getCliSchema() {
  return {
    version: "2.0.0",
    exitCodes: {
      0: "success",
      2: "configuration_or_argument_error",
      3: "transport_or_browser_offline",
      4: "human_action_required_or_session_busy",
      5: "page_not_ready_or_timeout",
      6: "internal_error",
    },
    commands: {
      discuss: { args: ["prompt"], flags: ["--diff", "--files", "--review", "--mode", "--think", "--search", "--research", "--tier", "--new", "--stream", "--session", "-p|--platform", "--max-chars", "--fields", "--format", "--json"] },
      ask: { args: ["prompt"], flags: ["-p|--platform", "-t|--targetId", "--thread", "--think", "--search", "--files", "--stream", "--json"] },
      compare: { args: ["prompt"], flags: ["--platforms", "--arbitrate", "--arbiter", "--files", "--think", "--search", "--tier", "--threads", "--continue", "--json"] },
      context: { flags: ["--compact", "--session", "--if-active", "--json"] },
      init: { flags: ["--auto", "--json"] },
      use: { args: ["index"], flags: ["--chatgpt", "--claude", "--deepseek", "--gemini", "--json"] },
      list: { flags: ["--json"] },
      tab: { subcommands: ["new", "close", "back"], args: ["target"] },
      resume: { args: ["threadId"] },
      export: { args: ["threadId"], flags: ["--format"] },
      search: { args: ["query"], flags: ["--limit", "--json"] },
      history: { flags: ["--json"] },
      undo: { args: ["targetId"] },
      doctor: { flags: ["--fix", "--json"] },
      daemon: { subcommands: ["status", "start", "stop", "restart"] },
      mcp: { flags: ["--work-dir"] },
      clean: { flags: ["--json"] },
      ext: { subcommands: ["pair", "status", "install-host", "install-firefox", "exec"] },
      skill: { subcommands: ["list", "install"], flags: ["--harness", "--dir", "--with-hooks", "--force"] },
    },
  };
}
