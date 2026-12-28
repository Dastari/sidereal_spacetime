/**
 * The way of a ship to a lock of a station that a player owns, for the autopilot. It is the way into a
 * berth (`dock-pilot.ts`); only no clamps reach out here, so the last metres are flown slowly until the
 * two collars meet. Pure, in the frame of the station.
 */
import type { StationPoint, StationRect } from "@sidereal/content/station-plan";
import { DOCK_PILOT, dockCommand, type DockRun } from "./dock-pilot";
import type { EvaEntry, EvaShipModel } from "./eva";
import { computeDockedPoseB } from "./eva-docking";
import type { FlightEnvelope } from "./ifcs";
import {
  dockingOffset,
  HELD_SHIP,
  type StationMotion,
} from "./station-docking";

type Collar = Pick<EvaEntry, "id" | "outside" | "normal">;

export function collarRun(
  station: Pick<EvaShipModel, "hull">,
  lock: Collar,
  ship: { radiusM: number },
  door: Collar,
): DockRun {
  const pose = computeDockedPoseB(
      { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 },
      lock,
      door,
    ),
    corners = station.hull.flatMap(({ outline }) => outline.outer),
    xs = corners.map(([x]) => x),
    ys = corners.map(([, y]) => y),
    room = HELD_SHIP.outM + ship.radiusM + DOCK_PILOT.clearM,
    around: StationRect = [
      ...([Math.min(...xs) - room, Math.min(...ys) - room] as const),
      ...([Math.max(...xs) + room, Math.max(...ys) + room] as const),
    ],
    out = lock.normal;
  // Straight out until the room of other ships at the station is left behind.
  const ways = [0, 1].flatMap((i) => {
      const d = out[i]!,
        p = i ? pose.y : pose.x;
      return Math.abs(d) < 1e-6
        ? []
        : [((d > 0 ? around[i + 2]! : around[i]!) - p) / d];
    }),
    frontM = Math.max(0, Math.min(...ways)) + DOCK_PILOT.marginM,
    front: StationPoint = [pose.x + out[0] * frontM, pose.y + out[1] * frontM];
  return {
    fit: {
      ...{ berthId: lock.id, kind: "collar", entryId: door.id },
      pose: { x: pose.x, y: pose.y, heading: pose.heading },
      ...{ collarM: 0, shiftM: 0 },
    },
    frame: { at: lock.outside, out, along: [out[1], -out[0]] },
    ...{ radiusM: ship.radiusM, around, frontM },
    ...{ front, away: [front] },
  };
}

/** From here on it goes no faster than so many m/s for each metre that is left. */
const SLOW = { fromM: 20, perM: 0.25, leastMs: 0.3 } as const;
export function collarCommand(
  run: DockRun,
  ship: StationMotion,
  envelope: FlightEnvelope,
  leg?: StationPoint,
) {
  const command = dockCommand(run, ship, envelope, leg);
  if (command.stage !== "in") return command;
  const { out } = run.frame,
    { outM } = dockingOffset(run.frame, run.fit.pose, ship),
    inward = -(command.vx * out[0] + command.vy * out[1]);
  if (outM > SLOW.fromM || inward <= 0) return command;
  const less = inward - Math.max(SLOW.leastMs, outM * SLOW.perM);
  return less <= 0
    ? command
    : {
        ...command,
        vx: command.vx + out[0] * less,
        vy: command.vy + out[1] * less,
      };
}
