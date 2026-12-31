import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { FURNITURE_GLASS, placeFurnitureGlass } from "./furniture-glass";

it("is the glass of the models", () => {
  // Fails when a piece got other glass, or a new piece has some that nobody named.
  execFileSync("python3", [
    "scripts/art_library/station_furnish/piece_glass.py",
    "--check",
  ]);
});

it("turns with its piece: the front of a vending machine looks away from its back", () => {
  for (const turn of [0, 90, 180, 270]) {
    const [pane] = placeFurnitureGlass("vend.drink", [10, 20, 0], turn),
      [ax, ay] = pane!.a,
      [bx, by] = pane!.b,
      angle = (turn * Math.PI) / 180;
    // To the right of a to b, and that is -y of the piece.
    expect((by - ay) / 0.64).toBeCloseTo(Math.sin(angle), 5);
    expect((bx - ax) / 0.64).toBeCloseTo(Math.cos(angle), 5);
    expect(((ax + bx) / 2 - 10) * Math.sin(angle)).toBeCloseTo(
      (0.4 * Math.sin(angle) - 0.11 * Math.cos(angle)) * Math.sin(angle),
      3,
    );
  }
  expect(FURNITURE_GLASS["booth.guard"]).toHaveLength(5);
});
