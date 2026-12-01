import { TabOwnership } from "../../../src/core/services/tab-ownership.js";
import { resolveExtensionApi, type ExtensionApi, type JsonRecord } from "./extension-api.js";
import { handleCommand, sendToTabContent, type RouterContext } from "./router.js";
import { platformForUrl } from "./platforms.js";
import { focusTab } from "./tab-commands.js";

interface BuildMeta {
  version?: string;
  buildId?: string;
  builtAt?: string;
}

const api: ExtensionApi = resolveExtensionApi();

const BRIDGE_URL = "ws://127.0.0.1:9224";
const PROTOCOL_VERSION = 3;
const HEARTBEAT_MS = 15_000;
const MAX_MISSED_ACKS = 2;
const MAX_BACKOFF_MS = 30_000;
const COMMAND_TIMEOUT_MS = 25_000;
const RECONNECT_ALARM = "convolink-reconnect";

let socket: WebSocket | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let backoffMs = 1_000;
let missedAcks = 0;
let clientId = "";
let installationProfileId = "";
let deviceId = "";
let browserFamily = "chrome";
let profileLabel = "Personal";
let bridgeToken = "";
let buildId = "dev";
let connected = false;
let bridgePaused = false;
let ownership = new TabOwnership();

async function loadOwnedTabs(): Promise<void> {
  const data = await api.storage.local.get(["ownedTabs"]);
  ownership = TabOwnership.from(data.ownedTabs);
}

async function saveOwnedTabs(): Promise<void> {
  await api.storage.local.set({ ownedTabs: ownership.ids() });
}

async function loadBuildMeta(): Promise<void> {
  try {
    const response = await fetch(api.runtime.getURL("build-meta.json"));
    if (!response.ok) return;
    const meta = (await response.json()) as BuildMeta;
    buildId = meta.buildId ? String(meta.buildId) : "unknown";
  } catch {
    // A missing meta file must never block the bridge.
  }
}

async function initIdentity(): Promise<void> {
  const data = await api.storage.local.get(["installationProfileId", "deviceId", "profileLabel", "bridgeToken", "bridgePaused"]);
  bridgePaused = data.bridgePaused === true;
  if (typeof data.installationProfileId === "string" && data.installationProfileId) {
    installationProfileId = data.installationProfileId;
  } else {
    installationProfileId = `prof-${crypto.randomUUID()}`;
    await api.storage.local.set({ installationProfileId });
  }
  if (typeof data.deviceId === "string" && data.deviceId) {
    deviceId = data.deviceId;
  } else {
    deviceId = `dev-${crypto.randomUUID()}`;
    await api.storage.local.set({ deviceId });
  }
  clientId = installationProfileId;
  bridgeToken = typeof data.bridgeToken === "string" ? data.bridgeToken : "";
  await loadBuildMeta();

  const ua = navigator.userAgent.toLowerCase();
  const brave = (navigator as unknown as { brave?: unknown }).brave;
  if (ua.includes("brave") || brave) browserFamily = "brave";
  else if (ua.includes("edg/")) browserFamily = "edge";
  else if (ua.includes("firefox")) {
    browserFamily = "firefox";
    try {
      const info = await api.runtime.getBrowserInfo?.();
      const name = (info?.name || "").toLowerCase();
      if (name.includes("zen")) browserFamily = "zen";
      else if (name.includes("dev") || name.includes("aurora")) browserFamily = "firefox-dev";
      else if (name.includes("beta")) browserFamily = "firefox-beta";
    } catch {}
  } else {
    browserFamily = "chrome";
  }
  const shortTag = installationProfileId.replace(/^prof-/, "").slice(0, 4);
  profileLabel = typeof data.profileLabel === "string" && data.profileLabel ? data.profileLabel : `${browserFamily}-${shortTag}`;
  await api.storage.local.set({ browserFamily, profileLabel });
}

async function wakeBridgeHost(command: "ensure" | "status" = "ensure"): Promise<boolean> {
  if (!api.runtime.sendNativeMessage) return true;
  try {
    const res = await api.runtime.sendNativeMessage("com.convolink.bridge", { command });
    if (!bridgeToken && typeof res?.bridgeToken === "string" && res.bridgeToken) {
      bridgeToken = res.bridgeToken;
      await api.storage.local.set({ bridgeToken });
    }
    return res?.ok === true && res?.daemon === "running";
  } catch {
    // Native messaging host is optional; WS still connects when daemon is running.
    return true;
  }
}

function send(message: JsonRecord): void {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendResult(id: number, result: unknown): void {
  send({ v: PROTOCOL_VERSION, id, ok: true, result });
}

function sendError(id: number, code: string, message: string, retryable = false): void {
  send({ v: PROTOCOL_VERSION, id, ok: false, error: { code, message, retryable } });
}

async function withTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${COMMAND_TIMEOUT_MS}ms`)), COMMAND_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runInTab<T>(tabId: number, func: (...args: never[]) => T, args: unknown[]): Promise<T> {
  const results = await withTimeout(
    api.scripting.executeScript<T>({ target: { tabId }, func, args }),
    `executeScript(${func.name || "anonymous"})`,
  );
  return results[0]?.result as T;
}

const routerContext: RouterContext = {
  api,
  ownership: {
    ids: () => ownership.ids(),
    has: (tabId) => ownership.has(tabId),
    add: (tabId) => ownership.add(tabId),
    remove: (tabId) => ownership.remove(tabId),
    canClose: (tabId, force) => ownership.canClose(tabId, force),
  },
  loadOwnedTabs,
  saveOwnedTabs,
  runInTab,
  sendResult,
  sendError,
  buildId,
};

function scheduleReconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, backoffMs);
  backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
}

function stopHeartbeat(): void {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
}

function updateBadge(state: "connected" | "paused" | "disconnected" | "unauthorized"): void {
  const action = (api as unknown as { action?: { setBadgeText?: Function; setBadgeBackgroundColor?: Function } }).action;
  if (!action?.setBadgeText) return;
  if (state === "connected") {
    void action.setBadgeText({ text: "ON" });
    void action.setBadgeBackgroundColor?.({ color: "#16a34a" });
  } else if (state === "paused") {
    void action.setBadgeText({ text: "II" });
    void action.setBadgeBackgroundColor?.({ color: "#d97706" });
  } else if (state === "unauthorized") {
    void action.setBadgeText({ text: "!" });
    void action.setBadgeBackgroundColor?.({ color: "#dc2626" });
  } else {
    void action.setBadgeText({ text: "" });
  }
}

async function connect(): Promise<void> {
  if (bridgePaused) {
    updateBadge("paused");
    return;
  }
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  const hostReady = await wakeBridgeHost("status");
  if (!hostReady) {
    scheduleReconnect();
    return;
  }

  try {
    socket = new WebSocket(BRIDGE_URL);

    socket.onopen = async () => {
      if (!installationProfileId) await initIdentity();
      missedAcks = 0;
      backoffMs = 1_000;
      send({
        type: "HANDSHAKE",
        protocolVersion: PROTOCOL_VERSION,
        clientId,
        installationProfileId,
        deviceId,
        connectionId: `conn-${crypto.randomUUID()}`,
        browserFamily,
        profileLabel,
        extensionVersion: api.runtime.getManifest().version,
        buildId,
        token: bridgeToken,
      });
    };

    socket.onmessage = async (event) => {
      try {
        const message = JSON.parse(String(event.data)) as JsonRecord;
        if (message.type === "HANDSHAKE_ACK") {
          if (message.success === true) {
            connected = true;
            if (typeof message.assignedClientId === "string" && message.assignedClientId && message.assignedClientId !== installationProfileId) {
              installationProfileId = message.assignedClientId;
              clientId = message.assignedClientId;
              await api.storage.local.set({ installationProfileId });
            }
            updateBadge("connected");
            await api.storage.local.set({ connectionStatus: "connected", lastError: null });
            void refreshAuthState();
            stopHeartbeat();
            heartbeatTimer = setInterval(() => {
              if (missedAcks >= MAX_MISSED_ACKS) {
                socket?.close();
                return;
              }
              missedAcks += 1;
              send({ type: "HEARTBEAT", timestamp: Date.now() });
            }, HEARTBEAT_MS);
          } else {
            connected = false;
            updateBadge("unauthorized");
            await api.storage.local.set({ connectionStatus: "unauthorized", lastError: message.error ?? "Handshake rejected" });
            socket?.close();
          }
          return;
        }
        if (message.type === "DAEMON_RESTARTING") {
          backoffMs = Math.max(250, Number(message.retryInMs ?? 500));
          socket?.close();
          return;
        }
        if (message.type === "HEARTBEAT_ACK") {
          missedAcks = 0;
          return;
        }
        if (typeof message.id === "number" && typeof message.type === "string") {
          await handleCommand(message as JsonRecord & { id: number; type: string }, { ...routerContext, buildId });
        }
      } catch {
        // A malformed frame must not tear down a healthy socket.
      }
    };

    socket.onclose = async () => {
      socket = null;
      connected = false;
      stopHeartbeat();
      updateBadge(bridgePaused ? "paused" : "disconnected");
      await api.storage.local.set({ connectionStatus: bridgePaused ? "paused" : "disconnected" });
      if (!bridgePaused) scheduleReconnect();
    };

    socket.onerror = () => {
      socket?.close();
    };
  } catch {
    scheduleReconnect();
  }
}

async function refreshAuthState(): Promise<Record<string, string>> {
  const authState: Record<string, string> = {};
  try {
    const tabs = await api.tabs.query({});
    for (const tab of tabs) {
      if (tab.id === undefined || !tab.url) continue;
      const platform = platformForUrl(tab.url);
      if (!platform || authState[platform] === "authenticated") continue;
      const probe = await sendToTabContent(api, tab.id, { type: "PROBE_AUTH", platform }).catch(() => null);
      if (probe && typeof probe.authState === "string") {
        authState[platform] = probe.authState;
      }
    }
    await api.storage.local.set({ authState });
    if (connected) {
      send({ v: PROTOCOL_VERSION, event: "AUTH_UPDATED", authState });
    }
  } catch {}
  return authState;
}

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) connect();
});
api.runtime.onStartup.addListener(() => connect());
api.runtime.onInstalled.addListener(() => connect());
api.tabs.onUpdated?.addListener((_tabId, changeInfo, tab) => {
  if (!bridgePaused && !connected) connect();
  if (changeInfo.status === "complete" && tab.url && platformForUrl(tab.url)) {
    void refreshAuthState();
  }
});
api.tabs.onActivated?.addListener?.(() => {
  if (!bridgePaused && !connected) connect();
});
api.windows.onFocusChanged?.addListener?.(() => {
  if (!bridgePaused && !connected) connect();
});

api.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type === "CONTENT_STREAM_EVENT" && message.frame && connected) {
    send(message.frame as JsonRecord);
    return false;
  }
  if (message?.type === "POPUP_SCAN_AUTH") {
    void refreshAuthState().then((authState) => respond({ ok: true, authState }));
    return true;
  }
  if (message?.type === "POPUP_LIST_TABS") {
    void (async () => {
      await loadOwnedTabs();
      const tabs = await api.tabs.query({});
      const list = tabs
        .filter((t) => t.id !== undefined && Boolean(platformForUrl(t.url || "")))
        .map((t) => ({
          tabId: t.id!,
          title: t.title || "AI Tab",
          url: t.url || "",
          platform: platformForUrl(t.url || "")!,
          owned: ownership.has(t.id!),
          active: Boolean(t.active),
        }));
      respond({ tabs: list });
    })();
    return true;
  }
  if (message?.type === "POPUP_FOCUS_TAB") {
    void focusTab(api, Number(message.tabId)).then(() => respond({ ok: true })).catch(() => respond({ ok: false }));
    return true;
  }
  if (message?.type === "POPUP_PIN_TAB") {
    void (async () => {
      await loadOwnedTabs();
      ownership.add(Number(message.tabId));
      await saveOwnedTabs();
      respond({ ok: true });
    })();
    return true;
  }
  if (message?.type === "POPUP_OPEN_PLATFORM") {
    void (async () => {
      const targetUrl = String(message.url || "");
      const platform = String(message.platform || "");
      const tabs = await api.tabs.query({});
      const existing = tabs.find((t) => t.id !== undefined && platformForUrl(t.url || "") === platform);
      if (existing?.id !== undefined) await focusTab(api, existing.id);
      else if (targetUrl) {
        const created = await api.tabs.create({ url: targetUrl, active: true });
        if (created.id !== undefined) {
          ownership.add(created.id);
          await saveOwnedTabs();
        }
      }
      respond({ ok: true });
    })();
    return true;
  }
  if (message?.type === "POPUP_TOGGLE_PAUSE") {
    void (async () => {
      bridgePaused = Boolean(message.paused);
      await api.storage.local.set({ bridgePaused });
      if (bridgePaused) {
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        try { socket?.close(); } catch {}
        updateBadge("paused");
        await api.storage.local.set({ connectionStatus: "paused" });
      } else {
        backoffMs = 1_000;
        await initIdentity().then(() => wakeBridgeHost()).then(() => connect());
      }
      respond({ ok: true, paused: bridgePaused });
    })();
    return true;
  }
  if (message?.type === "RECONNECT") {
    bridgePaused = false;
    void api.storage.local.set({ bridgePaused: false });
    try {
      socket?.close();
    } catch {}
    socket = null;
    backoffMs = 1_000;
    void initIdentity().then(() => wakeBridgeHost()).then(() => connect());
    respond({ ok: true });
    return true;
  }
  return false;
});
api.tabs.onRemoved.addListener((tabId) => {
  if (connected) send({ v: PROTOCOL_VERSION, event: "TAB_REMOVED", targetId: String(tabId) });
});

api.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
initIdentity().then(() => wakeBridgeHost()).then(() => connect());
