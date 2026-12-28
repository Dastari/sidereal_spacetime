import type { ShipComponentDefinition } from "@sidereal/content/ship-components";

export interface PartSample {
  heatPct?: number;
  fuelMlS?: number;
  outletMlS?: number;
  fuelL?: number;
  airLps?: number;
  airOverCapacity?: boolean;
  oxygenHours?: number;
  oxygenMax?: number;
  oxygenDraw?: number;
  oxygenMade?: number;
  filterWear?: number;
  waterL?: number;
  waterMaxL?: number;
  motorC?: number;
  motorLimitC?: number;
  airLow?: boolean;
  airFlying?: boolean;
}
export interface Instrument {
  airWarning?: "Check life support" | "Air motor hot";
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
    const filling = (row.fuelMlS ?? 0) > 0;
    if (row.fuelMlS)
      figures.push({
        label: filling ? "Net filling" : "Net drain",
        value: Math.abs(row.fuelMlS) / 1000 + " L/s",
      });
    // Delivery is sampled at the outlet. A tank can fill while feeding engines.
    if (row.outletMlS === undefined) return { figures, level, filling };
    const rate = row.outletMlS / 1000;
    figures.push({ label: "Engine feed", value: rate + " L/s" });
    const rated = part.ports.find(
      (p) => p.channel === "fuel" && p.direction === "out",
    )?.capacity;
    if (!rated) return { figures, level, filling };
    const load = rate / rated;
    figures.push({
      label: "Outlet load",
      value: Math.round(load * 100) + "%",
      meter: Math.min(1, load),
    });
    return { figures, level, load, filling, overloaded: load > 1 };
  }
  const hot =
    row.motorC !== undefined &&
    row.motorLimitC !== undefined &&
    row.motorC > row.motorLimitC;
  const airWarning = row.airLow
    ? "Check life support"
    : hot
      ? "Air motor hot"
      : undefined;
  if (row.oxygenHours !== undefined && row.oxygenMax) {
    const level = row.oxygenHours / row.oxygenMax;
    figures.push({
      label: "Oxygen",
      value:
        row.oxygenHours.toFixed(2) +
        " / " +
        Number(row.oxygenMax.toFixed(2)) +
        " crew-h",
      meter: level,
    });
    if (row.oxygenDraw !== undefined)
      figures.push({
        label: "Regulator",
        value: Number(row.oxygenDraw.toFixed(2)) + " crew-h/h",
      });
    if (row.airLps === undefined)
      return {
        figures,
        level,
        load: row.oxygenDraw ? 1 : 0,
        overloaded: !!row.airLow,
        airWarning,
      };
  }
  if (row.airLps !== undefined && part.fluids.airSupplyM3s > 0) {
    const load = row.airLps / (1000 * part.fluids.airSupplyM3s);
    figures.push({
      label: "Air delivered",
      value:
        row.airLps + " L/s" + (row.airOverCapacity ? " · Over capacity" : ""),
      meter: Math.min(1, load),
    });
    if (row.filterWear !== undefined)
      figures.push({
        label: "Filter wear",
        value: Math.round(row.filterWear * 100) + "% · Patch kit to service",
        meter: row.filterWear,
      });
    if (row.waterL !== undefined && row.waterMaxL)
      figures.push({
        label: "Water",
        value: row.waterL.toFixed(2) + " / " + row.waterMaxL + " L",
        meter: row.waterL / row.waterMaxL,
      });
    if (row.motorC !== undefined && row.motorLimitC !== undefined)
      figures.push({
        label: "Motor",
        value:
          row.motorC.toFixed(1) +
          " / " +
          row.motorLimitC +
          " °C" +
          (hot ? " · Limited" : ""),
        meter: Math.min(1, row.motorC / row.motorLimitC),
      });
    if (row.oxygenMade !== undefined)
      figures.push({
        label: "Oxygen maker",
        value: Number(row.oxygenMade.toFixed(2)) + " crew-h/h",
      });
    return {
      figures,
      load,
      overloaded: !!airWarning || row.airOverCapacity,
      airWarning,
    };
  }
}

/** Only rows for the current ship, from the private instrument view. An
 * absent channel is different from an idle one reporting zero. */
export function shipReadings(
  shipId: string,
  instruments: Iterable<PartSample & { shipId: string }>,
) {
  let peak: number | undefined,
    feed: number | undefined,
    oxygen: number | undefined,
    air: number | undefined;
  for (const row of instruments) {
    if (row.shipId !== shipId) continue;
    if (row.heatPct !== undefined) peak = Math.max(peak ?? 0, row.heatPct);
    if (row.outletMlS !== undefined) feed = (feed ?? 0) + row.outletMlS;
    if (row.oxygenHours !== undefined) oxygen = (oxygen ?? 0) + row.oxygenHours;
    if (row.airLps !== undefined) air = (air ?? 0) + row.airLps;
  }
  const lines = [];
  if (peak !== undefined)
    lines.push({ label: "Hottest drive", value: peak + "% of limit" });
  if (feed !== undefined)
    lines.push({ label: "Engine feed", value: feed / 1000 + " L/s" });
  if (oxygen !== undefined)
    lines.push({
      label: "Oxygen in tanks",
      value: oxygen.toFixed(2) + " crew-h",
    });
  if (air !== undefined)
    lines.push({
      label: "Air delivered",
      value: Number(air.toFixed(1)) + " L/s",
    });
  return lines;
}
