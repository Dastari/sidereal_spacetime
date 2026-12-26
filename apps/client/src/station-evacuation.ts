/**
 * Everybody out, on the player's own display (#1816): their own ship and how far it is. No panel of the
 * station says this, because everybody reads those.
 */
import type { WarningView } from "@sidereal/canvas-ui";
import type { DbConnection } from "@sidereal/net";
import {
  stationWays,
  type StationWays,
} from "@sidereal/content/station-wayfinding";
import { stationExits } from "@sidereal/sim/station-escape";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { stationToWing } from "@sidereal/sim/station-structure";

type Db = Pick<DbConnection["db"], "ownStationState" | "ownStationBerth">;
const known = new WeakMap<CompiledStation, StationWays>();
const waysOf = (station: CompiledStation) => {
  let ways = known.get(station);
  if (!ways) known.set(station, (ways = stationWays(station.plan, "staff")));
  return ways;
};

/** Asked in every frame while it is on: a table lookup for each door of one room. */
export function evacuationWarning(
  db: Db,
  station: CompiledStation | undefined,
  spot: { deck: number; x: number; y: number } | undefined,
): WarningView | undefined {
  const [row] = [...db.ownStationState.iter()];
  if (row?.level !== "evacuation" || !station || !spot) return undefined;
  const claim = [...db.ownStationBerth.iter()].find(
      ({ stationId, phase }) =>
        stationId === row.stationId && phase === "docked",
    ),
    berth =
      claim &&
      stationExits(station.plan).find(({ id }) => id === claim.berthId),
    room = station.roomAt(spot.deck, spot.x, spot.y),
    wing = room && station.plan.wings.find(({ id }) => id === room.wing);
  const who = row.drill ? "Evacuation drill" : "Evacuation";
  if (!berth || !room || !wing)
    return { who, text: "Follow the arrows to the way out", tone: "warning" };
  const at = stationToWing(wing, [spot.x, spot.y]),
    from = { wing: wing.id, deck: spot.deck, room: room.id, at },
    goal = berth.hangar ?? berth.room,
    metres =
      room.id === goal
        ? Math.hypot(berth.at[0] - at[0], berth.at[1] - at[1])
        : waysOf(station).next(from, goal)?.distance;
  return {
    who,
    text: `Your ship: berth ${berth.id}${
      metres === undefined
        ? ""
        : `, ${Math.max(5, Math.round(metres / 5) * 5)} m`
    }`,
    tone: "warning",
  };
}
