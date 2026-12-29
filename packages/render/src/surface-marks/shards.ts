/** (#3024, #3025) What the sounds need to know of marks and broken glass. Without anything of the renderer. */
import type { DamageRow } from "./from-server";

/** Only `?marks=1` in the address asks for it, until it is switched on for everybody. */
export const marksWanted = (
  search: string | undefined = globalThis.location?.search,
) => new URLSearchParams(search ?? "").get("marks") === "1";

/** Seconds that the pieces of a pane lie on the floor, and in which the last of them are swept away. */
export const LIE_S = 45,
  SWEEP_S = 12;
/** They come down in this time, and lie no further from the hit than a step or two. */
const FALL_S = 0.6,
  REACH_M = 1.3;

/** Whether somebody at this place of the deck steps on glass. The rows are those of the deck the player is on. */
export const onShards = (
  rows: readonly DamageRow[],
  x: number,
  y: number,
  ms = Date.now(),
) =>
  rows.some(
    ({ deckId, panes }) =>
      !!deckId &&
      panes.some((pane) => {
        const age = (ms - pane.atMs) / 1000;
        return (
          pane.hits > 2 &&
          age > FALL_S &&
          age < LIE_S + SWEEP_S / 2 &&
          Math.hypot(pane.x - x, pane.y - y) < REACH_M
        );
      }),
  );
