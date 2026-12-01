import type { BrowserPort } from "../../core/ports/browser.port.js";
import type { BrowserBinding, BrowserId, TransportId } from "../../core/ports/config.port.js";
import type { LiveTargetCandidate, TransportRegistryPort } from "../../core/ports/transport-registry.port.js";
import { BridgeTokenService } from "../../core/services/bridge-token.service.js";
import { ExtensionBridgeAdapter } from "./extension-bridge.adapter.js";
import { fetchExtensionBridgeStatus } from "./extension-bridge.status.js";
import { FirefoxBidiAdapter } from "./firefox-bidi.adapter.js";
import { RawCdpAdapter } from "./raw-cdp.adapter.js";

const DEFAULT_PORTS: Readonly<Record<TransportId, number>> = {
  "extension-bridge": 9224,
  "firefox-bidi": 9223,
  "raw-cdp": 9222,
};

/**
 * Lazily instantiates and multiplexes all three live browser transports
 * (`extension-bridge`, `firefox-bidi`, `raw-cdp`) so per-platform split
 * routing across Chrome, Brave, Edge, Firefox, and Zen works in one daemon.
 */
export class TransportRegistryAdapter implements TransportRegistryPort {
  private readonly adapters = new Map<TransportId, BrowserPort>();
  private readonly tokenService = new BridgeTokenService();

  public resolve(binding: Pick<BrowserBinding, "transport" | "port" | "host">): BrowserPort {
    const existing = this.adapters.get(binding.transport);
    if (existing) return existing;

    const port = binding.port ?? DEFAULT_PORTS[binding.transport];
    const host = binding.host ?? "127.0.0.1";
    const endpoint = `http://${host}:${port}`;

    let adapter: BrowserPort;
    switch (binding.transport) {
      case "extension-bridge":
        adapter = new ExtensionBridgeAdapter(port, this.tokenService);
        break;
      case "firefox-bidi":
        adapter = new FirefoxBidiAdapter(port);
        break;
      case "raw-cdp":
        adapter = new RawCdpAdapter(endpoint);
        break;
    }

    this.adapters.set(binding.transport, adapter);
    return adapter;
  }

  public get(transport: TransportId): BrowserPort | undefined {
    return this.adapters.get(transport);
  }

  public async listLiveCandidates(): Promise<readonly LiveTargetCandidate[]> {
    const candidates: LiveTargetCandidate[] = [];
    const ext = this.resolve({ transport: "extension-bridge", port: 9224 }) as ExtensionBridgeAdapter;
    const localClients = ext.getConnectedClients();
    const clients = localClients.length > 0 ? localClients : (await fetchExtensionBridgeStatus(9224, 300)).clients;

    for (const client of clients) {
      candidates.push({
        transport: "extension-bridge",
        browserId: client.browserFamily as BrowserId,
        clientId: client.clientId,
        profileLabel: client.profileLabel,
        endpoint: "ws://127.0.0.1:9224",
        isRunning: true,
        authState: client.authState ?? {},
      });
    }

    for (const [transport, port] of [["firefox-bidi", 9223], ["raw-cdp", 9222]] as const) {
      const adapter = this.resolve({ transport, port });
      const health = await adapter.health().catch(() => null);
      if (health?.ok) {
        candidates.push({
          transport,
          browserId: transport === "firefox-bidi" ? "firefox" : "chrome",
          profileLabel: transport === "firefox-bidi" ? "Gecko BiDi Session" : "Chromium CDP Session",
          endpoint: health.endpoint,
          isRunning: true,
          authState: {},
        });
      }
    }

    return candidates;
  }

  public async shutdownAll(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      const port = adapter as BrowserPort & { disconnect?: () => Promise<void>; stop?: () => Promise<void> };
      await port.disconnect?.().catch(() => {});
      await port.stop?.().catch(() => {});
    }
    this.adapters.clear();
  }
}
