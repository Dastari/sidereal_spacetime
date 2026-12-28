import { expect, test, vi } from "vitest";
import { ROCK_RULES, rockGrid, unpackCells } from "@sidereal/sim/rock-pieces";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  clearCompiledFieldCache,
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  resolveProceduralFieldRock,
  rockInCircle,
  rocksOnTheWay,
  stepFieldRespawns,
} from "./asteroid-fields";
vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));
import { setEconomyFactors } from "@sidereal/content/economy-factors";
setEconomyFactors({ "setting:workshop:technology": { price: 5 } });
import * as worldModule from "./index";
import { held, miner } from "./mining-test-field";
import { stepRockPieces, type RockPieceRow } from "./rock-pieces";

test("a scan and a search still refer to the saved rock after a field reload", () => {
  const { db, systemId, rock, ...m } = miner({
    id: "outer:Keystone-ice",
    finds: [{ kind: "loot-crate", chancePct: 100, rarity: "rare" }],
  });
  m.goTo(rock);
  const { id: rockId } = worldModule
    .nearbyFieldAsteroids(m.view())
    .find((row) => row.x === rock.x && row.y === rock.y)!;
  expect(rockId).not.toMatch(/keystone/i);
  const scan = () =>
    worldModule
      .nearbyFieldRockVeins(m.view())
      .find((row) => row.rockId === rockId);
  const before = scan();
  expect(before).toMatchObject({
    hasFind: true,
    findClaimed: false,
    remainingUnits: rock.veins.reduce((sum, v) => sum + v.totalUnits, 0),
  });
  const search = (id: string) =>
    m.harness.withReducerTx(m.auth, (ctx) =>
      worldModule.revealRockFind(ctx, { shipId: m.shipId, rockId: id }),
    );
  search(rockId);
  clearCompiledFieldCache();
  expect(db.asteroidRockState.rockId.find(rock.id)?.findClaimed).toBe(true);
  expect(scan()).toEqual({ ...before, findClaimed: true });
  expect(() => search(rock.id)).toThrow("Already searched");
});

test(
  "a rock breaks into real rocks that break again, down to nothing, and no ore is lost or made",
  { timeout: 60_000 },
  () => {
    const { db, systemId, rock, ...m } = miner({ id: "keystone-deep" }),
      total = rock.veins.reduce((sum, vein) => sum + vein.totalUnits, 0),
      cutSoFar = m.afloat;
    expect(total).toBeGreaterThan(100);
    m.goTo(rock);
    const publicId = worldModule
      .nearbyFieldAsteroids(m.view())
      .find((row) => row.x === rock.x && row.y === rock.y)!.id;
    expect(publicId).not.toMatch(/keystone/i);
    expect(resolveProceduralFieldRock(db, systemId, publicId)?.rock).toEqual(
      rock,
    );
    expect(
      resolveProceduralFieldRock(db, systemId, publicId.replace(":@", ":@bad")),
    ).toBeUndefined();
    // A beam already in progress can be aimed again through the public view.
    m.mine(rock.id);
    m.mine(publicId);
    expect(
      worldModule.visibleMiningBeams(m.view()).map((row) => row.rockId),
    ).toEqual([publicId, publicId]);
    while (!m.pieces().length) {
      const before = cutSoFar();
      m.cut();
      expect(cutSoFar()).toBeGreaterThan(before);
    }
    // Broken early, with every unit accounted for, and the laser goes on with a piece.
    const first = m.pieces();
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(cutSoFar()).toBeLessThan(total * 0.45);
    expect(cutSoFar() + held(first)).toBe(total);
    expect(first.map(({ id }) => id)).toContain(
      [...db.shipMiningBeam.iter()][0]!.rockId,
    );
    // The old rock is gone, and each piece is seen, scanned, bumped into and shot at in its place.
    clearCompiledFieldCache();
    const seen = worldModule.nearbyFieldAsteroids(m.view()),
      shapes = worldModule.nearbyRockShapes(m.view());
    expect(seen.some(({ id }) => id === publicId)).toBe(false);
    expect(resolveProceduralFieldRock(db, systemId, publicId)).toBeUndefined();
    expect(db.asteroidRockState.rockId.find(rock.id)?.depleted).toBe(true);
    expect(db.asteroidRockState.rockId.find(publicId)).toBeNull();
    expect(
      worldModule.visibleSalvageContainers(m.view()).map((p) => p.oreRock),
    ).toContain(publicId);
    for (const piece of first) {
      const { id, x, y, radius } = piece,
        grid = rockGrid(piece.seed, piece.rockRadius),
        pieceId = id.replace(rock.id, publicId),
        shape = shapes.find(({ rockId }) => rockId === pieceId)!;
      expect(resolveProceduralFieldRock(db, systemId, pieceId)?.rock.id).toBe(
        id,
      );
      expect(seen.find((row) => row.id === pieceId)).toMatchObject({
        x,
        y,
        radius,
      });
      expect(
        worldModule
          .nearbyFieldRockVeins(m.view())
          .find(({ rockId }) => rockId === pieceId)!.remainingUnits,
      ).toBe(held([piece]));
      expect(
        nearbyFieldRocksForMover(db, systemId, {
          ...{ id: "ship", x: x - 40, y, nextX: x, nextY: y, boundRadius: 5 },
        }).map((body) => body.id),
      ).toContain(id);
      expect(
        fieldRocksForShot(db, systemId, { x: x - 40, y }, { x: x + 40, y }).map(
          (body) => body.id,
        ),
      ).toContain(id);
      expect(unpackCells(shape.cellsLeft, grid)).toContain(1);
    }
    let again = 0;
    for (let i = 0; i < 80 && m.pieces().length; i++) {
      if (![...db.shipMiningBeam.iter()].length) {
        m.goTo(m.pieces()[0]!);
        m.mine(m.pieces()[0]!.id.replace(rock.id, publicId));
      }
      const known = new Set(m.pieces().map(({ id }) => id));
      m.cut();
      if (m.pieces().some(({ id }) => !known.has(id))) again++;
      expect(cutSoFar() + held(m.pieces())).toBe(total);
    }
    expect(again).toBeGreaterThan(0);
    expect(m.pieces()).toHaveLength(0);
    expect(cutSoFar()).toBe(total);
    const selected = rock.veins
      .filter((v) => v.materialId === "iron-ore")
      .reduce((n, v) => n + Math.floor(v.totalUnits / 10), 0);
    expect(selected).toBeGreaterThan(0);
    expect(
      [...db.inventoryItem.iter()]
        .filter((i) => i.grade === 2)
        .reduce((n, i) => n + i.quantity, 0),
    ).toBe(selected);
    expect([...db.shipMiningBeam.iter()]).toHaveLength(0);
  },
);

test(
  "pieces that nobody cuts are not written, go in time, and are gone long before the rock is back",
  { timeout: 60_000 },
  () => {
    const { db, systemId, rock, ...m } = miner();
    m.goTo(rock);
    m.mine(rock.id);
    while (!m.pieces().length) m.cut();
    for (const { mountKey } of [...db.shipMiningBeam.iter()])
      db.shipMiningBeam.mountKey.delete(mountKey);
    const rows = m.pieces(),
      [{ expiresMicros, lastMicros }] = rows as [RockPieceRow],
      back = db.asteroidRockState.rockId.find(rock.id)!.depletedUntilMicros,
      far = () => false,
      near = () => true;
    expect(lastMicros).toBeLessThan(back);
    expect(stepRockPieces(db, systemId, expiresMicros - 1n, far)).toBe(0);
    expect(m.pieces()).toEqual(rows);
    // In somebody's sight they stay a little longer, but not for ever.
    expect(stepRockPieces(db, systemId, expiresMicros, near)).toBe(0);
    expect(stepRockPieces(db, systemId, lastMicros, near)).toBe(rows.length);
    expect(stepFieldRespawns(db, systemId, back)).toBe(1);
    expect(m.pieces()).toHaveLength(0);
    // The new rock is found where it is now, not only by those who are near its old place.
    const grown = resolveProceduralFieldRock(db, systemId, rock.id)!.rock,
      { cellX, cellY } = spatialCell(grown);
    expect(grown).toMatchObject({ cellX, cellY });
    expect([cellX, cellY]).not.toEqual([rock.cellX, rock.cellY]);
    m.goTo(grown);
    expect(
      worldModule.nearbyFieldAsteroids(m.view()).map(({ id }) => id),
    ).toContain(rock.id);
  },
);

test(
  "in a field full of pieces no more rocks break: they are cut to the end",
  { timeout: 60_000 },
  () => {
    const { db, rock, ...m } = miner();
    m.goTo(rock);
    m.mine(rock.id);
    while (!m.pieces().length) m.cut();
    const [one] = m.pieces() as [RockPieceRow];
    for (let i = m.pieces().length; i < ROCK_RULES.maxPiecesPerField; i++)
      db.asteroidRockPiece.insert({
        ...one,
        id: `far~0.${i}`,
        x: 9e5,
        cellX: 9n,
      });
    const target = m
      .pieces()
      .filter(({ id }) => id.startsWith(rock.id))
      .sort((a, b) => b.radius - a.radius)[0]!;
    for (const { mountKey } of [...db.shipMiningBeam.iter()])
      db.shipMiningBeam.mountKey.delete(mountKey);
    m.goTo(target);
    m.mine(target.id);
    for (let i = 0; i < 40 && db.asteroidRockPiece.id.find(target.id); i++) {
      m.cut();
      expect(m.pieces().length).toBeLessThanOrEqual(
        ROCK_RULES.maxPiecesPerField,
      );
    }
    expect(db.asteroidRockPiece.id.find(target.id)).toBeNull();
    expect(m.pieces()).toHaveLength(ROCK_RULES.maxPiecesPerField - 1);
  },
);

test("a rock under the ships stops nobody, a laser cuts it, and its ore comes up to them", () => {
  const { db, systemId, rock, ...m } = miner({ height: -30 }),
    mover = { id: "ship", x: rock.x - 30, y: rock.y, boundRadius: 8 },
    beyond = { x: rock.x + 30, y: rock.y };
  expect(rock.height + rock.radius).toBeLessThan(-6);
  expect(rockInCircle(db, systemId, rock, 5)).toBe(false);
  expect(fieldRocksForShot(db, systemId, mover, beyond)).toEqual([]);
  expect(rocksOnTheWay(db, systemId, mover, beyond, 100, 8)).toEqual([]);
  expect(
    nearbyFieldRocksForMover(db, systemId, {
      ...mover,
      ...{ nextX: beyond.x, nextY: beyond.y },
    }),
  ).toEqual([]);
  m.goTo(rock);
  m.mine(rock.id);
  // Not even the ship that lies over it keeps its pieces together.
  while (!m.pieces().length) m.cut();
  expect(m.afloat()).toBeGreaterThan(0);
  for (const piece of m.pieces()) expect(piece.height).toBe(rock.height);
  // Far below, the way down is too long.
  const deep = miner({ height: -250 });
  deep.goTo(deep.rock);
  expect(() => deep.mine(deep.rock.id)).toThrow("Too far away");
});
