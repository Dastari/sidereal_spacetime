/**
 * The power of a station, with the ship's components, solver and priorities.
 * A ship is solved every 50 ms. A station is solved when something changes: each
 * solve gives the watts in and out of every battery, and the moment when the next
 * battery is full or empty. Until then nothing has to run. Pure; the server keeps
 * the state.
 */
import { turretDraw } from "./mount-draw";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { StationServices } from "@sidereal/content/station-services";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import { powerDevices, stepPower, type PowerDevice } from "./ship-power";
import {
  allocateShipChannelViaRoutes,
  type PersistedServiceRouteInput,
} from "./ship-service-routes";
import type { ShipSystemsInput, ShipSystemsMode } from "./ship-systems";
import type { StationPowerLevel } from "./station-sections";

/** Trunk sizes of the service network catalogue. */
export const STATION_TRUNK_W = {
  SM: 150e3,
  MD: 600e3,
  LG: 2400e3,
  XL: 9600e3,
} as const;
/** Standing loads that are no ship component. Proposed values. */
export const STATION_LOADS = {
  lightsWPerM2: 4,
  servicesWPerM2: 10,
  doorW: 300,
  liftW: { stair: 0, lift: 8e3, "goods-lift": 20e3, hoist: 5e3 },
} as const;
/** Ship order: 0 life support, 1 doors and cooling, 2 sensors, 3 shields,
 * 4 engines, 5 weapons, 6 the rest. */
const LOADS = { motion: 1, lights: 2, services: 6 } as const;
type LoadKind = keyof typeof LOADS;
export const stationBreakerId = (sectionId: string) => `breaker:${sectionId}`;
const sectionNode = (sectionId: string) => `section:${sectionId}`;
const loadId = (sectionId: string, kind: LoadKind) =>
  `load:${sectionId}:${kind}`;
/** The flow rules of ships take 128 at once. */
const MAX_LOADS = 120;
const ENOUGH = 0.5;

export interface StationPowerNet {
  services: StationServices;
  devices(mode: ShipSystemsMode): readonly PowerDevice[];
  /** Nodes and lines of the power network, breakers included. */
  nodes: string[];
  lines: PersistedServiceRouteInput[];
  /** Everything that can be switched: equipment and breakers. */
  switches: ReadonlySet<string>;
  routes: ReadonlySet<string>;
  capacityJ: ReadonlyMap<string, number>;
  /** Weapons among the equipment. */
  guns: ReadonlySet<string>;
}
export interface StationDeviceState {
  id: string;
  energyJ: number;
  /** Joules a second into (or out of) it until the next solve. */
  rateW: number;
  running: boolean;
}
/** What the server remembers between solves. */
export interface StationPowerState {
  devices: ReadonlyMap<string, StationDeviceState>;
  /** Equipment switched off and breakers opened. */
  off: ReadonlySet<string>;
  /** Cut lines, by route id. */
  cut: ReadonlySet<string>;
  /** Destroyed equipment. */
  broken: ReadonlySet<string>;
  mode: ShipSystemsMode;
  /** What production lines draw now, by section, on top of its rooms (#565). */
  linesW?: ReadonlyMap<string, number>;
}
export type StationPowerReason = "breaker" | "no-feed" | "shed";
export interface StationSectionPower {
  level: StationPowerLevel;
  motion: boolean;
  reason?: StationPowerReason;
  demandW: number;
  suppliedW: number;
}
export interface StationPowerSolve {
  devices: Map<string, StationDeviceState>;
  /** Part of its demand that each device and load gets, 0..1. */
  supply: Record<string, number>;
  sections: Map<string, StationSectionPower>;
  /** The coolant loop carries heat away: see `stationCooled`. */
  cooled: boolean;
  generationW: number;
  /** What the running reactors could give. */
  availableW: number;
  demandW: number;
  storedJ: number;
  /** Seconds until a battery is full or empty. Undefined: nothing will change. */
  nextS: number | undefined;
}

export function compileStationPower(
  plan: StationPlan,
  services: StationServices,
): StationPowerNet {
  const catalog = shipComponentCatalogFor(services.catalog),
    known = new Map(catalog.components.map((c) => [c.id, c]));
  for (const { id, component } of services.equipment)
    if (!known.has(component))
      throw new Error(`${id}: unknown component ${component}`);
  const input: ShipSystemsInput = {
    catalog,
    hull: {
      id: `station:${plan.id}:r${plan.revision}`,
      sizeClass: "XL",
      massKg: 0,
      lengthM: 1,
      beamM: 1,
      heightM: 1,
      decks: 1,
      passiveHeatRejectionKw: 0,
      hardpoints: [],
    },
    components: services.equipment.map((e) => ({
      mountDraw: e.arm ? turretDraw(known.get(e.component)!) : undefined,
      id: e.id,
      componentId: e.component,
      position: [e.at[0], e.at[1], 0],
      quarterTurns: e.quarterTurns,
      reflected: false,
      hardpointId: null,
    })),
  };
  const rooms = new Map(plan.rooms.map((room) => [room.id, room])),
    loads: PowerDevice[] = [];
  for (const { id, rooms: fed } of services.sections) {
    let area = 0,
      services_ = 0;
    for (const room of fed) {
      const [x0, y0, x1, y1] = rooms.get(room)!.rect,
        m2 = (x1 - x0) * (y1 - y0);
      area += m2;
      if (rooms.get(room)!.kind !== "bay")
        services_ += m2 * STATION_LOADS.servicesWPerM2;
      services_ += (services.roomLoadKw[room] ?? 0) * 1000;
    }
    const inside = new Set(fed),
      dock = plan.links.filter(({ stops }) =>
        stops.some(({ room }) => inside.has(room)),
      );
    const watts: Record<LoadKind, number> = {
      lights: area * STATION_LOADS.lightsWPerM2,
      services: services_,
      motion:
        // Each side of a door carries half of it.
        (plan.doors.flatMap(({ a, b }) => [a, b]).filter((r) => inside.has(r))
          .length *
          STATION_LOADS.doorW) /
          2 +
        dock.reduce((sum, { kind }) => sum + STATION_LOADS.liftW[kind], 0),
    };
    for (const kind of Object.keys(LOADS) as LoadKind[])
      loads.push({
        id: loadId(id, kind),
        definition: `station-load.${kind}`,
        alive: true,
        demandW: watts[kind],
        idleW: 0,
        generationW: 0,
        capacityJ: 0,
        dischargeW: 0,
        chargeW: 0,
        priority: LOADS[kind],
      });
  }
  const line = (
    id: string,
    from: string,
    to: string,
    capacityPerSecond: number,
  ): PersistedServiceRouteInput => ({
    routeId: id,
    deckId: "station",
    networkKind: "power",
    fromNodeId: from,
    toNodeId: to,
    waypoints: [],
    severed: false,
    capacityPerSecond,
  });
  const behind = new Map(
    services.equipment.flatMap((e) => (e.section ? [[e.id, e] as const] : [])),
  );
  // A machine behind a breaker hangs on the section, not on its board.
  const end = (id: string, other: string) => {
    const machine = behind.get(other);
    return machine && machine.board === id ? sectionNode(machine.section!) : id;
  };
  const lines = [
    ...services.routes
      .filter(({ channel }) => channel === "power")
      .map(({ id, from, to, trunk }) =>
        line(id, end(from, to), end(to, from), STATION_TRUNK_W[trunk]),
      ),
    ...services.sections.map(({ id, board, breakerKw }) =>
      line(stationBreakerId(id), board, sectionNode(id), breakerKw * 1000),
    ),
    ...services.sections.flatMap(({ id }) =>
      (Object.keys(LOADS) as LoadKind[]).map((kind) =>
        line(
          `wire:${id}:${kind}`,
          sectionNode(id),
          loadId(id, kind),
          STATION_TRUNK_W.XL,
        ),
      ),
    ),
  ];
  const byMode = new Map<ShipSystemsMode, readonly PowerDevice[]>();
  const devices = (mode: ShipSystemsMode) => {
    let list = byMode.get(mode);
    if (!list)
      byMode.set(
        mode,
        (list = [...powerDevices(input, mode, "station"), ...loads]),
      );
    return list;
  };
  const drawing = devices("combat").filter(({ demandW }) => demandW > 0);
  if (drawing.length > MAX_LOADS)
    throw new Error(`${plan.id} has more than ${MAX_LOADS} power users`);
  return {
    services,
    devices,
    nodes: [
      ...services.nodes.map(({ id }) => id),
      ...services.sections.map(({ id }) => sectionNode(id)),
      ...services.equipment.map(({ id }) => id),
      ...loads.map(({ id }) => id),
    ],
    lines,
    switches: new Set([
      ...services.equipment
        .filter(
          ({ component }) =>
            known.get(component)!.power.peakKw > 0 ||
            /^(battery|solar-array)\./.test(component),
        )
        .map(({ id }) => id),
      ...services.sections.map(({ id }) => stationBreakerId(id)),
    ]),
    routes: new Set(services.routes.map(({ id }) => id)),
    guns: new Set(
      services.equipment
        .filter(({ component }) => known.get(component)!.weapon)
        .map(({ id }) => id),
    ),
    capacityJ: new Map(
      devices("combat")
        .filter(({ capacityJ }) => capacityJ > 0)
        .map(({ id, capacityJ }) => [id, capacityJ]),
    ),
  };
}

/** A new station: everything on, batteries full, reactors running. */
export const freshStationPower = (net: StationPowerNet): StationPowerState => ({
  devices: new Map(
    net
      .devices("industry")
      .filter((d) => d.capacityJ > 0 || d.generationW > 0)
      .map(({ id, capacityJ, generationW }) => [
        id,
        { id, energyJ: capacityJ, rateW: 0, running: generationW > 0 },
      ]),
  ),
  off: new Set(),
  cut: new Set(),
  broken: new Set(),
  mode: "industry",
});

/** Charge after some seconds of the rates of the last solve. */
export function advanceStationPower(
  net: StationPowerNet,
  state: StationPowerState,
  seconds: number,
): StationPowerState {
  if (!(seconds > 0)) return state;
  const devices = new Map(state.devices);
  for (const [id, device] of devices)
    if (device.rateW)
      devices.set(id, {
        ...device,
        energyJ: Math.min(
          net.capacityJ.get(id) ?? 0,
          Math.max(0, device.energyJ + device.rateW * seconds),
        ),
      });
  return { ...state, devices };
}

/** Groups of ends that one kind of line still joins. */
export function stationIslands(
  net: StationPowerNet,
  channel: "power" | "data" | "coolant" | "fuel" | "ventilation",
  state: Pick<StationPowerState, "off" | "cut">,
): string[][] {
  const lines =
    channel === "power"
      ? net.lines
      : net.services.routes
          .filter((route) => route.channel === channel)
          .map(({ id, from, to }) => ({
            routeId: id,
            deckId: "station",
            networkKind: "power" as const,
            fromNodeId: from,
            toNodeId: to,
            waypoints: [],
            severed: false,
          }));
  return allocateShipChannelViaRoutes({
    channel: "power",
    nodeIds: net.nodes,
    routes: withCuts(lines, state),
    supplies: [],
    demands: [],
    seconds: 1,
  }).islands;
}
const withCuts = (
  lines: readonly PersistedServiceRouteInput[],
  { off, cut }: Pick<StationPowerState, "off" | "cut">,
) =>
  lines.map((line) =>
    cut.has(line.routeId) || off.has(line.routeId)
      ? { ...line, severed: true }
      : line,
  );

/** A pump that runs and a whole radiator on one loop of coolant lines. */
function stationCooled(
  net: StationPowerNet,
  state: StationPowerState,
  supply: Readonly<Record<string, number>>,
) {
  const all = net.services.equipment;
  const pumps = new Set(
    all
      .filter(
        ({ id, component }) =>
          component.startsWith("coolant-pump.") && (supply[id] ?? 0) >= ENOUGH,
      )
      .map(({ id }) => id),
  );
  const radiators = new Set(
    all
      .filter(
        ({ id, component }) =>
          component.startsWith("radiator.") && !state.broken.has(id),
      )
      .map(({ id }) => id),
  );
  return stationIslands(net, "coolant", state).some(
    (ids) =>
      ids.some((id) => pumps.has(id)) && ids.some((id) => radiators.has(id)),
  );
}

export function solveStationPower(
  net: StationPowerNet,
  state: StationPowerState,
): StationPowerSolve {
  const { off, broken } = state;
  // As on ships: a reactor burns only while a line joins it to a fuel tank.
  const fuelled = new Set<string>();
  const component = new Map(
    net.services.equipment.map((e) => [e.id, e.component]),
  );
  for (const island of stationIslands(net, "fuel", state))
    if (
      island.some(
        (id) => component.get(id)?.startsWith("fuel-tank.") && !broken.has(id),
      )
    )
      for (const id of island) fuelled.add(id);
  const linesW = new Map(
    [...(state.linesW ?? [])].map(([id, w]) => [loadId(id, "services"), w]),
  );
  const devices = net.devices(state.mode).map((device) => {
    const more = linesW.get(device.id);
    const d = more ? { ...device, demandW: device.demandW + more } : device;
    const starved =
      component.get(d.id)?.startsWith("reactor.") && !fuelled.has(d.id);
    if (broken.has(d.id))
      return { ...d, alive: false, demandW: 0, generationW: 0 };
    return off.has(d.id) || starved
      ? // Isolated: it keeps its charge, and gives and takes nothing.
        {
          ...d,
          demandW: 0,
          idleW: 0,
          generationW: 0,
          dischargeW: 0,
          chargeW: 0,
        }
      : d;
  });
  const previous = devices.map(({ id, capacityJ }) => {
    const old = state.devices.get(id);
    return {
      id,
      uuid: id,
      energyJ: Math.min(old?.energyJ ?? 0, capacityJ),
      running: old?.running ?? false,
    };
  });
  const before = new Map(previous.map((p) => [p.id, p])),
    lines = withCuts(net.lines, state);
  const flow = allocateShipChannelViaRoutes({
    channel: "power",
    nodeIds: net.nodes,
    routes: lines,
    supplies: devices.flatMap((d) => {
      const old = before.get(d.id)!,
        availableQuantity =
          (old.running ? Math.max(0, d.generationW - d.idleW) : 0) +
          (d.alive ? Math.min(old.energyJ, d.dischargeW) : 0);
      return availableQuantity > 0 ? [{ portId: d.id, availableQuantity }] : [];
    }),
    demands: devices
      .filter((d) => d.alive && d.demandW > 0 && d.generationW === 0)
      .map((d) => ({
        portId: d.id,
        requestedQuantity: d.demandW,
        priority: 255 - d.priority,
      })),
    seconds: 1,
  });
  // What a narrow trunk or breaker holds back is never drawn from a battery.
  const reach = (d: PowerDevice) =>
    d.generationW > 0 || d.demandW <= 0
      ? 1
      : (flow.deliveredFraction[d.id] ?? 0);
  const result = stepPower(
    devices.map((d) => {
      const part = reach(d);
      return part < 1 ? { ...d, demandW: d.demandW * part } : d;
    }),
    flow.islands
      .map((ids) => ({
        channel: "power" as const,
        members: ids.filter((id) => before.has(id)),
      }))
      .filter(({ members }) => members.length),
    previous,
    1,
  );
  const after = new Map(result.devices.map((d) => [d.id, d]));
  const supply: Record<string, number> = {};
  for (const d of devices)
    supply[d.id] =
      off.has(d.id) || !d.alive
        ? 0
        : Math.min(reach(d), 1) *
          (reach(d) > 0 ? (result.supply[d.id] ?? 0) : 0);

  const next = new Map<string, StationDeviceState>();
  let nextS: number | undefined;
  const soon = (seconds: number) => {
    if (nextS === undefined || seconds < nextS) nextS = seconds;
  };
  for (const d of devices) {
    const old = before.get(d.id)!,
      now = after.get(d.id)!;
    if (!(d.capacityJ > 0) && !state.devices.has(d.id)) continue;
    // A broken battery loses its charge at once.
    const energyJ = d.alive ? old.energyJ : 0,
      rateW = d.alive ? now.energyJ - old.energyJ : 0;
    next.set(d.id, { id: d.id, energyJ, rateW, running: now.running });
    if (now.running !== old.running) soon(1);
    if (rateW > 0) soon(Math.max(1, (d.capacityJ - energyJ) / rateW));
    if (rateW < 0) soon(Math.max(1, energyJ / -rateW));
  }

  const byId = new Map(devices.map((d) => [d.id, d])),
    islandOf = new Map(
      flow.islands.flatMap((ids) => ids.map((id) => [id, ids] as const)),
    );
  const source = (id: string) => {
    const d = byId.get(id);
    return (
      !!d &&
      ((d.generationW > 0 && !!after.get(id)?.running) ||
        (d.dischargeW > 0 && before.get(id)!.energyJ > 0))
    );
  };
  const sections = new Map<string, StationSectionPower>();
  for (const { id } of net.services.sections) {
    const watts = (kind: LoadKind) => byId.get(loadId(id, kind))!.demandW,
      // A section without machines or lifts goes by its lights.
      got = (kind: LoadKind) =>
        supply[loadId(id, watts(kind) > 0 ? kind : "lights")] ?? 0,
      kinds = Object.keys(LOADS) as LoadKind[];
    const level: StationPowerLevel =
        got("lights") < ENOUGH
          ? "emergency"
          : got("services") < ENOUGH
            ? "low"
            : "mains",
      motion = got("motion") >= ENOUGH;
    sections.set(id, {
      level,
      motion,
      demandW: kinds.reduce((sum, kind) => sum + watts(kind), 0),
      suppliedW: kinds.reduce((sum, kind) => sum + watts(kind) * got(kind), 0),
      ...(level === "mains"
        ? {}
        : {
            reason: off.has(stationBreakerId(id))
              ? ("breaker" as const)
              : (islandOf.get(sectionNode(id)) ?? []).some(source)
                ? ("shed" as const)
                : ("no-feed" as const),
          }),
    });
  }
  return {
    devices: next,
    supply,
    sections,
    cooled: stationCooled(net, state, supply),
    generationW: result.networks.reduce((sum, n) => sum + n.generationJ, 0),
    availableW: devices.reduce(
      (sum, d) => sum + (after.get(d.id)!.running ? d.generationW : 0),
      0,
    ),
    demandW: devices.reduce((sum, d) => sum + d.demandW, 0),
    storedJ: [...next.values()].reduce((sum, d) => sum + d.energyJ, 0),
    nextS,
  };
}

/** The sections as they were from this moment on. */
export interface StationPowerStep {
  atS: number;
  sections: StationPowerSolve["sections"];
  cooled: boolean;
}
/** A station nobody looked at for a week catches up in this many steps at most. */
const MAX_STEPS = 64;
/**
 * From the last solve on, through every moment until now when a battery was full
 * or empty. `nextS` is that of the last solve. Without such a moment there is no
 * new solve and nothing has to be written. The state is that of `atS`.
 */
export function settleStationPower(
  net: StationPowerNet,
  state: StationPowerState,
  nextS: number | undefined,
  elapsedS: number,
): {
  state: StationPowerState;
  solve?: StationPowerSolve;
  atS: number;
  /** Every solve on the way, oldest first; the last one is `solve`. */
  steps: StationPowerStep[];
} {
  let atS = 0,
    solve: StationPowerSolve | undefined;
  const steps: StationPowerStep[] = [];
  for (
    let i = 0;
    i < MAX_STEPS && nextS !== undefined && atS + nextS <= elapsedS;
    i++
  ) {
    atS += nextS;
    solve = solveStationPower(net, advanceStationPower(net, state, nextS));
    state = { ...state, devices: solve.devices };
    steps.push({ atS, sections: solve.sections, cooled: solve.cooled });
    ({ nextS } = solve);
  }
  return { state, solve, atS, steps };
}
/** Something is switched, cut or broken at `elapsedS` after the last solve. */
export function changeStationPower(
  net: StationPowerNet,
  state: StationPowerState,
  nextS: number | undefined,
  elapsedS: number,
  change: Partial<
    Pick<StationPowerState, "off" | "cut" | "broken" | "mode" | "linesW">
  >,
): { state: StationPowerState; solve: StationPowerSolve } {
  const settled = settleStationPower(net, state, nextS, elapsedS),
    now = {
      ...advanceStationPower(net, settled.state, elapsedS - settled.atS),
      ...change,
    },
    solve = solveStationPower(net, now);
  return { state: { ...now, devices: solve.devices }, solve };
}
