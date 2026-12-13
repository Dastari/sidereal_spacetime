import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileAuthoredTemplatePlan,
  retainedAuthoredTemplateKitPlacement,
} from "@sidereal/sim/authored-template-plan";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { applyOrbitalBelt } from "./orbital-belt";
import { orbitalPrints, printVertices } from "./orbital-print";
import { applyOrbitalPortals } from "./orbital-portals";
import kit from "./orbital-kit.json";

const pieces = new Map(kit.pieces.map((p) => [p.id, p]));
const options = { catalog: defaultPrefabComponentCatalog() };
const doc = prefabById("fed.m.crest")!;
const dressed = dressShip(doc, options);
const plan = () => compileAuthoredTemplatePlan(doc, options);

it("closes cabin linings behind wings without bridging a cargo hatch or filling flight bands", () => {
  const p = plan();
  const openings = structuredClone(p.interiors[0].doors);
  applyOrbitalBelt(doc, p, pieces);
  const heights = (x: number, view: "flight" | "deck") =>
    p.instances
      .filter((r) => {
        const [a, b] = r.matrix;
        return (
          r.view === view &&
          r.piece.startsWith("belt.") &&
          b[3] === 0 &&
          a[3] < x &&
          a[3] + a[0] > x
        );
      })
      .map((r) => [r.matrix[2][3], r.matrix[2][3] + r.matrix[2][2]]);
  for (let x = 4.5; x < 12; x++) {
    expect(heights(x, "deck")).toEqual([[0, 2]]);
    const flight = heights(x, "flight");
    expect(flight[0][1]).toBe(0.625);
    expect(flight[1][0]).toBe(1.75);
  }
  expect(heights(14.5, "deck")).toEqual([]);
  expect(p.interiors[0].doors).toEqual(openings);
});

it("keeps outer doors and their exact coordinates and replaces matching inner frames only", () => {
  const p = plan();
  const legacy = structuredClone(p.excludedLegacyInstances);
  applyOrbitalPortals(p, dressed, new Map());
  expect(p.excludedLegacyInstances).toEqual(legacy);
  applyOrbitalPortals(p, dressed, pieces);
  const frames = p.instances.filter((r) => r.piece.startsWith("access."));
  const doors = p.interiors[0].doors.filter((d) => !d.exterior);
  expect(frames).toHaveLength(doors.length);
  for (const door of doors) {
    const row = frames.find((f) => f.object === "portal:" + door.id)!;
    expect(row.piece).toBe(
      door.type === "door.airlock" ? "access.seal" : "access.passage",
    );
    for (const [i, pt] of [door.a, door.b].entries()) {
      expect(
        row.matrix.slice(0, 2).map((r) => r[3] + r[0] * 2 * i + r[1] * 0.1875),
      ).toEqual(pt);
    }
  }
  const replaced = p.excludedLegacyInstances.slice(legacy.length);
  expect(replaced).toHaveLength(doors.length);
  expect(
    replaced.every((r) => !retainedAuthoredTemplateKitPlacement(p, r)),
  ).toBe(true);
  expect(p.excludedLegacyInstances.slice(0, legacy.length)).toEqual(legacy);
});

it("selects supported room signs and themed panels once, allowing opt-out per room", () => {
  const p = plan();
  applyOrbitalBelt(doc, p, pieces);
  const flight = orbitalPrints(doc, p, "flight", () => 1);
  expect(flight.every((d) => !d.room)).toBe(true);
  const deck = orbitalPrints(doc, p, "deck", () => 1, [], dressed.components);
  expect(
    deck.some((d) => d.art === "badge" && d.text === doc.markings.name),
  ).toBe(true);
  const withCrewPoster = orbitalPrints(
    doc,
    p,
    "deck",
    () => 1,
    [
      {
        object: "wall:lounge:15.5,6:1",
        region: "lounge",
        piece: "prop.props_lounge.poster_goodcrew",
      },
    ],
    dressed.components,
  );
  expect(
    withCrewPoster.some((d) => d.room === "lounge" && d.art === "orbit"),
  ).toBe(true);
  expect(
    withCrewPoster.filter((d) => d.art === "poster").map((d) => d.type),
  ).toEqual(["medbay"]);
  const names = deck.filter((d) => d.art === "room");
  expect(new Set(names.map((p) => p.room)).size).toBe(names.length);
  expect(names.find((d) => d.type === "engineering")!.x).toBeLessThan(2);
  expect(names.map((d) => d.text)).toContain("WORKSHOP");
  expect(
    deck
      .filter((d) => d.art === "poster")
      .map((d) => d.type)
      .sort(),
  ).toEqual(["lounge", "medbay"]);
  expect(
    orbitalPrints(doc, p, "deck", (id) => (id === "med" ? null : 1)).some(
      (d) => d.room === "med",
    ),
  ).toBe(false);
  expect(orbitalPrints(doc, p, "deck", () => null).some((d) => d.room)).toBe(
    false,
  );
  for (const d of deck) {
    // Quad winding follows its face even under the mirrored prefab frame.
    const v = printVertices(d, [12, 5]);
    expect((v[3] - v[0]) * d.nx - (v[5] - v[2]) * d.ny).toBeCloseTo(-d.width);
    expect(v[7] - v[1]).toBeCloseTo(d.height);
  }
});

it("keeps panels off an interrupted wall, even if the remaining cells share a room", () => {
  const p = plan();
  applyOrbitalBelt(doc, p, pieces);
  p.instances = p.instances.filter(
    (r) =>
      r.piece.startsWith("belt.") &&
      [5, 7].includes(r.matrix[0][3]) &&
      r.matrix[1][3] === 0 &&
      r.matrix[0][0] === 1,
  );
  expect(p.instances.length).toBeGreaterThan(1);
  expect(
    orbitalPrints(doc, p, "deck", () => 1).some((r) => r.art === "room"),
  ).toBe(false);
});
