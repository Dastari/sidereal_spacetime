/**
 * How the light of a ship goes out: engines, windows and lamps cough, come back once or twice and stay
 * out. A lost ship is dark before its core goes. One whose power comes back is lit at once.
 */

/** Milliseconds after which it goes out, on, out ... and the last time out. */
const COUGHS = {
  /** The first blasts of a lost ship run through it at the same time. */
  lost: [180, 330, 760, 1010, 1240, 1660, 2000],
  /** All power is gone. */
  dark: [120, 300, 700],
} as const;
export type LightLoss = keyof typeof COUGHS;

export const litAfter = (loss: LightLoss, ms: number, still = false) =>
  !still && COUGHS[loss].filter((at) => ms >= at).length % 2 === 0;

/** Follows one ship. Says each frame whether it is lit. A ship that is met without light never flickers. */
export function dyingLight() {
  let shown: LightLoss | "lit" | undefined,
    since = 0,
    lit = true;
  return (loss: LightLoss | undefined, now: number, still = false) => {
    const next = loss ?? "lit";
    if (next !== shown) {
      // One that lies in the dark already has nothing left that could cough.
      since = shown === undefined || !lit ? -Infinity : now;
      shown = next;
    }
    return (lit = !loss || litAfter(loss, now - since, still));
  };
}
