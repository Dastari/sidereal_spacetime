/**
 * What is wrong with the ship around the player, worst first, and the clock of a repair by hand
 * (#422). Reads accepted rows only; the server checks reach, material and time again.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import type {
  DroneRepair,
  ShipTrouble,
  ShipTroubleState,
} from "@sidereal/canvas-ui/ship-trouble";
import {
  repairLimits,
  repairsText,
  type StationRepair,
} from "@sidereal/canvas-ui/station-repair";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  COMPARTMENT_PRESSURE,
  isBreathablePressure,
} from "@sidereal/sim/compartment-pressure";
import {
  HAND_REPAIR_ENDS,
  HAND_REPAIR_REACH_M,
  type HandRepairOutcome,
} from "@sidereal/sim/hand-repair";
import { parseBuildTarget } from "@sidereal/sim/ship-build-queue";
import { hullHoles } from "@sidereal/sim/hull-holes";
import {
  planRectToShip,
  prefabComponentDefinition,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import {
  voxelToMetresCenter,
  type VoxelCoord,
} from "@sidereal/sim/ship-voxel-damage";
import type { GlassUse } from "@sidereal/sim/breakable-glass";
import {
  surfaceRepairId,
  type SurfaceImpact,
} from "@sidereal/sim/surface-damage";
import { nearestRoom, partDistanceM, shipSideLabel } from "./ship-repair-fit";

type Prefab = { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
interface DamagedPart {
  objectId: string;
  componentId: string;
  hp: number;
}
export interface ShipReadings {
  prefab: Prefab | undefined;
  /** Of this ship only. */
  parts: Iterable<DamagedPart>;
  cells: Iterable<VoxelCoord & { id: string; integrity: number }>;
  rooms: Iterable<{ compartmentId: string; pressureKpa: number }>;
  routes: Iterable<{ routeId: string; networkKind: string; severed: boolean }>;
  /** What feeds the ship now: a station at the berth, or what is left in the batteries. */
  grid?: { generationW: number; energyJ: number };
  /** Marks and panes in sight. */
  damage?: Iterable<{ id: string; panes: readonly SurfaceImpact[] }>;
  /** Where the player is in the frame of the ship. */
  at?: { x: number; y: number };
}

/** Kinds of parts, what fails with them, and their place in line. */
const PARTS: Readonly<
  Record<
    string,
    readonly [rank: number, effect: string, icon: ShipTrouble["icon"]]
  >
> = {
  reactor: [1, "", "reactor"],
  helm: [2, "Nobody can steer or fire", "helm"],
  "computer-core": [4, "The flight computer is off", "computer"],
  "life-support": [5, "Air is not renewed", "life-support"],
  "thrust-block": [6, "Less thrust", "thruster"],
  "ion-drive": [6, "Less thrust", "thruster"],
  "resonance-drive": [6, "Less thrust", "thruster"],
  rcs: [7, "Turns badly", "thruster"],
  "vtol-thruster": [7, "Turns badly", "thruster"],
  "shield-generator": [8, "No shield", "shield-broken"],
  "shield-emitter": [8, "No shield", "shield-broken"],
  battery: [9, "Less stored power", "power-cell"],
  capacitor: [9, "Less stored power", "power-cell"],
};
const LAST = 10;
/** Air leaves through this many holes faster than life support brings it. */
const LOSING_HOLES =
  (COMPARTMENT_PRESSURE.fullLeakHullCells *
    COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec) /
  COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec;
const metres = (m: number) => (m < 10 ? m.toFixed(1) : m.toFixed(0)) + " m";
const placeOf = (x: number, y: number, distance: number) =>
  `${shipSideLabel(x, y)}${Number.isFinite(distance) ? ` · ${metres(distance)}` : ""}`;
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The list for the plate, worst first: the air where the player stands, the reactor, the helm,
 * other open rooms, then parts and pipes. */
export function shipTroubles(ship: ShipReadings): ShipTrouble[] {
  const { prefab, at, grid } = ship;
  /** Without a reactor. */
  const power =
    grid && grid.generationW > 0
      ? "Power from the station"
      : grid && grid.energyJ > 0
        ? "Battery only"
        : "No power on the ship";
  const found: { rank: number; distance: number; item: ShipTrouble }[] = [];
  const pressures = new Map(
    Array.from(ship.rooms, (r) => [r.compartmentId, r.pressureKpa]),
  );
  // Holes, by room.
  const rooms = new Map<
    string,
    {
      name: string;
      deck: number;
      holes: { id: string; x: number; y: number; d: number }[];
    }
  >();
  for (const cell of hullHoles(ship.cells)) {
    const [x, y] = voxelToMetresCenter(cell);
    const room = nearestRoom(x, y, cell.deckIndex, prefab?.doc),
      key = room?.id ?? `deck-${cell.deckIndex}`;
    let entry = rooms.get(key);
    if (!entry)
      rooms.set(
        key,
        (entry = {
          name: room?.label?.trim() || `Deck ${cell.deckIndex + 1}`,
          deck: cell.deckIndex,
          holes: [],
        }),
      );
    entry.holes.push({
      id: cell.id,
      x,
      y,
      d: at ? Math.hypot(x - at.x, y - at.y) : Infinity,
    });
  }
  for (const [id, { name, deck, holes }] of rooms) {
    holes.sort((a, b) => a.d - b.d);
    const near = holes[0]!,
      kPa = pressures.get(id),
      unsafe = kPa !== undefined && !isBreathablePressure(kPa),
      losing = kPa !== undefined && holes.length > LOSING_HOLES,
      here = !!at && nearestRoom(at.x, at.y, deck, prefab?.doc)?.id === id;
    found.push({
      rank: here ? 0 : 3,
      distance: near.d,
      item: {
        id: `room:${id}`,
        icon: "hull",
        title: `${sentence(name)}: ${holes.length === 1 ? "hole in the hull" : `${holes.length} holes in the hull`}`,
        detail: [
          unsafe
            ? "No air to breathe"
            : kPa === undefined
              ? "Open to space"
              : `${losing ? "Losing air" : "Air holds"}, ${Math.floor(kPa)} kPa`,
          placeOf(near.x, near.y, near.d),
        ].join(" · "),
        danger: unsafe || losing,
        ...(losing &&
          kPa! > COMPARTMENT_PRESSURE.vacuumThresholdKpa && {
            losingAir: true,
          }),
        ...(near.d <= HAND_REPAIR_REACH_M ? { patch: near.id } : { far: true }),
      },
    });
  }
  const objects =
    prefab &&
    new Map(
      prefabShipObjects(prefab.doc, prefab.catalog).map((o) => [o.id, o]),
    );
  const broken = [...ship.parts].filter((p) => p.hp <= 0),
    lost = new Set(broken.map((p) => p.objectId));
  /** Another part of the same kind still does the work. */
  const spare = (kind: (id: string) => boolean) =>
    prefab?.doc.mounts.some(
      (m) => kind(m.component) && !lost.has(`mount:${m.id}`),
    );
  for (const part of broken) {
    const object = objects?.get(part.objectId);
    if (!object) continue;
    const spec = prefabComponentDefinition(
        part.componentId,
        prefab!.catalog.revision,
      ),
      helm = part.componentId.startsWith("console.navigation."),
      kind = helm ? "helm" : (spec?.kind ?? ""),
      [min, , max] = planRectToShip(prefab!.doc, [
        object.min[0],
        object.min[1],
        object.max[0],
        object.max[1],
      ]) as [number, number][];
    const distance = at ? partDistanceM(at, prefab!.doc, object) : Infinity,
      vital =
        (helm && !spare((id) => id.startsWith("console.navigation."))) ||
        (kind === "reactor" && !spare((id) => id.startsWith("reactor.")));
    const [rank, effect, icon] = PARTS[kind] ?? [LAST, "", "wrench"];
    found.push({
      rank: vital || rank > 3 ? rank : LAST,
      distance,
      item: {
        id: part.objectId,
        icon,
        title: `${nameText(spec?.name ?? "Part")}: broken`,
        detail: [
          vital && kind === "reactor"
            ? power
            : vital || rank > 3
              ? effect
              : "Another one still works",
          placeOf((min![0] + max![0]) / 2, (min![1] + max![1]) / 2, distance),
        ]
          .filter(Boolean)
          .join(" · "),
        danger: vital,
        ...(distance <= HAND_REPAIR_REACH_M
          ? { patch: part.objectId }
          : { far: true }),
      },
    });
  }
  // Cracked or broken glass (#3025, #3338); a star in it can wait for the drones.
  // Group panes of one kind and state into a single line aimed at the nearest one.
  const glassNames: Record<GlassUse, readonly [string, string]> = {
    window: ["Window", "Windows"],
    screen: ["Screen", "Screens"],
    case: ["Glass case", "Glass cases"],
    divider: ["Divider", "Dividers"],
    door: ["Door glass", "Door glass"],
    rail: ["Rail glass", "Rail glass"],
    stair: ["Stair glass", "Stair glass"],
    lift: ["Lift glass", "Lift glass"],
  };
  type GlassGroup = {
    use: GlassUse;
    state: "broken" | "cracked";
    count: number;
    distance: number;
    id: string;
    x: number;
    y: number;
  };
  const glassUse = (targetId: string): GlassUse => {
    const colon = targetId.indexOf(":");
    if (colon > 0) {
      const prefix = targetId.slice(0, colon);
      if (prefix in glassNames) return prefix as GlassUse;
    }
    return "window";
  };
  const glassGroups = new Map<string, GlassGroup>();
  for (const row of ship.damage ?? [])
    for (const pane of row.panes) {
      // What mends itself is a station's: its staff replace the glass.
      if (pane.hits < 2 || pane.expiresMs) continue;
      const use = glassUse(pane.targetId),
        state = pane.hits > 2 ? "broken" : "cracked",
        key = `${use}:${state}`,
        { x, y } = pane,
        distance = at ? Math.hypot(x - at.x, y - at.y) : Infinity,
        id = surfaceRepairId(row.id, pane, true),
        group = glassGroups.get(key);
      if (!group) {
        glassGroups.set(key, { use, state, count: 1, distance, id, x, y });
      } else {
        group.count += 1;
        if (
          distance < group.distance ||
          (distance === group.distance && id < group.id)
        ) {
          group.distance = distance;
          group.id = id;
          group.x = x;
          group.y = y;
        }
      }
    }
  for (const group of glassGroups.values()) {
    const [one, many] = glassNames[group.use];
    found.push({
      ...{ rank: LAST, distance: group.distance },
      item: {
        ...{ id: group.id, icon: "wrench", danger: false },
        title:
          group.count === 1
            ? `${one}: ${group.state}`
            : `${many}: ${group.count} ${group.state}`,
        detail: `Takes glass · ${placeOf(group.x, group.y, group.distance)}`,
        ...(group.distance <= HAND_REPAIR_REACH_M
          ? { patch: group.id }
          : { far: true }),
      },
    });
  }
  for (const route of ship.routes)
    if (route.severed)
      found.push({
        rank: LAST + 1,
        distance: Infinity,
        item: {
          id: `route:${route.routeId}`,
          icon: "plug",
          title: `${sentence(route.networkKind)} line: cut`,
          detail: "Splice it in the ship systems",
          danger: false,
        },
      });
  return found
    .sort(
      (a, b) =>
        Number(!!b.item.danger) - Number(!!a.item.danger) ||
        a.rank - b.rank ||
        a.distance - b.distance,
    )
    .map(({ item }) => item);
}

/** The `own_hand_repair` row. */
export interface OwnHandRepairRow {
  characterId: string;
  targetId: string;
  kits: number;
  startedMicros: bigint;
  finishMicros: bigint;
  sequence: bigint;
  outcome: string;
}
interface DroneQueue {
  currentStep: number;
  totalSteps: number;
  currentLabel: string;
  currentTargetJson?: string;
  status: string;
  statusReason: string;
}
/** Queue targets distinguish replacement repairs from refits. Some steps have no target. */
export function repairStep(queue: DroneQueue) {
  const target = parseBuildTarget(queue.currentTargetJson ?? "");
  if (
    target?.kind
      ? target.kind !== "repair-component" && target.kind !== "repair-hull"
      : !queue.currentLabel.startsWith("Repair ") &&
        !queue.currentLabel.startsWith("Replace ") &&
        queue.currentLabel !== "Mend surface"
  )
    return;
  return `${Math.min(queue.currentStep + 1, queue.totalSteps)} of ${queue.totalSteps}`;
}

/** The row for repair drones: how far they are, or that they can be sent. Nothing while they build. */
export function droneRepair(
  queue: DroneQueue | undefined,
  ship: {
    own: boolean;
    docked: boolean;
    mounts: Iterable<{ component: string }>;
    /** What the station asks, at one of its berths. */
    offer?: StationRepair;
  },
): DroneRepair | undefined {
  if (!ship.own) return;
  if (!queue) {
    const { offer } = ship;
    if (offer) {
      const limits = repairLimits(offer, true);
      return offer.affordable
        ? {
            title: limits ? "Partial repair" : "Station drones",
            detail: [repairsText(offer.affordable, offer.repairs), limits]
              .filter(Boolean)
              .join(". "),
            order: "pay",
            credits: offer.credits,
          }
        : {
            title: "Bring material",
            detail: limits,
            order: "send",
          };
    }
    // A station lends its drones; away from it the ship needs a bay of its own.
    const bay = Array.from(ship.mounts).some(({ component }) =>
      component.startsWith("drone-bay."),
    );
    return ship.docked || bay
      ? {
          title: "Repair drones",
          detail: "Supply repair material",
          order: "send",
        }
      : undefined;
  }
  const progress = repairStep(queue);
  if (!progress) return;
  if (queue.status === "active")
    return {
      title: "Drones at work",
      detail: `Repair ${progress}`,
      order: "stop",
    };
  return {
    title: `Drones wait · ${progress}`,
    // The first way is enough here, and the title says already that they wait.
    detail: sentence(
      queue.statusReason.split(" or ")[0]!.replace(/^Waiting for /, ""),
    ),
    waiting: true,
    // They go on by themselves when the shooting ends, or back at their berth.
    order: ["paused_combat", "paused_undocked"].includes(queue.status)
      ? "stop"
      : "resume",
  };
}

/** Turns accepted server times into moments on this device's clock, from when a change arrives; a
 * device clock that is minutes wrong still shows a true wait. */
export function createHandRepairClock(
  now = () => performance.now(),
  wallMicros = () => BigInt(Date.now()) * 1000n,
) {
  let character = "",
    start = 0n,
    sequence = 0n;
  let state: Pick<ShipTroubleState, "work" | "ended"> = {};
  return {
    read(row: OwnHandRepairRow | undefined, characterId: string | undefined) {
      if (!characterId) {
        character = "";
        return (state = {});
      }
      const first = character !== characterId;
      if (first) {
        character = characterId;
        state = {};
        start = 0n;
        sequence = row?.sequence ?? 0n;
      }
      if (!row) return state;
      const patched = state.work?.label === "Patching";
      const begun = row.targetId ? row.startedMicros : 0n;
      if (begun !== start) {
        start = begun;
        if (begun) {
          const from =
            now() -
            (first ? Math.max(0, Number(wallMicros() - begun) / 1000) : 0);
          state = {
            work: {
              label: row.kits ? "Repairing" : "Patching",
              startedAt: from,
              finishAt: from + Number(row.finishMicros - begun) / 1000,
            },
          };
        } else state = {};
      }
      if (row.sequence !== sequence) {
        sequence = row.sequence;
        // A patch only brings the part back to life; say what the rest takes.
        const text =
          patched && row.outcome === "done"
            ? "Patched. Full repair needs patch kits"
            : Object.hasOwn(HAND_REPAIR_ENDS, row.outcome)
              ? HAND_REPAIR_ENDS[row.outcome as HandRepairOutcome]
              : "Repair stopped";
        state = {
          ...state,
          ended: { at: now(), text, good: row.outcome === "done" },
        };
      }
      return state;
    },
  };
}
