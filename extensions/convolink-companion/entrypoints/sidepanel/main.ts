const api = ((globalThis as unknown as { browser?: typeof chrome }).browser ?? chrome) as typeof chrome;

interface ListedTab {
  tabId: number;
  title: string;
  url: string;
  platform: string;
  owned: boolean;
  active: boolean;
}

async function refresh() {
  const data = await api.storage.local.get(["connectionStatus", "profileLabel", "browserFamily", "installationProfileId", "authState"]);
  const stateEl = document.getElementById("bridgeState")!;
  const profileEl = document.getElementById("profileLabel")!;
  const badgeEl = document.getElementById("browserBadge")!;
  const clientEl = document.getElementById("clientId")!;
  const authEl = document.getElementById("authRows")!;
  const tabListEl = document.getElementById("tabList")!;
  const tabCountEl = document.getElementById("tabCount")!;

  const ok = data.connectionStatus === "connected";
  stateEl.textContent = ok ? "Connected" : String(data.connectionStatus || "Offline");
  stateEl.className = ok ? "ok" : "off";
  profileEl.textContent = String(data.profileLabel || "Personal");
  badgeEl.textContent = String(data.browserFamily || "browser");
  clientEl.textContent = String(data.installationProfileId || "unassigned");

  const auth = (data.authState || {}) as Record<string, string>;
  authEl.innerHTML = ["chatgpt", "claude", "deepseek", "gemini"]
    .map((p) => {
      const st = auth[p] || "no_tab";
      const cls = st === "authenticated" ? "ok" : st === "challenge" ? "warn" : st === "logged_out" ? "off" : "muted";
      return `<div class="row"><span>${p}</span><span class="${cls}">${st}</span></div>`;
    })
    .join("");

  const tabsRes = (await api.runtime.sendMessage({ type: "POPUP_LIST_TABS" }).catch(() => ({ tabs: [] }))) as { tabs?: ListedTab[] };
  const tabs = tabsRes.tabs ?? [];
  tabCountEl.textContent = String(tabs.length);
  tabListEl.innerHTML = "";

  if (tabs.length === 0) {
    tabListEl.innerHTML = `<div class="muted" style="font-size:12px;margin-top:6px;">No AI chat tabs open yet.</div>`;
    return;
  }

  for (const t of tabs) {
    const item = document.createElement("div");
    item.className = "tab-item";
    item.innerHTML = `
      <div class="tab-title">${t.title || t.url}</div>
      <div class="tab-meta"><span>${t.platform} · #${t.tabId}</span><span>${t.owned ? "Managed" : "User Tab"}</span></div>
      <div class="actions">
        <button class="btn-sm focus-btn">Focus</button>
        <button class="btn-sm pin-btn">${t.owned ? "Pinned" : "Pin Mentor"}</button>
      </div>
    `;
    item.querySelector(".focus-btn")?.addEventListener("click", () => {
      void api.runtime.sendMessage({ type: "POPUP_FOCUS_TAB", tabId: t.tabId });
    });
    item.querySelector(".pin-btn")?.addEventListener("click", async () => {
      await api.runtime.sendMessage({ type: "POPUP_PIN_TAB", tabId: t.tabId });
      await refresh();
    });
    tabListEl.appendChild(item);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  void refresh();
  document.getElementById("scanBtn")?.addEventListener("click", async () => {
    await api.runtime.sendMessage({ type: "POPUP_SCAN_AUTH" }).catch(() => undefined);
    await refresh();
  });
  document.getElementById("reconnectBtn")?.addEventListener("click", async () => {
    await api.runtime.sendMessage({ type: "RECONNECT" }).catch(() => undefined);
    setTimeout(() => void refresh(), 800);
  });
});
