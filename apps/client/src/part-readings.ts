import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import type {
  ShipReading,
  ShipSystemsState,
} from "@sidereal/canvas-ui/ship-systems";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";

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
  figures: ShipReading[];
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
      short: row.heatPct + "%",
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
      short: row.fuelL + " L",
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
      short: row.oxygenHours.toFixed(2) + " crew-h",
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
      short: row.airLps + " L/s",
      value:
        row.airLps + " L/s" + (row.airOverCapacity ? " · Over capacity" : ""),
      meter: Math.min(1, load),
    });
    if (row.filterWear !== undefined)
      figures.push({
        label: "Filter wear",
        short: Math.round(row.filterWear * 100) + "%",
        value: Math.round(row.filterWear * 100) + "% · Patch kit to service",
        meter: row.filterWear,
      });
    if (row.waterL !== undefined && row.waterMaxL)
      figures.push({
        label: "Water",
        short: row.waterL.toFixed(2) + " L",
        value: row.waterL.toFixed(2) + " / " + row.waterMaxL + " L",
        meter: row.waterL / row.waterMaxL,
      });
    if (row.motorC !== undefined && row.motorLimitC !== undefined)
      figures.push({
        label: "Motor",
        short: row.motorC.toFixed(1) + " °C",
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

/** A meter can be read by the crew even when the device behind it is out of
 * sight. Only name and list parts that have both rows, for the same fitting.
 * Number like parts in mount order, never in the order their samples arrived. */
export function visibleInstruments(
  shipId: string,
  samples: Iterable<
    PartSample & { id: string; shipId: string; mountId: string }
  >,
  deviceOf: (
    id: string,
  ) =>
    { shipId: string; mountId: string; definition: string } | null | undefined,
  thrust?: ReadonlyMap<string, number>,
): ShipSystemsState["instruments"] {
  const counts = new Map<string, number>();
  return [...samples]
    .filter((row) => row.shipId === shipId)
    .sort((a, b) => a.mountId.localeCompare(b.mountId))
    .flatMap((row) => {
      const device = deviceOf(row.id);
      if (!device || device.shipId !== shipId || device.mountId !== row.mountId)
        return [];
      const split = device.definition.lastIndexOf("/");
      const component = device.definition.slice(split + 1).split("@")[0];
      const part = prefabComponentDefinition(
        component,
        device.definition.slice(0, split),
      );
      if (
        !part ||
        device.definition.slice(split + 1) !== part.id + "@" + part.revision
      )
        return [];
      const reading = partReading(row, part);
      if (!reading) return [];
      const burn = thrust?.get(row.mountId);
      if (row.heatPct !== undefined && burn !== undefined)
        reading.figures.push({
          label: "Thrust",
          value: Math.round(burn * 100) + "%",
          meter: burn,
        });
      const kind =
        row.heatPct !== undefined
          ? part.id.startsWith("rcs.")
            ? "RCS"
            : "Drive"
          : row.fuelL !== undefined
            ? "Fuel tank"
            : row.airLps !== undefined
              ? "Air unit"
              : "Oxygen";
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      return [
        {
          id: row.id,
          mountId: row.mountId,
          name: kind + " " + n,
          figures: reading.figures,
          warning: reading.overloaded || (reading.heat ?? 0) >= 1,
        },
      ];
    });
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
    lines.push({
      label: "Hottest drive",
      value: peak + "% of limit",
      short: peak + "%",
    });
  if (feed !== undefined)
    lines.push({ label: "Engine feed", value: feed / 1000 + " L/s" });
  if (oxygen !== undefined)
    lines.push({
      label: "Oxygen stored",
      value: oxygen.toFixed(2) + " crew-h",
    });
  if (air !== undefined)
    lines.push({
      label: "Air delivered",
      value: Number(air.toFixed(1)) + " L/s",
    });
  return lines;
}
