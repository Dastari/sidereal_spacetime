import {
  componentGrade,
  SIGNATURE_GRADES,
  POWER_SIGNAL,
  type ComponentGrade,
} from "@sidereal/content/component-grades";
import { componentOf, type PowerDevice } from "./ship-power";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";

// Relative signal strengths at a unit distance. Only the dominant channel
// is reported to other players. Mass remains detectable on a cold hull.
export function hullSignature(station = false) {
  return { thermal: 0, em: 0, mass: station ? 0.35 : 0.04 };
}
export type Signature = ReturnType<typeof hullSignature>;
// Reference kW per signal unit. Leave headroom above the stationary
// powered Wren so lighting its drives changes acquisition distance.
const THERMAL_KW = 450;
const EM_KW = 375;
export function addComponentSignature(
  total: Signature,
  part: ShipComponentDefinition,
  supply: number,
  load: number,
  residualHeatJ: number,
  grade: ComponentGrade = componentGrade(part),
) {
  const g = SIGNATURE_GRADES[grade];
  const active = Math.max(0, Math.min(1, load));
  const draw = (kw: { idleKw: number; activeKw: number }) =>
    Math.max(0, Math.min(1, supply)) *
    (kw.idleKw + (kw.activeKw - kw.idleKw) * active);
  total.mass += part.massKg / 100000;
  total.thermal +=
    (g.thermal * (draw(part.heat) + Math.max(0, residualHeatJ) / 8000)) /
    THERMAL_KW;
  total.em +=
    (g.em *
      (draw(part.power) + part.power.generationKw * active * supply * 0.1)) /
    EM_KW;
}
/** Only the electrical part. The power solver has already applied the switches, damage,
 * drive and weapon loads, service routes and shortages. Heat and radio follow delivered
 * watts, including mount drives. A running reactor draws its own idle watts, even on
 * startup. Preserve the reactor's rated emission without counting grid output as load. */
export function powerSignature(
  devices: readonly PowerDevice[],
  supply: Readonly<Record<string, number>>,
  parts: ReadonlyMap<string, ShipComponentDefinition>,
  chargingW: number,
  pushed: ReadonlySet<string>,
  pushSignal: number,
) {
  // Battery and capacitor charging is a separate transfer, outside device demand.
  const floor = POWER_SIGNAL.heatFloor;
  let thermal = chargingW * floor,
    em = chargingW;
  for (const d of devices) {
    if (!d.alive) continue;
    const online = supply[d.id] ?? 0;
    const watts = (d.generationW > 0 ? d.idleW : d.demandW) * online;
    if (!(watts > 0)) continue;
    const part = parts.get(componentOf(d.definition));
    const grade = SIGNATURE_GRADES[part ? componentGrade(part) : "civilian"];
    const factor = pushed.has(d.id) ? pushSignal : 1;
    const heat =
      part && part.power.activeKw > 0
        ? part.heat.activeKw / part.power.activeKw
        : 0;
    thermal += watts * Math.max(floor, heat) * grade.thermal * factor;
    em += (watts + d.generationW * online * 0.1) * grade.em * factor;
  }
  return { thermal: thermal / (1000 * THERMAL_KW), em: em / (1000 * EM_KW) };
}
// Inverse-square attenuation. A large return can fill the rated sector,
// never exceed its instrument limit, even during a weapon discharge.
export function resolveSignal(signal: Signature, sensitivity: number) {
  const { thermal, em, mass } = signal;
  return {
    channel:
      thermal >= em && thermal >= mass ? "Thermal" : em >= mass ? "EM" : "Mass",
    fraction: Math.min(1, Math.sqrt((thermal + em + mass) * sensitivity)),
  };
}

// Passive celestial channel. The static sky catalog uses zero physics mass.
// Use apparent body size as a density proxy only for these chart-scale units.
export function gravityRangeM(
  body: { kind: string; massKg: number; radius: number },
  receiverM: number,
) {
  if (body.kind !== "star" && body.kind !== "planet") return 0;
  const relativeMass =
    body.massKg > 0
      ? body.massKg / 5.972e24
      : (body.radius / 20) ** 3 * (body.kind === "star" ? 1000 : 1);
  return receiverM * 1000 * Math.sqrt(relativeMass);
}
