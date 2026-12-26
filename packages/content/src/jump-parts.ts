import { plainPartId } from "./technology";

/** The parts of a jump drive in a ship plan (#1203): which component is what, and its model. */
export type QuantumTankSize = "medium" | "large";
export const QUANTUM_TANK_PARTS: Readonly<Record<string, QuantumTankSize>> = {
  "quantum-tank.md": "medium",
  "quantum-tank.lg": "large",
};
export const quantumTankSize = (componentId: string) =>
  QUANTUM_TANK_PARTS[plainPartId(componentId)];
export const isJumpDrivePart = (componentId: string) =>
  componentId.startsWith("warp-drive.");
export const isQuantumTankPart = (componentId: string) =>
  componentId.startsWith("quantum-tank.");
export const isJumpPart = (componentId: string) =>
  isJumpDrivePart(componentId) || isQuantumTankPart(componentId);

export const JUMP_PART_FILES = "/assets/jump-drive/r002/";
/** The model of such a part as it stands in a ship. */
export function jumpPartModel(componentId: string): string | undefined {
  const tank = quantumTankSize(componentId);
  if (tank) return `${JUMP_PART_FILES}quantum-tank.${tank}.glb`;
  return isJumpDrivePart(componentId)
    ? `${JUMP_PART_FILES}jump-drive.${componentId.split(".").at(-1)}.glb`
    : undefined;
}

/** A canister of quantum fuel. */
export const QUANTUM_FUEL_CANISTER_L = 10,
  QUANTUM_FUEL_CANISTER_KG = 25;
