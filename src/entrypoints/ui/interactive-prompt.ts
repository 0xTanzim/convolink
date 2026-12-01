import { CLEAR_LINE, CURSOR_HIDE, CURSOR_SHOW, parseKeypress } from "./terminal-keys.js";
import { createPalette } from "./theme.js";
import type { KeySource, RenderTarget } from "./terminal-select.js";
import type { ElicitationOption } from "../../core/ports/elicitation.port.js";

export interface PromptOptions {
  readonly input?: KeySource;
  readonly output?: RenderTarget;
  readonly multiSelect?: boolean;
  readonly minItems?: number;
  readonly allowOther?: boolean;
}

export async function promptInteractiveOptions(
  title: string,
  options: readonly ElicitationOption[],
  cfg: PromptOptions = {},
): Promise<string[] | null> {
  const input = cfg.input ?? (process.stdin as unknown as KeySource);
  const output = cfg.output ?? (process.stdout as unknown as RenderTarget);
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function" || options.length === 0) {
    return null;
  }

  const p = createPalette(true);
  const multi = Boolean(cfg.multiSelect);
  const minItems = cfg.minItems ?? (multi ? 1 : 1);
  let cursor = 0;
  const checked = new Set<number>();
  let rendered = 0;

  input.setRawMode(true);
  input.resume?.();
  output.write(CURSOR_HIDE);

  const draw = () => {
    if (rendered > 0) output.write(`\u001b[${rendered}A`);
    const hint = multi ? "↑/↓ move · Space toggle · a all · Enter submit · Esc cancel" : "↑/↓ move · Enter select · Esc cancel";
    const lines = [
      p.bold(p.cyan(`? ${title}`)),
      ...options.map((opt, i) => {
        const active = i === cursor;
        const mark = multi ? (checked.has(i) ? p.green("◉") : p.slate("○")) : active ? p.cyan("❯") : " ";
        const text = active ? p.bold(opt.label) : opt.label;
        return `  ${mark} ${text}`;
      }),
      p.slate(`  ${hint}`),
    ];
    for (const line of lines) output.write(`${CLEAR_LINE}${line}\n`);
    rendered = lines.length;
  };

  return await new Promise<string[] | null>((resolve) => {
    const finish = (value: string[] | null) => {
      if (input.off) input.off("data", onData);
      else input.removeListener?.("data", onData);
      try { input.setRawMode?.(false); } catch {}
      input.pause?.();
      output.write(CURSOR_SHOW);
      resolve(value);
    };

    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (multi && text === " ") {
        if (checked.has(cursor)) checked.delete(cursor);
        else checked.add(cursor);
        draw();
        return;
      }
      if (multi && (text === "a" || text === "A")) {
        if (checked.size === options.length) checked.clear();
        else options.forEach((_, i) => checked.add(i));
        draw();
        return;
      }
      if (text === "\u0003") { finish(null); return; }
      const key = parseKeypress(text);
      if (key.kind === "move") { cursor = (cursor + key.delta + options.length) % options.length; draw(); }
      else if (key.kind === "enter") {
        if (!multi) { finish([options[cursor]!.value]); return; }
        if (checked.size < minItems) return;
        finish([...checked].sort((a, b) => a - b).map((i) => options[i]!.value));
      } else if (key.kind === "escape") {
        finish(null);
      }
    };

    draw();
    input.on("data", onData);
  });
}
