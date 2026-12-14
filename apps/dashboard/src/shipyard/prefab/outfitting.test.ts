import { prefabConstructionObstacles } from "@sidereal/sim/prefab-deck-objects";
import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import type {
  ShipDraftExtensions,
  ShipDraftFurnishing,
  ShipServicePipe,
} from "@sidereal/sim/ship-draft-ops";
import { copyDraftDeck } from "./deck-draft";
import { buildPublication } from "./publish";
import { readDraftRecord } from "./usePrefabDocument";
import {
  exportDraft,
  importDraft,
  putProp,
  putRoute,
  updateSnapshot,
} from "./outfitting";
import { workspaceDraft } from "./workspace-dressing";

const doc = prefabById("fed.m.crest")!,
  catalog = defaultPrefabComponentCatalog();
const table: ShipDraftFurnishing = {
  placementId: "prop-1",
  deckIndex: 0,
  objectId: "pale-studless.table.standard",
  x: 15,
  y: 8,
  yaw: 0,
  footprintM: [1.5, 1],
};
const bus: ShipServicePipe = {
  id: "line-1",
  deckIndex: 0,
  waypoints: [
    [4, 4],
    [10, 4],
  ],
  channel: "power",
};
const extensions = putRoute(
  { doc, extensions: putProp({ doc }, catalog, table) },
  bus,
);
const publish = (extra?: ShipDraftExtensions) =>
  buildPublication({ prefabConstructionDocument }, doc, catalog, extra);

it("round trips the draft, local history record and published binding without mutating a template", () => {
  const text = exportDraft({ doc, extensions });
  expect(importDraft(text).extensions).toEqual(extensions);
  expect(readDraftRecord(text)?.extensions).toEqual(extensions);
  expect(importDraft(publish(extensions).documentJson).extensions).toEqual(
    extensions,
  );
  expect(JSON.parse(exportDraft({ doc }))).toEqual(
    JSON.parse(JSON.stringify(doc)),
  );
  expect(() =>
    importDraft(
      exportDraft({
        doc,
        extensions: { furnishings: [{ ...table, x: Infinity }] },
      }),
    ),
  ).toThrow();
});
it("preserves untouched lists, distinguishes explicit final removal and updates existing ids", () => {
  const remote = publish(extensions).documentJson;
  for (const clear of [{ furnishings: [] }, { servicePipes: [] }]) {
    const local = publish(clear);
    const draft = workspaceDraft(local.documentJson, remote, local.edited);
    expect(draft.operation).toBeUndefined();
    expect(draft.replacing).toHaveLength(1);
    expect(importDraft(draft.documentJson).extensions).toEqual(
      "furnishings" in clear
        ? { servicePipes: [bus] }
        : { furnishings: [table] },
    );
  }
  expect(
    putProp({ doc, extensions }, catalog, { ...table, yaw: Math.PI / 2 })
      .furnishings,
  ).toHaveLength(1);
  expect(
    putRoute({ doc, extensions }, { ...bus, channel: "data" }).servicePipes,
  ).toHaveLength(1);
});
it("copies each deck's equipment once with independent ids and trims only the deleted deck", () => {
  const duplicate = copyDraftDeck(doc, 0);
  const copied = updateSnapshot({ doc, extensions }, duplicate, 0);
  expect(copied.extensions?.furnishings).toEqual([
    table,
    { ...table, placementId: "prop-2", deckIndex: 1 },
  ]);
  expect(copied.extensions?.servicePipes).toEqual([
    bus,
    { ...bus, id: "line-2", deckIndex: 1 },
  ]);
  expect(updateSnapshot(copied, doc).extensions).toEqual(extensions);
});
it("refuses overlap with saved objects, a fixed medical bed or an invalid route", () => {
  expect(() =>
    putProp({ doc, extensions }, catalog, { ...table, placementId: "other" }),
  ).toThrow();
  expect(() =>
    putProp({ doc }, catalog, { ...table, x: 5.2875, y: 0.8 }),
  ).toThrow();
  expect(() =>
    putRoute(
      { doc },
      {
        ...bus,
        waypoints: [
          [4, 4],
          [9, 7],
        ],
      },
    ),
  ).toThrow();
});
it("keeps the Crest lounge and its service layer on the published walking frame", () => {
  let next: ShipDraftExtensions = extensions;
  for (const [i, [objectId, x, y]] of (
    [
      ["decor.floor-plant", 12.625, 6.625],
      ["decor.cold-cabinet", 12.625, 8.25],
      ["decor.floor-plant", 16.375, 9.375],
    ] as const
  ).entries()) {
    next = putProp({ doc, extensions: next }, catalog, {
      ...table,
      placementId: "p-" + i,
      objectId,
      x,
      y,
      footprintM: [0.625, 0.625],
    });
  }
  const json = publish(next).documentJson;
  const obstacles = prefabConstructionObstacles(JSON.parse(json))!.filter((o) =>
    o.id.startsWith("prefab-furnishing:"),
  );
  expect(obstacles).toHaveLength(4);
  const placed = obstacles.find((o) => o.id === "prefab-furnishing:prop-1")!;
  expect(placed.vertices).toEqual(
    expect.arrayContaining([
      [-3.5, 2.25],
      [-2.5, 3.75],
    ]),
  );
  expect(importDraft(json).extensions?.servicePipes).toEqual([bus]);
});
