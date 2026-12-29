/** The figures of a ship, from the functions that the server steps it with: how strong each part is as
 * damaged as it is, what it asks for, and how much heat the ship gives away. A part that is destroyed,
 * gone or switched off counts for nothing. */
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { withMount } from "@sidereal/sim/mount-draw";
import {
  prefabInstalledParts,
  type PersistedMountSlotInput,
} from "@sidereal/sim/prefab-ship-systems";
import {
  SHIELD_FIELD_M2,
  shieldStrength,
} from "@sidereal/sim/shield-endurance";
import { shipOuterAreaM2 } from "@sidereal/sim/ship-outer-area";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { powerDevices, type PowerDevice } from "@sidereal/sim/ship-power";
import { degradeShipComponent, shipCooling } from "@sidereal/sim/ship-systems";

export interface PartNumbers {
  /** As it is on this ship: with the ratings of its engines, and as damaged as it is. */
  readonly def: ShipComponentDefinition;
  readonly device: PowerDevice;
  /** It is there, whole enough to do something, and switched on. */
  readonly works: boolean;
}
export interface ShipNumbers {
  /** By `mount:…`. */
  readonly parts: ReadonlyMap<string, PartNumbers>;
  readonly cooling: {
    readonly kw: number;
    /** The same after the loss of the strongest radiator, of the two strongest, and so on. */
    readonly without: readonly number[];
  };
}
type Slots = readonly PersistedMountSlotInput[];
type Installed = ReturnType<typeof prefabInstalledParts>;
const inputs = new WeakMap<object, { key: string; input: Installed }>();
const NONE: ReadonlySet<string> = new Set();

/** What is fitted where. It changes with a refit, not with damage. */
function inputOf(doc: ShipPrefabDocumentV1, revision: string, slots: Slots) {
  const key = JSON.stringify([
    revision,
    slots.map((s) => [
      s.mountId,
      s.frameKind,
      s.socketedItemId && s.componentDefinitionId,
    ]),
  ]);
  let known = inputs.get(doc);
  if (known?.key !== key)
    inputs.set(
      doc,
      (known = {
        key,
        input: prefabInstalledParts(doc, revision, { mountSlots: slots }),
      }),
    );
  return known.input;
}
export function shipNumbers(
  doc: ShipPrefabDocumentV1,
  revision: string,
  slots: Slots,
  damage: readonly { objectId: string; performance: number }[],
  /** `mount:…` of what is switched off. */
  off: ReadonlySet<string> = NONE,
): ShipNumbers {
  const base = inputOf(doc, revision, slots),
    performance = Object.fromEntries(
      damage
        .filter((d) => d.performance < 1)
        .map((d) => [d.objectId, Math.max(0, d.performance)]),
    ),
    input = { ...base, performance },
    devices = new Map(powerDevices(input).map((d) => [d.id, d])),
    defs = new Map(base.catalog.components.map((d) => [d.id, d])),
    parts = new Map(
      base.components.map(({ id, componentId, mountDraw }) => [
        id,
        {
          def: withMount(
            degradeShipComponent(defs.get(componentId)!, performance[id] ?? 1),
            mountDraw,
            performance[id] ?? 1,
          ),
          device: devices.get(id)!,
          works: devices.get(id)!.alive && !off.has(id),
        },
      ]),
    ),
    working = [...parts.values()].filter((p) => p.works).map((p) => p.def),
    // The strongest radiators first.
    cooling = [...working].sort(
      (a, b) => b.heat.rejectionKw - a.heat.rejectionKw,
    ),
    radiators = cooling.filter((d) => d.heat.rejectionKw > 0),
    kw = (lost: number) =>
      shipCooling(cooling.slice(lost), base.passiveHeatRejectionKw).rejectionKw;
  return {
    parts,
    cooling: { kw: kw(0), without: radiators.map((_, i) => kw(i + 1)) },
  };
}
/** What one generator adds to the shield of this ship: it is spread over the whole outside. */
export function shieldShare(
  def: ShipComponentDefinition,
  doc: ShipPrefabDocumentV1,
) {
  const { chargePerM2, rechargePerM2S } = shieldStrength(
    def.shield ? [{ sizeClass: def.sizeClass, ...def.shield }] : [],
    shipOuterAreaM2(doc),
  );
  return {
    hp: chargePerM2 * SHIELD_FIELD_M2,
    perS: rechargePerM2S * SHIELD_FIELD_M2,
  };
}
/** The part with the reach that its shots really have. */
export const withRealReach = (
  def: ShipComponentDefinition,
): ShipComponentDefinition =>
  def.weapon
    ? { ...def, weapon: { ...def.weapon, rangeM: mountTraceRange(def.weapon) } }
    : def;
