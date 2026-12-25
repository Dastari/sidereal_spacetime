/**
 * Production lines and the power of a station (#565). A line runs only while the
 * section of its room is on "mains"; "low" sheds machines. A change is noted on
 * the line with the time when it happened, and the line replays it in order when
 * it is brought up to date. So a week without anybody counts right, and a change
 * costs the world step one row for each line.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { lineRoom } from "@sidereal/sim/factory-line-designs";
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

/** Has the room of this line power now? */
export function stationLinePowered(
  ctx: Context,
  line: { instanceId: string; designId: string },
) {
  const room = lineRoom(line.designId);
  return (
    !room || stationPower(ctx, line.instanceId).room(room).level === "mains"
  );
}
/** Does the station carry the heat of its machines away now? */
export const stationLineCooled = (
  ctx: Context,
  { instanceId }: { instanceId: string },
) => ctx.db.stationPower?.stationId.find(instanceId)?.cooled ?? true;

type Lines = { id: string; designId: string }[];
const linesOf = (ctx: Context, stationId: string): Lines => [
  // Small databases of older tests lack the table.
  ...(ctx.db.factoryLine?.by_instance.filter(stationId) ?? []),
];
/** Note a change on each line, and look at the line soon. */
function note(
  ctx: Context,
  lines: Lines,
  kind: "turns" | "coolTurns",
  turn: { atMicros: bigint; on: boolean },
) {
  const at = ctx.timestamp.microsSinceUnixEpoch + REACT_MICROS;
  for (const { id } of lines) {
    const run = ctx.db.factoryRun.lineId.find(id);
    if (!run) continue;
    ctx.db.factoryRun.lineId.update({
      ...run,
      [kind]: [...run[kind], turn].slice(-MOST_TURNS),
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
/** `level` counts from `atMicros` on for the lines of this section. */
export function linesSectionPower(
  ctx: Context,
  stationId: string,
  sectionId: string,
  level: StationPowerLevel,
  atMicros: bigint,
) {
  const lines = linesOf(ctx, stationId);
  if (!lines.length) return;
  const station = stationStructureOf(ctx, stationId);
  const sections = station && stationSections(station.plan);
  note(
    ctx,
    lines.filter(
      ({ designId }) =>
        sections?.ofRoom.get(lineRoom(designId) ?? "") === sectionId,
    ),
    "turns",
    { atMicros, on: level === "mains" },
  );
}
/** The coolant of the whole station goes round from `atMicros` on, or stands. */
export const linesCooling = (
  ctx: Context,
  stationId: string,
  on: boolean,
  atMicros: bigint,
) => note(ctx, linesOf(ctx, stationId), "coolTurns", { atMicros, on });
