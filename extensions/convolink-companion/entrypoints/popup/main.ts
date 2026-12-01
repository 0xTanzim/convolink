const api = ((globalThis as unknown as { browser?: typeof chrome }).browser ?? chrome) as typeof chrome;

const PLATFORM_META: ReadonlyArray<{ id: string; label: string; url: string }> = [
  { id: "chatgpt", label: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "claude", label: "Claude", url: "https://claude.ai/" },
  { id: "deepseek", label: "DeepSeek", url: "https://chat.deepseek.com/" },
  { id: "gemini", label: "Gemini", url: "https://gemini.google.com/" },
];

function renderPlatforms(grid: HTMLElement, authState: Record<string, string>) {
  grid.innerHTML = "";
  for (const p of PLATFORM_META) {
    const st = authState[p.id] || "no_tab";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plat";
    btn.title = `Open or focus ${p.label}`;

    const label = document.createElement("span");
    label.textContent = p.label;

    const tag = document.createElement("span");
    tag.className = `tag ${st === "authenticated" ? "ok" : st === "challenge" ? "warn" : st === "logged_out" ? "err" : "muted"}`;
    tag.textContent = st === "authenticated" ? "Ready" : st === "challenge" ? "Challenge" : st === "logged_out" ? "Sign In" : "No Tab";

    btn.append(label, tag);
    btn.addEventListener("click", async () => {
      await api.runtime.sendMessage({ type: "POPUP_OPEN_PLATFORM", platform: p.id, url: p.url }).catch(() => undefined);
    });
    grid.appendChild(btn);
  }
}

async function refreshUI() {
  const data = await api.storage.local.get([
    "installationProfileId",
    "profileLabel",
    "bridgeToken",
    "browserFamily",
    "connectionStatus",
    "lastError",
    "authState",
  ]);

  const statusDot = document.getElementById("statusDot")!;
  const statusText = document.getElementById("statusText")!;
  const clientIdLabel = document.getElementById("clientIdLabel")!;
  const browserBadge = document.getElementById("browserBadge")!;
  const errorBanner = document.getElementById("errorBanner")!;
  const platformGrid = document.getElementById("platformGrid")!;

  const state = String(data.connectionStatus || "disconnected");
  statusDot.className = `dot ${state}`;
  statusText.textContent =
    state === "connected"
      ? "Bridge Connected"
      : state === "paused"
        ? "Bridge Paused"
      : state === "unauthorized"
        ? "Token Rejected"
        : "Daemon Offline (auto-reconnecting)";

  const clientId = String(data.installationProfileId || "unassigned");
  clientIdLabel.textContent = clientId.length > 14 ? `${clientId.slice(0, 12)}…` : clientId;
  clientIdLabel.title = clientId;
  browserBadge.textContent = String(data.browserFamily || "browser");

  const errMsg = data.lastError ? String(data.lastError) : "";
  if (errMsg) {
    errorBanner.textContent = errMsg;
    errorBanner.classList.add("visible");
  } else {
    errorBanner.classList.remove("visible");
  }

  renderPlatforms(platformGrid, (data.authState as Record<string, string>) || {});
}

document.addEventListener("DOMContentLoaded", async () => {
  const profileInput = document.getElementById("profileInput") as HTMLInputElement;
  const tokenInput = document.getElementById("tokenInput") as HTMLInputElement;
  const saveBtn = document.getElementById("saveBtn") as HTMLButtonElement;
  const reconnectBtn = document.getElementById("reconnectBtn") as HTMLButtonElement;
  const scanBtn = document.getElementById("scanBtn") as HTMLButtonElement;
  const toggleTokenBtn = document.getElementById("toggleTokenBtn") as HTMLButtonElement;
  const panelBtn = document.getElementById("panelBtn") as HTMLButtonElement;

  const initial = await api.storage.local.get(["profileLabel", "bridgeToken"]);
  if (initial.profileLabel) profileInput.value = String(initial.profileLabel);
  if (initial.bridgeToken) tokenInput.value = String(initial.bridgeToken);

  try {
    const res = await fetch(api.runtime.getURL("build-meta.json"));
    if (res.ok) {
      const meta = (await res.json()) as { version?: string; buildId?: string };
      const buildInfo = document.getElementById("buildInfo");
      if (buildInfo) buildInfo.textContent = `v${meta.version ?? "2.0.0"} · ${meta.buildId ?? "dev"}`;
    }
  } catch {}

  await refreshUI();

  toggleTokenBtn.addEventListener("click", () => {
    const hidden = tokenInput.type === "password";
    tokenInput.type = hidden ? "text" : "password";
    toggleTokenBtn.textContent = hidden ? "Hide" : "Show";
  });

  panelBtn.addEventListener("click", async () => {
    const sidePanel = (chrome as unknown as { sidePanel?: { open(opts: { windowId: number }): Promise<void> } }).sidePanel;
    if (sidePanel) {
      const wins = await chrome.windows.getCurrent();
      if (wins.id !== undefined) await sidePanel.open({ windowId: wins.id }).catch(() => undefined);
    }
  });

  scanBtn.addEventListener("click", async () => {
    scanBtn.disabled = true;
    scanBtn.textContent = "Scanning...";
    await api.runtime.sendMessage({ type: "POPUP_SCAN_AUTH" }).catch(() => undefined);
    await refreshUI();
    scanBtn.disabled = false;
    scanBtn.textContent = "Rescan";
  });

  reconnectBtn.addEventListener("click", async () => {
    reconnectBtn.disabled = true;
    await api.runtime.sendMessage({ type: "RECONNECT" }).catch(() => undefined);
    setTimeout(async () => {
      await refreshUI();
      reconnectBtn.disabled = false;
    }, 900);
  });

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = "Connecting...";
    await api.storage.local.set({
      profileLabel: profileInput.value.trim() || "Personal",
      bridgeToken: tokenInput.value.trim(),
    });
    await api.runtime.sendMessage({ type: "RECONNECT" }).catch(() => undefined);
    setTimeout(async () => {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save & Connect";
      await refreshUI();
    }, 1000);
  });
});
