/**
 * OpenCode Plugin for ConvoLink v2.
 * Automatically injects `.convo/CONTEXT.md` and active browser mentor thread
 * metadata on session start and after every context compaction (`session.compacted`).
 */
export const ConvoLinkPlugin = async ({ $ }: { $: any }) => {
  const readContext = async (): Promise<string> => {
    try {
      const out = await $`convo context --compact --if-active`.text();
      return String(out || "").trim();
    } catch {
      return "";
    }
  };

  return {
    "session.created": async ({ injectSystemContext }: { injectSystemContext?: (t: string) => void }) => {
      const ctx = await readContext();
      if (ctx && injectSystemContext) injectSystemContext(ctx);
    },
    "session.compacted": async ({ injectSystemContext }: { injectSystemContext?: (t: string) => void }) => {
      const ctx = await readContext();
      if (ctx && injectSystemContext) injectSystemContext(ctx);
    },
  };
};
