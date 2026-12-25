import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { cargoCard } from "./grid-storage";
import {
  crateTractorOffers,
  engagePersonalTractor,
  pullPersonalTractorCloser,
  releasePersonalTractor,
  rotatePersonalTractor,
  snapPersonalTractorToGrid,
  tractorBeamsForScene,
  tractorLanding,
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
        sizeClass: "cargo-crate-small",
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
        sizeClass: "cargo-crate-small",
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
        sizeClass: "cargo-crate-small",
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
    gridX: 1.5,
    gridY: -0.5,
    quarterTurns: 1,
    expectedRevision: 3n,
  });
});

test("a crate in the own beam shows the place that the command sends, or why there is none", async () => {
  const wren = prefabById("fed.s.wren-plan")!;
  const toShip = prefabToShipMetres(wren);
  // The middle of a one metre crate on the cells 5..6 by -2..-1 of the hold.
  const [holdX, holdY] = toShip([5.6, -1.4]);
  const [localX, localY] = toShip([4, -0.5]);
  const link = {
    active: true,
    revision: 1n,
    targetKind: "cargo_crate",
    targetId: "held",
    holdX,
    holdY,
    holdZ: 0,
    holdRotation: Math.PI / 2,
  };
  const crate = {
    id: "held",
    shipId: "ship-1",
    deckId: "deck-0",
    sizeClass: "cargo-crate-small",
    x: 8,
    y: 0,
    baseZm: 0,
    quarterTurns: 1,
    revision: 3n,
  };
  const crates = [crate];
  const snapped = vi.fn(async () => {});
  const c = {
    db: makeDb({
      ownCharacters: [
        { id: "me", connected: true, shipId: "ship-1", localX, localY },
      ],
      ownConstructionInstances: [
        {
          id: "ship-1",
          documentJson: JSON.stringify(
            prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
          ),
        },
      ],
      ownConstructionDecks: [
        { id: "deck-0", instanceId: "ship-1", elevation: 0, ceiling: 3 },
      ],
      ownShipCargoContainers: crates,
      ownTractorBeamLinks: [link],
    }),
    reducers: { snapTractorCargoToGrid: snapped },
    isActive: true,
  } as unknown as DbConnection;

  const landing = tractorLanding(c.db)!;
  expect(landing.refusal).toBeUndefined();
  // The beam turned a crate that already stood turned once.
  expect(landing.row).toMatchObject({ x: 5, y: -2, quarterTurns: 2 });
  await snapPersonalTractorToGrid(c);
  expect(snapped).toHaveBeenCalledWith(
    expect.objectContaining({ gridX: 5, gridY: -2, quarterTurns: 2 }),
  );

  // Setting down and letting go come first: they get the two keys.
  expect(
    crateTractorOffers({
      db: c.db,
      crateId: "held",
      shipId: "ship-1",
      distanceM: 2,
    }).map((o) => o.label),
  ).toEqual(["Set down on grid", "Let go", "Pull closer", "Turn 90°"]);
  // The card of the crate says whether drones and shops reach it there.
  const card = cargoCard(c.db, "cargo:held")!;
  expect(card.stats.map(({ label }) => label)).toEqual([
    "Room",
    "Holds",
    "Cargo grid",
  ]);
  expect(cargoCard(c.db, "cargo:unknown")).toBeUndefined();

  // Half on another crate: no place, and the tooltip says why.
  crates.push({ ...crate, id: "other", x: 5.5, y: -2 });
  const { refusal } = tractorLanding(c.db)!;
  expect(refusal).toBeTruthy();
  expect(
    crateTractorOffers({
      db: c.db,
      crateId: "held",
      shipId: "ship-1",
      distanceM: 2,
    }).find((o) => o.id === "tractor-snap")?.refusal,
  ).toBe(refusal);
});
