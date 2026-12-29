import type { ShipComponentDefinition } from "./ship-components";
import { defineSetting } from "./economy-factors";

export const PULSE_FALLBACK = defineSetting({
  id: "ship:pulse-fallback",
  group: "Ship power",
  name: "Weapon and shield charge rate without capacitor power",
  unit: "%",
  base: 80,
  min: 1,
  max: 100,
  visible: true,
});

export function weaponPulseJ(component: ShipComponentDefinition) {
  return component.kind === "laser-cannon" &&
    component.weapon &&
    !component.weapon.ammoType
    ? component.weapon.energyPerShotKj * 1000
    : (component.weapon?.capacitorKjPerShot ?? 0) * 1000;
}

/** The small laser can already sustain its own pulse from the ordinary grid. */
export const capacitorPulseJ = (component: ShipComponentDefinition) =>
  component.kind === "laser-cannon" && component.sizeClass === "SM"
    ? 0
    : weaponPulseJ(component);
