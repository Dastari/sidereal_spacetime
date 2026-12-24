import { describe, expect, it } from "vitest";
import {
  componentPaint,
  componentWears,
  themeWearsParts,
} from "./ship-component-paint";
import type { ShipThemeId } from "./ship-prefab";
import { shipStructurePaint } from "./ship-structure-paint";
import { SHIP_THEMES } from "./ship-themes";

const themes = (Object.keys(SHIP_THEMES) as ShipThemeId[]).filter(
  themeWearsParts,
);

describe("paint of engines and radiators", () => {
  it("takes every colour from the paint of the ship", () => {
    for (const theme of themes) {
      const { hull, slate } = shipStructurePaint(theme),
        colours = [slate, ...Object.values(hull)];
      for (const surface of ["primary", "secondary", "trim", "accent"])
        for (const piece of ["drive.ion-drive.md", "module.radiator.md"])
          expect(colours).toContainEqual(componentPaint(theme, piece, surface));
    }
  });

  it("keeps the strong colours of a faction", () => {
    const federation = shipStructurePaint("federation"),
      raiders = shipStructurePaint("riftjack");
    const bold = (theme: ShipThemeId) =>
      componentPaint(theme, "drive.thrust-block.sm", "primary");
    expect(bold("federation")).toEqual(federation.hull.secondary);
    expect(bold("riftjack")).toEqual(raiders.hull.trim);
    // The deep teal, not the grey-blue rims beside it.
    expect(bold("crystalline")).toEqual(
      shipStructurePaint("crystalline").hull.secondary,
    );
    // A dull grey hull gives black machines with yellow, not grey ones.
    const body = (theme: ShipThemeId) =>
      componentPaint(theme, "drive.ion-drive.md", "secondary");
    expect(body("federation")).toEqual(federation.hull.primary);
    expect(body("riftjack")).toEqual(raiders.slate);
  });

  it("never paints body and panels of an engine alike", () => {
    for (const theme of themes)
      expect(
        componentPaint(theme, "drive.ion-drive.md", "primary"),
      ).not.toEqual(componentPaint(theme, "drive.ion-drive.md", "secondary"));
  });

  it("gives nozzle rings the light of the faction", () => {
    for (const piece of ["drive.ion-drive.md", "drive.rcs.sm"]) {
      const ring = (theme: ShipThemeId) =>
        componentPaint(theme, piece, "blue", true);
      // The Federation keeps the usual blue of the model.
      expect(ring("federation")).toBeUndefined();
      // So does every ship whose light the owner has not seen.
      expect(componentPaint("riftjack", piece, "blue")).toBeUndefined();
      const [r, g, b] = ring("aurelian")!;
      expect(Math.min(r, b)).toBeGreaterThan(4 * g);
      // Between the red of an overheated engine and the gold of the industrial ships.
      const share = (c: readonly number[]) => c[1]! / c[0]!;
      expect(share(ring("riftjack")!)).toBeGreaterThan(0.2);
      expect(share(ring("riftjack")!)).toBeLessThan(
        0.6 * share(ring("industrial")!),
      );
    }
  });

  it("leaves lamps, metal and pipes alone", () => {
    for (const surface of ["emit_a@high", "metal", "dark", "orange"])
      expect(componentWears("drive.ion-drive.md", surface), surface).toBe(
        false,
      );
  });

  it("paints dishes, masts and docking parts in the strong colours", () => {
    const { hull, slate } = shipStructurePaint("riftjack"),
      raider = (piece: string, surface: string) =>
        componentPaint("riftjack", piece, surface);
    // Never less yellow than on the kit: its yellow and its dull grey are yellow, with black
    // between.
    for (const piece of [
      "module.docking-clamp.md",
      "module.scanner-mast.md",
      "module.salvage-arm.md",
      "module.shield-emitter.md",
    ]) {
      expect(raider(piece, "primary"), piece).toEqual(hull.trim);
      expect(raider(piece, "trim"), piece).toEqual(hull.trim);
      expect(raider(piece, "secondary"), piece).toEqual(slate);
    }
    // A dish would look like a hole in black.
    expect(raider("module.sensor-dish.md", "primary")).toEqual(hull.trim);
    expect(raider("module.sensor-dish.md", "trim")).toEqual(hull.trim);
    // Flat parts have no yellow foot, so their frame is yellow.
    for (const piece of ["module.docking-port.md", "module.solar-array.md"])
      expect(raider(piece, "trim"), piece).toEqual(hull.trim);
    for (const theme of themes) {
      const { hull, slate } = shipStructurePaint(theme),
        colours = [slate, ...Object.values(hull)];
      for (const piece of [
        "drive.rcs.sm",
        "drive.resonance-drive.aurelian.sm",
        "module.sensor-dish.md",
        "module.relay-beacon.md",
        "module.salvage-arm.md",
      ])
        for (const surface of ["primary", "secondary", "trim", "accent"])
          expect(colours, `${theme} ${piece}`).toContainEqual(
            componentPaint(theme, piece, surface),
          );
    }
  });

  it("leaves the machines inside as they are", () => {
    for (const piece of [
      "module.battery.md",
      "module.life-support.md",
      "reactor.lg",
      "prop.props_bridge.wall_console",
    ])
      for (const surface of ["primary", "secondary", "trim", "accent"]) {
        expect(componentWears(piece, surface), piece).toBe(false);
        expect(
          componentPaint("riftjack", piece, surface),
          piece,
        ).toBeUndefined();
      }
  });
});
