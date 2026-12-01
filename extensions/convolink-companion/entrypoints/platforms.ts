export type PlatformKey = "chatgpt" | "claude" | "deepseek" | "gemini";

export interface PlatformSelectors {
  readonly turns: string;
  readonly user: string;
  readonly assistant: string;
  readonly stop: string;
  readonly thinking: string;
  readonly composer: string;
  readonly send: string;
  /**
   * Attribute that marks a message role, when the platform no longer exposes
   * role containers directly. Its element's parent is the message node.
   */
  readonly turnRoleAttr?: string;
}

/**
 * Selectors are data, not code: the operation functions receive them as
 * arguments because `chrome.scripting.executeScript` cannot capture module
 * scope when it serializes a function into the page.
 */
export const PLATFORM_SELECTORS: Record<PlatformKey, PlatformSelectors> = {
  chatgpt: {
    // 2026 build: no article/turn containers. Role markers & markdown attribute are stable hooks.
    turns: "[data-conversation-role], [data-markdown-text-style='assistant-message'], [data-chatgpt-selection-message-id]",
    user: "[data-conversation-role='user'], [class*='group/user-message']",
    assistant: "[data-conversation-role='assistant'], [data-markdown-text-style='assistant-message']",
    stop: "button[data-testid='stop-button'], button[aria-label='Stop generating'], button[aria-label='Stop streaming'], button[aria-label='Stop response'], button[aria-label='Stop']:not([aria-label*='dictation' i])",
    thinking: "[data-testid*='thought'], [data-testid*='thinking'], [class*='thinking']",
    // A generic `div[contenteditable]` matches sidebar fields first, and
    // querySelector returns document order, not selector order.
    composer: "#prompt-textarea, div.ProseMirror:not(.content-xaiQhS), [role='textbox']:not(.content-xaiQhS), [data-placeholder*='Ask']",
    send: "button[aria-label='Send'], button[data-testid='fruitjuice-send-button'], button[data-testid='send-button'], button[aria-label='Send prompt']",
    turnRoleAttr: "data-conversation-role",
  },
  claude: {
    // 2026 build: one container per role, plus the streaming flag on the
    // assistant container. `chat-message` no longer exists.
    turns: "div[data-test-render-count], [data-testid='user-message'], [data-testid='assistant-message'], div[data-is-streaming]",
    user: "[data-testid='user-message'], .font-user-message",
    assistant: "[data-testid='assistant-message'], .font-claude-message, div[data-is-streaming]",
    stop: "button[aria-label*='Stop'], button[aria-label*='stop']",
    thinking: "[data-testid='thinking'], .thinking-block",
    composer: "div[contenteditable='true'].ProseMirror, div[contenteditable='true']",
    send: "button[aria-label='Send Message'], button[aria-label*='Send'], button[type='submit']",
  },
  deepseek: {
    turns: ".ds-message",
    user: "[class*='user'], .fbb737a4",
    assistant: ".ds-markdown, [class*='assistant']",
    stop: ".ds-button--stop, svg.ds-icon-spinning, div[role='button']:has(svg rect), button[aria-label*='stop' i]",
    thinking: ".ds-think-content, [class*='thinking']",
    composer: "textarea#chat-input, textarea, div[contenteditable='true']",
    send: "div[role='button'].ds-button--circle, div.ds-button--circle, button[aria-label*='send'], div.send-button",
  },
  gemini: {
    turns: "user-query, model-response, .conversation-container",
    user: "user-query, .user-query",
    assistant: "model-response, .model-response-text, .markdown",
    stop: "button[aria-label*='Stop'], button.stop-button, .sparkle-thinking",
    thinking: "model-thoughts, .thinking",
    composer: "rich-textarea div.ql-editor.textarea, rich-textarea [contenteditable='true'], p[data-placeholder], div[contenteditable='true'].ql-editor",
    send: "button[aria-label='Send message'], button.send-button, button[mattooltip='Send message'], button[aria-label*='Send']",
  },
};

export function platformForUrl(url: string): PlatformKey | null {
  if (url.includes("chatgpt.com") || url.includes("chat.openai.com")) return "chatgpt";
  if (url.includes("claude.ai")) return "claude";
  if (url.includes("chat.deepseek.com")) return "deepseek";
  if (url.includes("gemini.google.com")) return "gemini";
  return null;
}
