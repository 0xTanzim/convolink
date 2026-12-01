import { describe, expect, it } from "bun:test";
import { AuthMatrixService } from "../../src/core/services/auth-matrix.service.js";
import { isRichTty, stripAnsi } from "../../src/entrypoints/ui/theme.js";
import { renderCard, renderTable, renderMarkdownAnsi } from "../../src/entrypoints/ui/primitives.js";
import { failureEnvelope } from "../../src/entrypoints/cli.output.js";
import { ConvoError } from "../../src/core/errors/convo-error.js";
import { buildPlatformChoiceElicitation } from "../../src/core/services/elicitation-contract.js";

describe("Dual-Mode CLI UI & AuthMatrix Deduplication", () => {
  it("disables rich TTY when --json, --format agent, or non-TTY", () => {
    expect(isRichTty([], true, {})).toBe(true);
    expect(isRichTty(["--json"], true, {})).toBe(false);
    expect(isRichTty(["--format", "agent"], true, {})).toBe(false);
    expect(isRichTty([], false, {})).toBe(false);
    expect(isRichTty([], true, { NO_COLOR: "1" })).toBe(false);
  });

  it("renders width-aligned Unicode cards and tables with zero ANSI in plain mode", () => {
    const card = renderCard("ConvoLink", ["● chrome [T]  Ready", "○ firefox [Dev]"], { rich: false });
    const lines = card.split("\n");
    const widths = lines.map((l) => Bun.stringWidth(stripAnsi(l)));
    expect(new Set(widths).size).toBe(1);
    expect(card.includes("\u001b")).toBe(false);

    const table = renderTable(["Browser", "Status"], [["chrome", "● Ready"], ["firefox", "○ Offline"]], { rich: false });
    expect(table.includes("\u001b")).toBe(false);
    expect(table).toContain("Browser");
    expect(table).toContain("firefox");

    const md = renderMarkdownAnsi("# Title\n**bold** `code`", false);
    expect(md.includes("\u001b")).toBe(false);
  });

  it("disambiguates cloned disk profiles sharing name and email in AuthMatrixService", () => {
    const svc = new AuthMatrixService();
    const ranked = svc.rankCandidates([], [
      { browser: "Google Chrome", profileId: "Default", name: "Tanzim", email: "a@b.com", userDataDir: "/home/u/.config/google-chrome" },
      { browser: "Google Chrome", profileId: "automation", name: "Tanzim", email: "a@b.com", userDataDir: "/home/u/.config/convolink/profiles/automation" },
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked[0]!.profileLabel).not.toBe(ranked[1]!.profileLabel);
    expect(ranked.some((r) => r.profileLabel.includes("automation"))).toBe(true);
  });

  it("includes structured elicitation inside failureEnvelope for agent JSON consumers", () => {
    const spec = buildPlatformChoiceElicitation({ multiSelect: false });
    const err = new ConvoError("selection-unavailable", "Pick platform.", "Pass -p.", { elicitation: spec });
    const env = failureEnvelope("discuss", err);
    expect(env.ok).toBe(false);
    expect(env.error?.elicitation?.id).toBe("choose-platform");
  });
});
