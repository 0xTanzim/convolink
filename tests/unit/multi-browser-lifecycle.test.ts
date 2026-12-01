import { describe, expect, it } from "bun:test";
import { ClientRegistry } from "../../src/adapters/browsers/extension-bridge.routing.js";
import { ExtensionBridgeAdapter } from "../../src/adapters/browsers/extension-bridge.adapter.js";
import type { ServerWebSocket } from "bun";

function fakeWs(sent: Array<Record<string, unknown>>): ServerWebSocket<unknown> {
  return {
    send: (raw: string | ArrayBufferView) => {
      sent.push(JSON.parse(String(raw)));
    },
    close: () => {},
  } as unknown as ServerWebSocket<unknown>;
}

describe("Multi-Browser & Multi-Extension Lifecycle", () => {
  it("prevents cloned-profile installationProfileId collisions across concurrent browsers", () => {
    const registry = new ClientRegistry();
    const sentA: Array<Record<string, unknown>> = [];
    const sentB: Array<Record<string, unknown>> = [];
    const wsA = fakeWs(sentA);
    const wsB = fakeWs(sentB);

    const c1 = registry.register(wsA, {
      clientId: "prof-shared",
      installationProfileId: "prof-shared",
      connectionId: "conn-1",
      browserFamily: "chrome",
      profileLabel: "Work",
      protocolVersion: 3,
    });
    const c2 = registry.register(wsB, {
      clientId: "prof-shared",
      installationProfileId: "prof-shared",
      connectionId: "conn-2",
      browserFamily: "firefox",
      profileLabel: "Personal",
      protocolVersion: 3,
    });

    expect(c1.clientId).toBe("prof-shared");
    expect(c2.clientId).not.toBe("prof-shared");
    expect(registry.getAll()).toHaveLength(2);
  });

  it("createTab routes strictly to requested clientId and uses compound targetId", async () => {
    const adapter = new ExtensionBridgeAdapter(0);
    const server = (adapter as unknown as { server: { registry: ClientRegistry; isListening: () => boolean; start: () => Promise<void>; sendRequestToClient: Function } }).server;

    const sentChrome: Array<Record<string, unknown>> = [];
    const sentFirefox: Array<Record<string, unknown>> = [];
    const wsChrome = fakeWs(sentChrome);
    const wsFirefox = fakeWs(sentFirefox);

    server.registry.register(wsChrome, {
      clientId: "prof-chrome",
      installationProfileId: "prof-chrome",
      connectionId: "c1",
      browserFamily: "chrome",
      profileLabel: "Chrome",
      protocolVersion: 3,
    });
    server.registry.register(wsFirefox, {
      clientId: "prof-firefox",
      installationProfileId: "prof-firefox",
      connectionId: "c2",
      browserFamily: "firefox",
      profileLabel: "Firefox",
      protocolVersion: 3,
    });

    const requests: Array<{ ws: unknown; type: string; payload: Record<string, unknown> }> = [];
    server.start = async () => {};
    server.sendRequestToClient = async (ws: unknown, type: string, payload: Record<string, unknown>) => {
      requests.push({ ws, type, payload });
      if (type === "CREATE_TAB") return { tabId: 42, title: "Claude", url: String(payload.url) };
      if (type === "LIST_TABS") return ws === wsFirefox ? [{ tabId: 42, title: "Claude", url: "https://claude.ai/" }] : [];
      return { active: true };
    };

    const tab = await adapter.createTab("https://claude.ai/", { clientId: "prof-firefox" });
    expect(tab.targetId).toBe("prof-firefox::42");
    expect(requests.some((r) => r.ws === wsFirefox && r.type === "CREATE_TAB")).toBe(true);
    expect(requests.some((r) => r.ws === wsChrome && r.type === "CREATE_TAB")).toBe(false);
    const activateReq = requests.find((r) => r.type === "ACTIVATE_TAB");
    expect(activateReq?.ws).toBe(wsFirefox);
    expect(activateReq?.payload.targetId).toBe("42");

    await expect(adapter.createTab("https://claude.ai/", { clientId: "prof-offline" })).rejects.toThrow(/prof-offline/i);
  });
});
