import { normalizeBrowserName } from "../../env/browser-name.js";
import type { BrowserBinding, BrowserId, ConvoProjectConfig, TransportId } from "../../ports/config.port.js";
import type { PlatformId } from "../../ports/platform.port.js";
import type { ConfigSource, SetupInput, SetupResolution } from "./precedence.types.js";

export type * from "./precedence.types.js";

const DEFAULTS: Readonly<Record<TransportId, number>> = {
  "raw-cdp": 9222,
  "firefox-bidi": 9223,
  "extension-bridge": 9224,
};

interface Picked<T> {
  readonly value: T | undefined;
  readonly source: ConfigSource;
}

function pick<T>(
  flag: T | undefined,
  envValue: T | undefined,
  projectValue: T | undefined,
  userValue: T | undefined,
  derived?: T,
): Picked<T> {
  if (flag !== undefined) return { value: flag, source: "flag" };
  if (envValue !== undefined) return { value: envValue, source: "env" };
  if (projectValue !== undefined) return { value: projectValue, source: "project" };
  if (userValue !== undefined) return { value: userValue, source: "user" };
  return { value: derived, source: "derived" };
}

function familyOf(browserId: BrowserId): "chromium" | "firefox" {
  return browserId === "firefox" || browserId === "firefox-dev" || browserId === "firefox-beta" || browserId === "zen"
    ? "firefox"
    : "chromium";
}

function isTransportCompatible(browserId: BrowserId, transport: TransportId): boolean {
  if (transport === "extension-bridge") return true;
  return transport === "firefox-bidi" ? familyOf(browserId) === "firefox" : familyOf(browserId) === "chromium";
}

function extractBinding(
  cfg: ConvoProjectConfig | null,
  platform?: PlatformId,
  deviceId?: string,
): Partial<BrowserBinding> {
  if (!cfg) return {};
  if (deviceId && cfg.devices?.[deviceId]) {
    const dev = cfg.devices[deviceId]!;
    if (platform && dev.platforms?.[platform]) return dev.platforms[platform]!;
    return dev.default;
  }
  if (platform && cfg.platforms?.[platform]) return cfg.platforms[platform]!;
  if (cfg.default) return cfg.default;
  return {
    browserId: cfg.browserId,
    transport: cfg.transport,
    clientId: cfg.clientId,
    profileId: cfg.profileId,
    profilePath: cfg.profilePath,
    profileLabel: cfg.profileLabel,
    port: cfg.port ?? cfg.cdpPort,
    host: cfg.host,
  };
}

/**
 * Single source of truth for "which browser, which profile, which transport".
 * Pure: resolves per-platform, per-device, project, user, env, and CLI overrides.
 */
export function resolveSetup(input: SetupInput): SetupResolution {
  const env = input.env ?? {};
  const project = extractBinding(input.project, input.platform, input.deviceId);
  const user = extractBinding(input.user, input.platform, input.deviceId);

  const browser = pick<BrowserId>(
    input.overrides.browserId,
    env.CONVOLINK_BROWSER ? (normalizeBrowserName(env.CONVOLINK_BROWSER).id as BrowserId) : undefined,
    project.browserId,
    user.browserId,
  );

  if (!browser.value) {
    return {
      ok: false,
      error: {
        code: "configuration-required",
        message: "No browser is configured for this project.",
        remediation: "Run `convo init` (or `convo setup`) to bind your browser and profile.",
      },
    };
  }

  const browserId = browser.value;
  const derivedTransport = normalizeBrowserName(browserId).transport as TransportId;
  const transport = pick<TransportId>(
    input.overrides.transport,
    env.CONVOLINK_TRANSPORT as TransportId | undefined,
    project.transport,
    user.transport,
    derivedTransport,
  );

  if (!transport.value) {
    return {
      ok: false,
      error: {
        code: "transport-mismatch",
        message: `No transport can be derived for browser '${browserId}'.`,
        remediation: "Run `convo init` and select a browser.",
      },
    };
  }

  if (!isTransportCompatible(browserId, transport.value)) {
    return {
      ok: false,
      error: {
        code: "transport-mismatch",
        message: `Transport '${transport.value}' cannot drive browser '${browserId}'.`,
        remediation: "Drop the transport flag, or choose a browser from the same family via `convo init`.",
      },
    };
  }

  const sameUserBrowser = !user.browserId || user.browserId === browserId;
  const sameUserTransport = !user.transport || user.transport === transport.value;
  const inheritUserProfile = sameUserBrowser && sameUserTransport;

  const clientId = pick(input.overrides.clientId, env.CONVOLINK_CLIENT_ID, project.clientId, inheritUserProfile ? user.clientId : undefined);
  const profilePath = pick(input.overrides.profilePath, env.CONVOLINK_PROFILE, project.profilePath, inheritUserProfile ? user.profilePath : undefined);
  const profileId = pick(input.overrides.profileId, env.CONVOLINK_PROFILE_ID, project.profileId, inheritUserProfile ? user.profileId : undefined);
  const browserPath = pick(input.overrides.browserPath, undefined, input.project?.browserPath, sameUserBrowser ? input.user?.browserPath : undefined);
  const host = pick(input.overrides.host, env.CONVOLINK_HOST, project.host, sameUserTransport ? user.host : undefined, "127.0.0.1");
  const port = pick(
    input.overrides.port,
    env.CONVOLINK_PORT ? Number(env.CONVOLINK_PORT) : undefined,
    project.port,
    sameUserTransport ? user.port : undefined,
    DEFAULTS[transport.value],
  );

  const resolvedPort = port.value ?? DEFAULTS[transport.value];
  const resolvedHost = host.value ?? "127.0.0.1";
  const pw = input.project?.workflow;
  const uw = input.user?.workflow;
  const envCadence = env.CONVOLINK_CADENCE === "fast" || env.CONVOLINK_CADENCE === "human" ? env.CONVOLINK_CADENCE : undefined;
  const envTimeout = env.CONVOLINK_TIMEOUT_MS && Number(env.CONVOLINK_TIMEOUT_MS) > 0 ? Number(env.CONVOLINK_TIMEOUT_MS) : undefined;
  const envPlatform = env.CONVOLINK_DEFAULT_PLATFORM as PlatformId | undefined;
  const workflow: import("../../ports/config.port.js").WorkflowConfig = {
    ...(envPlatform ?? pw?.defaultPlatform ?? uw?.defaultPlatform ? { defaultPlatform: envPlatform ?? pw?.defaultPlatform ?? uw?.defaultPlatform } : {}),
    ...(pw?.defaultMode ?? uw?.defaultMode ? { defaultMode: pw?.defaultMode ?? uw?.defaultMode } : {}),
    ...(pw?.defaultTier ?? uw?.defaultTier ? { defaultTier: pw?.defaultTier ?? uw?.defaultTier } : {}),
    ...(pw?.defaultSession ?? uw?.defaultSession ? { defaultSession: pw?.defaultSession ?? uw?.defaultSession } : {}),
    ...(envTimeout ?? pw?.timeoutMs ?? uw?.timeoutMs ? { timeoutMs: envTimeout ?? pw?.timeoutMs ?? uw?.timeoutMs } : {}),
    cadence: envCadence ?? pw?.cadence ?? uw?.cadence ?? "human",
    wakeMode: pw?.wakeMode ?? uw?.wakeMode ?? "none",
    ...(pw?.maxAttachedBytes ?? uw?.maxAttachedBytes ? { maxAttachedBytes: pw?.maxAttachedBytes ?? uw?.maxAttachedBytes } : {}),
  };

  return {
    ok: true,
    value: {
      browserId,
      ...(browserPath.value ? { browserPath: browserPath.value } : {}),
      ...(clientId.value ? { clientId: clientId.value } : {}),
      ...(profileId.value ? { profileId: profileId.value } : {}),
      ...(profilePath.value ? { profilePath: profilePath.value } : {}),
      transport: transport.value,
      port: resolvedPort,
      host: resolvedHost,
      endpoint: `http://${resolvedHost}:${resolvedPort}`,
      workflow,
      sources: {
        browserId: browser.source,
        profileId: profileId.source,
        profilePath: profilePath.source,
        transport: transport.source,
        port: port.source,
      },
    },
  };
}
