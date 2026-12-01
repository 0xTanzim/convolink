# ConvoLink v2 Mentor Workflow & Multi-Browser Guide

## Anti-Abandonment Rules
- Never drop the mentor thread after 1 turn on complex tasks; `convo discuss` automatically pins `.convo/session.json` and updates `.convo/CONTEXT.md`.
- If a browser tab was closed, `convo discuss` rehydrates the saved `threadUrl` transparently.
- Always pass `--stream` on long reasoning (`--think`) prompts so terminal harnesses receive live NDJSON heartbeats.

## Multi-Browser / Multi-Profile Binding
When multiple browsers or profiles exist (e.g. ChatGPT in Chrome Work, Claude/DeepSeek in Zen):
1. Run `convo init` once to inspect the live Auth Readiness Matrix.
2. Bind in one command: `convo use 1 --chatgpt 2` (writes `.convo/config.json` v2).
3. To install persistent Firefox Dev Edition `.xpi` or Native Messaging host:
   - `convo ext install-host`
   - `convo ext install-firefox`
