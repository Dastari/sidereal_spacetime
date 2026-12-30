import { gradedMaterial } from "@sidereal/content/material-stock";
/**
 * Material stacks and rounds can move in part. In magazines, a crate of shells is more than one
 * person carries, and a place takes more than one crate. Everything else moves whole. Pure.
 */
import {
  definitionResolver,
  denseShells,
  itemSize,
  stackLimit,
  validateInventory,
  type GridDefinitions,
  type GridItem,
  type InventorySnapshot,
} from "./inventory";
import {
  slotForPlacement,
  type ContainerSlotPolicy,
} from "./inventory-slot-policy";

export interface StackRules {
  definitions: GridDefinitions;
  liquidDensity: Readonly<Record<string, number>>;
  pocketsId: string;
  carryLimitKg: number;
}
export interface StackMove {
  /** None fits when this is 0. */
  quantity: number;
  /** The stack they are put to. */
  ontoId?: string;
}
type To = Pick<GridItem, "containerId" | "x" | "y" | "rotated">;

// Outside the 128-character range of real inventory IDs.
const PREVIEW_ID = "s".repeat(129);

/** The contents after the move. */
export function afterStackMove<T extends GridItem>(
  items: readonly T[],
  item: T,
  to: To,
  { quantity, ontoId }: StackMove,
  newId: string,
): T[] {
  const left = (item.quantity ?? 1) - quantity,
    moved = ontoId
      ? []
      : [
          {
            ...item,
            ...to,
            equipmentSlot: "",
            id: left ? newId : item.id,
            quantity,
          },
        ];
  return [
    ...items.flatMap((i) =>
      i.id === item.id
        ? left
          ? [{ ...i, quantity: left }]
          : []
        : i.id === ontoId
          ? [{ ...i, quantity: (i.quantity ?? 1) + quantity }]
          : [i],
    ),
    ...moved,
  ];
}

/** Undefined where the thing moves whole, as everywhere. */
export function planStackMove(
  snapshot: InventorySnapshot,
  item: GridItem,
  to: To,
  rules: StackRules,
): StackMove | undefined {
  const defs = definitionResolver(rules.definitions),
    d = defs(item),
    from = snapshot.containers.find((c) => c.id === item.containerId),
    into = snapshot.containers.find((c) => c.id === to.containerId);
  if (
    !d ||
    !into ||
    item.equipmentSlot ||
    (d.maxStack ?? 1) <= 1 ||
    (!gradedMaterial(item.definitionId) &&
      !denseShells(from, item.definitionId) &&
      !denseShells(into, item.definitionId) &&
      !(from?.slotPolicy?.maxKgPerSlot || into.slotPolicy?.maxKgPerSlot))
  )
    return undefined;
  const size = itemSize({ ...item, ...to }, d),
    policy = into.slotPolicy as ContainerSlotPolicy | undefined | null,
    place = policy?.slots
      ? slotForPlacement(policy, to.x, to.y, size.width, size.height)
      : undefined,
    area = place ?? { x: to.x, y: to.y, ...size };
  const there = snapshot.items.filter((o) => {
    if (o.id === item.id || o.containerId !== into.id) return false;
    const other = defs(o),
      s = other && itemSize(o, other);
    return (
      !s ||
      (o.x < area.x + area.width &&
        o.x + s.width > area.x &&
        o.y < area.y + area.height &&
        o.y + s.height > area.y)
    );
  });
  const [onto] = there;
  // On something else, or within its own footprint: no part of a stack can go there.
  if (
    there.length > 1 ||
    (onto && (defs(onto) !== d || (onto.grade ?? 1) !== (item.grade ?? 1)))
  )
    return undefined;
  const move = (quantity: number): StackMove => ({
    quantity,
    ...(onto ? { ontoId: onto.id } : {}),
  });
  const fits = (n: number) => {
    try {
      validateInventory(
        {
          containers: snapshot.containers,
          items: afterStackMove(snapshot.items, item, to, move(n), PREVIEW_ID),
        },
        // The new part inherits the source pin. It has no ID in the registry yet.
        (i) => (i.id === PREVIEW_ID ? d : defs(i)),
        rules.liquidDensity,
        rules.pocketsId,
        rules.carryLimitKg,
      );
      return true;
    } catch {
      return false;
    }
  };
  let most = Math.min(
    item.quantity ?? 1,
    stackLimit(into, d) - (onto?.quantity ?? 0),
  );
  if (most <= 0) return move(0);
  if (!fits(most)) {
    let least = 0;
    while (most - least > 1) {
      const middle = (least + most) >> 1;
      if (fits(middle)) least = middle;
      else most = middle;
    }
    most = least;
  }
  return move(most);
}

/** The best place for as many as possible: a stack that has room, then a free place. */
export function firstStackPlace(
  snapshot: InventorySnapshot,
  item: GridItem,
  containerId: string,
  rules: StackRules,
): (To & StackMove) | undefined {
  const defs = definitionResolver(rules.definitions),
    d = defs(item),
    into = snapshot.containers.find((c) => c.id === containerId);
  if (!d || !into) return undefined;
  const open = snapshot.items
    .filter(
      (o) =>
        o.id !== item.id &&
        o.containerId === containerId &&
        defs(o) === d &&
        (o.grade ?? 1) === (item.grade ?? 1) &&
        (o.quantity ?? 1) < stackLimit(into, d),
    )
    .map(({ x, y, rotated }) => ({ x, y, rotated }));
  const policy = into.slotPolicy as ContainerSlotPolicy | undefined | null,
    free = policy?.slots
      ? policy.slots.map(({ x, y }) => ({ x, y, rotated: false }))
      : [false, true].flatMap((rotated) =>
          Array.from({ length: into.width * into.height }, (_, i) => ({
            x: i % into.width,
            y: Math.floor(i / into.width),
            rotated,
          })),
        );
  for (const at of [...open, ...free]) {
    const to = { containerId, ...at },
      move = planStackMove(snapshot, item, to, rules);
    if (move?.quantity) return { ...to, ...move };
  }
  return undefined;
}
