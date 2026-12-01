import { createPalette, stripAnsi } from "./theme.js";

function widthOf(text: string): number {
  return Bun.stringWidth(stripAnsi(text));
}

function padRight(text: string, targetWidth: number): string {
  const pad = Math.max(0, targetWidth - widthOf(text));
  return `${text}${" ".repeat(pad)}`;
}

export function renderBadge(label: string, tone: "ok" | "warn" | "err" | "muted" | "accent", rich = true): string {
  const p = createPalette(rich);
  if (tone === "ok") return p.green(`● ${label}`);
  if (tone === "warn") return p.amber(`! ${label}`);
  if (tone === "err") return p.red(`✕ ${label}`);
  if (tone === "accent") return p.cyan(label);
  return p.slate(`○ ${label}`);
}

export function renderCard(
  title: string,
  lines: readonly string[],
  options: { readonly rich?: boolean; readonly minWidth?: number } = {},
): string {
  const p = createPalette(options.rich);
  const expanded = lines.flatMap((l) => l.split("\n"));
  const titleLabel = title ? ` ${title} ` : "";
  const innerWidth = Math.max(
    options.minWidth ?? 44,
    widthOf(titleLabel) + 2,
    ...expanded.map((line) => widthOf(line)),
  );
  const topFill = Math.max(1, innerWidth + 2 - widthOf(titleLabel) - 1);
  const top = `${p.slate("╭─")}${p.bold(p.cyan(titleLabel))}${p.slate(`${"─".repeat(topFill)}╮`)}`;
  const body = expanded.map((line) => `${p.slate("│")} ${padRight(line, innerWidth)} ${p.slate("│")}`);
  const bottom = p.slate(`╰${"─".repeat(innerWidth + 2)}╯`);
  return [top, ...body, bottom].join("\n");
}

export function renderTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  options: { readonly rich?: boolean } = {},
): string {
  const p = createPalette(options.rich);
  const cols = headers.map((h, i) => Math.max(widthOf(h), ...rows.map((r) => widthOf(r[i] ?? ""))));
  const fmtRow = (cells: readonly string[], style?: (s: string) => string) =>
    cells
      .map((cell, i) => {
        const padded = padRight(cell, cols[i]!);
        return style ? style(padded) : padded;
      })
      .join("  ");
  const sep = p.slate(cols.map((w) => "─".repeat(w)).join("──"));
  return [fmtRow(headers, p.bold), sep, ...rows.map((r) => fmtRow(r))].join("\n");
}

export function renderErrorCard(message: string, remediation: string, rich = true): string {
  const p = createPalette(rich);
  return renderCard(
    "ConvoLink",
    [`${p.red("✕")} ${p.bold(message)}`, `${p.cyan("→ Fix:")} ${remediation}`],
    { rich },
  );
}

export function renderMarkdownAnsi(markdown: string, rich = true): string {
  if (!rich) return markdown;
  const p = createPalette(true);
  let inCode = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (line.trimStart().startsWith("```")) {
        inCode = !inCode;
        return p.slate(line);
      }
      if (inCode) return p.cyan(line);
      if (/^#{1,3}\s+/.test(line)) return p.bold(p.cyan(line));
      return line
        .replace(/\*\*([^*]+)\*\*/g, (_, inner: string) => p.bold(inner))
        .replace(/`([^`]+)`/g, (_, inner: string) => p.cyan(inner));
    })
    .join("\n");
}
