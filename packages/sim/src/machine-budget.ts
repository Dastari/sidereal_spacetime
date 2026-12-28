/** What a ship has left for production machines (#1353). No fixed number of machines:
 * the room, the power and the cooling of the ship are the limit. */
import { SHIP_THERMAL_MODEL } from "@sidereal/content/ship-components";
import { CRANE_POWER_KW } from "@sidereal/content/gantry";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { FactoryLayout } from "./conveyor-layout";
import { laneIds } from "./factory";
import { lineLoadKw } from "./factory-line-designs";
import { prefabShipSystemsInput } from "./prefab-ship-systems";
import { compileShipSystems } from "./ship-systems";

export type MachineBudget = {
  /** What the reactors make beyond all that the ship itself uses under way. */
  powerKw: number;
  /** What its radiators carry away beyond the heat of the ship itself. */
  heatKw: number;
  /** Heat of the reactors for each kW that they make. */
  heatPerKw: number;
  /** Its radiators could do more, had it another coolant pump. */
  pumpShort?: boolean;
  /** Cooling capacity still unused on either side of an anchored workshop's loop. */
  station?: { radiatorKw: number; pumpKw: number };
};
type Standing = Pick<FactoryLayout, "machines" | "pieces" | "overhead">;

/** The whole ship under way, with nothing damaged. Batteries do not count: machines
 * never run on them alone. */
export function machineBudget(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
): MachineBudget {
  const input = prefabShipSystemsInput(doc, catalogRevision);
  const { power, heat, coolant, issues } = compileShipSystems(input);
  const parts = new Map(input.catalog.components.map((c) => [c.id, c]));
  const reactorHeat = input.components.reduce((sum, { componentId }) => {
    const part = parts.get(componentId);
    return part?.kind === "reactor" && part.power.generationKw > 0
      ? sum + part.heat.activeKw - part.heat.idleKw
      : sum;
  }, 0);
  return {
    ...(doc.station && {
      station: {
        radiatorKw: heat.radiatorKw - heat.pumpLimitedKw,
        pumpKw:
          coolant.supplyLps * SHIP_THERMAL_MODEL.coolantKwPerLps -
          heat.pumpLimitedKw,
      },
    }),
    powerKw: power.generationKw - power.modes.cruise.demandKw,
    heatKw: heat.modes.cruise.balanceKw,
    heatPerKw: power.generationKw ? reactorHeat / power.generationKw : 0,
    ...(issues.some(({ code }) => code === "radiators-pump-limited") && {
      pumpShort: true,
    }),
  };
}

/** What is left with these machines, all their lanes, and belts at work. Below zero: too much. */
export function budgetLeft(
  { powerKw, heatKw, heatPerKw }: MachineBudget,
  lines: readonly Standing[],
) {
  let load = 0,
    heat = 0;
  for (const line of lines) {
    load += lineLoadKw(line);
    for (const part of line.overhead ?? [])
      if ("kind" in part) load += CRANE_POWER_KW[part.kind];
    for (const machine of line.machines)
      heat += machineNumbers(machine.facility).heatKw * laneIds(machine).length;
  }
  return {
    powerKw: powerKw - load,
    heatKw: heatKw - heat - load * heatPerKw,
  };
}
