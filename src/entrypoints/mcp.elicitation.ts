/**
 * MCP server→client elicitation (`elicitation/create`, MCP 2025-11-25 / 2026).
 * Supports Form Mode (enum / oneOf / multi-select array) and URL Mode (external auth/challenge).
 */

export interface ElicitationOneOfOption {
  readonly const: string;
  readonly title: string;
}

export interface ElicitationSchemaProperty {
  readonly type: "string" | "boolean" | "integer" | "number" | "array";
  readonly title?: string;
  readonly description?: string;
  readonly enum?: readonly string[];
  readonly oneOf?: readonly ElicitationOneOfOption[];
  readonly items?: { readonly type: "string"; readonly enum?: readonly string[]; readonly oneOf?: readonly ElicitationOneOfOption[] };
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly default?: unknown;
}

export interface ElicitationRequestedSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, ElicitationSchemaProperty>>;
  readonly required?: readonly string[];
}

export interface ElicitationFormRequest {
  readonly mode?: "form";
  readonly message: string;
  readonly requestedSchema: ElicitationRequestedSchema;
}

export interface ElicitationUrlRequest {
  readonly mode: "url";
  readonly message: string;
  readonly url: string;
  readonly elicitationId?: string;
}

export type ElicitationRequest = ElicitationFormRequest | ElicitationUrlRequest;

export interface ElicitationCapabilities {
  readonly form: boolean;
  readonly url: boolean;
}

export interface ElicitationResponse {
  readonly action: "accept" | "decline" | "cancel";
  readonly content?: Record<string, unknown>;
}

export interface ElicitationPort {
  readonly supported: boolean;
  readonly supportsUrl?: boolean;
  request(request: ElicitationRequest): Promise<ElicitationResponse>;
}

export interface ElicitationBridgeOptions {
  readonly write: (message: unknown) => void;
  readonly timeoutMs?: number;
  readonly idPrefix?: string;
}

export interface ElicitationBridge {
  readonly port: ElicitationPort;
  readonly setSupported: (supported: boolean) => void;
  readonly setCapabilities: (caps: ElicitationCapabilities) => void;
  readonly handleResponse: (message: { id?: unknown; result?: unknown; error?: unknown }) => boolean;
  readonly pendingCount: () => number;
}

export const ELICITATION_TIMEOUT_MS = 300_000;

export function parseElicitationCapabilities(raw: unknown): ElicitationCapabilities {
  if (!raw || typeof raw !== "object") return { form: false, url: false };
  const obj = raw as Record<string, unknown>;
  const hasExplicit = "form" in obj || "url" in obj;
  if (!hasExplicit) return { form: true, url: false };
  return { form: Boolean(obj.form), url: Boolean(obj.url) };
}

function parseResponse(result: unknown, error: unknown): ElicitationResponse {
  if (error || !result || typeof result !== "object") return { action: "cancel" };
  const action = (result as { action?: unknown }).action;
  if (action === "decline") return { action: "decline" };
  if (action !== "accept") return { action: "cancel" };
  const content = (result as { content?: unknown }).content;
  return {
    action: "accept",
    ...(content && typeof content === "object" && !Array.isArray(content) ? { content: content as Record<string, unknown> } : {}),
  };
}

export function createElicitationBridge(options: ElicitationBridgeOptions): ElicitationBridge {
  const timeoutMs = options.timeoutMs ?? ELICITATION_TIMEOUT_MS;
  const idPrefix = options.idPrefix ?? "elicit";
  const pending = new Map<string, { resolve: (response: ElicitationResponse) => void; timer: ReturnType<typeof setTimeout> }>();
  let sequence = 0;
  let caps: ElicitationCapabilities = { form: false, url: false };

  const settle = (id: string, response: ElicitationResponse): void => {
    const entry = pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(response);
  };

  return {
    port: {
      get supported() {
        return caps.form || caps.url;
      },
      get supportsUrl() {
        return caps.url;
      },
      request: (request: ElicitationRequest) => {
        if (request.mode === "url" && !caps.url) return Promise.resolve({ action: "decline" });
        if (request.mode !== "url" && !caps.form) return Promise.resolve({ action: "decline" });
        sequence += 1;
        const id = `${idPrefix}-${sequence}`;
        return new Promise<ElicitationResponse>((resolve) => {
          const timer = setTimeout(() => settle(id, { action: "cancel" }), timeoutMs);
          pending.set(id, { resolve, timer });
          const params =
            request.mode === "url"
              ? { mode: "url", message: request.message, url: request.url, elicitationId: request.elicitationId ?? id }
              : { mode: "form", message: request.message, requestedSchema: request.requestedSchema };
          options.write({ jsonrpc: "2.0", id, method: "elicitation/create", params });
        });
      },
    },
    setSupported: (value: boolean) => {
      caps = { form: value, url: false };
    },
    setCapabilities: (next: ElicitationCapabilities) => {
      caps = next;
    },
    handleResponse: (message) => {
      if (typeof message.id !== "string" || !pending.has(message.id)) return false;
      settle(message.id, parseResponse(message.result, message.error));
      return true;
    },
    pendingCount: () => pending.size,
  };
}
