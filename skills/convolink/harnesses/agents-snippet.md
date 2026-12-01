<!-- convolink:mentor-protocol:v2 -->
## ConvoLink Frontier Web-Brain Protocol
- **Anti-Amnesia Compaction Check:** On session start or after any compaction, ALWAYS run `convo context --compact --if-active` first so active threads, `Last Goal`, and invariants are restored before acting.
- **Design & 2-Strike Escalation:** Validate architecture via `convo discuss --mode architect` and after 2 failed local fixes escalate via `convo discuss --mode debug --diff --files <file:start-end>`.
- **Seamless Cross-Tab Hopping:** Hop platforms cleanly with `convo discuss -p <platform>` (prior threads and handover context are preserved automatically). Never blindly pass `--clean-slate` on ongoing tasks.
- **Read-Only Advisories:** ConvoLink returns read-only `snippets[]` + `citations[]`; apply verified edits locally and run tests before claiming completion.
