import { expect, it } from "vitest";
import { consoleInstruments, panelInstrument } from "./orbital-instruments";
import { fittedObjectMatrix } from "./authored-template-objects";
import { printVertices } from "./orbital-print";

const wing = "prop.props_workrooms.utility_console";
const matrix = fittedObjectMatrix(
  { boundsMin: [-0.394, -0.25, 0], boundsMax: [0.394, 0.274, 0.88] },
  [3, 2],
  [1, 1],
  0.88,
  1,
  0.1875,
);

it("assigns screen art from the installed component before defaulting to the room", () => {
  const row = { object: "mount:test", piece: wing, matrix };
  const art = (id?: string) =>
    consoleInstruments(row, "bridge", "bridge", id)[0].art;
  expect(art("console.command.sm")).toBe("course");
  expect(art("console.sensor.sm")).toBe("scanner");
  expect(art("console.engineering.sm")).toBe("capacitor");
  expect(art("console.fire-control.sm")).toBe("security");
  expect(consoleInstruments(row, "med", "medbay")[0].art).toBe("pulse");
  expect(
    consoleInstruments({ ...row, piece: "unknown" }, "med", "medbay"),
  ).toEqual([]);
  expect(consoleInstruments(row, "rest", "lounge")).toEqual([]);
  expect(panelInstrument("cargo", true)).toBe("grille");
});

it("clears the actual sloped console traces after scaling and rotating each socket", () => {
  // Sample local (Y,Z) on the frontmost trace. A 3 mm gap keeps the print
  // off the emitting faces while the original narrow frame stays exposed.
  for (const [piece, y, z, count] of [
    [wing, -0.11353, 0.72056, 1],
    ["prop.props_bridge.wall_console", -0.2244, 0.89075, 2],
    ["prop.props_bridge.wall_console_low", -0.18268, 0.83163, 2],
  ] as const)
    for (const turn of [0, 1, 2, 3]) {
      const matrix = fittedObjectMatrix(
        { boundsMin: [-1, -0.5, 0], boundsMax: [1, 0.5, 2] },
        [3, 2],
        [2, 2],
        1,
        turn,
        0.1875,
      );
      const prints = consoleInstruments(
        { object: "fixture", piece, matrix },
        "bridge",
        "bridge",
      );
      expect(prints).toHaveLength(count);
      expect(new Set(prints.map((p) => p.art)).size).toBe(count);
      for (const p of prints) {
        const normal = (p.x - 3) * p.nx + (p.y - 2) * p.ny;
        const clearance = normal * 2 - (z - (p.z - 0.1875) * 2) * p.slope! - y;
        expect(clearance).toBeGreaterThan(0.002);
        expect(clearance).toBeLessThan(0.004);
        const v = printVertices(p, [3, 2]);
        expect(v[7] - v[4]).toBeCloseTo(p.height);
        expect((v[6] - v[3]) * p.ny + (v[8] - v[5]) * p.nx).toBeCloseTo(
          p.height * p.slope!,
        );
      }
    }
});
