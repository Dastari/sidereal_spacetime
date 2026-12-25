import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type {
  GridContainer,
  GridItem,
  InventoryLocation,
  InventorySnapshot,
} from "@sidereal/sim/inventory";
import {
  parseContainerSlotPolicy,
  placeRefusal,
  planSlotPolicyStock,
  validateContainerAgainstSlotPolicy,
  type ContainerSlotPolicy,
} from "@sidereal/sim/inventory-slot-policy";

type PolicyRow = { policyJson: string; fixtureKind: string };
// Keep only the parse result for a projected row. Never cache reach by ID.
const parsed = new WeakMap<
  PolicyRow,
  PolicyRow & {
    width: number;
    height: number;
    policy: ContainerSlotPolicy | null;
  }
>();
export function readSlotPolicy(
  row: PolicyRow | undefined,
  container: GridContainer,
) {
  if (!row) return undefined;
  if (container.kind !== "grid") return null;
  const { width, height } = container;
  const { policyJson, fixtureKind } = row;
  const cached = parsed.get(row);
  if (
    cached &&
    cached.width === width &&
    cached.height === height &&
    cached.policyJson === policyJson &&
    cached.fixtureKind === fixtureKind
  )
    return cached.policy;
  let policy: ContainerSlotPolicy | null = null;
  try {
    const candidate = parseContainerSlotPolicy(policyJson, container);
    if (candidate.fixtureKind === fixtureKind) policy = candidate;
  } catch {
    // A broken layout must not be presented as an unrestricted cargo grid.
  }
  parsed.set(row, { width, height, policyJson, fixtureKind, policy });
  return policy;
}

export const slotErrors = {
  "slot-incompatible": "This item does not fit that compartment.",
  "slot-capacity": "Fit one item entirely inside an empty compartment.",
  "slot-policy-invalid": "Compartment layout unavailable. Reopen storage.",
};

// Quick moves use the same first compatible opening as server stocking.
// A direct drop is never silently redirected when another player takes its slot.
export function planCompartment(
  snapshot: InventorySnapshot,
  item: GridItem,
  destination: GridContainer,
  policy: ContainerSlotPolicy | null,
  exact?: Pick<InventoryLocation, "x" | "y" | "rotated">,
): InventoryLocation {
  if (!policy) throw Error(slotErrors["slot-policy-invalid"]);
  const existing = snapshot.items.filter(
    (i) => i.containerId === destination.id && i.id !== item.id,
  );
  let placement = exact;
  if (!placement) {
    const definition = itemDefinitionOf(item);
    if (!definition) throw Error(slotErrors["slot-incompatible"]);
    const result = planSlotPolicyStock(
      destination,
      policy,
      existing,
      [definition],
      itemDefinitionOf,
    );
    if (!result.ok) throw Error(slotErrors[result.code]);
    placement = result.placements[0];
  }
  const { x, y, rotated } = placement;
  const closed = placeRefusal(policy, x, y);
  if (closed) throw Error(closed);
  const location = {
    containerId: destination.id,
    equipmentSlot: "",
    x,
    y,
    rotated,
  };
  const check = validateContainerAgainstSlotPolicy(
    destination,
    policy,
    [...existing, { ...item, ...location }],
    itemDefinitionOf,
    new Set(snapshot.containers.map((c) => c.parentItemId).filter(Boolean)),
  );
  if (!check.ok) throw Error(slotErrors[check.code]);
  return location;
}
