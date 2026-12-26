/**
 * Where a player's own station may stand, and what of it can fail. Pure: the server decides with it, and
 * the map shows the same places before the player asks.
 */
import { OWN_STATION } from "@sidereal/content/own-station";

export interface StationPlace {
  readonly x: number;
  readonly y: number;
}
/** Something that a station keeps away from. */
export interface StationBlock extends StationPlace {
  readonly name: string;
  /** From its middle, with the free space that belongs to it. */
  readonly radiusM: number;
}
/** Places lie on a grid of this many metres, so that the map and the server mean the same one. */
export const STATION_PLACE_STEP_M = 50;
export const roundStationPlace = ({ x, y }: StationPlace): StationPlace => {
  // Adding 0 makes a plain zero out of a negative one.
  const round = (n: number) =>
    Math.round(n / STATION_PLACE_STEP_M) * STATION_PLACE_STEP_M + 0;
  return { x: round(x), y: round(y) };
};

/** Why a station cannot stand there. Undefined: it can. `yard`: the station that sells it. */
export function stationPlaceProblem(
  at: StationPlace,
  yard: StationPlace,
  blocks: readonly StationBlock[],
): string | undefined {
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y))
    return "Choose a place on the map";
  if (Math.hypot(at.x - yard.x, at.y - yard.y) > OWN_STATION.farM)
    return `Too far: the tugs bring it up to ${OWN_STATION.farM / 1000} km from here`;
  const block = blocks.find(
    ({ x, y, radiusM }) => Math.hypot(at.x - x, at.y - y) < radiusM,
  );
  return block && `Too close to ${block.name}`;
}

/** A free place near the yard, for whoever does not care where. */
export function freeStationPlace(
  yard: StationPlace,
  blocks: readonly StationBlock[],
): StationPlace | undefined {
  for (let away = 1500; away <= OWN_STATION.farM; away += 500)
    for (let i = 0; i < 16; i++) {
      const turn = (i * Math.PI) / 8,
        at = roundStationPlace({
          x: yard.x + Math.sin(turn) * away,
          y: yard.y + Math.cos(turn) * away,
        });
      if (!stationPlaceProblem(at, yard, blocks)) return at;
    }
  return undefined;
}

/** Shields, guns and scanners of a player's station can break until somebody mends them. Everything
 * else holds, so nobody loses a station while they are away. */
export const stationPartBreaks = (kind: string) =>
  /^(shield|turret|autocannon|cannon|point-defense|weapon|missile|sensor|radar|relay)/.test(
    kind,
  );
