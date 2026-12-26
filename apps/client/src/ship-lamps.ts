/** Front lights and spot lights of ships, from the rows of the server to the picture, the helm and back. */
import { shipLampSpec } from "@sidereal/content/ship-lamps";
import type { DbConnection } from "@sidereal/net";
import type { ShipLampState } from "@sidereal/render";

type Db = Pick<
  DbConnection["db"],
  "visibleShipLamps" | "visibleShipDescriptions" | "visibleCrewPresentation"
>;

/** A ship without a row has its front lights on and its spot light off, as every ship starts. */
export function shipLampStates(
  rows: Iterable<{
    shipId: string;
    front: boolean;
    spot: boolean;
    out: string;
  }>,
  aims: Iterable<{ shipId: string; heading: number }> = [],
): ReadonlyMap<string, ShipLampState> {
  const headings = new Map(Array.from(aims, (a) => [a.shipId, a.heading]));
  return new Map(
    Array.from(rows, ({ shipId, front, spot, out }) => [
      shipId,
      {
        front,
        spot,
        heading: headings.get(shipId) ?? 0,
        out: new Set(out ? out.split(",") : []),
      },
    ]),
  );
}

/** What the helm shows: a kind of lamp that the ship does not have is left out. */
export function helmLamps(
  mounts: readonly { component: string }[],
  row: { front: boolean; spot: boolean } | null | undefined,
): { front?: boolean; spot?: boolean } | undefined {
  const kinds = new Set(mounts.map((m) => shipLampSpec(m.component)?.kind)),
    lamps = {
      ...(kinds.has("front") ? { front: row?.front ?? true } : {}),
      ...(kinds.has("spot") ? { spot: row?.spot ?? false } : {}),
    };
  return kinds.has("front") || kinds.has("spot") ? lamps : undefined;
}

/** Whether anybody else is near who could see where the spot light points. */
export function lampsAreSeen(db: Db, shipId: string, characterId?: string) {
  for (const ship of db.visibleShipDescriptions.iter())
    if (ship.shipId !== shipId) return true;
  for (const crew of db.visibleCrewPresentation.iter())
    if (crew.characterId !== characterId) return true;
  return false;
}

/** So often at most the direction of the spot light goes to the server. The own picture does not wait for it,
 * and others see the head turn at its own speed in between. */
export const SPOT_SEND_MS = 250;
const SPOT_STEP_RAD = (3 * Math.PI) / 180;
export function createSpotAim(send: (heading: number) => void) {
  let sent: number | undefined,
    at = -Infinity,
    ship: string | undefined;
  return {
    aim(shipId: string, heading: number, seen: () => boolean, now: number) {
      if (ship !== shipId) ((ship = shipId), (sent = undefined));
      if (now - at < SPOT_SEND_MS) return;
      const turn = sent === undefined ? Math.PI : heading - sent;
      if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < SPOT_STEP_RAD)
        return;
      at = now;
      if (!seen()) return;
      sent = heading;
      send(heading);
    },
    /** Switched off: the next time it points somewhere new. */
    reset() {
      sent = undefined;
    },
  };
}
