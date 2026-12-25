import { expect, test } from "vitest";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { planConstructionInstance } from "./construction-instance";
import { compileConstruction } from "./construction-transactions";
import {
  prefabConstructionDocument,
  PREFAB_DECK_ID,
} from "./prefab-construction";
import {
  compileShownShip,
  mergeVisitorDocument,
  splitVisitorDocument,
} from "./visitor-document";

/** The document of a ship as a reducer installs it: with ids of its own. */
function installed(prefabId: string) {
  const snapshot = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(
        prefabById(prefabId)!,
        defaultPrefabComponentCatalog(),
      ),
    ),
  );
  let id = 0;
  return JSON.stringify(
    planConstructionInstance(
      snapshot,
      {
        blueprintRevisionId: "b",
        expectedBlueprintSha256: snapshot.sha256,
        sourceDeckId: PREFAB_DECK_ID,
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`,
    ).document,
  );
}

test.each(["fed.s.wren-plan", SHIP_PLANS.find((p) => p.sizeClass === "L")!.id])(
  "%s: the shell says nothing of the rooms, and with all of them it is the owner's ship again",
  (prefabId) => {
    const json = installed(prefabId),
      { shellJson, rooms } = splitVisitorDocument(json)!,
      doc = JSON.parse(json).prefab.document,
      shell = JSON.parse(shellJson);
    // Rooms come in any order, and one may come twice.
    const pieces = JSON.parse(
      JSON.stringify([...rooms.slice(3), ...rooms].map((r) => r.pieces)),
    );
    expect(mergeVisitorDocument(shellJson, pieces)).toBe(json);

    const hidden = [
      ...doc.rooms.flatMap((r: any) => [`"room-${r.id}"`, `"${r.label}"`]),
      ...doc.mounts
        .filter((m: any) => m.attach === "interior")
        .map((m: any) => `"component":"${m.component}","attach":"interior"`),
      ...(doc.fixtures ?? []).map((f: any) => `"design":"${f.design}"`),
    ];
    expect(hidden.length).toBeGreaterThan(20);
    expect(hidden.filter((text) => shellJson.includes(text))).toEqual([]);
    expect(new Set(shell.layout.rooms.map((r: any) => r.type)).size).toBe(1);
    // A reducer takes no such document.
    expect(() => compileConstruction(shellJson)).toThrow(/differs|is invalid/);
    // It still reads as a ship: the client draws and walks it, also with a part of the rooms.
    for (const some of [
      [],
      [rooms[0].pieces],
      rooms.slice(1, 4).map((r) => r.pieces),
    ]) {
      const part = mergeVisitorDocument(shellJson, some),
        seen = JSON.parse(part);
      expect(() => compileShownShip(part)).not.toThrow();
      expect(() => readShipPrefab(seen.prefab.document)).not.toThrow();
      expect(seen.layout.tiles).toHaveLength(shell.layout.tiles.length);
    }
  },
);
