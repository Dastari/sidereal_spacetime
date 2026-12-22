/** Where the parts of a large cargo bay lie along its open wall. */
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type { StationCargoBaySpec } from "./pieces";

/**
 * The cargo bay of a room in the frame of its open wall: X along the wall from
 * `from`, the room at +Y. Undefined for a room without beams, such as a hangar.
 */
export function stationCargoBay(
  { plan }: CompiledStation,
  roomId: string,
  { turn }: { turn: number },
  from: StationPoint,
): Pick<StationCargoBaySpec, "depth" | "beams" | "landing"> | undefined {
  const room = plan.rooms.find(({ id }) => id === roomId),
    bay = plan.cargoBays?.find(({ berth }) =>
      plan.berths.some(({ id, room }) => id === berth && room === roomId),
    ),
    wing = plan.wings.find(({ id }) => id === room?.wing);
  if (!room || !bay || !wing) return undefined;
  const [c, s] = [Math.cos(turn), Math.sin(turn)],
    local = (at: StationPoint): StationPoint => {
      const [x, y] = wingToStation(wing, at),
        [dx, dy] = [x - from[0], y - from[1]];
      return [dx * c + dy * s, dy * c - dx * s];
    },
    spread = ([x0, y0, x1, y1]: typeof bay.landing) => {
      const [a, b] = [local([x0, y0]), local([x1, y1])];
      return [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
      ] as const;
    };
  return {
    depth: spread(room.rect)[3],
    beams: bay.emitters.map(({ at }) => local(at)[0]),
    landing: spread(bay.landing),
  };
}
