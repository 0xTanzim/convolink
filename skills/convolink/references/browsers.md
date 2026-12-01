# ConvoLink v2 Browser Transports Reference

ConvoLink v2 operates with **three first-class transports**: `extension-bridge`, `firefox-bidi`, and `raw-cdp`.

---

## 1. Transport Matrix

| Browser / Engine | Default Transport | Port / Channel | Fallback / Direct Dev |
|---|---|---|---|
| **Google Chrome / Brave / Edge / Chromium** | `extension-bridge` (MV3 v3 + Native Messaging) | `:9224` + `com.convolink.bridge` | `raw-cdp` (`:9222`) |
| **Firefox Developer Edition / Nightly / ESR** | `extension-bridge` (Persistent sideload `.xpi`) | `:9224` + `com.convolink.bridge` | `firefox-bidi` (`:9223`) |
| **Firefox Release / Firefox Beta / Zen Browser** | `firefox-bidi` (Persistent without unsigned `.xpi` wipe) | `:9223` | `extension-bridge` (with AMO-signed `.xpi` or temporary debug load) |

> **Why Firefox BiDi stays first-class:** Mozilla Firefox Release and Firefox Beta enforce add-on signatures and ignore `xpinstall.signatures.required=false`, wiping unpacked `about:debugging` temporary extensions on browser restart. Use `firefox-bidi` (`--remote-debugging-port 9223`) or Firefox Developer Edition (`convo ext install-firefox --channel firefox-dev`) for persistent automation.

---

## 2. Companion Extension v2 (`extension-bridge`, port `:9224`)

1. Build or locate the MV3 bundle:
   ```bash
   bun run build:extension
   # Chromium unpacked: extensions/convolink-companion/.output/chrome-mv3
   # Firefox zip/xpi:   extensions/convolink-companion/.output/convolink-companion-firefox.xpi
   ```
2. Pair via Native Messaging (auto-pairs without copying tokens manually) or popup token:
   ```bash
   convo ext install-host      # Installs NativeMessagingHosts manifests + Rust convo-host
   convo ext pair              # Shows cryptographic token if manual pairing is preferred
   ```
3. In **Chromium (`chrome://extensions`)**, enable **Developer mode** → **Load unpacked** → select `extensions/convolink-companion/.output/chrome-mv3`.
   - Manifest includes a pinned RSA `key` so Extension ID `ekphllhfkdmlbfjkkdldpccmkdjkjklg` stays stable for Native Messaging (`com.convolink.bridge`).
4. In **Firefox Developer Edition**:
   ```bash
   convo ext install-firefox --channel firefox-dev
   ```
   *(Copies `convolink-companion-firefox.xpi` to `<profile>/extensions/companion@convolink.local.xpi` and sets `user_pref("xpinstall.signatures.required", false);` in `user.js`.)*

---

## 3. Direct WebDriver BiDi (`firefox-bidi`, port `:9223`) & Raw CDP (`raw-cdp`, port `:9222`)

- **Firefox Beta / Release / Zen via BiDi:**
  ```bash
  firefox --remote-debugging-port=9223 -P <profile>
  # or
  zen --remote-debugging-port=9223 -P <profile>
  ```
- **Chromium via Raw CDP:**
  *(Chrome 136+ blocks remote debugging against the default user-data directory; pass an explicit `--user-data-dir`.)*
  ```bash
  google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/convo-chrome-dev
  ```

---

## 4. Per-Platform Multi-Browser Routing (`.convo/config.json` v2)

Bind different browsers/profiles per AI platform in one workspace command:
```bash
convo init --json
convo use 1 --chatgpt 2 --claude 3
```
ConvoLink stores platform routes in `.convo/config.json` (`version: 2`) keyed cleanly per workspace so ChatGPT can run in Chrome Work while Claude and DeepSeek run in Firefox/Zen without session mix-ups.

---

## 5. Extension & Tab Reliability Guarantees

- **Zero Focus Theft:** Extension Bridge defaults to `wakeMode: "none"` (MV3 `autoDiscardable: false` + `MutationObserver` passive push streaming) without attaching `chrome.debugger` or stealing OS focus; `RawCdpAdapter` enables synthetic focus (`Emulation.setFocusEmulationEnabled`, `Page.setWebLifecycleState: active`) only on explicit CDP transport. `bringToFront()` is used only for human CAPTCHA/login gates.
- **Pre-Open Tab Recovery:** If an AI tab was already open before installing/reloading Companion v2, `router.ts` auto-injects `content-engine.js` on demand instead of failing with `Receiving end does not exist`.
- **Real-Time Push Streaming:** `SUBMIT_AND_STREAM` pushes `STREAM_STATUS`, `STREAM_DELTA`, and `GENERATION_DONE` events immediately over the bridge WebSocket into `BridgeDaemon` / CLI `--stream` / MCP progress notifications.
- **No Browser Kill:** `shutdown()` disconnects WebSocket clients without ever calling `browser.close()`.
