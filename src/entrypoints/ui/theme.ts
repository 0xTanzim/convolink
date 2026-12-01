export interface Palette {
  readonly rich: boolean;
  readonly bold: (s: string) => string;
  readonly dim: (s: string) => string;
  readonly cyan: (s: string) => string;
  readonly green: (s: string) => string;
  readonly amber: (s: string) => string;
  readonly red: (s: string) => string;
  readonly slate: (s: string) => string;
}

const ANSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

export function isRichTty(
  args: readonly string[] = process.argv.slice(2),
  isTTY = Boolean(process.stdout.isTTY),
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!isTTY) return false;
  if (args.includes("--json") || args.includes("-j")) return false;
  if (args.includes("--format=agent")) return false;
  const fmtIdx = args.indexOf("--format");
  if (fmtIdx !== -1 && args[fmtIdx + 1] === "agent") return false;
  if (env.NO_COLOR || env.TERM === "dumb") return false;
  return true;
}

export function createPalette(rich = isRichTty()): Palette {
  const wrap = (code: string) => (s: string) => (rich ? `\u001b[${code}m${s}\u001b[0m` : s);
  return {
    rich,
    bold: wrap("1"),
    dim: wrap("2"),
    cyan: wrap("36"),
    green: wrap("32"),
    amber: wrap("33"),
    red: wrap("31"),
    slate: wrap("90"),
  };
}
