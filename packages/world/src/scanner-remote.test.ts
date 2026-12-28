import { expect, test } from "vitest";
import { EXPLORATION_CHUNK_M } from "@sidereal/sim/exploration";
import * as world from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { poweredBeacon } from "./scanner-beacon";
import { shipMotionOf } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { remoteReturns } from "./scanner-remote";

test("cargo alone grants no remote scanner and neither closing the map nor renewing the grant keeps it", () => {
  const w = pilotedShip("remote-owner", FED_WREN_PLAN_PIN),
    guest = w.connectDevPlayer("remote-guest"),
    { characterId, shipId: readerShip } = w.enterPlayer(guest, "Guest"),
    target = w.enterPlayer(w.connectDevPlayer("remote-target"), "Target"),
    m = w.motion();
  w.move({ heading: 0, omega: 0 });
  const place = (id: string, distance: number) =>
    w.operator(({ db }) => {
      const location = { ...shipMotionOf(db, id)!, x: m.x, y: m.y + distance };
      const cell = spatialCell(location);
      saveShipMotion(db, {
        ...location,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
    });
  place(readerShip, -25_000);
  place(target.shipId, 550);
  w.stepWorldTicks(24);
  const focus = (active: boolean, offset = 0) =>
    w.run(guest.auth, (ctx) =>
      world.setExplorationFocus(ctx, {
        active,
        systemId: m.systemId,
        chunkX: Math.floor(m.x / EXPLORATION_CHUNK_M) + offset,
        chunkY: Math.floor(m.y / EXPLORATION_CHUNK_M),
      }),
    );
  const seen = () => remoteReturns(w.harness.viewContext(guest.auth));
  const grant = (allow: boolean, revision: bigint) =>
    w.run(w.pilot.auth, (ctx) =>
      world.setShipInventoryGrant(ctx, {
        allow,
        shipId: w.shipId,
        granteeId: characterId,
        expectedRevision: revision,
        durationSeconds: 600,
        operationId: "grant-" + String(revision),
      }),
    );
  const share = (allow: boolean) =>
    w.run(w.pilot.auth, (ctx) =>
      world.setScannerShare(ctx, {
        grantId: [...ctx.db.shipInventoryGrant.by_ship.filter(w.shipId)][0]!.id,
        revision: 1n,
        allow,
      }),
    );
  focus(true);
  grant(true, 0n);
  expect(seen()).toEqual([]);
  share(true);
  expect(seen()[0]?.arcs.length).toBeGreaterThan(0);
  expect(JSON.stringify(seen())).not.toContain(w.shipId);
  focus(false);
  expect(seen()).toEqual([]);
  focus(true, 300);
  expect(seen()).toEqual([]);
  focus(true);
  expect(seen()).toHaveLength(1);
  w.stepWorldTicks(24);
  const fix = seen()[0]!.echoes[0]!;
  expect(fix).toBeDefined();
  const read = () => w.harness.viewContext(guest.auth);
  expect(world.ownFlightBearings(read())).toEqual([]);
  expect(world.ownScannerHistory(read())).toEqual([]);
  const shared = [...w.db.scannerShare.iter()][0]!;
  const current = w.db.worldStep.id.find(0)!;
  w.operator(({ db }) =>
    db.worldStep.id.update({ ...current, last: shared.expiresMicros }),
  );
  expect(seen()).toEqual([]);
  expect(world.ownScannerShares(w.harness.viewContext(w.pilot.auth))).toEqual(
    [],
  );
  w.operator(({ db }) => db.worldStep.id.update(current));
  share(false);
  expect(seen()).toEqual([]);
  place(target.shipId, 800);
  w.stepWorldTicks(24);
  const frozen = world
    .ownScannerHistory(read())
    .find((hit) => hit.contactId === fix.contactId);
  expect(frozen).toMatchObject({ x: fix.x, y: fix.y, channel: fix.channel });
  expect(world.ownFlightBearings(read())).toEqual([]);
  expect(JSON.stringify(frozen)).not.toContain(target.shipId);
  share(true);
  grant(false, 1n);
  expect(seen()).toEqual([]);
  grant(true, 2n);
  expect(seen()).toEqual([]);
});
test("one real scanner and cell leave the pack once and taking the cell silences that beacon", () => {
  const w = pilotedShip("scanner-beacon", FED_WREN_PLAN_PIN),
    { characterId } = w,
    m = w.motion();
  w.run(w.pilot.auth, (ctx) => world.claimStarterKit(ctx, {}));
  w.run(w.pilot.auth, (ctx) =>
    world.setExplorationFocus(ctx, {
      active: true,
      systemId: m.systemId,
      chunkX: Math.floor(m.x / EXPLORATION_CHUNK_M),
      chunkY: Math.floor(m.y / EXPLORATION_CHUNK_M),
    }),
  );
  const here = () => w.harness.viewContext(w.pilot.auth),
    db = here().db;
  const part = (definitionId: string) =>
    [...db.inventoryItem.by_character.filter(characterId)].find(
      (i) => i.definitionId === definitionId,
    )!.id;
  const args = {
    scannerId: part("scanner"),
    cellId: part("power-cell"),
    expectedRevision: db.inventoryState.characterId.find(characterId)!.revision,
    operationId: "deploy-beacon",
  };
  for (let i = 0; i < 2; i++)
    w.run(w.pilot.auth, (ctx) => world.deployScanner(ctx, args));
  const pile = poweredBeacon(here(), characterId)!;
  expect(pile.x).toBe(m.x);
  for (const id of [args.scannerId, args.cellId]) {
    expect(db.inventoryItem.id.find(id)?.containerId).toBe(pile.containerId);
    expect(db.inventoryItemMembership.itemId.find(id)?.rootContainerId).toBe(
      pile.containerId,
    );
  }
  expect(remoteReturns(here())).toHaveLength(1);
  const guest = w.connectDevPlayer("beacon-visitor");
  const visitor = w.enterPlayer(guest, "Guest");
  w.run(guest.auth, (ctx) =>
    world.setExplorationFocus(ctx, {
      active: true,
      systemId: m.systemId,
      chunkX: Math.floor(m.x / EXPLORATION_CHUNK_M),
      chunkY: Math.floor(m.y / EXPLORATION_CHUNK_M),
    }),
  );
  const outsider = () => w.harness.viewContext(guest.auth);
  expect(poweredBeacon(outsider(), characterId)).toBeUndefined();
  expect(poweredBeacon(outsider(), visitor.characterId)).toBeUndefined();
  expect(remoteReturns(outsider())).toEqual([]);
  // Losing the ship neither drops nor transfers the character's beacon.
  const original = db.ship.id.find(w.shipId)!;
  w.operator(({ db }) => db.ship.id.delete(w.shipId));
  expect(poweredBeacon(here(), characterId)?.id).toBe(pile.id);
  expect(remoteReturns(outsider())).toEqual([]);
  w.operator(({ db }) => db.ship.insert(original));
  expect(remoteReturns(here())).toHaveLength(1);
  const clock = db.worldStep.id.find(0)!;
  w.operator(({ db }) => {
    db.salvageContainer.id.update({
      ...pile,
      expiresMicros: pile.expiresMicros + 1_000_000n,
    });
    db.worldStep.id.update({ ...clock, last: pile.expiresMicros });
  });
  expect(poweredBeacon(here(), characterId)).toBeUndefined();
  expect(remoteReturns(here())).toEqual([]);
  w.operator(({ db }) => db.worldStep.id.update(clock));
  expect(remoteReturns(here())).toHaveLength(1);
  w.operator((ctx) => ctx.db.inventoryItem.id.delete(args.cellId));
  expect(remoteReturns(here())).toEqual([]);
});

test("the owner can look back at the station radar from a distant ship, and looking away drops it", async () => {
  const { OWN_STATION_PLAN } = await import("@sidereal/content/prefabs");
  const { installAnchoredStation } = await import("./own-station-trade");
  const w = pilotedShip("remote-station", FED_WREN_PLAN_PIN),
    origin = w.motion();
  const at = { x: origin.x + 250000, y: origin.y + 250000 };
  w.operator((ctx) =>
    installAnchoredStation(
      ctx,
      ctx.db.character.id.find(w.characterId)!,
      OWN_STATION_PLAN,
      OWN_STATION_PLAN.name,
      origin.systemId,
      at,
      "remote-station",
    ),
  );
  w.stepWorldTicks(24);
  const focus = (where: { x: number; y: number }) =>
    w.run(w.pilot.auth, (ctx) =>
      world.setExplorationFocus(ctx, {
        systemId: origin.systemId,
        chunkX: Math.floor(where.x / EXPLORATION_CHUNK_M),
        chunkY: Math.floor(where.y / EXPLORATION_CHUNK_M),
        active: true,
      }),
    );
  const scans = () => remoteReturns(w.harness.viewContext(w.pilot.auth));
  focus(origin);
  expect(scans()).toEqual([]);
  focus(at);
  expect(scans()).toHaveLength(1);
  expect(
    scans()[0]?.arcs.some(
      (a) => a.rangeM > 0 && Math.hypot(a.x - at.x, a.y - at.y) < 100,
    ),
  ).toBe(true);
  focus(origin);
  expect(scans()).toEqual([]);
}, 120000);
