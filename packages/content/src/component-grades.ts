import type { ShipComponentDefinition } from "./ship-components";

// Sensor balance is separate from immutable prefab/catalog hashes. An exact
// part can override the family default without regrading the rest of a fit.
export const SIGNATURE_GRADES = {
  civilian: { thermal: 1, em: 1, sensitivity: 1 },
  military: { thermal: 1.12, em: 1.3, sensitivity: 1.25 },
  stealth: { thermal: 0.55, em: 0.32, sensitivity: 0.85 },
} as const;
export type ComponentGrade = keyof typeof SIGNATURE_GRADES;
export function componentGrade(part: ShipComponentDefinition): ComponentGrade {
  if (part.kind === "resonance-drive") return "stealth";
  if (part.weapon || part.shield || part.sensor?.kind === "radar")
    return "military";
  return "civilian";
}
