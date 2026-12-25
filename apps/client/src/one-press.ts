/**
 * One press of a key does one thing (#1220). While the server has not answered, the tooltip stays on
 * the thing it named, says that it waits and takes no second press, so that a slow answer can
 * neither switch the same thing back nor hit the machine beside it. A switch holds a moment longer:
 * a press made just before the answer would undo it.
 */
import type { ObjectTip } from "./object-tip";

/** After the answer to a switch, no second press for this long. */
export const SWITCH_REST_MS = 500;

export function onePress(now: () => number) {
  let held: { shown: ObjectTip; toggles: boolean; until?: number } | undefined;
  return {
    /** The row of `tip` was pressed, and its answer is open. */
    begin(tip: ObjectTip, id: string) {
      held = {
        toggles: id.startsWith("switch:"),
        shown: {
          ...tip,
          rows: tip.rows.map(({ key: _, ...row }) => ({
            ...row,
            allowed: false,
            ...(row.id === id && { why: "Waiting for the answer" }),
          })),
          commands: new Map(),
        },
      };
    },
    /** The answer is here, whatever it says. Milliseconds until the next press counts. */
    answered() {
      if (!held || held.until !== undefined) return 0;
      const rest = held.toggles ? SWITCH_REST_MS : 0;
      held.until = now() + rest;
      return rest;
    },
    /** What the tooltip shows instead of what is under the pointer now. */
    shown(): ObjectTip | undefined {
      if (held?.until !== undefined && now() >= held.until) held = undefined;
      return held?.shown;
    },
    drop() {
      held = undefined;
    },
  };
}
