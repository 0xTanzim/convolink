import type { CitationLink } from "../../core/ports/platform.port.js";

const REDIRECT_PARAM_KEYS = ["url", "q", "u", "target", "dest"] as const;

/**
 * Unwraps Google/Vertex grounding redirect URLs into their underlying primary source URL.
 */
export function unwrapCitationUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const isGoogleRedirect =
      parsed.hostname.includes("google.com") ||
      parsed.hostname.includes("vertexaisearch.cloud.google.com");
    if (isGoogleRedirect) {
      for (const key of REDIRECT_PARAM_KEYS) {
        const inner = parsed.searchParams.get(key);
        if (inner && /^https?:\/\//i.test(inner)) {
          parsed.href = inner;
          break;
        }
      }
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.startsWith("utm_") || key.endsWith("_page") || key === "fbclid" || key === "gclid") {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function normalizeCitations(
  raw: ReadonlyArray<{ url?: string; title?: string }>,
): CitationLink[] {
  const seen = new Set<string>();
  const out: CitationLink[] = [];
  for (const item of raw) {
    if (!item.url || !/^https?:\/\//i.test(item.url)) continue;
    const unwrapped = unwrapCitationUrl(item.url);
    if (seen.has(unwrapped)) continue;
    seen.add(unwrapped);
    out.push({
      index: out.length + 1,
      ...(item.title?.trim() ? { title: item.title.trim() } : {}),
      url: unwrapped,
      domain: extractDomain(unwrapped),
      ...(unwrapped !== item.url ? { verifiedOrigin: unwrapped } : {}),
    });
  }
  return out;
}
