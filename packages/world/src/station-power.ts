/**
 * Power on plan stations (#490): the ship's components and solver on the lines of
 * the services list. Solved when somebody switches something and when a battery
 * is full or empty, never on a clock, so a quiet station costs one row read a
 * step. Everything else asks `stationPower`. Tables may be missing in the small
 * databases of older tests: then everything has power.
 */
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { STATION_DEFENCE } from "@sidereal/sim/station-defence";
import { lineRoom } from "@sidereal/sim/factory-line-designs";
import { CRANE_POWER_KW } from "@sidereal/content/gantry";
import { dockCrane } from "@sidereal/sim/station-cargo";
import { craneOf } from "@sidereal/sim/crane-work";
import type world from "./index";
import { stationServicesOf } from "@sidereal/content/station-services";
import { PART_SWITCH_REACH_M } from "@sidereal/sim/component-control";
import type { ShipSystemsMode } from "@sidereal/sim/ship-systems";
import {
  changeStationPower,
  compileStationPower,
  freshStationPower,
  settleStationPower,
  type StationPowerNet,
  type StationPowerSolve,
  type StationPowerState,
} from "@sidereal/sim/station-power";
import {
  stationPowerAnswers,
  stationSections,
  type StationPowerLevel,
  type StationSectionState,
  POWER_CONSOLE_REACH_M,
} from "@sidereal/sim/station-sections";
import {
  stationShields,
  type StationShields,
} from "@sidereal/sim/station-shields";
import {
  stationFixtureGapM,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { isScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { reachNow } from "./seat-reach";
import { onStationCooling, onStationSectionPower } from "./station-hooks";
import { syncStationShields } from "./station-shield-rows";
import {
  stationPlaceOf,
  stationSight,
  stationStructureOf,
  type StationPlace,
  type StationReadContext,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = ViewContext["db"];
type PowerContext = StationReadContext & {
  db: Partial<
    Pick<Db, "stationSectionPower" | "stationPowerDevice" | "stationPowerFault">
  >;
};
type Row = NonNullable<ReturnType<Db["stationPower"]["stationId"]["find"]>>;
const FAULTS = ["off", "cut", "broken"] as const;
type FaultKind = (typeof FAULTS)[number];
/** Machines whose lamps and moving parts people see (packages/render/src/station-machines.ts). */
const MOVING_MACHINES: ReadonlySet<string> = new Set([
  "reactor",
  "fuel-tank",
  "coolant-pump",
  "shield-generator",
  "life-support",
  "computer-core",
]);
const keyOf = (stationId: string, id: string) => `${stationId}/${id}`;
const fail = (message: string): never => {
  throw new SenderError(message);
};

const portals = new WeakMap<StationPowerNet, string[]>();
const nets = new WeakMap<CompiledStation["plan"], StationPowerNet>();
function netOf(station: CompiledStation): StationPowerNet | undefined {
  const services = stationServicesOf(
    station.plan.id,
    station.plan.revision,
    station.plan.baseRevision,
  );
  if (!services) return undefined;
  let net = nets.get(station.plan);
  if (!net) {
    nets.set(station.plan, (net = compileStationPower(station.plan, services)));
    portals.set(
      net,
      (station.plan.cargoBays ?? []).flatMap((bay) => {
        const dock = dockCrane(station.plan, bay);
        return dock ? [dock.id] : [];
      }),
    );
  }
  return net;
}
const versionOf = ({ services: s }: StationPowerNet) =>
  `${s.planId}@${s.planRevision}/${s.revision}`;

// ------------------------------------------------------------------- questions

/**
 * Has it power? The one place where doors, lifts, lights, shops, consoles and
 * turrets ask. `level` is mains, low (only shops and machines are shed) or
 * emergency (dark but for the emergency lamps); `sinceMicros` is the last change.
 */
export function stationPower(ctx: PowerContext, stationId: string) {
  const station = stationStructureOf(ctx, stationId),
    known = new Map<string, StationSectionState | undefined>();
  const answers =
    station &&
    stationPowerAnswers(station.plan, (sectionId) => {
      if (!known.has(sectionId)) {
        const row = ctx.db.stationSectionPower?.id.find(
          keyOf(stationId, sectionId),
        );
        known.set(
          sectionId,
          row && (row.level !== "mains" || !row.motion)
            ? { ...row, level: row.level as StationPowerLevel }
            : undefined,
        );
      }
      return known.get(sectionId);
    });
  const mains = { level: "mains" as const, sinceMicros: 0n };
  return {
    room: (id: string) => answers?.room(id) ?? mains,
    door: (id: string) => answers?.door(id) ?? mains,
    link: (id: string) => answers?.link(id) ?? mains,
    /** Part of its demand that a machine, turret or shield generator gets, 0..1. */
    supply: (deviceId: string) =>
      ctx.db.stationPowerDevice?.id.find(keyOf(stationId, deviceId))?.supply ??
      1,
  };
}
/** Does this lift or tractor beam work now? */
export function stationPowered(
  ctx: PowerContext,
  stationId: string,
  { kind, id }: { kind: "lift" | "beam"; id: string },
): boolean {
  const power = stationPower(ctx, stationId);
  return kind === "lift"
    ? power.link(id).level === "mains"
    : power.supply(id) >= 0.5;
}

/** Part of its demand that a gun or a computer needs. All of it, as on ships; the
 * network solver may be a rounding error short. */
export const FULL_SUPPLY = 0.999;
/** Powered computers provide local traffic control and gun targeting. */
export function stationComputerOnline(
  ctx: PowerContext,
  station: CompiledStation,
  stationId: string,
) {
  const net = netOf(station);
  return !!net?.services.equipment.some(
    ({ id, component }) =>
      component.startsWith("computer-core.") &&
      (ctx.db.stationPowerDevice?.id.find(keyOf(stationId, id))?.supply ?? 0) >=
        FULL_SUPPLY,
  );
}
export function stationArmed(
  ctx: PowerContext,
  station: CompiledStation,
  stationId: string,
): boolean {
  const net = netOf(station),
    works = (id: string) =>
      (ctx.db.stationPowerDevice?.id.find(keyOf(stationId, id))?.supply ?? 0) >=
      FULL_SUPPLY;
  return (
    !!net &&
    [...net.guns].some(works) &&
    stationComputerOnline(ctx, station, stationId)
  );
}

// -------------------------------------------------------------------- the solve

function read(ctx: Context, row: Row): StationPowerState {
  const { stationId, mode } = row,
    faults: Record<FaultKind, Set<string>> = {
      off: new Set(),
      cut: new Set(),
      broken: new Set(),
    };
  for (const { kind, targetId } of ctx.db.stationPowerFault.by_station.filter(
    stationId,
  ))
    faults[kind as FaultKind]?.add(targetId);
  return {
    ...faults,
    linesW: linesLoad(ctx, stationId),
    mode: mode as ShipSystemsMode,
    devices: new Map(
      [...ctx.db.stationPowerDevice.by_station.filter(stationId)].map((d) => [
        d.deviceId,
        {
          id: d.deviceId,
          energyJ: d.energyJ,
          rateW: d.rateW,
          running: d.running,
        },
      ]),
    ),
  };
}
/** What the production lines and the cranes of a station draw now, by section. */
function linesLoad(ctx: Context, stationId: string) {
  const watts = new Map<string, number>();
  // Small databases of older tests lack the tables.
  const loads = [...(ctx.db.factoryLoad?.by_ship.filter(stationId) ?? [])],
    cranes = [...(ctx.db.stationCrane?.by_station.filter(stationId) ?? [])];
  const jobs = [
    ...(ctx.db.stationBeamJob?.by_station?.filter(stationId) ?? []),
  ].filter((j) => j.craneSpeed);
  const station =
    loads.length || cranes.length || jobs.length
      ? stationStructureOf(ctx, stationId)
      : undefined;
  const sections = station && stationSections(station.plan);
  if (station)
    for (const job of jobs) {
      const bay = station.plan.cargoBays?.find((b) => b.id === job.bayId);
      const dock = bay && dockCrane(station.plan, bay);
      const section = dock && sections?.ofRoom.get(dock.room);
      if (section)
        watts.set(
          section,
          (watts.get(section) ?? 0) + CRANE_POWER_KW.dock * 1000,
        );
    }
  for (const { craneId, stage } of cranes) {
    const crane = stage && station && craneOf(station.plan, craneId);
    const section = crane && sections?.ofRoom.get(crane.room);
    if (section)
      watts.set(
        section,
        (watts.get(section) ?? 0) + CRANE_POWER_KW[crane.kind] * 1000,
      );
  }
  for (const { lineId, loadW } of loads) {
    const line = loadW ? ctx.db.factoryLine.id.find(lineId) : undefined;
    const section = line && sections?.ofRoom.get(lineRoom(line.designId) ?? "");
    if (section) watts.set(section, (watts.get(section) ?? 0) + loadW);
  }
  return watts;
}
const secondsBetween = (from: bigint, to: bigint) =>
  Math.max(0, Number(to - from)) / 1e6;
const nextOf = (row: Row) =>
  row.dueMicros ? secondsBetween(row.solvedMicros, row.dueMicros) : undefined;

/** Rows change only where the answer did. A section that changed on the way gets
 * the time when it did, and the hook hears of each change, oldest first. */
function save(
  ctx: Context,
  net: StationPowerNet,
  stationId: string,
  solve: StationPowerSolve,
  head: { revision: bigint; mode: string; solvedMicros: bigint },
  path: readonly {
    atMicros: bigint;
    sections: StationPowerSolve["sections"];
    cooled: boolean;
  }[] = [
    {
      atMicros: head.solvedMicros,
      sections: solve.sections,
      cooled: solve.cooled,
    },
  ],
) {
  const { db } = ctx,
    changes: { sectionId: string; level: StationPowerLevel; at: bigint }[] = [];
  const station = stationStructureOf(ctx, stationId),
    armed = () => !!station && stationArmed(ctx, station, stationId),
    wasArmed = armed();
  const put = <T extends { id: string }>(
    table: {
      id: { find(id: string): T | null; update(row: T): T };
      insert(row: T): T;
    },
    row: T,
  ) => {
    const old = table.id.find(row.id);
    if (!old) table.insert(row);
    else if (
      (Object.keys(row) as (keyof T)[]).some((key) => row[key] !== old[key])
    )
      table.id.update(row);
  };
  for (const { id: deviceId } of net.services.equipment) {
    const device = solve.devices.get(deviceId);
    put(db.stationPowerDevice, {
      id: keyOf(stationId, deviceId),
      stationId,
      deviceId,
      energyJ: device?.energyJ ?? 0,
      rateW: device?.rateW ?? 0,
      running: device?.running ?? false,
      supply: solve.supply[deviceId] ?? 1,
    });
  }
  // The guns wake, by a switch or because the power is back: whoever is marked is
  // warned before the first shot.
  if (!wasArmed && armed())
    for (const mark of [
      ...(db.stationAttacker?.by_station.filter(stationId) ?? []),
    ])
      db.stationAttacker.id.update({
        ...mark,
        sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  for (const [sectionId, s] of solve.sections) {
    const id = keyOf(stationId, sectionId),
      old = db.stationSectionPower.id.find(id);
    let was: Pick<StationSectionState, "motion" | "sinceMicros"> & {
      level: string;
    } = old ?? { level: "mains", motion: true, sinceMicros: 0n };
    for (const { atMicros, sections } of path) {
      const { level, motion } = sections.get(sectionId)!;
      if (level === was.level && motion === was.motion) continue;
      if (level !== was.level) changes.push({ sectionId, level, at: atMicros });
      was = { level, motion, sinceMicros: atMicros };
    }
    put(db.stationSectionPower, {
      id,
      stationId,
      sectionId,
      level: s.level,
      motion: s.motion,
      sinceMicros: was.sinceMicros,
      reason: s.reason ?? "",
      demandW: s.demandW,
      suppliedW: s.suppliedW,
    });
  }
  let cooled = db.stationPower.stationId.find(stationId)?.cooled ?? true;
  const cooling: { on: boolean; at: bigint }[] = [];
  for (const step of path)
    if (step.cooled !== cooled)
      cooling.push({ on: (cooled = step.cooled), at: step.atMicros });
  const row: Row = {
    ...head,
    stationId,
    services: versionOf(net),
    generationW: solve.generationW,
    availableW: solve.availableW,
    demandW: solve.demandW,
    dueMicros:
      solve.nextS === undefined
        ? 0n
        : head.solvedMicros + BigInt(Math.ceil(solve.nextS * 1e6)),
    cooled: solve.cooled,
  };
  if (db.stationPower.stationId.find(stationId))
    db.stationPower.stationId.update(row);
  else db.stationPower.insert(row);
  if (station)
    syncStationShields(
      ctx,
      stationId,
      stationShields(station.plan, net, read(ctx, row), solve),
    );
  // Last, so that whoever listens reads the station as it is now.
  changes.sort((p, q) => Number(p.at - q.at));
  for (const { sectionId, level, at } of changes)
    onStationSectionPower(ctx, stationId, sectionId, level, at);
  for (const { on, at } of cooling) onStationCooling(ctx, stationId, on, at);
  return row;
}

/** The first look at a station, or at a new list of services: what is still
 * installed keeps its charge and its switch. */
function install(ctx: Context, stationId: string, net: StationPowerNet): Row {
  const { db } = ctx,
    old = db.stationPower.stationId.find(stationId),
    now = ctx.timestamp.microsSinceUnixEpoch;
  const start = freshStationPower(net);
  // Guns that nobody has seen here yet are delivered switched off.
  const holding = STATION_DEFENCE.gunsStartOn
    ? []
    : [...net.guns].filter(
        (id) => !db.stationPowerDevice.id.find(keyOf(stationId, id)),
      );
  let state = start;
  if (old) {
    const equipment = new Set([
        ...net.services.equipment.map(({ id }) => id),
        ...(portals.get(net) ?? []),
      ]),
      sections = new Set(net.services.sections.map(({ id }) => id));
    for (const d of [...db.stationPowerDevice.by_station.filter(stationId)])
      if (!equipment.has(d.deviceId)) db.stationPowerDevice.id.delete(d.id);
    for (const s of [...db.stationSectionPower.by_station.filter(stationId)])
      if (!sections.has(s.sectionId)) db.stationSectionPower.id.delete(s.id);
    for (const f of [...db.stationPowerFault.by_station.filter(stationId)])
      if (!targets(net, f.kind as FaultKind).has(f.targetId))
        db.stationPowerFault.id.delete(f.id);
    const kept = read(ctx, old);
    state = {
      ...kept,
      devices: new Map(
        [...start.devices].map(([id, d]) => [id, kept.devices.get(id) ?? d]),
      ),
    };
  }
  for (const targetId of holding) {
    const id = `${stationId}/off/${targetId}`;
    if (!db.stationPowerFault.id.find(id))
      db.stationPowerFault.insert({
        id,
        stationId,
        kind: "off",
        targetId,
        sinceMicros: now,
      });
  }
  const off = new Set([...state.off, ...holding]);
  const { solve } = changeStationPower(net, state, undefined, 0, { off });
  return save(ctx, net, stationId, solve, {
    revision: (old?.revision ?? 0n) + 1n,
    mode: state.mode,
    solvedMicros: now,
  });
}
const targets = (net: StationPowerNet, kind: FaultKind): ReadonlySet<string> =>
  kind === "off"
    ? net.switches
    : kind === "cut"
      ? net.routes
      : new Set([
          ...net.services.equipment.map(({ id }) => id),
          ...(portals.get(net) ?? []),
        ]);

/** Many hits land between two changes of the power. Not a row: if it is lost it
 * is worked out again. One entry for each station. */
const shieldsAsOf = new Map<
  string,
  { as: string; now: NonNullable<ReturnType<typeof stationShieldsNow>> }
>();
/** Bring a station up to date. Runs each world step while people are on it, and
 * a turret or a factory line calls it for an empty one. After a long time without
 * anybody, each change keeps the time when it happened. */
export function stepStationPower(ctx: Context, stationId: string) {
  if (!ctx.db.stationPower) return undefined;
  const row = ctx.db.stationPower.stationId.find(stationId),
    station = stationStructureOf(ctx, stationId),
    net = station && netOf(station);
  if (!net) return undefined;
  if (!row || row.services !== versionOf(net))
    return { net, row: install(ctx, stationId, net) };
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!row.dueMicros || now < row.dueMicros) return { net, row };
  const { solve, atS, steps } = settleStationPower(
    net,
    read(ctx, row),
    nextOf(row),
    secondsBetween(row.solvedMicros, now),
  );
  if (!solve) return { net, row };
  const moment = (seconds: number) =>
    row.solvedMicros + BigInt(Math.floor(seconds * 1e6));
  return {
    net,
    row: save(
      ctx,
      net,
      stationId,
      solve,
      {
        revision: row.revision,
        mode: row.mode,
        solvedMicros: moment(atS),
      },
      steps.map(({ atS, sections, cooled }) => ({
        atMicros: moment(atS),
        sections,
        cooled,
      })),
    ),
  };
}
/** What holds the station's fields now, for a hit on its hull. */
export function stationShieldsNow(
  ctx: Context,
  stationId: string,
):
  | {
      net: StationPowerNet;
      broken: ReadonlySet<string>;
      shields: StationShields;
    }
  | undefined {
  const current = stepStationPower(ctx, stationId),
    plan = stationStructureOf(ctx, stationId)?.plan;
  if (!current || !plan) return undefined;
  const { net, row } = current,
    // Switches and supplies change only together with this row.
    as = [
      row.services,
      row.revision,
      row.mode,
      row.solvedMicros,
      row.demandW,
    ].join("/"),
    known = shieldsAsOf.get(stationId);
  if (known?.as === as) return known.now;
  const state = read(ctx, row),
    supply = Object.fromEntries(
      [...ctx.db.stationPowerDevice.by_station.filter(stationId)].map((d) => [
        d.deviceId,
        d.supply,
      ]),
    ),
    now = {
      net,
      broken: state.broken,
      shields: stationShields(plan, net, state, { supply }),
    };
  shieldsAsOf.set(stationId, { as, now });
  return now;
}
/** Switch, cut, break or mend one thing now. False: it already was so. */
export function changeStationFault(
  ctx: Context,
  stationId: string,
  kind: FaultKind,
  targetId: string,
  set: boolean,
): boolean {
  const { db } = ctx,
    current = stepStationPower(ctx, stationId);
  if (!current) throw new SenderError("This station has no installed services");
  const { net, row } = current;
  if (!targets(net, kind).has(targetId)) fail("No such switch or line");
  const id = `${stationId}/${kind}/${targetId}`,
    state = read(ctx, row),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!!db.stationPowerFault.id.find(id) === set) return false;
  const changed = new Set(state[kind]);
  if (set) {
    changed.add(targetId);
    db.stationPowerFault.insert({
      id,
      stationId,
      kind,
      targetId,
      sinceMicros: now,
    });
  } else {
    changed.delete(targetId);
    db.stationPowerFault.id.delete(id);
  }
  const { solve } = changeStationPower(
    net,
    state,
    nextOf(row),
    secondsBetween(row.solvedMicros, now),
    { [kind]: changed },
  );
  save(ctx, net, stationId, solve, {
    revision: row.revision + 1n,
    mode: row.mode,
    solvedMicros: now,
  });
  return true;
}

/** Action stations, or back to work: guns and shields draw what they need. */
export function setStationMode(
  ctx: Context,
  stationId: string,
  mode: "industry" | "combat",
) {
  const current = stepStationPower(ctx, stationId);
  if (!current || current.row.mode === mode) return;
  const { net, row } = current,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const { solve } = changeStationPower(
    net,
    read(ctx, row),
    nextOf(row),
    secondsBetween(row.solvedMicros, now),
    { mode },
  );
  // No switch was touched: whoever stands at a console may go on.
  save(ctx, net, stationId, solve, {
    revision: row.revision,
    mode,
    solvedMicros: now,
  });
}

/** `write` changes what the production lines draw. The time until now still counts
 * with what they drew before. */
export function changeStationLoad(
  ctx: Context,
  stationId: string,
  write: () => void,
) {
  const current = stepStationPower(ctx, stationId);
  if (!current) return write();
  const { net, row } = current,
    before = read(ctx, row),
    now = ctx.timestamp.microsSinceUnixEpoch;
  write();
  const { solve } = changeStationPower(
    net,
    before,
    nextOf(row),
    secondsBetween(row.solvedMicros, now),
    { linesW: linesLoad(ctx, stationId) },
  );
  // No switch was touched: whoever stands at a console may go on.
  save(ctx, net, stationId, solve, {
    revision: row.revision,
    mode: row.mode,
    solvedMicros: now,
  });
}

// ------------------------------------------------------------------- requests

/** A power console switches everything of the station; a machine has its own switch,
 * for whoever stands beside it in the same room. */
function switchInReach(
  ctx: Context,
  characterId: string,
  { station, stationId, deckId, deck, x, y }: StationPlace,
  targetId: string,
): "ok" | "broken" | "far" {
  const spot = { deck, x, y },
    room = station.roomAt(deck, x, y)?.id,
    screenM = reachNow(ctx, characterId, "screen", POWER_CONSOLE_REACH_M) ?? -1,
    handM = reachNow(ctx, characterId, "switch", PART_SWITCH_REACH_M) ?? -1;
  let brokenConsole = false;
  for (const f of station.plan.fixtures) {
    if (f.deck !== deck) continue;
    if (f.kind !== "power-console") {
      if (
        f.id === targetId &&
        f.room === room &&
        stationFixtureGapM(station.plan, f, spot) <= handM
      )
        return "ok";
      continue;
    }
    const wing = station.plan.wings.find(({ id }) => id === f.wing)!,
      [cx, cy] = wingToStation(wing, f.at);
    if (Math.hypot(cx - x, cy - y) > screenM) continue;
    if (isScreenBroken(ctx.db, stationId, deckId, f.room, "console:" + f.id)) {
      brokenConsole = true;
      continue;
    }
    return "ok";
  }
  return brokenConsole ? "broken" : "far";
}
/** Equipment, or the breaker of a section. */
export function setStationSwitch(
  ctx: Context,
  {
    targetId,
    on,
    expectedRevision,
  }: { targetId: string; on: boolean; expectedRevision: bigint },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor?.connected ? stationPlaceOf(ctx, actor.id) : undefined;
  if (!actor || !place) throw new SenderError("You are not on a station");
  const reach = switchInReach(ctx, actor.id, place, targetId);
  if (reach === "broken") fail(SCREEN_BROKEN_NOTICE);
  if (reach !== "ok") fail("Go to the machine or to a power console first");
  // Testers count as staff until stations have staff.
  if (!stationStaff(ctx.db, actor.owner)) fail("Staff only");
  const current = stepStationPower(ctx, place.stationId);
  if (current && current.row.revision !== expectedRevision)
    fail("Somebody else switched something. Look again");
  changeStationFault(ctx, place.stationId, "off", targetId, !on);
}
/** Cut a line, destroy equipment, or mend it, for tests until damage does it. */
export function operatorSetStationFault(
  ctx: Context,
  args: {
    operationId: string;
    stationId: string;
    kind: string;
    targetId: string;
    present: boolean;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    operation = "set-station-fault",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, operation, request))
    return;
  const kind = FAULTS.find((k) => k === args.kind);
  if (!kind) throw new SenderError("Kind must be off, cut or broken");
  const changed = changeStationFault(
    ctx,
    args.stationId,
    kind,
    args.targetId,
    args.present,
  );
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind: operation,
    request,
    summaryJson: archiveJson({ changed }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ---------------------------------------------------------------------- views

/** The station this account's character visits. Reads the character only when no
 * session says which one plays: that row changes with every step they walk. */
function visitOf(ctx: ViewContext) {
  const { db, sender } = ctx,
    id =
      db.activeCharacterSession.owner.find(sender)?.characterId ??
      activeCharacterFor(db, sender)?.id,
    visit = id === undefined ? undefined : db.stationVisit.characterId.find(id);
  return visit?.owner.isEqual(sender) ? visit : undefined;
}
export function visibleStationSections(ctx: ViewContext) {
  const visit = visitOf(ctx);
  if (!visit) return [];
  const rows = [
    ...ctx.db.stationSectionPower.by_station.filter(visit.stationId),
  ]
    .filter(({ level, motion }) => level !== "mains" || !motion)
    .map(({ sectionId, stationId, level, motion, sinceMicros }) => ({
      sectionId,
      stationId,
      level,
      motion,
      sinceMicros,
    }));
  const lamps = [
    ...(ctx.db.lockCircuit?.by_station.filter(visit.stationId) ?? []),
  ].filter((r) => r.kind === "lights");
  const place = lamps.length && stationPlaceOf(ctx, visit.characterId);
  if (place) {
    const sight = stationSight(ctx, place);
    for (const { stationId, localId, sinceMicros } of lamps)
      if (sight.seesRoom(localId))
        rows.push({
          stationId,
          sectionId: "lamp/" + localId,
          level: "emergency",
          motion: true,
          sinceMicros,
        });
  }
  return rows;
}
/** The lamps of the batteries, for everybody aboard. */
export function visibleStationBatteries(ctx: ViewContext) {
  const { db } = ctx,
    visit = visitOf(ctx),
    row = visit && db.stationPower.stationId.find(visit.stationId),
    station = row && stationStructureOf(ctx, row.stationId),
    net = station && netOf(station);
  if (!row || !net) return [];
  const { stationId } = row;
  return net.services.equipment.flatMap(({ id: deviceId, component }) => {
    const device =
        component.startsWith("battery.") &&
        db.stationPowerDevice.id.find(keyOf(stationId, deviceId)),
      capacityJ = net.capacityJ.get(deviceId);
    if (!device || !capacityJ) return [];
    return [
      {
        deviceId,
        stationId,
        charge: Math.round((device.energyJ / capacityJ) * 100) / 100,
        perSecond: device.rateW / capacityJ,
        sinceMicros: device.rateW ? row.solvedMicros : 0n,
        working: !["off", "broken"].some((kind) =>
          db.stationPowerFault.id.find(`${stationId}/${kind}/${deviceId}`),
        ),
      },
    ];
  });
}
/** Which of the other machines run, for everybody aboard. A row changes with a switch,
 * a fault or a tenth of the load, not while it runs. */
export function visibleStationMachines(ctx: ViewContext) {
  const { db } = ctx,
    visit = visitOf(ctx),
    row = visit && db.stationPower.stationId.find(visit.stationId),
    station = row && stationStructureOf(ctx, row.stationId),
    net = station && netOf(station);
  if (!row || !net) return [];
  const { stationId, generationW, availableW } = row,
    load = availableW ? Math.round((generationW / availableW) * 10) / 10 : 0;
  return net.services.equipment.flatMap(({ id: deviceId, component }) => {
    const family = component.split(".")[0]!,
      device =
        MOVING_MACHINES.has(family) &&
        db.stationPowerDevice.id.find(keyOf(stationId, deviceId));
    if (!device) return [];
    const reactor = family === "reactor",
      whole = !["off", "broken"].some((kind) =>
        db.stationPowerFault.id.find(`${stationId}/${kind}/${deviceId}`),
      );
    return [
      {
        deviceId,
        stationId,
        running: whole && (reactor ? device.running : device.supply > 0),
        load: reactor ? load : 0,
      },
    ];
  });
}
/** The figures of the switch panel, for staff only. */
export function ownStationPower(ctx: ViewContext) {
  const { db } = ctx,
    visit = visitOf(ctx),
    row = visit && db.stationPower.stationId.find(visit.stationId);
  if (!row || !stationStaff(db, ctx.sender)) return [];
  const { services: _, dueMicros: __, cooled: ___, ...totals } = row,
    { stationId } = row;
  return [
    {
      ...totals,
      devices: [...db.stationPowerDevice.by_station.filter(stationId)].map(
        ({ deviceId: id, energyJ, rateW, running, supply }) => ({
          id,
          energyJ,
          rateW,
          running,
          supply,
        }),
      ),
      sections: [...db.stationSectionPower.by_station.filter(stationId)].map(
        ({ sectionId: id, level, reason, demandW, suppliedW }) => ({
          id,
          level,
          reason,
          demandW,
          suppliedW,
        }),
      ),
      faults: [...db.stationPowerFault.by_station.filter(stationId)].map(
        ({ kind, targetId: id }) => ({ kind, id }),
      ),
    },
  ];
}
