import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { WAYFARER_ACCESS_SOURCE as proposed } from "@sidereal/content/wayfarer-access-profile";
import { deriveInterior, readShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabLayout,
} from "./prefab-construction";
import { prefabDeckObstacles, prefabShipObjects } from "./prefab-deck-objects";
import { readConstructionDraft } from "./construction-transactions";

const FED_WAYFARER = readShipPrefab(
  JSON.parse(
    readFileSync(
      new URL("../../content/src/wayfarer-prefab.v1.json", import.meta.url),
      "utf8",
    ),
  ),
);
const catalog = defaultPrefabComponentCatalog();
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");

describe("Wayfarer legacy and active access geometry qualification", () => {
  it("keeps original profile1 construction, geometry, pressure input and fitting identities exact", () => {
    const d = FED_WAYFARER;
    const actual = {
      interior: deriveInterior(d, 0, catalog),
      layout: prefabLayout(d, catalog),
      construction: prefabConstructionDocument(d, catalog),
      // How high they are came later, and does not change where they stand.
      obstacles: prefabDeckObstacles(d, catalog).map(
        ({ topM: _top, ...obstacle }) => obstacle,
      ),
      // Nor does what the details window draws of them.
      objects: prefabShipObjects(d, catalog).map(
        ({ drawnAs: _drawnAs, front: _front, ...object }) => object,
      ),
    };
    expect(
      Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, hash(v)])),
    ).toEqual(PROFILE1_GOLDENS);
  });
  it("admits the derived access blueprint but rejects a profile swapped onto the old layout", () => {
    const draft = prefabConstructionDocument(FED_WAYFARER, catalog);
    draft.prefab.document = structuredClone(proposed);
    expect(() => readConstructionDraft(JSON.stringify(draft))).toThrow(
      /differs|mismatch|derived|binding/,
    );
    const access = prefabConstructionDocument(proposed, catalog);
    expect(() => readConstructionDraft(JSON.stringify(access))).not.toThrow();
  });
});

const PROFILE1_GOLDENS = {
  interior: "6e953d48476b3ec4de1cf10236e96aab88aef0b0b7efe61cba40bab87fe187a9",
  layout: "b941dc5f674953d9183ceda53d924bb0d5ef0f414a47f1094e197ed739b60ab1",
  construction:
    "ca0d78247309166edc259e15bc0c05c0f43f335120219da51aac43f6292c4c40",
  obstacles: "6c7e4a596442163f2e19d571cd418dae36fdc0f859f2816357c2f896b6da2324",
  objects: "6e4841c01e43215c53dfcd33db41120d7ceda25601729c57fb45d38927572032",
};
