import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  engagePersonalTractor,
  readTractorBeamView,
  releasePersonalTractor,
  tractorBeamsForScene,
} from "./tractor-beam-service";

function makeDb(tables: Record<string, unknown[]>) {
  return new Proxy(
    {},
    {
      get: (_, key: string) => ({
        iter: () => (tables[key] ?? [])[Symbol.iterator](),
      }),
    },
  ) as DbConnection["db"];
}

test("readTractorBeamView surfaces range, stacking, and held-by-other refusals", () => {
  const db = makeDb({
    ownCharacters: [
      { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
    ],
    ownConstructionLocation: [{ characterId: "me", deckId: "deck-1" }],
    ownShipCargoContainers: [
      {
        id: "crate-near",
        shipId: "ship-1",
        deckId: "deck-1",
        sizeClass: "1scu",
        x: 2,
        y: 0,
        baseZM: 0,
        quarterTurns: 0,
        revision: 1n,
      },
      {
        id: "crate-far",
        shipId: "ship-1",
        deckId: "deck-1",
        sizeClass: "1scu",
        x: 15,
        y: 0,
        baseZM: 0,
        quarterTurns: 0,
        revision: 1n,
      },
    ],
    visibleTractorBeamLinks: [
      {
        characterId: "rival",
        shipId: "ship-1",
        targetKind: "cargo_crate",
        targetId: "crate-near",
        holdX: 2,
        holdY: 0,
        active: true,
      },
    ],
  });

  const view = readTractorBeamView(db, {
    error: "",
    notice: "",
    pending: false,
    connected: true,
  });
  expect(view.targets).toHaveLength(2);
  expect(view.targets[0]).toMatchObject({
    id: "crate-near",
    heldByOther: true,
  });
  expect(view.targets[1]).toMatchObject({
    id: "crate-far",
    refusal: expect.stringMatching(/Out of range/i),
  });

  const beams = tractorBeamsForScene(undefined, db, false);
  expect(beams).toHaveLength(1);
  expect(beams[0]).toMatchObject({
    sourceCharacterId: "rival",
    targetId: "crate-near",
  });
});

test("engagePersonalTractor and releasePersonalTractor pass expected revision and operationId", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const links: Record<string, unknown>[] = [];
  const db = makeDb({ ownTractorBeamLinks: links });
  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (name === "engageTractorBeam")
          links.push({ active: true, revision: 1n, ...args });
        if (name === "releaseTractorBeam") links.length = 0;
      },
    },
  );
  const c = { db, reducers, isActive: true } as unknown as DbConnection;

  await engagePersonalTractor(c, "cargo_crate", "crate-1");
  await releasePersonalTractor(c);
  expect(calls.map(([name]) => name)).toEqual([
    "engageTractorBeam",
    "releaseTractorBeam",
  ]);
  expect(calls[0]![1]).toMatchObject({
    targetKind: "cargo_crate",
    targetId: "crate-1",
    expectedRevision: 0n,
  });
  expect(calls[1]![1]).toMatchObject({ expectedRevision: 1n });
});
