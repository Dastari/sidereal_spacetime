import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  authoredTemplateComponents,
  authoredTemplateObjectPiece,
  authoredTemplateObjects,
  fittedObjectMatrix,
  TEMPLATE_OBJECT_PIECES,
  authoredInteriorComponentPiece,
} from "./authored-template-objects";
import {
  DECK_OBJECT_DESIGNS,
  deckObjectVisualUrl,
} from "@sidereal/content/ship-furniture";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { every } from "@sidereal/content/test-every";
const piece = {
  boundsMin: [-0.3, -0.2, 0] as const,
  boundsMax: [0.4, 0.3, 0.7] as const,
};
const point = (m: number[][], p: number[]) =>
  m.slice(0, 3).map((r) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + r[3]);
describe("template furnishing socket fit", () => {
  const sofa = "shipyard.equipment.lounge-sofa";
  it("verifies the native straight sofa GLB and its reserved envelope", () => {
    const url = deckObjectVisualUrl(sofa)!;
    const source = new URL(
      "../../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    );
    const manifest = JSON.parse(
      readFileSync(new URL("manifest.json", source), "utf8"),
    );
    const asset = manifest.objects.find(
      (o: { designId: string }) => o.designId === sofa,
    );
    expect(
      createHash("sha256").update(readFileSync(source)).digest("hex"),
    ).toBe(asset.sha256);
    expect(asset.boundsM).toEqual([
      [-1.25, -0.4375, 0],
      [1.25, 0.4375, 0.875],
    ]);
  });
  it("assigns only generated shallow sockets to the straight sofa at every facing", () => {
    const catalog = defaultPrefabComponentCatalog();
    const dressed = dressShip(prefabById("fed.m.crest")!, { catalog });
    const generated = dressed.objects.find((o) => o.designId === sofa)!;
    expect(generated.size).toEqual([2.5, 0.875]);
    for (const facing of ["fore", "port", "aft", "starboard"] as const) {
      const size: [number, number] =
        facing === "port" || facing === "starboard"
          ? [2.5, 0.875]
          : [0.875, 2.5];
      const socket = { ...generated, facing, size };
      expect(authoredTemplateObjectPiece(socket)).toBe(
        TEMPLATE_OBJECT_PIECES[sofa],
      );
      expect(authoredTemplateObjectPiece(socket, true)).toBeUndefined();
      expect(
        authoredTemplateObjects(
          { ...dressed, objects: [socket] },
          new Map(),
          true,
        ),
      ).toEqual([]);
      expect(
        authoredTemplateObjectPiece({ ...socket, heightTexels: 13 }, true),
      ).toBe(TEMPLATE_OBJECT_PIECES[sofa]);
      expect(
        authoredTemplateObjectPiece({ ...socket, fixture: "manual" }, true),
      ).toBe(TEMPLATE_OBJECT_PIECES[sofa]);
    }
  });
  it("keeps the full corner sofa for the deep fixture of the Kestrel", () => {
    const catalog = defaultPrefabComponentCatalog();
    const fixtures = dressShip(prefabById("fed.l.kestrel-fleet")!, {
      catalog,
    }).objects.filter((o) => o.designId === sofa);
    expect(fixtures).toHaveLength(1);
    for (const fixture of fixtures)
      expect(authoredTemplateObjectPiece(fixture, true)).toBe(
        "prop.props_lounge.sofa_l",
      );
  });
  it("maps all room furniture, with dedicated reactor machinery retained", () => {
    expect(
      DECK_OBJECT_DESIGNS.filter((id) => !TEMPLATE_OBJECT_PIECES[id]),
    ).toEqual(["shipyard.equipment.reactor"]);
    expect(authoredInteriorComponentPiece("reactor.fission.sm")).toBeNull();
    expect(authoredInteriorComponentPiece("console.navigation.sm")).toBe(
      "prop.props_bridge.pilot_chair",
    );
    // With a chair of its own in front of it the console is a desk, not a second chair.
    expect(authoredInteriorComponentPiece("console.navigation.sm", true)).toBe(
      "prop.props_workrooms.utility_console",
    );
    // In a command post it is the middle of the curved desk and has no model of its own.
    const dressed = dressShip(prefabById("fed.m.wayfarer-plan")!, {
        catalog: defaultPrefabComponentCatalog(),
      }),
      drawn = authoredTemplateComponents(
        dressed,
        new Map(
          [
            "prop.props_workrooms.utility_console",
            "prop.props_quarters.bunk_bed",
            "prop.props_workrooms.grow_hood",
          ].map((id) => [id, { id, ...piece } as never]),
        ),
      ).map(({ object }) => object);
    expect(drawn).toContain("mount:sensors");
    expect(drawn).not.toContain("mount:helm");
  });
  it("draws each piece under the name and with the front that the picker looks for", () => {
    const catalog = defaultPrefabComponentCatalog(),
      any = { get: (id: string) => ({ id, ...piece }) } as never,
      sides = { fore: [1, 0], port: [0, 1], aft: [-1, 0], starboard: [0, -1] };
    let seen = 0;
    for (const id of [
      "fed.l.bastion-plan",
      "fed.m.wayfarer-plan",
      "fed.m.crest",
    ]) {
      const doc = prefabById(id)!,
        found = new Map(
          prefabShipObjects(doc, catalog).map((o) => [o.drawnAs ?? o.id, o]),
        ),
        dressed = dressShip(doc, { catalog });
      for (const { object, matrix } of [
        ...authoredTemplateObjects(dressed, any, true),
        ...authoredTemplateComponents(dressed, any),
      ]) {
        const { front, designId, componentId } = found.get(object)!,
          size = Math.hypot(matrix[0][1], matrix[1][1]);
        // The side people use is +Y of the model.
        expect(
          [matrix[0][1] / size, matrix[1][1] / size].map(Math.round),
          `${id} ${designId ?? componentId}`,
        ).toEqual(sides[front!].map((n) => expect.closeTo(n)));
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(60);
  });
  it("fits every turned asymmetric object inside its unchanged socket", () =>
    every([0, 1, 2, 3], (turns) => {
      const matrix = fittedObjectMatrix(
        piece,
        [5, 7],
        [0.5, 0.8],
        0.65,
        turns,
        0.1875,
      );
      const corners = [-0.3, 0.4].flatMap((x) =>
        [-0.2, 0.3].flatMap((y) =>
          [0, 0.7].map((z) => point(matrix, [x, y, z])),
        ),
      );
      for (const [x, y, z] of corners) {
        expect(Math.abs(x - 5)).toBeLessThanOrEqual(0.25 + 1e-9);
        expect(Math.abs(y - 7)).toBeLessThanOrEqual(0.4 + 1e-9);
        expect(z).toBeGreaterThanOrEqual(0.1875);
        expect(z).toBeLessThanOrEqual(0.8375 + 1e-9);
      }
    }));
  it("fits a cargo cell without changing stack height at every turn", () =>
    every([0, 1, 2, 3], (turn) => {
      const box = {
        boundsMin: [0, 0, 0],
        boundsMax: [0.516, 0.526, 0.522],
      } as const;
      const m = fittedObjectMatrix(box, [0, 0], [1, 1], 1, turn, 0, 0.49);
      const a = point(m, [...box.boundsMin]),
        b = point(m, [...box.boundsMax]);
      expect(
        Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])),
      ).toBeCloseTo(0.49);
      expect(b[2] - a[2]).toBeCloseTo(0.522);
    }));
  it("keeps the smaller native crate at source size in a larger reserved socket", () => {
    const m = fittedObjectMatrix(piece, [0, 0], [2, 2], 2, 0, 0.1875);
    const a = point(m, piece.boundsMin as unknown as number[]),
      b = point(m, piece.boundsMax as unknown as number[]);
    expect(Math.abs(b[0] - a[0])).toBeCloseTo(0.5);
    expect(Math.abs(b[1] - a[1])).toBeCloseTo(0.7);
    expect(Math.abs(b[2] - a[2])).toBeCloseTo(0.7);
  });
});
