/** Lightweight furnish paint-row lookup with zero machine-kit or seating imports. */
import { STATION_PAINT_SET_ROW } from "../station/geometry-core";
import {
  STATION_FIXED_PAINT_ROW,
  type StationKitPaint,
} from "../station-kit/paints";
import file from "./paints.json";

const FIXED = file.fixed as unknown as Record<string, StationKitPaint>;
/** Paints that are the same for every faction, in the order of their rows. */
export const STATION_FURNISH_PAINTS: readonly string[] = Object.keys(FIXED);
export const STATION_FURNISH_ROWS = new Map(
  STATION_FURNISH_PAINTS.map((name, i) => [name, STATION_PAINT_SET_ROW + i]),
);
export const stationFurnishRow = (paint: string) =>
  STATION_FURNISH_ROWS.get(paint) ??
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];

/** The paints for `paintSets` of a station view, in the order of their rows. */
export const stationFurnishPaintSets = (): StationKitPaint[] =>
  STATION_FURNISH_PAINTS.map((name) =>
    // The red lamps show the way out when the others sag.
    name === "den:red"
      ? { ...FIXED[name]!, steady: true }
      : name === "den:screen"
        ? { ...FIXED[name]!, picture: true }
        : FIXED[name]!,
  );
