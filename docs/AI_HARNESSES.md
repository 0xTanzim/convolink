# ConvoLink v2 AI Coding Harnesses Guide

ConvoLink v2 integrates with **OpenCode**, **Claude Code**, **OpenAI Codex**, **Google Antigravity**, and **Cursor** via CLI-first skills (`agentskills.io`), compaction hooks, and Lean 3-Tool MCP (`convo mcp`).

```bash
# Install SKILL.md + references + compaction hooks for all supported harnesses:
convo skill install --harness all --with-hooks
```

| Harness | Skill Destination | Compaction Hook (`--with-hooks`) |
|---|---|---|
| OpenCode | `.opencode/skills/convolink/SKILL.md` | `.opencode/plugins/convolink.ts` |
| Claude Code | `.claude/skills/convolink/SKILL.md` | `.claude/hooks/convolink.json` |
| OpenAI Codex | `.codex/skills/convolink/SKILL.md` | `AGENTS.md` snippet |
| Antigravity | `.agents/skills/convolink/SKILL.md` | `AGENTS.md` snippet |
| Cursor | `.cursor/rules/convolink.mdc` | — |
