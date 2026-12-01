import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// https://astro.build/config
export default defineConfig({
  site: "https://0xtanzim.github.io",
  base: "/convolink",
  compressHTML: false,
  integrations: [
    starlight({
      title: "ConvoLink",
      description: "Autonomous AI conversation runtime linking web models (ChatGPT, Claude, DeepSeek, Gemini) to local development workflows.",
      logo: {
        src: "./src/assets/logo.svg",
        alt: "ConvoLink Logo",
      },
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/0xTanzim/convolink" }
      ],
      customCss: [
        "./src/styles/elysia-theme.css",
      ],
      components: {
        Head: "./src/components/Head.astro",
      },
      sidebar: [
        {
          label: "Start Here",
          items: [
            { label: "Overview", slug: "index" },
            { label: "60-Second Quickstart", slug: "getting-started/quickstart" },
            { label: "Zero Ghost Browser Setup", slug: "getting-started/browser-connection" },
            { label: "Linux Environment Setup", slug: "getting-started/linux-setup" },
          ],
        },
        {
          label: "Companion Extension",
          items: [
            { label: "Chrome & Firefox MV3", slug: "extension/overview" },
            { label: "Cryptographic Pairing", slug: "extension/pairing" },
          ],
        },
        {
          label: "Core CLI Commands",
          items: [
            { label: "Command Reference", slug: "commands/overview" },
            { label: "Multi-Model Arbitration", slug: "commands/compare-arbitrate" },
            { label: "Bookmark & Brief Search", slug: "commands/search" },
            { label: "Advisory Snippets & Context", slug: "commands/artifact-extraction" },
          ],
        },
        {
          label: "For AI Agents",
          items: [
            { label: "Bootstrap a Fresh Project", slug: "agents/bootstrap" },
            { label: "The Setup Contract", slug: "agents/setup-contract" },
            { label: "Install the Agent Skill", slug: "agents/skills" },
          ],
        },
        {
          label: "Agent & IDE Integrations",
          items: [
            { label: "AI Coding Harnesses Matrix", slug: "integrations/ai-harnesses" },
            { label: "Model Context Protocol (MCP)", slug: "integrations/mcp" },
            { label: "Cursor & Claude Desktop", slug: "integrations/cursor-claude" },
          ],
        },
        {
          label: "Architecture & Security",
          items: [
            { label: "Three Architectural Pillars", slug: "architecture/three-pillars" },
            { label: "Upstream Capability Borrowing", slug: "architecture/capability-borrowing" },
            { label: "Architecture Decision Records (ADRs)", slug: "architecture/adr" },
            { label: "Operational Safety & Mutex", slug: "architecture/safety-mutex" },
            { label: "Stream Settling Detection", slug: "architecture/stream-settling" },
          ],
        },
      ],
    }),
  ],
});
