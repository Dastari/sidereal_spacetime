import type { Product } from "@sidereal/content/industry-core";
import { FACTORY_PROFILES } from "@sidereal/content/factory";
import { stepFactory, type Plant, type Services } from "./factory";
import {
  placeInventoryItem,
  validateInventory,
  type GridDefinitions,
  type GridItem,
  type InventorySnapshot,
} from "./inventory";

/** A manual machine owns two one-cell grids. The caller supplies the
 * authorised inventory snapshot, pinned definitions and fresh output IDs.
 * Never persist a second copy of the buffers in the workcell. */
export interface ManualInventory {
  inputId: string;
  outputId: string;
  pocketsId: string;
  carryLimitKg: number;
  definitions: GridDefinitions;
  density: Readonly<Record<string, number>>;
  product: Product;
}
export type ManualWork = Pick<Plant, "job" | "staged">;

function check(snapshot: InventorySnapshot, model: ManualInventory) {
  const {
    inputId,
    outputId,
    pocketsId,
    definitions,
    density,
    carryLimitKg,
    product,
  } = model;
  if (!product.recipe || new Set([inputId, outputId, pocketsId]).size !== 3)
    throw Error("Invalid machine inventory");
  validateInventory(snapshot, definitions, density, pocketsId, carryLimitKg);
  const limit = FACTORY_PROFILES[product.recipe.facility].bufferUnits;
  for (const id of [inputId, outputId]) {
    const slot = snapshot.containers.find((c) => c.id === id);
    if (
      slot?.kind !== "grid" ||
      slot.parentItemId ||
      slot.width !== 1 ||
      slot.height !== 1
    )
      throw Error("Expected a single machine slot");
    const stack = snapshot.items.find((i) => i.containerId === id);
    if (!stack) continue;
    if ((stack.quantity ?? 1) > limit) throw Error("Machine buffer full");
    if (snapshot.containers.some((c) => c.parentItemId === stack.id))
      throw Error("Empty containers cannot be processed");
    if (
      id === inputId
        ? !Object.hasOwn(product.recipe.inputs, stack.definitionId)
        : stack.definitionId !== product.id
    )
      throw Error("Wrong product for machine slot");
  }
}

/** Whole stack transfer. Same placement, nesting, payload and carry checks
 * for the backpack whether moving loose resources or rotated equipment. */
export function moveMachineStack(
  snapshot: InventorySnapshot,
  model: ManualInventory,
  itemId: string,
  to: Pick<GridItem, "containerId" | "x" | "y" | "rotated">,
) {
  check(snapshot, model);
  if (to.containerId === model.outputId)
    throw Error("Output is collection only");
  const items = placeInventoryItem(
    snapshot,
    model.definitions,
    model.density,
    model.pocketsId,
    model.carryLimitKg,
    itemId,
    { ...to, equipmentSlot: "" },
  );
  const next = { ...snapshot, items };
  check(next, model);
  return next;
}

/** Plan a one-second transaction. Failure leaves the caller's items,
 * staged recipe, active job and metered services untouched. */
export function stepManualInventory(
  snapshot: InventorySnapshot,
  model: ManualInventory,
  work: ManualWork,
  supply: Services,
  freshOutputId: () => string,
) {
  check(snapshot, model);
  const { inputId, outputId, product } = model;
  const input = snapshot.items.find((i) => i.containerId === inputId);
  const output = snapshot.items.find((i) => i.containerId === outputId);
  const plant: Plant = {
    size: "sm",
    facility: product.recipe!.facility,
    target: product.id,
    input: input ? { [input.definitionId]: input.quantity ?? 1 } : {},
    output: output ? { [product.id]: output.quantity ?? 1 } : {},
    job: work.job && { ...work.job, escrow: { ...work.job.escrow } },
    staged: work.staged && {
      ...work.staged,
      inputs: { ...work.staged.inputs },
    },
  };
  const remaining = { ...supply };
  const status = stepFactory(new Map([[product.id, product]]), { plant }, [], {
    plant: remaining,
  }).plant;
  const items = snapshot.items.filter((i) => i !== input && i !== output);
  if (input && plant.input[input.definitionId])
    items.push({ ...input, quantity: plant.input[input.definitionId] });
  const quantity = plant.output[product.id];
  if (quantity) {
    const id = output?.id ?? freshOutputId();
    if (!id || (!output && snapshot.items.some((i) => i.id === id)))
      throw Error("Expected fresh output identity");
    items.push(
      output
        ? { ...output, quantity }
        : {
            id,
            definitionId: product.id,
            quantity,
            containerId: outputId,
            equipmentSlot: "",
            x: 0,
            y: 0,
            rotated: false,
          },
    );
  }
  const next = { ...snapshot, items };
  check(next, model);
  return {
    snapshot: next,
    work: { job: plant.job, staged: plant.staged },
    remaining,
    status,
  };
}
