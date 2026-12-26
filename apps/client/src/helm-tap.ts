import type { DbConnection } from "@sidereal/net";

/**
 * The left mouse button at the helm both selects and fires. In peace a short press on something selects
 * it, and a press that stays down fires as soon as the wait is over; empty space fires at once. In a fight
 * every press fires at once, so the trigger never waits. The right button always selects.
 */
export const TAP_MS = 180;
/** A shot this long ago still means a fight (ms), and so does an enemy this near (m). */
const FIGHT_MS = 8000;
const FIGHT_RANGE_M = 3000;

type Tables = DbConnection["db"];
type Db = {
  ownScannerContacts: Pick<Tables["ownScannerContacts"], "iter">;
  ownPirateNotices: Pick<Tables["ownPirateNotices"], "iter">;
  visibleShipMotion: {
    shipId: Pick<Tables["visibleShipMotion"]["shipId"], "find">;
  };
};
/** An enemy is so near that this is a fight. A beaten pirate is a wreck to look at. */
export function enemyNear(
  db: Db,
  from: { systemId: string; x: number; y: number },
) {
  const beaten = new Set(
    [...db.ownPirateNotices.iter()]
      .filter(({ stage }) => stage === "beaten")
      .map(({ shipId }) => shipId),
  );
  for (const row of db.ownScannerContacts.iter()) {
    if ((!row.hostile && !row.atWar) || beaten.has(row.shipId)) continue;
    const at = db.visibleShipMotion.shipId.find(row.shipId);
    if (
      at?.systemId === from.systemId &&
      Math.hypot(at.x - from.x, at.y - from.y) < FIGHT_RANGE_M
    )
      return true;
  }
  return false;
}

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
