import type { CodeBlock } from "../ports/platform.port.js";

export type SnippetKind = "patch" | "snippet" | "mermaid" | "command" | "config";

export interface AdvisorySnippet {
  readonly index: number;
  readonly targetFile?: string;
  readonly targetExists?: boolean;
  readonly language: string;
  readonly kind: SnippetKind;
  readonly code: string;
  readonly lineCount: number;
}

export interface ParsedResponseExtras {
  readonly snippets: readonly AdvisorySnippet[];
  readonly mermaidBlocks: readonly string[];
}

const CODE_BLOCK_REGEX = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
const DIRECTIVE_PATTERNS = [
  /^(?:\/\/|#|\/\*)\s*(?:filepath|file):\s*([^\s*]+)(?:\s*\*\/)?\s*\r?\n?/i,
  /^<!--\s*(?:filepath|file):\s*([^\s>]+)\s*-->\s*\r?\n?/i,
];
const DIFF_TARGET_REGEX = /^\+\+\+\s+(?:b\/)?([^\s\n]+)/m;
const SHELL_LANGS = new Set(["bash", "sh", "zsh", "shell", "fish", "powershell"]);
const CONFIG_LANGS = new Set(["json", "yaml", "yml", "toml", "ini", "env"]);

/**
 * Pure read-only parser for extracting structured advisory code snippets,
 * diff patches, target-file hints, and Mermaid diagrams from AI responses.
 * Never performs filesystem writes.
 */
export class ResponseParserService {
  public parse(
    markdown: string,
    codeBlocks?: readonly CodeBlock[],
    options?: { readonly pathExists?: (relativePath: string) => boolean },
  ): ParsedResponseExtras {
    const rawBlocks: CodeBlock[] =
      codeBlocks && codeBlocks.length > 0
        ? [...codeBlocks]
        : Array.from(markdown.matchAll(CODE_BLOCK_REGEX)).map((m) => ({
            language: m[1] || "text",
            code: m[2] || "",
          }));

    const snippets: AdvisorySnippet[] = [];
    const mermaidBlocks: string[] = [];

    for (let i = 0; i < rawBlocks.length; i++) {
      const block = rawBlocks[i]!;
      const lang = (typeof block.language === "string" && block.language.trim() ? block.language : "text").toLowerCase();
      const rawCode = typeof block.code === "string" ? block.code : "";
      const parsed = this.parseBlock(i + 1, lang, rawCode, options?.pathExists);
      if (!parsed.code.trim()) continue;
      snippets.push(parsed);
      if (parsed.kind === "mermaid") mermaidBlocks.push(parsed.code);
    }

    return { snippets, mermaidBlocks };
  }

  private parseBlock(
    index: number,
    language: string,
    rawContent: string,
    pathExists?: (relativePath: string) => boolean,
  ): AdvisorySnippet {
    let code = rawContent;
    let targetFile: string | undefined;

    for (const pattern of DIRECTIVE_PATTERNS) {
      const match = code.match(pattern);
      if (match?.[1]) {
        targetFile = this.sanitizePath(match[1].trim());
        code = code.slice(match[0].length);
        break;
      }
    }

    if (!targetFile && (language === "diff" || language === "patch")) {
      const diffMatch = code.match(DIFF_TARGET_REGEX);
      if (diffMatch?.[1] && diffMatch[1] !== "/dev/null") {
        targetFile = this.sanitizePath(diffMatch[1].trim());
      }
    }

    const cleanCode = code.trimEnd();
    const kind = this.classifyKind(language, cleanCode);
    const targetExists = targetFile && pathExists ? pathExists(targetFile) : undefined;
    return {
      index,
      ...(targetFile ? { targetFile } : {}),
      ...(targetExists !== undefined ? { targetExists } : {}),
      language,
      kind,
      code: cleanCode,
      lineCount: cleanCode ? cleanCode.split("\n").length : 0,
    };
  }

  private classifyKind(language: string, code: string): SnippetKind {
    if (language === "mermaid") return "mermaid";
    if (language === "diff" || language === "patch" || (/^---\s/m.test(code) && /^\+\+\+\s/m.test(code))) {
      return "patch";
    }
    if (SHELL_LANGS.has(language)) return "command";
    if (CONFIG_LANGS.has(language)) return "config";
    return "snippet";
  }

  public sanitizePath(raw: string): string {
    const cleaned = raw.replace(/^[\/\\]+/, "").replace(/\\/g, "/");
    const segments = cleaned.split("/").filter((s) => s.length > 0 && s !== ".." && s !== ".");
    return segments.join("/") || "unnamed";
  }
}
