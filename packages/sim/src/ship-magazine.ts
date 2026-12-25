/**
 * The magazines and missile racks of a ship as inventories: the rounds in them are ordinary goods in
 * places of their own kind, and what lies there is what the guns fire. Pure.
 */
import {
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import type { RackKind } from "@sidereal/content/rack-kinds";
import { stackLimit } from "./inventory";
import {
  buildPlacesPolicy,
  rackPlace,
  type DisplayFixturePreset,
} from "./inventory-slot-policy";

export const SHIP_MAGAZINE_KIND = "ship-magazine";
/** By component: its rows from the front to the back, the places in one, and for shells what a place
 * carries. So a magazine holds what its part always held: 600, 2,000 and 6,000 kg of shells, 16 and
 * 40 missiles, 6 torpedoes. */
const MAGAZINES: Readonly<
  Record<string, { kind: RackKind; rows: number; across: number; kg?: number }>
> = {
  "magazine.ballistic.sm": { kind: "ship-shells", rows: 3, across: 4, kg: 50 },
  "magazine.ballistic.md": { kind: "ship-shells", rows: 4, across: 5, kg: 100 },
  "magazine.ballistic.lg": { kind: "ship-shells", rows: 6, across: 5, kg: 200 },
  "magazine.missile.md": { kind: "ship-missile", rows: 2, across: 8 },
  "magazine.missile.lg": { kind: "ship-missile", rows: 4, across: 10 },
  "magazine.torpedo.lg": { kind: "ship-torpedo", rows: 3, across: 2 },
};
export const SHIP_MAGAZINE_DESIGNS: readonly string[] = Object.keys(MAGAZINES);
export const magazineLayout = (component: string) => MAGAZINES[component];

const RACKS: ReadonlyMap<string, DisplayFixturePreset> = new Map(
  Object.entries(MAGAZINES).map(([component, { kind, rows, across, kg }]) => {
    const place = rackPlace([kind], kind === "ship-missile"),
      { policy, ...size } = buildPlacesPolicy(
        SHIP_MAGAZINE_KIND,
        Array.from({ length: rows }, () =>
          Array.from({ length: across }, () => place),
        ),
      ),
      places = rows * across;
    return [
      component,
      {
        ...size,
        // One round more than its weight may lie in a place, never half of one.
        maxMassKg: kg
          ? places * (kg + 10)
          : places * (kind === "ship-missile" ? 20 : 600),
        policy: kg ? { ...policy, maxKgPerSlot: kg } : policy,
      },
    ];
  }),
);
/** The places of a magazine, or undefined for another component. */
export const magazineRack = (component: string) => RACKS.get(component);

/** The storage key of the magazine on a mount. */
export const magazineKey = (mountId: string, component: string) =>
  `${mountId}/${component}`;
/** The magazine that a container is bound to, by its place `<ship>:<deck>:<key>`. */
export function magazinePlace(placedObjectId: string) {
  const key = placedObjectId.slice(placedObjectId.lastIndexOf(":") + 1),
    cut = key.indexOf("/"),
    component = key.slice(cut + 1);
  return cut > 0 && component in MAGAZINES
    ? { mountId: key.slice(0, cut), component }
    : undefined;
}

interface Held {
  id: string;
  definitionId: string;
  x: number;
  y: number;
  quantity?: number;
}
export interface RoundsIn {
  /** The stack that lies in the place already. */
  itemId?: string;
  definitionId: string;
  x: number;
  y: number;
  rotated: boolean;
  quantity: number;
}
const roundOf = (definitionId: string): InventoryDefinition =>
  inventoryDefinition(definitionId)!;
/** As many as one place takes. */
export const roundsPerPlace = (component: string, definitionId: string) =>
  stackLimit(
    { slotPolicy: magazineRack(component)?.policy },
    roundOf(definitionId),
  );

/** How many places each kind gets when several guns share a magazine, the first ones any left over. */
export function sharePlaces(places: number, kinds: readonly string[]) {
  return kinds.map(
    (_, i) =>
      Math.floor(places / kinds.length) + (i < places % kinds.length ? 1 : 0),
  );
}
/** What is missing until the magazine is full: stacks are filled up, and empty places go to the kind
 * that has the fewest of its share. `kinds` are the rounds that the guns of the ship fire from it. */
export function missingRounds(
  component: string,
  kinds: readonly string[],
  items: readonly Held[],
): RoundsIn[] {
  const rack = magazineRack(component);
  if (!rack || !kinds.length) return [];
  const { slots } = rack.policy,
    at = slots.map((s) => items.find((i) => i.x === s.x && i.y === s.y)),
    short = sharePlaces(slots.length, kinds).map(
      (n, i) => n - at.filter((item) => item?.definitionId === kinds[i]).length,
    );
  const topped = slots.flatMap((s, i): RoundsIn[] => {
    const item = at[i];
    if (!item || !kinds.includes(item.definitionId)) return [];
    const quantity =
      roundsPerPlace(component, item.definitionId) - (item.quantity ?? 1);
    return quantity > 0
      ? [
          {
            itemId: item.id,
            definitionId: item.definitionId,
            ...{ x: s.x, y: s.y, rotated: false, quantity },
          },
        ]
      : [];
  });
  const fresh = slots.flatMap((s, i): RoundsIn[] => {
    if (at[i]) return [];
    let k = short.findIndex((n) => n > 0);
    if (k < 0) k = 0;
    short[k]!--;
    const definitionId = kinds[k]!,
      { width, height } = roundOf(definitionId);
    return [
      {
        definitionId,
        x: s.x,
        y: s.y,
        rotated: width > s.width || height > s.height,
        quantity: roundsPerPlace(component, definitionId),
      },
    ];
  });
  return [...topped, ...fresh];
}

/** Take rounds of one kind out: first what is open, then from the last place back to the first, so
 * that a rack empties in one direction. Undefined when there are not that many. */
export function takeRounds<T extends Held>(
  items: readonly T[],
  definitionId: string,
  rounds: number,
): { item: T; left: number }[] | undefined {
  const out: { item: T; left: number }[] = [];
  const kind = items
    .filter((i) => i.definitionId === definitionId)
    .sort(
      (a, b) => (a.quantity ?? 1) - (b.quantity ?? 1) || b.y - a.y || b.x - a.x,
    );
  for (const item of kind) {
    if (rounds <= 0) break;
    const has = item.quantity ?? 1,
      n = Math.min(has, rounds);
    out.push({ item, left: has - n });
    rounds -= n;
  }
  return rounds > 0 ? undefined : out;
}

/** How full a box looks. */
export const BOX_LEVELS = 3;
/** One letter for each place, "." for an empty one: what everybody in the room may see of it. */
const LETTERS: readonly string[] = [
  "ship-ammo-pd-20mm",
  "ship-ammo-ac-30mm",
  "ship-ammo-flak-40mm",
  "ship-ammo-cannon-60mm",
  "ship-ammo-rail-slug",
  "ship-ammo-missile-std",
  "ship-ammo-torpedo-hvy",
];
/** Two signs a place: the kind of round, and how full it is from 1 to `BOX_LEVELS`. */
export function magazineLook(component: string, items: readonly Held[]) {
  return magazineRack(component)!
    .policy.slots.map(({ x, y }) => {
      const item = items.find((i) => i.x === x && i.y === y),
        kind = item ? LETTERS.indexOf(item.definitionId) : -1;
      if (!item || kind < 0) return "..";
      const level = Math.min(
        BOX_LEVELS,
        Math.ceil(
          (BOX_LEVELS * (item.quantity ?? 1)) /
            roundsPerPlace(component, item.definitionId),
        ),
      );
      return `${kind}${level}`;
    })
    .join("");
}
export function readMagazineLook(look: string) {
  return (look.match(/../g) ?? []).map((sign) =>
    sign === ".."
      ? undefined
      : { definitionId: LETTERS[+sign[0]!]!, level: +sign[1]! },
  );
}
