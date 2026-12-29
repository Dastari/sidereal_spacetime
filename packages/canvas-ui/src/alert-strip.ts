/** What may not wait, over a window that has the whole screen: health, air, fire, a missile, an attack,
 * somebody who counts down. It takes its height from the window, and none while nothing presses. */
import type { LiveHealth } from "./character-sheet";
import { roundedHealth } from "./eva-reserves";
import type { Rect } from "./layout";
import type { Message } from "./message-line";

/** What a window hides for as long as it is open, and what it does not. */
export const presses = ({ answer, rank = 1, tone }: Message) =>
  !!answer || rank >= 2 || tone === "danger" || tone === "warning";

/** So long a drop is told. From half of it on it stays. */
const DROP_MS = 8000;
/** Read it on every frame, also without a window, or an old wound counts as a new one. */
export function createHealthWatch() {
  let last: number | undefined,
    until = 0;
  return (health: LiveHealth | undefined, now: number) => {
    const at = health?.health;
    if (at !== undefined && last !== undefined && at < last)
      until = now + DROP_MS;
    if (at === undefined) until = 0;
    last = at;
    const part = health ? health.health / health.maxHealth : 1;
    const life = roundedHealth(health);
    if (!health || !life || (now >= until && part > 0.5)) return;
    const message: Message = {
      ...{ id: "health", icon: "heart" },
      tone: part <= 0.25 ? "danger" : "warning",
      title: `Health ${life.current}`,
      text: `of ${life.max}`,
    };
    return { message, leftMs: part > 0.5 ? until - now : undefined };
  };
}

/** Draws itself at the top of the place that it gets, in its middle, and says what it took. */
export type AlertCell = (at: Pick<Rect, "x" | "y" | "w">) => Rect;
const GAP = 8;
/** Side by side where there is room, and on a low screen in any case. Returns where the window may begin. */
export function drawAlertStrip(
  at: Pick<Rect, "x" | "y" | "w">,
  cells: readonly AlertCell[],
  height: number,
): number {
  if (!cells.length) return 0;
  const least = height < 480 ? 280 : 380,
    columns = Math.min(
      cells.length,
      Math.max(1, Math.floor((at.w + GAP) / (least + GAP))),
    ),
    w = (at.w - GAP * (columns - 1)) / columns,
    ends = Array.from({ length: columns }, () => at.y);
  for (const cell of cells) {
    const i = ends.indexOf(Math.min(...ends)),
      r = cell({ x: at.x + i * (w + GAP), y: ends[i]!, w });
    ends[i] = r.y + r.h + GAP;
  }
  return Math.max(...ends);
}
