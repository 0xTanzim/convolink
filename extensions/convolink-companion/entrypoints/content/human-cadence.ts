export type CadenceMode = "human" | "fast";

export interface CadenceProfile {
  readonly mode: CadenceMode;
  readonly preFocusMs: number;
  readonly perToggleMs: number;
  readonly preSendMs: number;
  readonly postClickVerifyMs: number;
  readonly hydrationQuietMs: number;
}

/**
 * Samples an integer delay using a symmetric triangular distribution
 * (`(u1 + u2) / 2`), clustering naturally around human reaction medians
 * rather than flat uniform or constant bot intervals.
 */
export function sampleTriangularJitterMs(minMs: number, maxMs: number, rng: () => number = Math.random): number {
  if (maxMs <= minMs) return Math.round(minMs);
  const u = (rng() + rng()) / 2;
  return Math.round(minMs + u * (maxMs - minMs));
}

export function computeCadenceProfile(
  mode: CadenceMode = "human",
  promptLength = 0,
  rng: () => number = Math.random,
): CadenceProfile {
  if (mode === "fast") {
    return {
      mode,
      preFocusMs: sampleTriangularJitterMs(15, 45, rng),
      perToggleMs: sampleTriangularJitterMs(20, 50, rng),
      preSendMs: sampleTriangularJitterMs(25, 65, rng),
      postClickVerifyMs: sampleTriangularJitterMs(80, 140, rng),
      hydrationQuietMs: 120,
    };
  }

  const lengthBonus = Math.min(400, Math.round(promptLength / 15));
  return {
    mode,
    preFocusMs: sampleTriangularJitterMs(600, 1400, rng),
    perToggleMs: sampleTriangularJitterMs(350, 750, rng),
    preSendMs: sampleTriangularJitterMs(700, 1800, rng) + lengthBonus,
    postClickVerifyMs: sampleTriangularJitterMs(900, 1400, rng),
    hydrationQuietMs: sampleTriangularJitterMs(380, 720, rng),
  };
}

function pointerCoordsFor(el: HTMLElement, rng: () => number = Math.random): { clientX: number; clientY: number } {
  const rect = el.getBoundingClientRect();
  const dx = rect.width * (0.3 + rng() * 0.4);
  const dy = rect.height * (0.3 + rng() * 0.4);
  return {
    clientX: Math.round(rect.left + dx),
    clientY: Math.round(rect.top + dy),
  };
}

export async function simulateHumanPointerFocus(el: HTMLElement, rng: () => number = Math.random): Promise<void> {
  el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
  await new Promise((r) => setTimeout(r, sampleTriangularJitterMs(90, 210, rng)));
  const coords = pointerCoordsFor(el, rng);
  const init = { bubbles: true, cancelable: true, composed: true, ...coords };
  el.dispatchEvent(new PointerEvent("pointerover", init));
  el.dispatchEvent(new MouseEvent("mouseover", init));
  el.dispatchEvent(new MouseEvent("mousemove", init));
  await new Promise((r) => setTimeout(r, sampleTriangularJitterMs(35, 95, rng)));
  el.dispatchEvent(new PointerEvent("pointerdown", init));
  el.dispatchEvent(new MouseEvent("mousedown", init));
  el.focus();
  await new Promise((r) => setTimeout(r, sampleTriangularJitterMs(30, 80, rng)));
  el.dispatchEvent(new PointerEvent("pointerup", init));
  el.dispatchEvent(new MouseEvent("mouseup", init));
  el.dispatchEvent(new MouseEvent("click", init));
}

export async function simulateHumanPointerClick(el: HTMLElement, rng: () => number = Math.random): Promise<void> {
  const coords = pointerCoordsFor(el, rng);
  const init = { bubbles: true, cancelable: true, composed: true, ...coords };
  el.dispatchEvent(new PointerEvent("pointerover", init));
  el.dispatchEvent(new MouseEvent("mouseover", init));
  el.dispatchEvent(new MouseEvent("mousemove", init));
  await new Promise((r) => setTimeout(r, sampleTriangularJitterMs(70, 180, rng)));
  el.dispatchEvent(new PointerEvent("pointerdown", init));
  el.dispatchEvent(new MouseEvent("mousedown", init));
  await new Promise((r) => setTimeout(r, sampleTriangularJitterMs(30, 75, rng)));
  el.dispatchEvent(new PointerEvent("pointerup", init));
  el.dispatchEvent(new MouseEvent("mouseup", init));
  el.click();
}
