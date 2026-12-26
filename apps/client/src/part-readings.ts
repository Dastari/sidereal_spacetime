import type { ShipComponentDefinition } from "@sidereal/content/ship-components";

export interface PartSample {
  heatPct?: number;
  fuelMlS?: number;
  fuelL?: number;
  airLps?: number;
  airOverCapacity?: boolean;
}
export interface Instrument {
  heat?: number;
  load?: number;
  filling?: boolean;
  overloaded?: boolean;
  level?: number;
  figures: { label: string; value: string; meter?: number }[];
}

/** One interpretation for the card, systems pages and machinery. Rates on
 * tanks are signed net transfers, including station and canister refills. */
export function partReading(
  row: PartSample,
  part: Pick<ShipComponentDefinition, "fluids" | "ports">,
): Instrument | undefined {
  const figures: Instrument["figures"] = [];
  if (row.heatPct !== undefined) {
    const heat = row.heatPct / 100;
    figures.push({
      label: "Engine heat",
      value: row.heatPct + "% of limit",
      meter: heat,
    });
    return { figures, heat };
  }
  if (row.fuelL !== undefined && part.fluids.fuelCapacityL > 0) {
    const capacity = part.fluids.fuelCapacityL;
    const level = Math.min(1, row.fuelL / capacity);
    figures.push({
      label: "Fuel",
      value: row.fuelL + " / " + capacity + " L",
      meter: level,
    });
    if (row.fuelMlS === undefined) return { figures, level };
    const rate = Math.abs(row.fuelMlS) / 1000,
      filling = row.fuelMlS > 0;
    figures.push({
      label: filling ? "Filling" : "Net feed",
      value: rate + " L/s",
    });
    // Only the outlet is rated. A transfer into the tank is not a load on it.
    const rated = part.ports.find(
      (p) => p.channel === "fuel" && p.direction === "out",
    )?.capacity;
    if (!rated || filling) return { figures, level, filling, load: 0 };
    const load = rate / rated;
    figures.push({
      label: "Outlet load",
      value: Math.round(load * 100) + "%",
      meter: Math.min(1, load),
    });
    return { figures, level, load, filling, overloaded: load > 1 };
  }
  if (row.airLps !== undefined && part.fluids.airSupplyM3s > 0) {
    const load = row.airLps / (1000 * part.fluids.airSupplyM3s);
    figures.push(
      { label: "Crew air demand", value: row.airLps + " L/s" },
      {
        label: "Filter duty",
        value:
          Math.round(load * 100) +
          "%" +
          (row.airOverCapacity ? " · Over capacity" : ""),
        meter: Math.min(1, load),
      },
    );
    return { figures, load, overloaded: row.airOverCapacity };
  }
}
