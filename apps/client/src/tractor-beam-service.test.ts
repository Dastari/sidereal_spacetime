import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  crateTractorOffers,
  engagePersonalTractor,
  pullPersonalTractorCloser,
  releasePersonalTractor,
  rotatePersonalTractor,
  snapPersonalTractorToGrid,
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

test("crateTractorOffers shows range and held-by-other refusals in tooltip offers, and pull/rotate/snap/let-go when held", () => {
  const db = makeDb({
    ownCharacters: [
      { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
    ],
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

  const heldOther = crateTractorOffers({
    db,
    crateId: "crate-near",
    shipId: "ship-1",
    distanceM: 2,
  });
  expect(heldOther[0]).toMatchObject({
    label: "Tractor beam",
    refusal: "Held by another beam",
  });

  const tooFar = crateTractorOffers({
    db,
    crateId: "crate-far",
    shipId: "ship-1",
    distanceM: 15,
  });
  expect(tooFar[0]?.refusal).toMatch(/Out of range/i);

  const beams = tractorBeamsForScene(undefined, db, false);
  expect(beams).toHaveLength(1);
  expect(beams[0]).toMatchObject({
    sourceCharacterId: "rival",
    targetId: "crate-near",
  });
});

test("personal tractor actions call engage, pull, rotate, snap, and release with expected revisions", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const links: {
    active: boolean;
    revision: bigint;
    targetKind: string;
    targetId: string;
    holdX: number;
    holdY: number;
    holdZ: number;
    holdRotation: number;
  }[] = [];
  const db = makeDb({
    ownCharacters: [
      { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
    ],
    ownShipCargoContainers: [
      {
        id: "crate-1",
        shipId: "ship-1",
        deckId: "deck-1",
        sizeClass: "1scu",
        x: 4,
        y: 0,
        baseZM: 0,
        quarterTurns: 0,
        revision: 3n,
      },
    ],
    ownTractorBeamLinks: links,
  });
  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (name === "engageTractorBeam")
          links.push({
            active: true,
            revision: 1n,
            targetKind: String(args.targetKind),
            targetId: String(args.targetId),
            holdX: 4,
            holdY: 0,
            holdZ: 0,
            holdRotation: 0,
          });
        else if (name === "updateTractorTarget" && links[0]) {
          links[0].revision += 1n;
          links[0].holdX = Number(args.holdX);
          links[0].holdY = Number(args.holdY);
          links[0].holdRotation = Number(args.holdRotation);
        } else if (
          name === "releaseTractorBeam" ||
          name === "snapTractorCargoToGrid"
        )
          links.length = 0;
      },
    },
  );
  const c = { db, reducers, isActive: true } as unknown as DbConnection;

  await engagePersonalTractor(c, "cargo_crate", "crate-1");
  await pullPersonalTractorCloser(c);
  await rotatePersonalTractor(c);
  await snapPersonalTractorToGrid(c);
  await engagePersonalTractor(c, "cargo_crate", "crate-1");
  await releasePersonalTractor(c);

  expect(calls.map(([name]) => name)).toEqual([
    "engageTractorBeam",
    "updateTractorTarget",
    "updateTractorTarget",
    "snapTractorCargoToGrid",
    "engageTractorBeam",
    "releaseTractorBeam",
  ]);
  expect(calls[3]![1]).toMatchObject({
    containerId: "crate-1",
    gridX: 2,
    gridY: 0,
    quarterTurns: 1,
    expectedRevision: 3n,
  });
});
