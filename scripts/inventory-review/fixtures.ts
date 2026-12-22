/** Invented belongings for review captures. Nothing here reaches a server. */
import type { InventoryState } from "@sidereal/canvas-ui";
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
            item("cell-b", "power-cell", "pockets", 0, 0),
            item("grenade", "grenade", "pockets", 1, 0),
            item("mag-c", "ammo-mag-sidearm", "pockets", 2, 0, 2),
            item("locker-suit", "wardrobe-suit-body", "locker", 0, 0),
            item("locker-pistol", "compact-pistol", "locker", 2, 0),
            item("locker-pack", "field-pack", "locker", 4, 0),
            item("locker-canister", "resource-canister", "locker", 2, 2),
            item("locker-wrench", "wrench", "locker", 0, 4),
            item("locker-boots", "wardrobe-suit-boots", "locker", 4, 4),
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
    ],
    hotbar: full
      ? [
          { slot: 0, itemId: "rhea-hand" },
          { slot: 1, itemId: "multi-tool" },
          { slot: 2, itemId: "scanner" },
        ]
      : [],
    carriedMassKg: bare ? 0 : full ? 23.4 : 9.6,
    carryLimitKg: 45,
  };
}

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
