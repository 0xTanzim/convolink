/**
 * Recursive Shadow-DOM-piercing query helpers for SPAs like Gemini that
 * encapsulate composers, send buttons, and turns inside custom element shadowRoots.
 */

export interface QueryableNode {
  querySelector?(selector: string): Element | null;
  querySelectorAll?(selector: string): ArrayLike<Element>;
  children?: ArrayLike<Element>;
  shadowRoot?: QueryableNode | null;
  matches?(selector: string): boolean;
}

export function deepQuerySelector(root: QueryableNode, selector: string): Element | null {
  try {
    const direct = root.querySelector?.(selector);
    if (direct) return direct;
  } catch {}

  const queue: QueryableNode[] = [];
  if (root.shadowRoot) queue.push(root.shadowRoot);
  if (root.children) {
    for (let i = 0; i < root.children.length; i++) {
      queue.push(root.children[i]! as unknown as QueryableNode);
    }
  }

  while (queue.length > 0) {
    const node = queue.shift()!;
    try {
      if (node.matches?.(selector)) return node as unknown as Element;
    } catch {}

    if (node.shadowRoot) {
      try {
        const hit = node.shadowRoot.querySelector?.(selector);
        if (hit) return hit;
      } catch {}
      queue.push(node.shadowRoot);
    }

    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        queue.push(node.children[i]! as unknown as QueryableNode);
      }
    }
  }
  return null;
}

export function deepQuerySelectorAll(root: QueryableNode, selector: string): Element[] {
  const results: Element[] = [];
  const seen = new Set<Element>();

  const add = (el: Element | null | undefined) => {
    if (el && !seen.has(el)) {
      seen.add(el);
      results.push(el);
    }
  };

  try {
    const direct = root.querySelectorAll?.(selector);
    if (direct) {
      for (let i = 0; i < direct.length; i++) add(direct[i]);
    }
  } catch {}

  const queue: QueryableNode[] = [];
  if (root.shadowRoot) queue.push(root.shadowRoot);
  if (root.children) {
    for (let i = 0; i < root.children.length; i++) {
      queue.push(root.children[i]! as unknown as QueryableNode);
    }
  }

  while (queue.length > 0) {
    const node = queue.shift()!;
    try {
      if (node.matches?.(selector)) add(node as unknown as Element);
    } catch {}

    if (node.shadowRoot) {
      try {
        const hits = node.shadowRoot.querySelectorAll?.(selector);
        if (hits) {
          for (let i = 0; i < hits.length; i++) add(hits[i]);
        }
      } catch {}
      queue.push(node.shadowRoot);
    }

    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        queue.push(node.children[i]! as unknown as QueryableNode);
      }
    }
  }
  return results;
}

export function pickVisible(elements: readonly Element[]): HTMLElement | null {
  for (const el of elements) {
    const html = el as HTMLElement;
    const rect = html.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) return html;
  }
  return (elements[0] as HTMLElement | undefined) ?? null;
}
