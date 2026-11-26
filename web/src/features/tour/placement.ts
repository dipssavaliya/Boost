export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Side = "right" | "above" | "below" | "center";

const GAP = 16;
const EDGE = 16;

function clamp(value: number, low: number, high: number) {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Where the tour card goes. Beside the highlighted part when there is room (the side menu), above it
 * when it sits low on the screen (the phone bar), below it otherwise, and in the middle when nothing
 * on the screen is highlighted. The card always stays fully on screen.
 */
export function placeCard(target: Box | null, card: Size, view: Size): { top: number; left: number; side: Side } {
  const maxLeft = view.width - card.width - EDGE;
  const maxTop = view.height - card.height - EDGE;
  if (!target) {
    return { top: clamp((view.height - card.height) / 2, EDGE, maxTop), left: clamp((view.width - card.width) / 2, EDGE, maxLeft), side: "center" };
  }
  const right = target.left + target.width + GAP;
  if (right + card.width + EDGE <= view.width) {
    return { top: clamp(target.top + target.height / 2 - card.height / 2, EDGE, maxTop), left: right, side: "right" };
  }
  const left = clamp(target.left + target.width / 2 - card.width / 2, EDGE, maxLeft);
  const above = target.top - GAP - card.height;
  if (above >= EDGE) return { top: above, left, side: "above" };
  return { top: clamp(target.top + target.height + GAP, EDGE, maxTop), left, side: "below" };
}
