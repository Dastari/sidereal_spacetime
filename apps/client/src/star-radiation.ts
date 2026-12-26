/** What a pilot is told of the radiation of a star (#1716). The server decides who is told and harmed;
 * this puts it into words, and gives the ear its share. */
import type { StationWayNotice } from "@sidereal/canvas-ui/station-lift";
import {
  radiationShare,
  STAR_RADIATION,
} from "@sidereal/sim/stellar-radiation";
import { serverSeconds } from "./station-docking";

export interface StarWarning {
  shipId: string;
  starId: string;
  harmMicros: bigint;
  /** The ship is inside the ring. */
  inside: boolean;
  /** 0 at the ring and outside, 1 right over the star. */
  dose: number;
  /** For the helm. */
  notice: StationWayNotice;
}
export function starWarning(
  row: { shipId: string; starId: string; harmMicros: bigint } | undefined,
  bodies: readonly {
    id: string;
    name: string;
    x: number;
    y: number;
    radiationM?: number;
  }[],
  ship: { x: number; y: number } | undefined,
  /** Charge of the shields; undefined: they are off. */
  shieldHp: number | undefined,
  nowMs = performance.now(),
): StarWarning | undefined {
  const star = row && bodies.find(({ id }) => id === row.starId),
    reachM = star?.radiationM;
  if (!row || !star || !reachM || !ship) return;
  const metres = Math.hypot(ship.x - star.x, ship.y - star.y),
    inside = metres < reachM,
    told = row.harmMicros - BigInt(STAR_RADIATION.tellS * 1e6),
    startsAtMs =
      nowMs + (Number(row.harmMicros) / 1e6 - serverSeconds([told])) * 1000;
  return {
    ...{ shipId: row.shipId, starId: row.starId, harmMicros: row.harmMicros },
    inside,
    dose: radiationShare(metres, reachM),
    notice: {
      kind: "radiation",
      star: star.name,
      startsAtMs,
      stage: !inside
        ? "ahead"
        : shieldHp
          ? "shields"
          : metres < reachM * STAR_RADIATION.deep
            ? "parts"
            : "bare",
    },
  };
}
