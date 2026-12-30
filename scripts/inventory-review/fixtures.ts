/** Invented belongings for review captures. Nothing here reaches a server. */
import type { InventoryState } from "@sidereal/canvas-ui";
import { ARMOURY_ENTRIES } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  buildHandheldDisplayPolicy,
  buildSuitLockerPolicy,
  buildWeaponRackPolicy,
  type DisplayFixturePreset,
} from "@sidereal/sim/inventory-slot-policy";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import { GUN_LOCKER_RACK } from "@sidereal/sim/gun-locker";
import { ROSTERS } from "../character-select-review/fixtures";

type Item = InventoryState["items"][number];
type Container = InventoryState["containers"][number];
const item = (
  id: string,
  definitionId: string,
  containerId: string,
  x: number,
  y: number,
  quantity = 1,
  rotated = false,
): Item => ({
  id,
  definitionId,
  containerId,
  equipmentSlot: "",
  x,
  y,
  rotated,
  quantity,
});
const grid = (
  id: string,
  name: string,
  width: number,
  height: number,
  maxMassKg: number,
  extra: Partial<Container> = {},
): Container => ({
  id,
  name,
  width,
  height,
  maxMassKg,
  parentItemId: "",
  kind: "grid",
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  ...extra,
});
export const RHEA = ROSTERS.mixed[0];
/** A container whose places take one kind of thing each. */
const fixture = (
  id: string,
  name: string,
  { width, height, maxMassKg, policy }: DisplayFixturePreset,
) =>
  grid(id, name, width, height, maxMassKg, {
    placementId: "placement-" + id,
    slotPolicy: policy,
    scopedCargo: true,
    carried: false,
  });
const STAND = buildSuitLockerPolicy("suit-mannequin");
/** The set on the figure beside it in the station. */
const SUIT = ARMOURY_ENTRIES.find((e) => e.id === "crew-medic")!;
const onStand = (definitionId: string) => {
  const slot = inventoryDefinition(definitionId)!.equipSlot;
  const { x, y } = STAND.policy.slots.find((s) => s.slotId === slot)!;
  return item("stand-" + slot, definitionId, "stand", x, y);
};
/** A display case, locker or cubby with fixed bays. */
const bays = (
  id: string,
  name: string,
  kind: Parameters<typeof buildHandheldDisplayPolicy>[0],
) => {
  const preset = buildHandheldDisplayPolicy(kind);
  return fixture(id, name, preset);
};

export function fixtureInventory(kind: string): InventoryState {
  const bare = kind === "bare" || kind === "none";
  const worn: Item[] = bare
    ? []
    : [
        ...RHEA.items.map((i) => ({
          ...item(i.id, i.definitionId, "", 0, 0),
          equipmentSlot: i.equipmentSlot as Item["equipmentSlot"],
        })),
        {
          ...item("pack", "field-pack", "", 0, 0),
          equipmentSlot: "back" as const,
        },
      ];
  const full = kind !== "empty" && !bare;
  return {
    revision: "41",
    items: [
      ...worn,
      ...(full
        ? [
            item("carbine", "carbine", "bag", 0, 0),
            item("medkit", "medkit", "bag", 2, 0),
            item("multi-tool", "multi-tool", "bag", 4, 0),
            item("scanner", "scanner", "bag", 2, 2),
            item("cell-a", "power-cell", "bag", 3, 2),
            item("ammo-a", "ammo-mag-carbine", "bag", 4, 2, 3),
            item("ammo-b", "ammo-mag-sidearm", "bag", 5, 2, 4),
            item("plates", "alloy-sheet", "bag", 0, 4, 48),
            item("patches", "patch-kit", "bag", 1, 4, 12),
            item("helmet", "crew-pilot-helmet", "bag", 4, 4),
            item("scarf", "wardrobe-wear-scarf-layover-rare", "bag", 6, 4),
            item("shawl", "wardrobe-wear-shawl-homeport-rare", "bag", 6, 0),
            item("cell-b", "power-cell", "pockets", 0, 0),
            item("grenade", "grenade", "pockets", 1, 0),
            item("mag-c", "ammo-mag-sidearm", "pockets", 2, 0, 2),
            item("locker-suit", "wardrobe-suit-body", "locker", 0, 0),
            item("locker-pistol", "compact-pistol", "locker", 2, 0),
            item("locker-pack", "field-pack", "locker", 4, 0),
            item("locker-canister", "resource-canister", "locker", 2, 2),
            item("locker-wrench", "wrench", "locker", 0, 4),
            item("locker-boots", "wardrobe-suit-boots", "locker", 4, 4),
            item("iron", "iron-ingot", "crate", 0, 2, 10),
            { ...item("iron-two", "iron-ingot", "crate", 1, 2, 8), grade: 2 },
            { ...item("iron-pure", "iron-ingot", "crate", 2, 2, 4), grade: 3 },
            {
              ...item("iron-extra", "iron-ingot", "crate", 3, 2, 10),
              grade: 2,
            },
            item("crate-plates", "alloy-sheet", "crate", 0, 0, 60),
            item("crate-patches", "patch-kit", "crate", 1, 0, 24),
            item("crate-cell", "power-cell", "crate", 2, 0),
            item("crate-medkit", "medkit", "crate", 4, 0),
            item("crate-canister", "resource-canister", "crate", 7, 0),
            item("crate-ammo", "ammo-mag-carbine", "crate", 3, 0, 4),
            item("crate-rifle", "long-rifle", "crate", 10, 0),
            item("case-carbine", "compact-carbine", "case", 0, 0),
            item("case-scanner", "scanner", "case", 0, 2, 1, true),
            item("holder-bottle", "fire-extinguisher", "holder", 0, 0),
            item("rack-rifle", "rifle", "rack", 0, 0),
            item("rack-carbine", "shotgun", "rack", 4, 0),
            item("guns-carbine", "carbine", "guns", 0, 0),
            item("guns-rifle", "long-rifle", "guns", 2, 0),
            item("wall-1", "beam-rifle", "wall", 0, 0),
            item("wall-2", "shotgun", "wall", 4, 0),
            item("wall-3", "rail-rifle", "wall", 0, 2),
            item("wall-4", "heavy-gun", "wall", 4, 2),
            item("wall-5", "pistol", "wall", 0, 4),
            item("wall-6", "heavy-handgun", "wall", 3, 4),
            item("ship-guns-1", "rifle", "ship-guns", 0, 0, 1, true),
            item("ship-guns-2", "shotgun", "ship-guns", 4, 0, 1, true),
            item("ship-guns-3", "ammo-mag-carbine", "ship-guns", 0, 4, 4),
            item("ship-guns-4", "power-cell", "ship-guns", 2, 4, 2),
            ...SUIT.items.map(onStand),
            item("cubby-scanner", "scanner", "cubby", 0, 0),
            item("cubby-tool", "multi-tool", "cubby", 2, 0),
          ]
        : []),
    ],
    containers: [
      ...(bare
        ? []
        : [
            grid("bag", "Field pack", 8, 6, 24, {
              parentItemId: "pack",
              carried: true,
            }),
          ]),
      ...(kind === "none"
        ? []
        : [grid("pockets", "Pockets", 4, 2, 10, { carried: true })]),
      grid("locker", "Suit locker", 8, 6, 120, {
        placementId: "placement-locker",
        scopedCargo: true,
        carried: false,
      }),
      grid("crate", "Cargo crate 4", 12, 8, 400, {
        placementId: "placement-crate",
        scopedCargo: true,
        carried: false,
      }),
      fixture(
        "guns",
        "Gun rack",
        buildWeaponRackPolicy(
          [["weapon.long-gun", "weapon.long-gun", "weapon.long-gun"]],
          true,
        ),
      ),
      fixture(
        "wall",
        "Armoury rack",
        buildWeaponRackPolicy([
          ["weapon.long-gun", "weapon.long-gun"],
          ["weapon.long-gun", "weapon.heavy"],
          ["weapon.sidearm", "weapon.sidearm"],
        ]),
      ),
      fixture("ship-guns", "Gun locker", GUN_LOCKER_RACK),
      fixture("stand", "Suit stand", STAND),
      fixture(
        "holder",
        "Fire extinguisher",
        FITTED_STORAGE["extinguisher-holder"]!,
      ),
      bays("case", "Weapon display", "display-case"),
      bays("rack", "Rifle rack", "equipment-locker"),
      bays("cubby", "Tool cubby", "equipment-cubby"),
      {
        ...grid("tank", "Fuel canister", 1, 1, 60),
        kind: "liquid",
        capacityLitres: 40,
        amountLitres: 26.5,
        liquidType: "Hydrogen",
      },
    ],
    hotbar: full
      ? [
          { slot: 0, itemId: "rhea-hand" },
          { slot: 1, itemId: "multi-tool" },
          { slot: 2, itemId: "scanner" },
        ]
      : [],
    carriedMassKg: bare ? 0 : kind === "heavy" ? 42.9 : full ? 23.4 : 9.6,
    carryLimitKg: 45,
  };
}

/** Dropped items around the player. The far one is out of reach. */
export const LOOT = [
  { id: "loot-medkit", definitionId: "medkit", dx: -90, dy: -40 },
  { id: "loot-plates", definitionId: "alloy-sheet", dx: -60, dy: -26 },
  { id: "loot-carbine", definitionId: "carbine", dx: 60, dy: 10 },
  { id: "loot-helmet", definitionId: "crew-pilot-helmet", dx: 20, dy: 80 },
  { id: "loot-cell", definitionId: "power-cell", dx: 120, dy: -150, far: true },
];
const engine = [
  { label: "Integrity", value: "186 / 240 hp · armour 12", meter: 0.775 },
  { label: "Fuel", value: "72 / 400 L", meter: 0.18 },
  { label: "Size class", value: "Medium" },
  { label: "Location", value: "Exterior · aft" },
  { label: "Mass", value: "1,240 kg" },
  { label: "Power draw", value: "42 kW (idle 6 kW)" },
  { label: "Heat", value: "18 kW" },
  { label: "Thrust", value: "86.0 kN" },
  { label: "Signature grade", value: "Standard" },
  { label: "Thermal / EM", value: "100% / 100%" },
  { label: "Condition", value: "Damaged · 78% function" },
  { label: "State", value: "Powered" },
  { label: "Throttle", value: "35%" },
];
const placing = {
  crate: true,
  pending: false,
  snap: true,
  wall: false,
  issue: "",
  error: "",
};
const crate = {
  placementId: "crate-4",
  name: "Cargo crate 4",
  image: "/assets/ship-objects/freight-r003/cargo-crate-medium.png",
  category: "Storage",
  stats: [
    { label: "Item grid", value: "12 × 8" },
    { label: "Payload limit", value: "400 kg" },
    { label: "Size", value: "2.00 × 1.00 × 1.00 m" },
  ],
  distance: 1.2,
  reachable: true,
  actions: [],
};
/** One selected object of each kind the game describes. */
export const OBJECTS: Record<
  string,
  NonNullable<import("@sidereal/canvas-ui").GameUIState["objectDetails"]>
> = {
  crate: {
    ...crate,
    actions: [
      { id: "open-storage", label: "Open inventory", enabled: true },
      { id: "move-crate", label: "Move crate", enabled: true },
    ],
  },
  couch: {
    placementId: "couch-1",
    name: "Crew couch",
    category: "Seating",
    schematic: { widthM: 2, depthM: 0.9, heightM: 0.85 },
    stats: [{ label: "Seat", value: "Occupied" }],
    distance: 3.4,
    reachable: false,
    actions: [{ id: "sit", label: "Sit on crew couch", enabled: false }],
  },
  engine: {
    placementId: "engine-1",
    name: "Kestrel main engine",
    category: "Propulsion",
    schematic: { widthM: 2, depthM: 3, heightM: 1.8 },
    stats: engine,
    distance: 6.1,
    actions: [{ id: "switch", label: "Switch off", enabled: true }],
  },
  gun: {
    placementId: "gun-1",
    name: "Hailstorm rotary cannon",
    category: "Weapon",
    schematic: { widthM: 1.2, depthM: 2.6, heightM: 0.9 },
    stats: [
      { label: "Integrity", value: "120 / 120 hp", meter: 1 },
      { label: "Damage", value: "14 kinetic x3" },
      { label: "Rate", value: "80/min" },
      { label: "Range", value: "900 m" },
    ],
    fireGroup: 2,
    barrelMode: "rotating",
    canChangeMode: true,
    actions: [],
  },
  contact: {
    placementId: "contact-1",
    name: "Sentinel platform",
    category: "Defense station",
    stats: [
      { label: "Range", value: "1.78 km" },
      { label: "Hull", value: "91%", meter: 0.91 },
      { label: "Shields", value: "38%", meter: 0.38 },
      { label: "Speed", value: "Scan required", unknown: true },
      { label: "Heading", value: "Scan required", unknown: true },
    ],
    status: "Classified",
    summary: "Large scanner unlocks telemetry.",
    actions: [],
  },
  placing: {
    ...crate,
    placement: { ...placing, issue: "Another container is here." },
  },
  failed: {
    ...crate,
    placement: { ...placing, crate: false, error: "Move crew clear first." },
  },
};

const BAYS: Record<
  string,
  { stock: Record<string, number>; job?: string; left?: number }
> = {
  working: {
    stock: {
      "alloy-sheet": 12,
      "pressure-seal": 3,
      "patch-kit": 6,
      "drone-frame": 2,
      "flight-controller": 1,
      microdrive: 1,
      "battery-cell": 4,
    },
    job: "repair-drone",
    left: 24_000,
  },
  parts: { stock: { "alloy-sheet": 2, "patch-kit": 1 } },
  ready: { stock: { "alloy-sheet": 4, "pressure-seal": 4 } },
  full: { stock: { "patch-kit": 64, "alloy-sheet": 8 } },
};
/** A drone bay in the shape the server's own view sends it. */
export function fixtureBay(
  kind: string,
  inventory: InventoryState,
): Partial<InventoryState> {
  const { stock, job, left } =
    BAYS[kind === "stalled" ? "working" : kind] ?? BAYS.working;
  const phases = kind === "full" ? ["docked", "docked"] : ["welding"];
  const bay = {
    deviceId: "bay",
    revision: 1n,
    enabled: kind !== "paused",
    canTransfer: true,
    componentId: "drone-bay.md",
    manufacturing: job ?? "",
    remainingMs: left ?? 0,
    patchCapacity: 64,
    dronesJson: JSON.stringify(
      phases.map((phase, slot) => ({ slot, phase, carryingPatch: false })),
    ),
    stockJson: JSON.stringify(stock),
  };
  const free = inventory.items.filter((i) => i.containerId !== "pockets");
  return {
    repairBays: [bay],
    items: [
      ...free,
      item("parts-sheet", "alloy-sheet", "pockets", 0, 0, 8),
      item("parts-seal", "pressure-seal", "pockets", 1, 0, 5),
      item("parts-drive", "microdrive", "pockets", 2, 0, 2),
    ],
  };
}
