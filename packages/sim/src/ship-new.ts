/**
 * A new ship from an empty plan (#1491). It starts as the bare hull of a plan. As soon as the hull,
 * a bridge and a way in are there it stands at a free berth, and everything after that is an ordinary
 * change of a ship. Pure: the window shows what the server will do.
 */
import type { Bill } from "@sidereal/content/industry-core";
import type { DroneSpec } from "@sidereal/content/drone-rules";
import { addBill, shipMaterials } from "@sidereal/content/ship-materials";
import {
  deriveInterior,
  prefabPilotChair,
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { stepHaulItems } from "./drone-rules";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import {
  isUnfinishedShip,
  shipBuildProblems,
  STOPS_FLYING,
} from "./ship-build-check";
import {
  buildQueueSteps,
  stepDurationMicros,
  type BuildDroneSpec,
  type BuildQueueStep,
} from "./ship-build-queue";
import type { ShipOrder } from "./ship-order";
import {
  editVessel,
  NEW_SHIP_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "./vessel-edit";
import { designLinesCost } from "./vessel-lines";

export interface FlightNeed {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
  /** What to do about it, in words for the player. */
  readonly hint: string;
  /** Without it there is no ship yet that could stand at a berth. */
  readonly first?: true;
}

const kw = (watts: number) => Math.ceil(watts / 1000).toLocaleString("en-US");

/** What a ship needs before it can fly, in the order in which one builds it. */
export function flightNeeds(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): FlightNeed[] {
  const stats = prefabStats(ship, catalog),
    has = (test: (component: string) => boolean) =>
      ship.mounts.some((m) => test(m.component)),
    locks = new Set(
      ship.rooms
        .filter((r) => r.type === "airlock" && (r.deck ?? 0) === 0)
        .map((r) => r.id),
    ),
    short = -stats.powerBalanceW,
    hot = stats.heatBalanceW,
    // Litres of coolant a second that the pumps of the ship move beyond what its machines ask for.
    flow = ship.mounts.reduce((sum, m) => {
      const fluids = prefabComponentDefinition(
        m.component,
        catalog.revision,
      )?.fluids;
      return (
        sum + (fluids?.coolantSupplyLps ?? 0) - (fluids?.coolantDemandLps ?? 0)
      );
    }, 0);
  return [
    {
      ...{ id: "bridge", label: "Bridge", first: true as const },
      done: !!prefabPilotChair(ship, catalog),
      hint: "Put the bridge into the bow. It is the first of the rooms",
    },
    {
      ...{ id: "computer", label: "Computer core", first: true as const },
      done: has((c) => c.startsWith("computer-core.")),
      hint: "Put a computer core into any room",
    },
    {
      ...{ id: "airlock", label: "Airlock", first: true as const },
      done:
        deriveInterior(ship, 0, catalog).doors.some(
          (d) =>
            d.exterior &&
            d.type === "door.airlock" &&
            (locks.has(d.rooms[0]!) ||
              ship.logic?.devices.some((o) => "door" in o && o.door === d.id)),
        ) && ship.rooms.length > 1,
      hint: "Put an airlock at a straight side of the hull, with rooms from there to the bridge",
    },
    {
      ...{ id: "reactor", label: "Reactor" },
      done: stats.powerGenerationW > 0 && short <= 0,
      hint: stats.powerGenerationW
        ? `Put in a larger reactor or one more, ${kw(short)} kW are missing`
        : "Put in a reactor",
    },
    {
      ...{ id: "fuel", label: "Fuel tank" },
      done: has(
        (c) =>
          (prefabComponentDefinition(c, catalog.revision)?.fluids
            .fuelCapacityL ?? 0) > 0,
      ),
      hint: "Put in a fuel tank. The reactor and the engines need it",
    },
    {
      ...{ id: "engine", label: "Engine" },
      done: stats.thrustN > 0,
      hint: "Put an engine at the stern",
    },
    {
      ...{ id: "thrusters", label: "Thrusters" },
      done: ship.mounts.some(
        (m) => (catalog.get(m.component)?.maneuverThrustN ?? 0) > 0,
      ),
      hint: "Put thrusters outside, to brake and turn",
    },
    {
      ...{ id: "cooling", label: "Cooling" },
      // Nothing gets warm before there are machines.
      done: hot <= 0 && stats.powerGenerationW > 0 && flow >= 0,
      hint:
        hot > 0
          ? `Put radiators outside for ${kw(hot)} kW of heat`
          : stats.powerGenerationW > 0
            ? "Put in a coolant pump. It brings the heat of the machines to the radiators"
            : "Put radiators outside, once the reactor is in",
    },
    {
      ...{ id: "air", label: "Life support" },
      done: has((c) => c.startsWith("life-support.")),
      hint: "Put in life support, so that the air on board stays good",
    },
  ];
}

const notes = new WeakMap<ShipPrefabDocumentV1, string>();
/** What a ship that its owner still builds is short of, or nothing for one that flies. */
export function cannotFlyYet(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string | undefined {
  let note = notes.get(ship);
  if (note === undefined) {
    const open = isUnfinishedShip(ship, catalog)
      ? flightNeeds(ship, catalog).filter((n) => !n.done)
      : [];
    note = open.length
      ? `This ship cannot fly yet. Still missing: ${open.map((n) => n.label.toLowerCase()).join(", ")}`
      : "";
    notes.set(ship, note);
  }
  return note || undefined;
}

/** Why the drones cannot start with this ship. Power, engines and cooling may come later. */
export function newShipProblem(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string | undefined {
  const need = flightNeeds(ship, catalog).find((n) => n.first && !n.done);
  if (need) return `${need.label} is missing. ${need.hint}`;
  return shipBuildProblems(ship, catalog).find((p) => !STOPS_FLYING.has(p.code))
    ?.message;
}

/** Everything in it is new. */
export const newShipOrder = (
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): ShipOrder => ({
  goesIn: vesselPieces(ship, catalog),
  ...{ comesOut: [], moves: [], stays: 0, renamed: [], left: {} },
  needs: addBill(
    { ...shipMaterials(ship, catalog).built },
    designLinesCost(ship, catalog.revision),
  ),
});

/** A new hull gets its colours, its name and its cockpit at once. */
const isHullWork = (c: VesselCommand) =>
  c.do === "hull-add" || c.do === "hull-remove" || c.do === "look";
/** Tiles that the drones set in one go. */
const SECTION_TILES = 24;

const after = (
  ship: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
) => {
  if (!commands.length) return ship;
  const edit = editVessel(ship, commands, {
    catalog,
    profile: NEW_SHIP_PROFILE,
  });
  return edit.ok ? edit.document : undefined;
};

/** The hull in sections from the stern to the bow, and then piece by piece as in any ship. */
export function newShipSteps(
  start: ShipPrefabDocumentV1,
  ship: ShipPrefabDocumentV1,
  commands: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
  drone: BuildDroneSpec,
  droneCount: number,
  required: Readonly<Bill>,
  fleet?: readonly DroneSpec[],
): BuildQueueStep[] {
  const shell = after(start, commands.filter(isHullWork), catalog) ?? start,
    rest = commands.filter((c) => !isHullWork(c)),
    bill = shipMaterials(shell, catalog).built,
    tiles = [...shell.volumes.find((v) => v.kind === "hull" && !v.deck)!.tiles]
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map(({ x, y }) => [x + 0.5, y + 0.5] as const),
    n = Math.max(1, Math.round(tiles.length / SECTION_TILES)),
    left: Bill = { ...required };
  let used = 0;
  const steps = Array.from({ length: n }, (_, i): BuildQueueStep => {
    const part = (q: number) =>
        Math.floor((q * (i + 1)) / n) - Math.floor((q * i) / n),
      materialBill: Bill = {};
    for (const [id, q] of Object.entries(bill)) {
      const share = part(q);
      if (!share) continue;
      materialBill[id] = share;
      left[id] = (left[id] ?? 0) - share;
      if (left[id]! <= 0) delete left[id];
    }
    const units = stepHaulItems(
        materialBill,
        { goesIn: [], comesOut: [], moves: [] },
        {},
        catalog,
      ),
      time = stepDurationMicros(
        ...([units, drone, droneCount, used, undefined, fleet] as const),
      ),
      section = tiles.slice(
        Math.floor((tiles.length * i) / n),
        Math.floor((tiles.length * (i + 1)) / n),
      ),
      middle = (axis: 0 | 1) =>
        section.reduce((sum, t) => sum + t[axis], 0) / section.length;
    used += time.workSeconds;
    return {
      kind: "install",
      label: n > 1 ? `Hull, section ${i + 1} of ${n}` : "Hull",
      commands: [],
      units,
      trips: time.trips,
      workSeconds: time.workSeconds,
      durationMicros: time.durationMicros.toString(),
      materialBill,
      backBill: {},
      targetPlanAt: [middle(0), middle(1)],
      targetExterior: true,
    };
  });
  return rest.length
    ? [
        ...steps,
        ...buildQueueSteps(
          ...([shell, ship, rest, catalog, drone, droneCount, left] as const),
          { fleet, profile: NEW_SHIP_PROFILE, workSecondsUsed: used },
        ),
      ]
    : steps;
}

/** What the drones have built so far, the hull first. */
export const newShipDone = (
  commands: readonly VesselCommand[],
  steps: readonly BuildQueueStep[],
  currentStep: number,
): VesselCommand[] => [
  ...commands.filter(isHullWork),
  ...steps.slice(0, currentStep).flatMap((s) => s.commands),
];

export const newShipSoFar = (
  start: ShipPrefabDocumentV1,
  done: readonly VesselCommand[],
  catalog: PrefabComponentCatalog,
) => after(start, done, catalog) ?? start;
