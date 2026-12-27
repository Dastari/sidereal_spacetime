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

test("the visitor predicts the same steps as the owner through an open ship door", async () => {
  const {
    compileDeckCollision,
    resolveDeckCollision,
    walkDeckCircle,
    canOccupyDeck,
  } = await import("./construction-collision");
  const full = installed("fed.s.wren-plan"),
    { shellJson, rooms } = splitVisitorDocument(full)!;
  const guest = mergeVisitorDocument(
    shellJson,
    rooms.slice(0, 2).map((r) => r.pieces),
  );
  const deck = (doc: string) => {
    const { layout } = JSON.parse(doc);
    return compileDeckCollision(layout, layout.decks[0].id, {
      shipId: "ship",
      perimeterHalfWidthM: 0.05,
      partitionHalfWidthM: 0.05,
    });
  };
  const source = deck(full),
    shown = deck(guest);
  let walked = 0;
  for (const { id, a, b } of source.openings) {
    const door = [{ openingId: id, passable: true }];
    const owner = resolveDeckCollision(source, door),
      visitor = resolveDeckCollision(shown, door);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
      dx = (a[1] - b[1]) / length,
      dy = (b[0] - a[0]) / length;
    const start = {
      shipId: "ship",
      deckId: source.deckId,
      position: [
        (a[0] + b[0]) / 2 - 0.6 * dx,
        (a[1] + b[1]) / 2 - 0.6 * dy,
      ] as [number, number],
    };
    if (!canOccupyDeck(owner, start, 0.3)) continue;
    let pos = start.position;
    for (let i = 0; i < 6; i++) {
      const step = (frame: typeof owner) =>
        walkDeckCircle(
          frame,
          { ...start, position: pos },
          [dx * 0.2, dy * 0.2],
          0.3,
        ).position;
      const expected = step(owner);
      expect(step(visitor)).toEqual(expected);
      pos = expected;
    }
    if (
      Math.hypot(pos[0] - start.position[0], pos[1] - start.position[1]) > 1.19
    )
      walked++;
  }
  expect(walked).toBeGreaterThan(0);
});
