import type { PolicyGatePort, RiskLabel, SanitizedPayload } from "../ports/policy.port.js";

export class PolicyService implements PolicyGatePort {
  // Regex rules for sensitive secrets
  private static readonly SECRET_PATTERNS: Array<{ regex: RegExp; replace: (match: string, ...args: string[]) => string }> = [
    // Generic .env assignments (unquoted, double-quoted, single-quoted): KEY_NAME=secret_val
    {
      regex: /\b([A-Z0-9_]*(?:KEY|SECRET|PASSWORD|TOKEN|AUTH)[A-Z0-9_]*)=(?:"([^"]+)"|'([^']+)'|([^\s"'`]+))/gi,
      replace: (_m, key: string) => `${key}=[REDACTED_SECRET]`,
    },
    // OpenAI / Anthropic / general API keys (sk-..., sk-ant-...)
    {
      regex: /\bsk-(?:ant-)?[a-zA-Z0-9_-]{20,}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // Google AI / GCP API keys (AIza...)
    {
      regex: /\bAIza[0-9A-Za-z_-]{35,}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // HuggingFace tokens (hf_...)
    {
      regex: /\bhf_[a-zA-Z0-9]{20,}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // Bearer authorization headers
    {
      regex: /(Authorization:\s*Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
      replace: (_m, prefix: string) => `${prefix}[REDACTED_SECRET]`,
    },
    // PEM private keys
    {
      regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // GitHub personal access tokens (ghp_...)
    {
      regex: /\bghp_[a-zA-Z0-9]{36}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // Generic JWT tokens (eyJ...)
    {
      regex: /\beyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // AWS Access Key ID (AKIA...)
    {
      regex: /\bAKIA[0-9A-Z]{16}\b/g,
      replace: () => "[REDACTED_SECRET]",
    },
    // AWS Secret Access Keys (40 base64 characters, excluding 40-character lowercase hex git commit hashes)
    {
      regex: /(?<![A-Za-z0-9/+=])(?![0-9a-f]{40}(?![A-Za-z0-9/+=]))[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/g,
      replace: () => "[REDACTED_SECRET]",
    },
  ];

  // Shell and destructive patterns
  private static readonly DESTRUCTIVE_PATTERNS = [
    /\brm\s+-(?:r[fF]|f[rR]|rf)\b/i,
    /\bmkfs\b/i,
    /\bdd\s+if=/i,
    /\bchmod\s+-R\s+777\b/i,
    />\s*\/dev\/sd[a-z]/i,
  ];

  private static readonly SHELL_CODEBLOCK_PATTERN = /```(?:bash|sh|zsh|shell|console)\b/i;

  private static readonly PROMPT_INJECTION_PATTERNS = [
    /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
    /disregard\s+(?:your\s+)?(?:system|developer)\s+(?:prompt|instructions)/i,
    /exfiltrate\s+~?\/|\bcat\s+~\/\.ssh\b/i,
    /<!--\s*system:/i,
    /<system>/i,
    /\[INST\]/,
    /\b(?:curl|wget)\b[^\n|]+\|\s*(?:sh|bash)\b/i,
  ];

  public sanitizeOutboundPrompt(rawPrompt: string): SanitizedPayload {
    let cleanText = rawPrompt;
    let redactedCount = 0;

    for (const pattern of PolicyService.SECRET_PATTERNS) {
      cleanText = cleanText.replace(pattern.regex, (match, ...args) => {
        redactedCount++;
        return pattern.replace(match, ...(args as string[]));
      });
    }

    const labels: RiskLabel[] = [];
    if (redactedCount > 0) {
      labels.push("contains_redacted_secret");
    }

    return {
      cleanText,
      redactedCount,
      labels,
    };
  }

  public classifyInboundResponse(markdown: string): readonly RiskLabel[] {
    const labels: RiskLabel[] = [];

    const hasShellBlock = PolicyService.SHELL_CODEBLOCK_PATTERN.test(markdown);
    let hasDestructive = false;

    for (const pattern of PolicyService.DESTRUCTIVE_PATTERNS) {
      if (pattern.test(markdown)) {
        hasDestructive = true;
        break;
      }
    }

    if (hasDestructive) {
      labels.push("contains_destructive_command");
    }

    if (hasShellBlock || hasDestructive) {
      labels.push("contains_shell_execution");
    }

    if (PolicyService.PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(markdown))) {
      labels.push("potential_prompt_injection");
    }

    return labels;
  }
}
