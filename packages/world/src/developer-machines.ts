/**
 * One small machine more or less on a station, in developer mode (#876). It stands there for
 * everybody, and can go again while nothing of anybody lies in it. These are steps of
 * `developer-live.ts`, which tries them out first, writes them down and takes them back.
 */
import { SenderError } from "spacetimedb/server";
import { machineOf } from "@sidereal/sim/station-work";
import type { StationPlan, StationRect } from "@sidereal/content/station-plan";
import type { DeveloperChange } from "@sidereal/sim/developer-change";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { plantGoods, type Floor } from "@sidereal/sim/factory-floor";
import {
  lineDesign,
  lineObstacles,
  withLines,
} from "@sidereal/sim/factory-line-designs";
import { handPlace, isHandDesign } from "@sidereal/sim/hand-machines";
import { furnitureFaults, roomRows } from "@sidereal/sim/station-dress";
import {
  CLOSED_PASSAGES,
  stationDeckId,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { stationDeckFrame } from "@sidereal/sim/station-walk";
import type { Context } from "./developer-drafts";
import { dropLine, settleLine, standLine } from "./factory-lines";
import { stationStructureFor } from "./station-plans";

type Db = Context["db"];
type Line = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;
interface Notes {
  readonly ctx: Context;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
type Change<K extends DeveloperChange["do"]> = Extract<
  DeveloperChange,
  { do: K }
>;
export type MachineEffect = {
  did: "machine";
  id: string;
  designId: string;
  /** Whether it came or went. */
  stands: boolean;
};
const fail = (why: string): never => {
  throw new SenderError(why);
};
function placeOf(db: Db, stationId: string) {
  const host =
      db.stationPlanHost.stationId.find(stationId) ??
      fail("That station is not there any more"),
    station =
      stationStructureFor(db, host) ?? fail("The plan of this station is lost");
  return { host, station };
}
const roomName = (
  { plan }: CompiledStation,
  { place }: NonNullable<ReturnType<typeof lineDesign>>,
) =>
  ("room" in place && plan.rooms.find((r) => r.id === place.room)?.name) ||
  "a room";
const lineObstaclesOf = ({ id, layoutJson, x, y }: Line) =>
  lineObstacles(id, JSON.parse(layoutJson), [x, y]);
/** Free floor round each point under a machine. */
const CLEAR_M = 0.15;

/** Why nobody could walk there any more, or the machine would stand in something. */
function whyNot(
  station: CompiledStation,
  stationId: string,
  lines: readonly Line[],
  design: NonNullable<ReturnType<typeof lineDesign>>,
): string | undefined {
  const room = "room" in design.place && station.rooms.get(design.place.room);
  if (!room) return "There is no such room on this station";
  const wing = station.plan.wings.find((w) => w.id === room.wing)!,
    planned = station.plan.rooms.find((r) => r.id === room.id)!,
    here = lines
      .filter(({ deckId }) => deckId === stationDeckId(stationId, room.deck))
      .flatMap(lineObstaclesOf),
    walk = stationDeckFrame(station, stationId, room.deck, CLOSED_PASSAGES),
    frame = walk && withLines(walk, here),
    [m] = design.layout.machines,
    [ox, oy] = design.origin,
    own = lineObstacles("new", design.layout, [ox, oy]).map(({ vertices }) => {
      const [a, , b] = vertices;
      return [...a!, ...b!] as unknown as StationRect;
    }),
    [x0, y0, x1, y1] = planned.rect;
  if (!frame || !m) return "There is no floor there";
  if (
    station.plan.berths.some(
      (b) =>
        b.hangar === room.id || (b.room === room.id && b.kind !== "collar"),
    )
  )
    return "Ships and crates come into this room";
  for (const [ax, ay, bx, by] of own) {
    if (ax < x0 || ay < y0 || bx > x1 || by > y1)
      return "It stands in a wall there";
    for (let x = ax + CLEAR_M; x < bx; x += CLEAR_M * 2)
      for (let y = ay + CLEAR_M; y < by; y += CLEAR_M * 2)
        if (
          !canOccupyDeck(
            frame,
            {
              ...{ shipId: stationId, deckId: frame.deckId },
              position: wingToStation(wing, [x, y]),
            },
            CLEAR_M,
          )
        )
          return "Something stands in the way there";
  }
  // A plan machine is already a solid in furnitureFaults. Count it once.
  // Physical lines, other players and walls have still been checked above.
  if (planMachines(station.plan).has(design.id)) return;
  // Every door, post and seat is reached as before.
  const boxes = here.map(({ vertices }) => {
      const [a, , b] = vertices,
        [p, q] = [stationToWing(wing, a!), stationToWing(wing, b!)];
      return [...p, ...q] as unknown as StationRect;
    }),
    rows = roomRows(station.plan, room.id),
    had = new Set(
      furnitureFaults(station.plan, planned, rows, boxes).map((f) => f.key),
    );
  return furnitureFaults(station.plan, planned, rows, [...boxes, ...own]).find(
    (f) => !had.has(f.key),
  )?.text;
}

function stand(w: Notes, stationId: string, designId: string): MachineEffect {
  const { ctx } = w,
    { host, station } = placeOf(ctx.db, stationId),
    design = lineDesign(designId) ?? fail("There is no such machine");
  if (!("planId" in design.place) || design.place.planId !== host.planId)
    fail("It stood in another station plan");
  const wrong = whyNot(
    station,
    stationId,
    [...ctx.db.factoryLine.by_instance.filter(stationId)],
    design,
  );
  if (wrong) fail(wrong);
  const lineId = standLine(ctx, stationId, design),
    room = roomName(station, design);
  w.lines.push(
    `A ${design.name.toLowerCase()} stands in ${room} on ${host.name}, for everybody`,
  );
  if (settleLine(ctx, lineId)?.state.powered === false)
    w.warnings.push("There is no power for it there now");
  w.basis.push(stationId, designId);
  return { did: "machine", id: stationId, designId, stands: true };
}
function take(w: Notes, line: Line, changingPlan = false): MachineEffect {
  const { ctx } = w,
    { host, station } = placeOf(ctx.db, line.instanceId),
    design = lineDesign(line.designId)!;
  if (!changingPlan && planMachines(station.plan).has(line.designId))
    fail("Move this machine in the station plan");
  const floor = settleLine(ctx, line.id),
    plants = Object.values<Floor["state"]["plants"][string]>(
      floor?.state.plants ?? {},
    ),
    room = roomName(station, design);
  if (!floor || plants.some((p) => Object.values(plantGoods(p)).some(Boolean)))
    fail("Somebody's goods are in this machine. They have to take them first");
  dropLine(ctx, ctx.db.factoryLine.id.find(line.id)!);
  w.lines.push(
    `The ${design.name.toLowerCase()} in ${room} on ${host.name} goes`,
  );
  w.basis.push(line.id);
  return {
    ...{ did: "machine", id: line.instanceId, designId: line.designId },
    stands: false,
  };
}

export function addMachine(w: Notes, change: Change<"machine">): MachineEffect {
  const { station } = placeOf(w.ctx.db, change.id),
    place = handPlace(
      station,
      change.facility,
      change.at,
      change.turns,
      change.technology,
    );
  return "wrong" in place
    ? fail(place.wrong)
    : stand(w, change.id, place.designId);
}
/** The machine that stands where somebody points. */
export function takeMachine(
  w: Notes,
  { id, at }: Change<"no-machine">,
): MachineEffect {
  placeOf(w.ctx.db, id);
  const line = [...w.ctx.db.factoryLine.by_instance.filter(id)].find(
    (l) =>
      l.deckId === stationDeckId(id, at.deck) &&
      lineObstaclesOf(l).some(({ vertices: [a, , b] }) =>
        a && b
          ? at.x >= a[0] && at.x <= b[0] && at.y >= a[1] && at.y <= b[1]
          : false,
      ),
  );
  if (!line) return fail("Point at a machine");
  if (!isHandDesign(line.designId))
    return fail(
      `This belongs to the ${line.name.toLowerCase()} of the station and stays`,
    );
  return take(w, line);
}
export const undoMachine = (
  w: Notes,
  { id, designId, stands }: MachineEffect,
): MachineEffect =>
  stands
    ? take(
        w,
        w.ctx.db.factoryLine.id.find(`${id}/${designId}`) ??
          fail("That machine is not there any more"),
      )
    : stand(w, id, designId);

export function planMachines(plan?: StationPlan) {
  const ids = new Set<string>();
  if (!plan) return ids;
  for (const f of plan.fixtures) {
    const mark = machineOf(plan, f);
    if (mark) ids.add(mark.designId);
  }
  return ids;
}

/** In the same transaction as a change of revision. Leave unchanged machines,
 * their orders and anybody's independent live placements exactly as they are. */
export function changePlanMachines(
  ctx: Context,
  stationId: string,
  before: StationPlan | undefined,
  after: StationPlan,
) {
  const was = planMachines(before),
    next = planMachines(after),
    notes: Notes = { ctx, lines: [], warnings: [], basis: [] };
  for (const id of was) {
    if (next.has(id)) continue;
    const line = ctx.db.factoryLine.id.find(stationId + "/" + id);
    if (!line) continue;
    if (
      [...ctx.db.factoryOrder.by_line.filter(line.id)].length ||
      [...(ctx.db.factoryBatch?.by_line.filter(line.id) ?? [])].length
    )
      fail("Finish and collect the order before moving this machine");
    take(notes, line, true);
  }
  return () => {
    for (const id of next) if (!was.has(id)) stand(notes, stationId, id);
  };
}
