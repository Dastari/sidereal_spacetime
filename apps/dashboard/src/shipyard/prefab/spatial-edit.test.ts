import { expect, it } from "vitest";
import {
  SHAPE_TILE_IDS,
  placedTileSize,
  placedTilePolygon,
} from "@sidereal/content/construction-grammar";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { ToolState } from "./keymap";
import { planHit, spatialEdit, workingHeight } from "./spatial-edit";
import { every } from "@sidereal/content/test-every";

const catalog = defaultPrefabComponentCatalog();
const doc = blankShipPrefab("test.s.draft", "Draft");
const tools: ToolState = {
  tool: "hull",
  volume: "hull",
  shape: "square",
  rot: 0,
  reflected: false,
  roomType: "quarters",
  roomLabel: "",
  edgeType: "door.standard",
  component: null,
  mountMode: "interior",
  facing: "fore",
  skylight: [2, 2],
  symmetry: false,
  centreline: 2,
};

it("maps the oblique camera ray through the selected ship-local height", () => {
  const origin = { x: -2, y: 4, z: -1 };
  expect(
    planHit([4, 2], 2, { origin, direction: { x: 0.5, y: -1, z: -1 } }),
  ).toEqual([7, 3]);
  for (const y of [0, 1])
    expect(
      planHit([4, 2], 2, { origin, direction: { x: 0.5, y, z: -1 } }),
    ).toBeNull();
  expect(workingHeight(doc, tools, "flight")).toBeGreaterThan(
    workingHeight(doc, tools, "deck"),
  );
  expect(workingHeight(doc, { ...tools, tool: "room" }, "flight")).toBe(
    workingHeight(doc, tools, "deck"),
  );
});
it("snaps each turn and reflection of every tile with the exact authoring polygon", () =>
  every(SHAPE_TILE_IDS, (shape) => {
    const empty = { ...doc, volumes: [{ ...doc.volumes[0], tiles: [] }] };
    for (const rot of [0, 1, 2, 3] as const)
      for (const reflected of [false, true]) {
        const [w, h] = placedTileSize({ shape, rot });
        const edit = spatialEdit(
          empty,
          catalog,
          { ...tools, shape, rot, reflected },
          [w / 2 - 3, h / 2 + 5],
        )!;
        expect(edit.result.error).toBeUndefined();
        const tile = edit.result.doc.volumes[0].tiles[0];
        expect(tile).toEqual({ shape, rot, reflected, x: -3, y: 5 });
        expect(edit.paths[0].slice(0, -1)).toEqual(placedTilePolygon(tile));
      }
  }));
it("rejects overlaps, disconnected islands and half-valid mirrored edits without changing the draft", () => {
  for (const x of [3.5, 10.5]) {
    const edit = spatialEdit(doc, catalog, tools, [x, 1.5])!;
    expect(edit.result.error).toBeTruthy();
    expect(edit.result.doc).toBe(doc);
  }
  const added = spatialEdit(doc, catalog, tools, [8.5, 0.5])!.result.doc;
  const refused = spatialEdit(
    added,
    catalog,
    { ...tools, symmetry: true },
    [8.5, 3.5],
  )!;
  expect(refused.result.doc).toBe(added);
  const mirrored = spatialEdit(
    doc,
    catalog,
    { ...tools, symmetry: true },
    [8.5, 3.5],
  )!;
  expect(mirrored.paths).toHaveLength(2);
  expect(mirrored.result.doc.volumes[0].tiles).toHaveLength(34);
  const erased = spatialEdit(
    mirrored.result.doc,
    catalog,
    { ...tools, tool: "erase", symmetry: true },
    [8.5, 0.5],
  )!;
  expect(erased.result.doc).toEqual(doc);
});
it("reuses room drag, mount validation and roof placement", () => {
  const room = spatialEdit(
    doc,
    catalog,
    { ...tools, tool: "room" },
    [0.1, 0.1],
    [3.9, 3.9],
  )!;
  expect(room.result.doc.rooms.at(-1)?.rect).toEqual([0, 0, 4, 4]);
  expect(
    spatialEdit(doc, catalog, { ...tools, tool: "mount" }, [3, 1])!.result
      .error,
  ).toContain("component");
  expect(
    spatialEdit(doc, catalog, { ...tools, tool: "skylight" }, [3, 2])!.result
      .doc.skylights[0].at,
  ).toEqual([2, 1]);
});
