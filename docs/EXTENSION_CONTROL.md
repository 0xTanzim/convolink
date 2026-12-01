# ConvoLink Extension Control & Transport Protocol (v3)

ConvoLink pairs with the Companion WebExtension (`extensions/convolink-companion/`) over WebSocket (`ws://127.0.0.1:9224`) or the Rust Native Messaging Host (`convo-host`).

## Supported Operations

- **Tab & Session Discovery:** `LIST_TABS`, `FIND_OR_OPEN_TAB`, `OPEN_TAB`, `CLOSE_TAB` (owned tabs only), `NAVIGATE_BACK`, `GET_ACTIVE_URL`.
- **Passive Wake & Focus Safety (`wakeMode: "none"` default):**
  - `WAKE_BACKGROUND_TAB`: Uses `chrome.tabs.update(tabId, { autoDiscardable: false })` by default without attaching `chrome.debugger` or stealing OS focus (`bringToFront()` is reserved strictly for human CAPTCHA/login intervention).
- **Prompt Dispatch & Streaming:** `FILL_COMPOSER`, `APPLY_MODE_AND_TOGGLES` (`think`, `search`, `deepResearch`, `tier`), `SUBMIT_AND_STREAM` (pushes `STREAM_STATUS`, `STREAM_DELTA`, and `GENERATION_DONE` over the bridge socket).
- **Content & Lifecycle:** `READ_THREAD`, `PROBE_PLATFORM_STATE` (detects login, challenge, rate-limit, and account-restriction banners for `PlatformSafetyGovernor`), `RELOAD_EXTENSION` (`convo ext reload`).

## Transport Guarantees

- **Pre-Open Tab Recovery:** Automatically injects `content-engine.js` into already-open AI tabs on demand.
- **No Arbitrary Eval:** MV3 CSP prohibits arbitrary JS evaluation; unsupported probes fail cleanly with `extension-unsupported`.
- **Zero Ghost Browsers & No Browser Kill:** Never spawns unauthenticated default profiles and never closes the user's browser.
