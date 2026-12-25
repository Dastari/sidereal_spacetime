/**
 * The left mouse button at the helm both selects and fires. In peace a short press on something selects
 * it, and a press that stays down fires as soon as the wait is over; empty space fires at once. In a fight
 * every press fires at once, so the trigger never waits. The right button always selects.
 */
export const TAP_MS = 180;
/** A shot this long ago still means a fight (ms), and so does an enemy this near (m). */
const FIGHT_MS = 8000;
export const FIGHT_RANGE_M = 3000;

export function createHelmTap(fire: () => void, select: (id: string) => void) {
  let waiting: { id: string; timer: ReturnType<typeof setTimeout> } | undefined,
    shotAt = -Infinity;
  const drop = () => {
    clearTimeout(waiting?.timer);
    waiting = undefined;
  };
  const shoot = (now: number) => {
    shotAt = now;
    fire();
  };
  return {
    /** `id`: what a click there would select. */
    down(id: string | undefined, danger: boolean, now: number) {
      drop();
      if (!id || danger || now - shotAt < FIGHT_MS) return shoot(now);
      waiting = {
        id,
        timer: setTimeout(() => {
          waiting = undefined;
          shoot(now + TAP_MS);
        }, TAP_MS),
      };
    },
    up() {
      const id = waiting?.id;
      drop();
      if (id) select(id);
    },
    cancel: drop,
  };
}
