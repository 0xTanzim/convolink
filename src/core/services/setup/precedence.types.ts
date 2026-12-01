import type { BrowserId, ConvoProjectConfig, TransportId, WorkflowConfig } from "../../ports/config.port.js";
import type { PlatformId } from "../../ports/platform.port.js";

export type ConfigSource = "flag" | "env" | "project" | "user" | "derived";

export interface SetupOverrides {
  readonly browserId?: BrowserId;
  readonly browserPath?: string;
  readonly clientId?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly transport?: TransportId;
  readonly port?: number;
  readonly host?: string;
}

export interface SetupInput {
  readonly overrides: SetupOverrides;
  readonly project: ConvoProjectConfig | null;
  readonly user: ConvoProjectConfig | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: PlatformId;
  readonly deviceId?: string;
}

export interface ResolvedSetup {
  readonly browserId: BrowserId;
  readonly browserPath?: string;
  readonly clientId?: string;
  readonly profileId?: string;
  readonly profilePath?: string;
  readonly transport: TransportId;
  readonly port: number;
  readonly host?: string;
  readonly endpoint: string;
  readonly workflow?: WorkflowConfig;
  readonly sources: Readonly<Record<"browserId" | "profileId" | "profilePath" | "transport" | "port", ConfigSource>>;
}

export type SetupFailureCode = "configuration-required" | "configuration-invalid" | "transport-mismatch";

export interface SetupFailure {
  readonly code: SetupFailureCode;
  readonly message: string;
  readonly remediation: string;
}

export type SetupResolution =
  | { readonly ok: true; readonly value: ResolvedSetup }
  | { readonly ok: false; readonly error: SetupFailure };
