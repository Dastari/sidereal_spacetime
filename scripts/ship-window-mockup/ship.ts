/** The class L ship of the designs: its real plan and the game's own readings. Taken from the owner's window are mass,
 * thrust, power, heat and battery. `SAMPLE` holds what exists in the game but was not in that window. */
import { prefabById } from "@sidereal/content/prefabs";
import {
  placeMount,
  prefabOrigin,
  volumeGeometry,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  readControl,
  type ControlReading,
} from "@sidereal/sim/component-control";
import {
  addComponentSignature,
  hullSignature,
  resolveSignal,
} from "@sidereal/sim/sensor-signature";
import { flightReading } from "../../apps/client/src/flight-diagnostics";
import type { KitIcon } from "../../packages/canvas-ui/src/kit/display";

export const doc = prefabById("fed.l.bastion-plan")!;
const catalog = defaultPrefabComponentCatalog();
const defs = new Map(
  shipComponentCatalogFor(catalog.revision).components.map((d) => [d.id, d]),
);
export const def = (component: string) => defs.get(component)!;
const volumes = doc.volumes.map(volumeGeometry);
const [, middle] = prefabOrigin(doc);
export type Box = readonly [u0: number, v0: number, u1: number, v1: number];
export const rooms = doc.rooms.map((r) => ({
  id: r.id,
  label: r.label,
  box: (r as unknown as { rect: Box }).rect,
}));

export const SAMPLE = {
  fuel: 0.72,
  ammo: {
    "railgun.lg": [18, 24],
    "missile-pod.md": [24, 32],
    "flak-cannon.md": [640, 800],
    "point-defense.md": [1200, 1200],
  } as Record<string, [number, number]>,
};

export type GroupId =
  | "weapons"
  | "shields"
  | "engines"
  | "power"
  | "cooling"
  | "cargo"
  | "bridge"
  | "crew"
  | "lights";
export const GROUPS: readonly {
  id: GroupId;
  name: string;
  icon: KitIcon;
  kinds: readonly string[];
}[] = [
  {
    id: "weapons",
    name: "Weapons",
    icon: "guns",
    kinds: [
      "railgun.lg",
      "missile-pod.md",
      "flak-cannon.md",
      "point-defense.md",
    ],
  },
  {
    id: "shields",
    name: "Shields",
    icon: "shield",
    kinds: ["shield-generator.lg", "shield-emitter.lg"],
  },
  {
    id: "engines",
    name: "Engines and fuel",
    icon: "thruster",
    kinds: ["ion-drive.xl", "thrust-block.lg", "rcs.md", "fuel-tank.lg"],
  },
  {
    id: "power",
    name: "Power",
    icon: "bolt",
    kinds: ["reactor.lg", "battery.lg", "capacitor.lg"],
  },
  {
    id: "cooling",
    name: "Cooling",
    icon: "snowflake",
    kinds: ["radiator.lg", "coolant-pump.lg"],
  },
  {
    id: "cargo",
    name: "Cargo and tractor beam",
    icon: "cargo",
    kinds: [
      "tractor-projector.md",
      "drone-bay.lg",
      "cargo-door.4m",
      "airlock.exterior.md",
    ],
  },
  {
    id: "bridge",
    name: "Bridge and sensors",
    icon: "helm",
    kinds: [
      "console.navigation.sm",
      "console.command.sm",
      "console.fire-control.sm",
      "console.sensor.sm",
      "console.engineering.sm",
      "computer-core.lg",
      "sensor-dish.md",
      "relay-beacon.sm",
    ],
  },
  {
    id: "crew",
    name: "Air and crew",
    icon: "life-support",
    kinds: ["life-support.lg", "hydroponics.sm", "crew-bunk.sm"],
  },
  {
    id: "lights",
    name: "Lights",
    icon: "headlights",
    kinds: ["front-light.md", "front-light.sm", "spot-light.md"],
  },
];
/** One plain sentence for each kind: what it does for the player. */
export const DOES: Record<string, string> = {
  "railgun.lg":
    "One heavy shot, up to 4.2 km. Every shot takes a pulse from the capacitor.",
  "missile-pod.md": "Fires eight missiles at once, up to 4 km.",
  "flak-cannon.md": "Bursts against small craft and missiles, up to 800 m.",
  "point-defense.md": "Shoots down missiles by itself, up to 800 m.",
  "shield-generator.lg": "Makes the shield and fills it again after a hit.",
  "shield-emitter.lg": "Spreads the shield round the whole hull.",
  "ion-drive.xl": "Main engine. Saves fuel, needs much power.",
  "thrust-block.lg": "Main engine. Answers at once, needs more fuel.",
  "rcs.md": "Turns the ship and moves it sideways.",
  "fuel-tank.lg": "Fuel for the engines and the reactors.",
  "reactor.lg": "Makes up to 1,800 kW for the ship.",
  "battery.lg": "Keeps the ship running when the reactors stop.",
  "capacitor.lg": "Quick store for shields and heavy guns.",
  "radiator.lg": "Gives up to 400 kW of heat away into space.",
  "coolant-pump.lg": "Carries the heat of the machines to the radiators.",
  "tractor-projector.md":
    "Brings scrap and crates into your hold, from up to 220 m away.",
  "drone-bay.lg": "Home of four drones that repair the ship and fetch scrap.",
  "cargo-door.4m": "Opens the hold to the outside, 4 m wide.",
  "airlock.exterior.md": "The way out in a suit, without losing the air.",
  "console.navigation.sm": "You fly the ship from here.",
  "console.command.sm": "Orders for the crew and the fleet.",
  "console.fire-control.sm": "Aims and fires the guns.",
  "console.sensor.sm": "Reads what the sensors find.",
  "console.engineering.sm": "Switches and repairs for the whole ship.",
  "computer-core.lg": "Steers the engines. Without it nobody can fly.",
  "sensor-dish.md": "Finds ships up to 6 km away.",
  "relay-beacon.sm": "Radio over long distances.",
  "life-support.lg": "Makes the air you breathe aboard.",
  "hydroponics.sm": "Grows food, and gives a little air.",
  "crew-bunk.sm": "A bed. You wake up here.",
  "front-light.md": "Lights up what lies ahead.",
  "front-light.sm": "Lights up what lies ahead.",
  "spot-light.md": "A lamp that follows your view.",
};

export interface Part {
  id: string;
  kind: string;
  name: string;
  group: GroupId;
  attach: string;
  box: Box;
  /** -1 port, 0 middle, 1 starboard */
  side: -1 | 0 | 1;
  place: string;
}
const ROOM: Record<string, string> = {
  cargo: "cargo hold",
  captain: "captain's cabin",
  "port way": "port corridor",
  "starboard way": "starboard corridor",
};
const low = (t: string) => ROOM[t.toLowerCase()] ?? t.toLowerCase();
const mid = ([a, b, c, d]: Box) => [(a + c) / 2, (b + d) / 2] as const;
const over = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
/** Where it is, in the words of somebody who looks for it. Worked out from the plan, so it holds for every ship. */
function placeOf(attach: string, box: Box) {
  const [u, v] = mid(box),
    side =
      v > middle + 0.6
        ? "port side"
        : v < middle - 0.6
          ? "starboard side"
          : "in the middle",
    end = u > 31 ? "at the bow" : u < 8 ? "at the stern" : "",
    under = rooms
      .filter((r) => over(r.box, box) > 0.6)
      .map((r) => low(r.label));
  if (attach === "interior") {
    const room = rooms.find((r) => over(r.box, box) > 0)!;
    return `Inside, ${low(room.label)}, ${side}`;
  }
  if (attach === "top")
    return `On the roof, ${side}${under.length ? `, above the ${[...new Set(under)].slice(0, 2).join(" and the ")}` : ""}`;
  if (attach === "edge") {
    const near = rooms
      .map((r) => ({ r, d: Math.hypot(mid(r.box)[0] - u, mid(r.box)[1] - v) }))
      .sort((a, b) => a.d - b.d)[0]!.r;
    return `Outer wall, ${side}, at the ${low(near.label)}`;
  }
  return u < 8 && Math.abs(v) < 7
    ? `Outside at the stern, ${side}`
    : `Outside, ${side}${end ? ", " + end : u > 24 ? ", near the bow" : ", halfway"}`;
}
export const parts: readonly Part[] = doc.mounts.map((m) => {
  const box = placeMount(m, catalog.get(m.component), volumes, doc).rect as Box,
    v = mid(box)[1];
  return {
    ...{
      id: m.id,
      kind: m.component,
      name: def(m.component).name,
      attach: m.attach,
      box,
    },
    group: GROUPS.find((g) => g.kinds.includes(m.component))!.id,
    side: v > 0.6 ? -1 : v < -0.6 ? 1 : 0,
    place: placeOf(m.attach, box),
  };
});
export const part = (id: string) => parts.find((p) => p.id === id)!;
export const ofKind = (kind: string) => parts.filter((p) => p.kind === kind);

export type StateId = "well" | "damaged" | "dark" | "fight";
/** The game's own words for every part, in each of the shown states. */
export function readings(state: StateId): ReadonlyMap<string, ControlReading> {
  const given = parts.map((p) => {
    const d = def(p.kind),
      generates = d.power.generationKw > 0;
    return {
      id: p.id,
      component: p.kind,
      name: p.name,
      on: true,
      destroyed: state === "damaged" && p.id === "rcs-e",
      performance: state === "damaged" && p.id === "rad-5" ? 0.55 : undefined,
      running: generates ? state !== "dark" : undefined,
      energyJ:
        d.power.storageKwh *
        3.6e6 *
        (state === "dark"
          ? 0
          : state === "fight" && p.kind === "capacitor.lg"
            ? 0.43
            : 1),
      supply: state === "dark" ? 0 : 1,
    };
  });
  return new Map(
    readControl(catalog.revision, given, []).map((r) => [r.id, r]),
  );
}

const MASS = 168_160;
const a = (kn: number) => (kn * 1000) / MASS;
export function flight(state: StateId = "well") {
  const dark = state === "dark";
  return flightReading(
    { doc, catalog },
    { id: "ship", vx: 0, vy: 0, omega: 0 },
    {
      massKg: MASS,
      centerX: 0.11,
      centerY: -4.11,
      inertiaKgM2: 2.877e7,
      status: "ready",
    },
    {
      forward: a(903.3),
      reverse: a(504.5),
      left: a(1210),
      right: a(1210),
      angularPositive: 0.82,
      angularNegative: 0.82,
    } as never,
    {
      generationW: dark ? 0 : 246_700,
      demandW: 246_700,
      energyJ: dark ? 0 : 163.5 * 3.6e6,
      corePowered: !dark,
      brownout: dark,
    } as never,
    [],
    [],
    [],
    state === "damaged" ? [{ objectId: "mount:rcs-e", hp: 0 }] : [],
  );
}
/** What the groups add to the picture that others have of the ship, as `sensor-signature` counts it. */
export function loudness() {
  const total = hullSignature(),
    load = 1;
  const by = parts.map((p) => {
    const one = { thermal: 0, em: 0, mass: 0 };
    const d = def(p.kind);
    addComponentSignature(one, d, 1, d.propulsion ? 0 : d.weapon ? 0 : load, 0);
    total.thermal += one.thermal;
    total.em += one.em;
    total.mass += one.mass;
    return { part: p, sum: one.thermal + one.em + one.mass, ...one };
  });
  return { total, by, seen: resolveSignal(total, 1) };
}
