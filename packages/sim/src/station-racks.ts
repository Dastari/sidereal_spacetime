/**
 * The racks, cases, lockers and suit stands of a station as inventories (#654):
 * a container for each piece of furniture, a place in it for each hook, and what
 * the station keeps there. Worked out from the armoury's list, so that the
 * window, the room and the server agree. Pure.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { rackKindOf, type RackKind } from "@sidereal/content/rack-kinds";
import type { ShopPlace } from "@sidereal/content/station-shop-pieces";
import {
  buildPlacesPolicy,
  buildSuitLockerPolicy,
  fitDefinitionInSlot,
  GOODS_SHELF_KIND,
  rackPlace,
  SHELF_STACK,
  slotForPlacement,
  WEAPON_RACK_KIND,
  type ContainerSlotPolicy,
  type ContainerSlotSpec,
  type PlaceSpec,
} from "./inventory-slot-policy";
import {
  armouryOf,
  type ArmouryGood,
  type PlacedCrate,
} from "./station-armoury";
import type { CompiledStation } from "./station-structure";

export interface RackStock {
  definitionId: string;
  quantity: number;
  x: number;
  y: number;
  rotated: boolean;
}
export interface RackSlot {
  spec: ContainerSlotSpec;
  /** What hangs here when nobody has taken it. */
  stock?: RackStock;
  /** The good of the armoury it is, and where that stands in the room. */
  good: ArmouryGood & { place: ShopPlace };
}
export interface StationRack {
  id: string;
  name: string;
  crate: PlacedCrate;
  width: number;
  height: number;
  maxMassKg: number;
  policy: ContainerSlotPolicy;
  slots: readonly RackSlot[];
}
/** Every rack container of a station is named after its furniture. */
const PREFIX = "rack:";
export const rackContainerId = (stationId: string, rackId: string) =>
  `${PREFIX}${stationId}:${rackId}`;
export const isRackContainer = (containerId: string) =>
  containerId.startsWith(PREFIX);
/** The furniture behind a container id of this station. */
export function rackIdOf(stationId: string, containerId: string) {
  const front = `${PREFIX}${stationId}:`;
  return containerId.startsWith(front)
    ? containerId.slice(front.length)
    : undefined;
}

const HEAVY_TOO: readonly RackKind[] = ["long-gun", "heavy"];
const kindsFor = (kind: RackKind | undefined) =>
  !kind || HEAVY_TOO.includes(kind) ? HEAVY_TOO : [kind];
/** The things of one good: its best grade, where there are several. */
const goodItems = ({ entries }: ArmouryGood) => entries.at(-1)!.items;

function standRack(good: RackSlot["good"]) {
  const { width, height, policy } = buildSuitLockerPolicy("suit-mannequin"),
    stock = new Map(
      goodItems(good).map((id) => [inventoryDefinition(id)!.equipSlot, id]),
    );
  return {
    width,
    height,
    policy: {
      ...policy,
      swapSlots: policy.slots
        .map(({ slotId }) => slotId)
        .filter((slotId) => stock.has(slotId as never)),
    },
    items: policy.slots.map(({ slotId }) => stock.get(slotId as never)),
    goods: policy.slots.map(() => good),
  };
}
/** Shelves and hooks from the top down, each from left to right. */
function rowsOf(goods: PlacedCrate["goods"], columns: number) {
  const rows: RackSlot["good"][][] = [];
  const order = [...goods].sort(
    (a, b) =>
      b.place.heightM - a.place.heightM ||
      a.place.slot - b.place.slot ||
      Number(a.part === "right") - Number(b.part === "right"),
  );
  for (const good of order) {
    const row = rows.at(-1);
    if (
      row &&
      row.length < columns &&
      row[0]!.place.heightM === good.place.heightM
    )
      row.push(good);
    else rows.push([good]);
  }
  return rows;
}
function hookRack(crate: PlacedCrate) {
  const shelf = ["island", "shelf"].includes(crate.goods[0]!.place.kind),
    rows = rowsOf(crate.goods, 4);
  const place = (good: RackSlot["good"]): PlaceSpec => {
    const d = inventoryDefinition(goodItems(good)[0]!)!;
    if (!shelf)
      return rackPlace(kindsFor(rackKindOf(d)), good.place.hold === "upright");
    // Two small things share a spot; a wide one has it alone.
    return {
      width: Math.max(d.width, good.part === "all" ? 3 : 2),
      height: Math.max(d.height, 2),
      ...(d.storage && { allowNestedStorage: true }),
      ...(d.reservoir && { allowReservoir: true }),
    };
  };
  const goods = rows.flat();
  return {
    ...buildPlacesPolicy(
      shelf ? GOODS_SHELF_KIND : WEAPON_RACK_KIND,
      rows.map((row) => row.map(place)),
      shelf ? SHELF_STACK : 1,
    ),
    items: goods.map((good) => goodItems(good)[0]),
    goods,
  };
}
const NAMES = {
  "wall-case": "Gun case",
  rack: "Gun rack",
  island: "Locker",
  shelf: "Shelf",
};
function build(crate: PlacedCrate): StationRack {
  const first = crate.goods[0]!,
    { kind } = first.place,
    { width, height, policy, items, goods } =
      kind === "mannequin" ? standRack(first) : hookRack(crate);
  let massKg = 0;
  const slots = policy.slots.map((spec, i): RackSlot => {
    const definitionId = items[i],
      d = definitionId ? inventoryDefinition(definitionId) : undefined;
    if (!d) return { spec, good: goods[i]! };
    const fit = fitDefinitionInSlot(spec, d);
    if (!fit) throw Error(`${d.id} does not fit its place in ${crate.id}`);
    const quantity = d.maxStack ?? 1;
    massKg += d.massKg * quantity;
    return {
      spec,
      good: goods[i]!,
      stock: { definitionId: d.id, quantity, x: spec.x, y: spec.y, ...fit },
    };
  });
  return {
    id: crate.id,
    // One gun of its own, a set and a faction's rack are known by their names.
    name:
      crate.goods.length > 1 && !crate.label.endsWith("Uniques")
        ? (NAMES[kind as keyof typeof NAMES] ?? crate.label)
        : crate.label,
    crate,
    width,
    height,
    maxMassKg: Math.max(100, Math.ceil(massKg * 1.5)),
    policy,
    slots,
  };
}

const built = new WeakMap<CompiledStation, Map<string, StationRack>>();
/** Every rack, case, locker and stand of the station that holds something. */
export function stationRacks(
  station: CompiledStation,
): ReadonlyMap<string, StationRack> {
  let racks = built.get(station);
  if (!racks) {
    racks = new Map(
      [...armouryOf(station).values()].map((crate) => [crate.id, build(crate)]),
    );
    built.set(station, racks);
  }
  return racks;
}

interface Placed {
  definitionId: string;
  x: number;
  y: number;
  rotated: boolean;
}
/** The place a thing in this rack hangs in. */
export function rackSlotOf(rack: StationRack, item: Placed) {
  const d = inventoryDefinition(item.definitionId);
  if (!d) return undefined;
  const [width, height] = item.rotated
      ? [d.height, d.width]
      : [d.width, d.height],
    spec = slotForPlacement(rack.policy, item.x, item.y, width, height);
  return rack.slots.find((s) => s.spec === spec);
}
/** The places where something else hangs than the station keeps there; an
 * empty name where nothing does. */
export function rackChanges(rack: StationRack, items: Iterable<Placed>) {
  const now = new Map<RackSlot, string>();
  for (const item of items) {
    const slot = rackSlotOf(rack, item);
    if (slot) now.set(slot, item.definitionId);
  }
  return rack.slots.flatMap((slot) => {
    const definitionId = now.get(slot) ?? "";
    return definitionId === (slot.stock?.definitionId ?? "")
      ? []
      : [{ slotId: slot.spec.slotId, definitionId }];
  });
}
