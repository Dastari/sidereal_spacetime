import { describe, expect, it } from "vitest";
import { componentPaint, componentWears } from "./ship-component-paint";
import type { ShipThemeId } from "./ship-prefab";
import { shipStructurePaint } from "./ship-structure-paint";
import { SHIP_THEMES } from "./ship-themes";

const themes = Object.keys(SHIP_THEMES) as ShipThemeId[];

describe("paint of outside parts beside a hull built from layers", () => {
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
      componentPaint(theme, "drive.rcs.sm", "hull_bold");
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
    const ring = (theme: ShipThemeId) =>
      componentPaint(theme, "drive.ion-drive.md", "blue");
    // The Federation keeps the usual blue of the model.
    expect(ring("federation")).toBeUndefined();
    const [r, g, b] = ring("aurelian")!;
    expect(Math.min(r, b)).toBeGreaterThan(4 * g);
    // Between the red of an overheated engine and the gold of the industrial ships.
    const share = (c: readonly number[]) => c[1]! / c[0]!;
    expect(share(ring("riftjack")!)).toBeGreaterThan(0.2);
    expect(share(ring("riftjack")!)).toBeLessThan(
      0.6 * share(ring("industrial")!),
    );
  });

  it("lets a model name its paint", () => {
    const { hull, deep } = shipStructurePaint("federation");
    expect(componentWears("drive.rcs.sm", "hull_accent")).toBe(true);
    expect(componentPaint("federation", "drive.rcs.sm", "hull_accent")).toEqual(
      hull.accent,
    );
    expect(componentPaint("federation", "drive.rcs.sm", "hull_deep")).toEqual(
      deep,
    );
  });

  it("shows a great dish in a strong colour on a dull ship", () => {
    const { hull, slate } = shipStructurePaint("riftjack");
    const dish = (surface: string) =>
      componentPaint("riftjack", "module.sensor-dish.md", surface);
    expect(dish("primary")).toEqual(hull.trim);
    expect(dish("secondary")).toEqual(slate);
    // Never less yellow than on the kit: its yellow and its dull grey are yellow.
    for (const piece of ["sensor-dish", "docking-clamp", "scanner-mast"])
      for (const surface of ["primary", "trim"])
        expect(
          componentPaint("riftjack", `module.${piece}.md`, surface),
          piece,
        ).toEqual(hull.trim);
    // On a coloured hull the dish wears the hull and its rim the strong colour.
    const federation = shipStructurePaint("federation").hull;
    const own = (surface: string) =>
      componentPaint("federation", "module.sensor-dish.md", surface);
    expect(own("primary")).toEqual(federation.primary);
    expect(own("trim")).toEqual(federation.secondary);
  });

  it("leaves lamps, metal and models of others alone", () => {
    expect(componentWears("drive.ion-drive.md", "emit_a@high")).toBe(false);
    expect(componentWears("drive.ion-drive.md", "metal")).toBe(false);
    // Orange pipes are strong already.
    expect(componentWears("drive.ion-drive.md", "orange")).toBe(false);
    expect(componentWears("reactor.lg", "primary")).toBe(false);
    expect(
      componentPaint("federation", "reactor.lg", "primary"),
    ).toBeUndefined();
  });

  it("leaves machines and furniture inside as they are", () => {
    for (const piece of [
      "module.battery.md",
      "module.life-support.md",
      "prop.props_bridge.wall_console",
      "prop.props_quarters.bunk_bed",
    ])
      expect(componentWears(piece, "primary"), piece).toBe(false);
  });
});
