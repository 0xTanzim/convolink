import type {
  BrowserAdapterId,
  BrowserCapabilities,
  BrowserPort,
  SessionHandle,
  TabDescriptor,
  TransportHealth,
} from "../../core/ports/browser.port.js";
import type { BrowserBinding } from "../../core/ports/config.port.js";
import type { PlatformId } from "../../core/ports/platform.port.js";
import type { TransportRegistryAdapter } from "./transport-registry.adapter.js";

function platformFromUrl(url: string): PlatformId | null {
  if (url.includes("chatgpt.com") || url.includes("chat.openai.com")) return "chatgpt";
  if (url.includes("claude.ai")) return "claude";
  if (url.includes("chat.deepseek.com")) return "deepseek";
  if (url.includes("gemini.google.com")) return "gemini";
  return null;
}

function encodeId(adapterId: BrowserAdapterId, rawTargetId: string): string {
  return `${adapterId}::${rawTargetId}`;
}

function decodeId(targetId: string, fallback: BrowserAdapterId): { adapterId: BrowserAdapterId; rawTargetId: string } {
  const idx = targetId.indexOf("::");
  if (idx !== -1) {
    const prefix = targetId.slice(0, idx);
    if (prefix === "extension-bridge" || prefix === "firefox-bidi" || prefix === "raw-cdp") {
      return { adapterId: prefix, rawTargetId: targetId.slice(idx + 2) };
    }
  }
  return { adapterId: fallback, rawTargetId: targetId };
}

/**
 * Multiplexes multiple live BrowserPorts (e.g. Chrome via extension-bridge +
 * Zen via firefox-bidi) behind a single BrowserPort using `<transport>::<id>`
 * target addressing when per-platform bindings span multiple transports.
 */
export class CompositeBrowserAdapter implements BrowserPort {
  public readonly id: BrowserAdapterId;
  public readonly capabilities?: BrowserCapabilities;
  private readonly primary: BrowserPort;
  private readonly adapters = new Map<BrowserAdapterId, BrowserPort>();
  private readonly platformAdapters = new Map<PlatformId, BrowserPort>();

  constructor(
    registry: TransportRegistryAdapter,
    primaryBinding: Pick<BrowserBinding, "transport" | "port" | "host">,
    platformBindings: Partial<Record<PlatformId, BrowserBinding>>,
  ) {
    this.primary = registry.resolve(primaryBinding);
    this.id = this.primary.id;
    this.capabilities = this.primary.capabilities;
    this.adapters.set(this.primary.id, this.primary);

    for (const [platform, binding] of Object.entries(platformBindings)) {
      if (!binding) continue;
      const adapter = registry.resolve(binding);
      this.adapters.set(adapter.id, adapter);
      this.platformAdapters.set(platform as PlatformId, adapter);
    }
  }

  private adapterForHandle(handle: SessionHandle): { adapter: BrowserPort; rawHandle: SessionHandle } {
    const { adapterId, rawTargetId } = decodeId(handle.targetId, handle.adapterId || this.id);
    const adapter = this.adapters.get(adapterId) ?? this.primary;
    return { adapter, rawHandle: { ...handle, targetId: rawTargetId, adapterId: adapter.id } };
  }

  public async health(): Promise<TransportHealth> {
    return this.primary.health();
  }

  public async listTabs(): Promise<TabDescriptor[]> {
    const all: TabDescriptor[] = [];
    for (const adapter of this.adapters.values()) {
      try {
        const tabs = await adapter.listTabs();
        for (const t of tabs) all.push({ ...t, targetId: encodeId(adapter.id, t.targetId) });
      } catch {}
    }
    return all;
  }

  public async attach(targetId: string): Promise<SessionHandle> {
    const { adapterId, rawTargetId } = decodeId(targetId, this.id);
    const adapter = this.adapters.get(adapterId) ?? this.primary;
    const handle = await adapter.attach(rawTargetId);
    return { ...handle, targetId: encodeId(adapter.id, rawTargetId), adapterId: adapter.id };
  }

  public async detach(handle: SessionHandle): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.detach(rawHandle);
  }

  public async keepAliveInBackground(handle: SessionHandle): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.keepAliveInBackground(rawHandle);
  }

  public async bringToFront(handle: SessionHandle): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.bringToFront(rawHandle);
  }

  public async evaluate<T>(handle: SessionHandle, expression: string): Promise<T> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.evaluate<T>(rawHandle, expression);
  }

  public async submitAndStream(
    handle: SessionHandle,
    options: Parameters<NonNullable<BrowserPort["submitAndStream"]>>[1],
  ) {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    if (!adapter.submitAndStream) {
      const { ConvoError } = await import("../../core/errors/convo-error.js");
      throw new ConvoError("extension-unsupported", `Transport ${adapter.id} does not support push streaming.`, "Fallback to polling.");
    }
    return adapter.submitAndStream(rawHandle, options);
  }

  public async fillText(handle: SessionHandle, selector: string, text: string): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.fillText(rawHandle, selector, text);
  }

  public async click(handle: SessionHandle, selector: string): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.click(rawHandle, selector);
  }

  public async pressKey(handle: SessionHandle, selector: string, key: string): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.pressKey(rawHandle, selector, key);
  }

  public async trustedKey(handle: SessionHandle, key: string): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    await adapter.trustedKey?.(rawHandle, key);
  }

  public async setInputFiles(handle: SessionHandle, selector: string, filePaths: string[]): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    return adapter.setInputFiles(rawHandle, selector, filePaths);
  }

  public async downloadFile(handle: SessionHandle, url: string): Promise<Buffer> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    if (!adapter.downloadFile) throw new Error(`Transport ${adapter.id} does not support downloadFile`);
    return adapter.downloadFile(rawHandle, url);
  }

  public async createTab(url: string, options?: { readonly clientId?: string }): Promise<TabDescriptor> {
    const platform = platformFromUrl(url);
    const adapter = (platform ? this.platformAdapters.get(platform) : undefined) ?? this.primary;
    if (!adapter.createTab) throw new Error(`Transport ${adapter.id} does not support createTab`);
    const created = await adapter.createTab(url, options);
    return { ...created, targetId: encodeId(adapter.id, created.targetId) };
  }

  public async closeTab(targetId: string): Promise<void> {
    const { adapterId, rawTargetId } = decodeId(targetId, this.id);
    const adapter = this.adapters.get(adapterId) ?? this.primary;
    await adapter.closeTab?.(rawTargetId);
  }

  public async navigate(handle: SessionHandle, url: string): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    await adapter.navigate?.(rawHandle, url);
  }

  public async goBack(handle: SessionHandle): Promise<void> {
    const { adapter, rawHandle } = this.adapterForHandle(handle);
    await adapter.goBack?.(rawHandle);
  }

  public async disconnect(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      await adapter.disconnect?.().catch(() => {});
    }
  }
}
