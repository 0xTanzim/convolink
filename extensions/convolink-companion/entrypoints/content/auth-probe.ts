import type { PlatformSelectors } from "../platforms.js";
import { deepQuerySelector } from "./shadow-dom.js";

export type AuthStatus = "authenticated" | "logged_out" | "challenge" | "unknown";

export function probeAuthStatus(selectors: PlatformSelectors): AuthStatus {
  const url = location.href.toLowerCase();
  const bodyText = (document.body?.innerText || "").toLowerCase();

  if (
    url.includes("challenges.cloudflare") ||
    Boolean(document.querySelector("iframe[src*='challenges.cloudflare.com'], #turnstile-wrapper, .cf-turnstile")) ||
    /verify\s+(?:you(?:'re| are)|that you(?:'re| are))\s+human/i.test(bodyText) ||
    bodyText.includes("human verification")
  ) {
    return "challenge";
  }

  if (
    url.includes("/auth/login") ||
    url.includes("/login") ||
    url.includes("accounts.google.com") ||
    Boolean(document.querySelector("input[type='password'], button[data-testid='login-button']"))
  ) {
    return "logged_out";
  }

  const composer = deepQuerySelector(document, selectors.composer);
  if (composer) return "authenticated";

  if (bodyText.includes("sign in") || bodyText.includes("log in")) return "logged_out";
  return "unknown";
}
