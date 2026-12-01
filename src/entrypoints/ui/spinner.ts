import { createPalette } from "./theme.js";
import { CLEAR_LINE } from "./terminal-keys.js";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export interface PhaseSpinner {
  update(stage: string, platform?: string, elapsedMs?: number): void;
  clear(): void;
}

export function createPhaseSpinner(
  stream: { write(s: string): unknown; isTTY?: boolean } = process.stderr,
  enabled = Boolean(stream.isTTY),
): PhaseSpinner {
  const p = createPalette(enabled);
  let frame = 0;
  let active = false;

  return {
    update(stage: string, platform?: string, elapsedMs?: number) {
      if (!enabled) return;
      const glyph = p.cyan(FRAMES[frame % FRAMES.length]!);
      frame += 1;
      const who = platform ? `${p.bold(platform)} · ` : "";
      const secs = elapsedMs !== undefined ? p.slate(` (${(elapsedMs / 1000).toFixed(1)}s)`) : "";
      active = true;
      stream.write(`${CLEAR_LINE}${glyph} ${who}${stage}${secs}`);
    },
    clear() {
      if (!enabled || !active) return;
      active = false;
      stream.write(`${CLEAR_LINE}`);
    },
  };
}
