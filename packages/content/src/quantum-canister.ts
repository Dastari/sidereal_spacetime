import { QUANTUM_FUEL_CANISTER_KG } from "./jump-parts";
import type { InventoryDefinition } from "./inventory";

export const QUANTUM_CANISTER_ID = "quantum-canister";
/** The entry of `CREW_ITEMS`, named after its model. */
export const QUANTUM_CANISTER_CREW_ITEM = "part-quantum-canister";
/** Ten litres of fuel for a jump drive, sealed: used up when it is poured out. Too heavy for a bag,
 * so it is carried in both hands. */
export const QUANTUM_CANISTER_DEFINITION: InventoryDefinition = Object.freeze({
  id: QUANTUM_CANISTER_ID,
  name: "Quantum fuel canister",
  width: 2,
  height: 3,
  massKg: QUANTUM_FUEL_CANISTER_KG,
  assetId: QUANTUM_CANISTER_ID,
  equipSlot: "hand",
  crewItemId: QUANTUM_CANISTER_CREW_ITEM,
  role: "Fuel for jump drives",
  twoHanded: true,
  maxStack: 1,
});
