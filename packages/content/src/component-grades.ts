import { tunedRow } from "./economy-factors";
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

/** Even equipment without a heat rating loses some power as heat. */
export const POWER_SIGNAL = tunedRow(
  "power-signal",
  "Ship signature",
  { heatFloor: 0.1 },
  { heatFloor: ["Minimum heat per kW drawn", "kW", 0.01, 1, 3] },
);
