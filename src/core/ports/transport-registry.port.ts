import type { BrowserPort } from "./browser.port.js";
import type { BrowserBinding, BrowserId, TransportId } from "./config.port.js";
import type { PlatformAuthStatus } from "./extension-protocol.js";
import type { PlatformId } from "./platform.port.js";

export interface LiveTargetCandidate {
  readonly transport: TransportId;
  readonly browserId: BrowserId;
  readonly clientId?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly profileLabel: string;
  readonly endpoint: string;
  readonly isRunning: boolean;
  readonly authState: Readonly<Partial<Record<PlatformId, PlatformAuthStatus>>>;
}

export interface TransportRegistryPort {
  resolve(binding: Pick<BrowserBinding, "transport" | "port" | "host">): BrowserPort;
  get(transport: TransportId): BrowserPort | undefined;
  listLiveCandidates(): Promise<readonly LiveTargetCandidate[]>;
  shutdownAll(): Promise<void>;
}
