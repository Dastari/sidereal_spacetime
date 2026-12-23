import { inventoryDefinition } from "./inventory";
import { itemModel } from "./item-models";

export const fixtures = {
  case: { name: "Display case", capacity: 3 },
  locker: { name: "Tall locker", capacity: 4 },
  cubby: { name: "Compact rack", capacity: 9 },
} as const;
export type Fixture = keyof typeof fixtures;
export type Displays = Record<Fixture, readonly (string | null)[]>;

const assortment = [
  "rifle",
  "compact-carbine",
  "beam-rifle",
  "rail-rifle",
  "shotgun",
  "medkit",
  "scanner",
  "multi-tool",
  "stun-gun",
  "flashlight",
  "sample-scanner",
  "repair-tool",
];
// Demo stock is local to the studio. Keep identity separate from art and
// definition IDs so two copies of a model can occupy different positions.
export const samples = [
  ...assortment,
  "rifle",
  "pistol",
  "scanner",
  "beam-rifle",
].map((definition, i) => {
  const d = inventoryDefinition(definition);
  const { width, height, name } = d;
  return {
    id: "sample-" + i,
    definition,
    name,
    icon: itemModel(d)!.icon!,
    long: Math.max(width, height) >= 3,
  };
});
const row = (...indices: (number | null)[]) =>
  indices.map((i) => (i === null ? null : samples[i].id));
export const displayStock: Displays = {
  case: row(0, 2, 3),
  locker: row(1, 4, 12, null),
  cubby: row(5, 6, 7, 8, null, 9, 10, 11, null),
};
export function accepts(fixture: Fixture, item: (typeof samples)[number]) {
  return fixture === "case" || item.long === (fixture === "locker");
}
export function rackState(stock: Displays, fixture: Fixture) {
  const other = new Set(
    Object.entries(stock).flatMap(([key, ids]) => (key === fixture ? [] : ids)),
  );
  return {
    title: fixtures[fixture].name,
    slots: stock[fixture],
    items: samples
      .filter((i) => !other.has(i.id))
      .map((i) => ({ ...i, compatible: accepts(fixture, i) })),
  };
}
/** Studio inventory only. Live moves require authoritative reach and access. */
export function moveSample(
  stock: Displays,
  fixture: Fixture,
  id: string,
  slot: number,
): Displays {
  const item = samples.find((i) => i.id === id);
  const cells = stock[fixture].slice();
  if (!item || !accepts(fixture, item) || !Number.isInteger(slot)) return stock;
  if (slot === -1) {
    const index = cells.indexOf(id);
    if (index === -1) return stock;
    cells[index] = null;
  } else {
    if (
      cells[slot] !== null ||
      Object.values(stock).some((row) => row.includes(id))
    )
      return stock;
    cells[slot] = id;
  }
  return { ...stock, [fixture]: cells };
}

export function rackSocket(fixture: Fixture, slot: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= fixtures[fixture].capacity)
    throw Error("Invalid display slot");
  const vertical = fixture === "locker",
    small = fixture === "cubby";
  return {
    x: vertical ? 0.4 + slot * 0.4 : small ? 0.4 + (slot % 3) * 0.6 : 1,
    y: 0.23,
    z: vertical ? 1.25 : 1.95 - 0.65 * Math.floor(slot / (small ? 3 : 1)),
    width: vertical ? 0.32 : small ? 0.46 : 1.62,
    height: vertical ? 1.8 : 0.5,
    depth: 0.32,
    vertical,
  };
}
