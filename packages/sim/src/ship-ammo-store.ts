/**
 * Rounds aboard a ship as ordinary goods in places of their own: every weapon that fires them has a few
 * inside, and the magazines from before are storage for the rest. Pure.
 */
import {
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { shipAmmoTag } from "@sidereal/content/item-tags";
import {
  shipAmmoItemId,
  shipAmmoTypeOf,
} from "@sidereal/content/ship-ammunition";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { stackLimit } from "./inventory";
import {
  buildPlacesPolicy,
  type DisplayFixturePreset,
  type PlaceSpec,
} from "./inventory-slot-policy";

export const AMMO_STORE_KIND = "ship-ammo-store";
export const AMMO_MAGAZINE_KIND = "ship-magazine";

/** Rounds in each of the four places of a gun: together about a minute of fire. */
const GUN_PLACES = 4;
const PER_PLACE: Readonly<Record<string, number>> = {
  "pd-20mm": 300,
  "ac-30mm": 75,
  "flak-40mm": 40,
  "cannon-60mm": 20,
  "rail-slug": 3,
};
/** By component: its rows from the front to the back, the places in one, and for shells what a place
 * carries. So a magazine holds what its part always held: 600, 2,000 and 6,000 kg of shells, 16 and
 * 40 missiles, 6 torpedoes. */
const MAGAZINES: Readonly<
  Record<string, { rows: number; across: number; kg?: number }>
> = {
  "magazine.ballistic.sm": { rows: 3, across: 4, kg: 50 },
  "magazine.ballistic.md": { rows: 4, across: 5, kg: 100 },
  "magazine.ballistic.lg": { rows: 6, across: 5, kg: 200 },
  "magazine.missile.md": { rows: 2, across: 8 },
  "magazine.missile.lg": { rows: 4, across: 10 },
  "magazine.torpedo.lg": { rows: 3, across: 2 },
};

type Part = Pick<ShipComponentDefinition, "id" | "weapon" | "magazine">;
export interface AmmoStore extends DisplayFixturePreset {
  /** The items it takes. */
  items: readonly string[];
}
const roundOf = (definitionId: string): InventoryDefinition =>
  inventoryDefinition(definitionId)!;

/** A place for these rounds. Missiles stand on end, one in each tube. */
function placeFor(types: readonly string[]): PlaceSpec {
  const items = types.map(shipAmmoItemId),
    sizes = items.map(roundOf),
    width = Math.max(...sizes.map((d) => d.width)),
    height = Math.max(...sizes.map((d) => d.height)),
    upright = items.includes(shipAmmoItemId("missile-std"));
  return {
    ...(upright ? { width: height, height: width } : { width, height }),
    allowedTags: types.map(shipAmmoTag),
  };
}
function layoutOf({ id, weapon, magazine }: Part) {
  if (magazine) {
    const layout = MAGAZINES[id];
    return layout && { ...layout, types: magazine.ammoTypes };
  }
  const type = weapon?.ammoType;
  if (!type) return undefined;
  const { massKg, maxStack = 1 } = roundOf(shipAmmoItemId(type)),
    types = [type];
  if (maxStack > 1)
    return {
      ...{ rows: 2, across: GUN_PLACES / 2, types },
      kg: massKg * (PER_PLACE[type] ?? maxStack),
    };
  // One for each tube: what it fires at once.
  const tubes = Math.max(1, weapon.roundsPerShot),
    rows = tubes < 4 ? 1 : 2;
  // As they stand in the launcher: packages/render/src/loaded-tubes.ts.
  return { rows, across: Math.ceil(tubes / rows), types };
}
const known = new WeakMap<Part, { store?: AmmoStore }>();
/** The places for rounds in a part of a ship. None in one that takes no rounds. */
export function ammoStore(part: Part): AmmoStore | undefined {
  const before = known.get(part);
  if (before) return before.store;
  const layout = layoutOf(part);
  let store: AmmoStore | undefined;
  if (layout) {
    const { rows, across, types } = layout,
      kg = "kg" in layout ? layout.kg : undefined,
      items = types.map(shipAmmoItemId),
      heaviest = Math.max(...items.map((id) => roundOf(id).massKg)),
      place = placeFor(types),
      { policy, ...size } = buildPlacesPolicy(
        part.magazine ? AMMO_MAGAZINE_KIND : AMMO_STORE_KIND,
        Array.from({ length: rows }, () =>
          Array.from({ length: across }, () => place),
        ),
      );
    store = {
      ...{ ...size, items },
      // One round more than its weight may lie in a place, never half of one.
      maxMassKg: rows * across * ((kg ?? 0) + heaviest),
      policy: kg ? { ...policy, maxKgPerSlot: kg } : policy,
    };
  }
  known.set(part, { store });
  return store;
}
/** Rounds of one kind that fit into it, when it holds nothing else. */
export const ammoCapacity = (store: AmmoStore, definitionId: string) =>
  store.policy.slots.length * roundsPerPlace(store, definitionId);

const AMMO_KEY = "/ammo";
/** The storage key of the rounds in the part on a mount. */
export const ammoStoreKey = (mountId: string) => mountId + AMMO_KEY;
/** The mount that a container of rounds belongs to, by its place `<ship>:<deck>:<key>`. */
export const ammoStoreMount = (placedObjectId: string): string | undefined =>
  placedObjectId.endsWith(AMMO_KEY)
    ? placedObjectId.slice(
        placedObjectId.lastIndexOf(":") + 1,
        -AMMO_KEY.length,
      )
    : undefined;
/** Weapons are on the outside, so their rounds are on no deck: only a spacewalk leads there. */
export const OUTSIDE_DECK = "outside";

/** The guns of a station keep their rounds under this name, apart from what lies on its decks. */
export const stationGunsId = (stationId: string) => "station:" + stationId;
/** The station whose guns go by this name, or whose guns a container belongs to by its place. */
export const gunsOfStation = (id: string): string | undefined =>
  /^station:([^:/]+)/.exec(id)?.[1];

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
/** As many as one place takes. */
export function roundsPerPlace(store: AmmoStore, definitionId: string) {
  return stackLimit({ slotPolicy: store.policy }, roundOf(definitionId));
}

/** How many places each kind gets when several share a magazine, the first ones any left over. */
export function sharePlaces(places: number, kinds: readonly string[]) {
  return kinds.map(
    (_, i) =>
      Math.floor(places / kinds.length) + (i < places % kinds.length ? 1 : 0),
  );
}
/** What is missing until it is full: stacks are filled up, and empty places go to the kind
 * that has the fewest of its share. `kinds` are the rounds that it is for. */
export function missingRounds(
  store: AmmoStore,
  kinds: readonly string[],
  items: readonly Held[],
): RoundsIn[] {
  if (!kinds.length) return [];
  const { slots } = store.policy,
    at = slots.map((s) => items.find((i) => i.x === s.x && i.y === s.y)),
    short = sharePlaces(slots.length, kinds).map(
      (n, i) => n - at.filter((item) => item?.definitionId === kinds[i]).length,
    );
  const topped = slots.flatMap((s, i): RoundsIn[] => {
    const item = at[i];
    if (!item || !kinds.includes(item.definitionId)) return [];
    const quantity =
      roundsPerPlace(store, item.definitionId) - (item.quantity ?? 1);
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
        quantity: roundsPerPlace(store, definitionId),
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
const LETTERS: readonly string[] = [
  "pd-20mm",
  "ac-30mm",
  "flak-40mm",
  "cannon-60mm",
  "rail-slug",
  "missile-std",
  "torpedo-hvy",
].map(shipAmmoItemId);
/** Two signs a place: the kind of round, and how full it is from 1 to `BOX_LEVELS`. */
export function ammoLook(store: AmmoStore, items: readonly Held[]) {
  return store.policy.slots
    .map(({ x, y }) => {
      const item = items.find((i) => i.x === x && i.y === y),
        kind = item ? LETTERS.indexOf(item.definitionId) : -1;
      if (!item || kind < 0) return "..";
      const level = Math.min(
        BOX_LEVELS,
        Math.ceil(
          (BOX_LEVELS * (item.quantity ?? 1)) /
            roundsPerPlace(store, item.definitionId),
        ),
      );
      return `${kind}${level}`;
    })
    .join("");
}
export function readAmmoLook(look: string) {
  return (look.match(/../g) ?? []).map((sign) =>
    sign === ".."
      ? undefined
      : { definitionId: LETTERS[+sign[0]!]!, level: +sign[1]! },
  );
}

/** How long one round takes from the cargo grid into a weapon: as long as it takes to fire it, a
 * little less for shells, so that a belt keeps up with the gun. */
export const reloadMs = (
  { cooldownMs, roundsPerShot }: { cooldownMs: number; roundsPerShot: number },
  single: boolean,
) => (cooldownMs / roundsPerShot) * (single ? 1 : 0.8);
/** Whole rounds that are due between two moments. */
export const roundsDue = (perRoundMs: number, from: bigint, to: bigint) =>
  Math.floor(Number(to) / 1000 / perRoundMs) -
  Math.floor(Number(from) / 1000 / perRoundMs);
