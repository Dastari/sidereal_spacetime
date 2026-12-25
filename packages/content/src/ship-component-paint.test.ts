import { expect, it } from "vitest";
import { cabinPaint } from "./cabin-paint";
import { componentPaint } from "./ship-component-paint";

it("paints consoles, seats and beds like the furniture beside them, and leaves the machines alone (#885)", () => {
  for (const theme of ["federation", "aurelian", "crystalline"] as const) {
    const strong = cabinPaint({ id: theme }, "cab_secondary_170");
    for (const piece of [
      "module.console.sensor.sm",
      "module.crew-bunk.sm",
      "prop.props_bridge.pilot_chair",
      "prop.props_quarters.bed_single",
    ])
      expect(componentPaint(theme, piece, "trim"), piece).toEqual(strong);
    // Screens, lamps and the animated machines keep the colours of their models.
    for (const [piece, surface] of [
      ["module.console.sensor.sm", "scr_blue@low"],
      ["reactor.lg", "trim"],
      ["module.coolant-pump.md", "secondary"],
    ] as const)
      expect(componentPaint(theme, piece, surface), piece).toBeUndefined();
  }
  // Yellow and black already.
  expect(
    componentPaint("riftjack", "module.console.sensor.sm", "trim"),
  ).toBeUndefined();
});

it("paints the drone bay like the other parts outside (#885)", () => {
  const bay = (surface: string) =>
      componentPaint("riftjack", "module.drone-bay.lg", surface)!,
    mast = (surface: string) =>
      componentPaint("riftjack", "module.scanner-mast.md", surface)!;
  // Yellow lids, moving ones too, on a black case.
  expect(bay("primary")).toEqual(mast("primary"));
  expect(bay("primary~hatchL0")).toEqual(mast("primary"));
  expect(bay("trim")).toEqual(mast("secondary"));
  // The grille never sinks into the case, nor the frames into the lids.
  for (const theme of ["federation", "riftjack", "aurelian"] as const) {
    const [lid, grille, body] = ["primary", "secondary", "trim"].map(
      (surface) => componentPaint(theme, "module.drone-bay.md", surface),
    );
    expect(grille, theme).not.toEqual(lid);
    expect(grille, theme).not.toEqual(body);
  }
});

it("gives every faction its own blankets, and Orion Crest keeps its blue (#885)", () => {
  expect(cabinPaint({ id: "federation" }, "fabric_blue")).toBeUndefined();
  const [red, , blue] = cabinPaint({ id: "riftjack" }, "fabric_blue")!;
  expect(red).toBeGreaterThan(blue * 10);
});
