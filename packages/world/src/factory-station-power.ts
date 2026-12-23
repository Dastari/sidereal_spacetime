/**
 * Production lines and the power of a station (#565). A line runs only while the
 * section of its room is on "mains"; "low" sheds machines. A change is noted on
 * the line with the time when it happened, and the line replays it in order when
 * it is brought up to date. So a week without anybody counts right, and a change
 * costs the world step one row for each line.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import {
  stationSections,
  type StationPowerLevel,
} from "@sidereal/sim/station-sections";
import type world from "./index";
import { wakeAt } from "./factory-timer";
import { stationPower } from "./station-power";
import { stationStructureOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
const REACT_MICROS = 200_000n;
/** More changes than this wait only on a line whose state cannot be read. */
const MOST_TURNS = 64;

const roomOf = (designId: string) => {
  const place = lineDesign(designId)?.place;
  return place && "room" in place ? place.room : undefined;
};
/** Has the room of this line power now? */
export function stationLinePowered(
  ctx: Context,
  line: { instanceId: string; designId: string },
) {
  const room = roomOf(line.designId);
  return (
    !room || stationPower(ctx, line.instanceId).room(room).level === "mains"
  );
}
/** `level` counts from `atMicros` on for the lines of this section. */
export function linesSectionPower(
  ctx: Context,
  stationId: string,
  sectionId: string,
  level: StationPowerLevel,
  atMicros: bigint,
) {
  // Small databases of older tests lack the table.
  const lines = [...(ctx.db.factoryLine?.by_instance.filter(stationId) ?? [])];
  if (!lines.length) return;
  const station = stationStructureOf(ctx, stationId);
  const sections = station && stationSections(station.plan);
  const at = ctx.timestamp.microsSinceUnixEpoch + REACT_MICROS;
  for (const { id, designId } of lines) {
    const room = roomOf(designId);
    if (!room || sections?.ofRoom.get(room) !== sectionId) continue;
    const run = ctx.db.factoryRun.lineId.find(id);
    if (!run) continue;
    const turns = [...run.turns, { atMicros, on: level === "mains" }];
    ctx.db.factoryRun.lineId.update({
      ...run,
      turns: turns.slice(-MOST_TURNS),
    });
    const wake = ctx.db.factoryWake.lineId.find(id);
    // Power that flickers must not push the timer ahead of itself for ever.
    if (
      wake?.scheduledAt.tag !== "Time" ||
      wake.scheduledAt.value.microsSinceUnixEpoch > at
    )
      wakeAt(ctx, id, at);
  }
}
