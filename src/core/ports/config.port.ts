import type { ModelTier, PlatformId, ReasoningMode } from "./platform.port.js";

export interface WorkflowConfig {
  readonly defaultPlatform?: PlatformId;
  readonly defaultMode?: ReasoningMode;
  readonly defaultTier?: ModelTier;
  readonly defaultSession?: string;
  readonly timeoutMs?: number;
  readonly cadence?: "human" | "fast";
  readonly wakeMode?: "none" | "tab-focus" | "cdp";
  readonly maxAttachedBytes?: number;
}

export type BrowserId =
  | "chrome"
  | "brave"
  | "edge"
  | "chromium"
  | "firefox"
  | "firefox-dev"
  | "firefox-beta"
  | "zen";

export type TransportId = "raw-cdp" | "firefox-bidi" | "extension-bridge";

export interface BrowserBinding {
  readonly browserId: BrowserId;
  readonly transport: TransportId;
  readonly clientId?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly profileLabel?: string;
  readonly port?: number;
  readonly host?: string;
}

export interface DeviceBindingProfile {
  readonly default: BrowserBinding;
  readonly platforms?: Partial<Record<PlatformId, BrowserBinding>>;
  readonly defaultPlatform?: PlatformId;
}

/**
 * Machine-local target for this project. Supports both v1 (flat) and v2
 * (default + per-platform + per-device) schemas.
 */
export interface ConvoProjectConfig {
  readonly version?: 1 | 2;
  readonly browserId?: BrowserId;
  readonly browserPath?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly profileLabel?: string;
  readonly clientId?: string;
  readonly transport?: TransportId;
  readonly port?: number;
  readonly host?: string;
  readonly extension?: "off" | "paired";
  readonly defaultPlatform?: PlatformId;
  readonly default?: BrowserBinding;
  readonly platforms?: Partial<Record<PlatformId, BrowserBinding>>;
  readonly devices?: Readonly<Record<string, DeviceBindingProfile>>;
  readonly workflow?: WorkflowConfig;
  // Legacy fields kept readable for existing files; not written back.
  readonly browser?: string;
  readonly profileEmail?: string;
  readonly preferredPlatform?: PlatformId;
  readonly cdpPort?: number;
}

export interface ConvoProjectConfigV2 {
  readonly version: 2;
  readonly default: BrowserBinding;
  readonly platforms?: Partial<Record<PlatformId, BrowserBinding>>;
  readonly defaultPlatform?: PlatformId;
  readonly devices?: Readonly<Record<string, DeviceBindingProfile>>;
  readonly workflow?: WorkflowConfig;
}

export type ConfigReadStatus = "missing" | "ok" | "invalid";

export interface ConfigReadResult<T = ConvoProjectConfig> {
  readonly status: ConfigReadStatus;
  readonly path: string;
  readonly config: T | null;
  /** Present when status is "invalid": names the file and what is wrong. */
  readonly problem?: string;
}

export interface ConfigStorePort {
  load(workDir?: string): Promise<ConfigReadResult>;
  loadUser(): Promise<ConfigReadResult>;
  save(config: ConvoProjectConfig, workDir?: string): Promise<string>;
  update(partial: ConvoProjectConfig, workDir?: string): Promise<ConvoProjectConfig>;
  remove(workDir?: string): Promise<void>;
}
