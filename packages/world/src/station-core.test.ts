import { expect, it } from "vitest";
import { pilotedShip } from "./pilot-test-support";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";
import { placeStationCore } from "./index";
import { ownStationOffers } from "./own-station-trade";
import { gridRoomFor, putGoods, wakeShipBuildQueue } from "./ship-build-queue";
import { gridStorageOf } from "./grid-storage";
import { issueCargoCrate } from "./ship-stores-fit";
import { shipPrefabBinding } from "./ship-logic";

it("uses one packed core from the pilot's grid once, then unfolds a working station", () => {
  const w = pilotedShip("core-test", FED_WAYFARER_PLAN_PIN),
    { db, shipId, pilot, characterId } = w;
  const { x, y, systemId } = w.motion();
  const deploy = (id: string, at = { x: x + 250, y }) =>
    w.run(pilot.auth, (ctx) =>
      placeStationCore(ctx, {
        shipId,
        systemId,
        ...at,
        name: "Station 01",
        operationId: id,
      }),
    );
  expect(() => deploy("missing")).toThrow(/cargo grid/);
  w.operator((ctx) => {
    if (!gridStorageOf(ctx.db, shipId).length) issueCargoCrate(ctx, shipId);
    const { ops, fits } = gridRoomFor(ctx, shipId, { "station-core": 1 });
    expect(fits["station-core"]).toBe(1);
    putGoods(
      ctx,
      ctx.db.character.id.find(characterId)!,
      shipId,
      ops,
      new Set(["station-core"]),
    );
  });
  const preview = () => ownStationOffers(w.harness.viewContext(pilot.auth));
  expect(preview()).toMatchObject([{ stationId: shipId, systemId }]);
  w.helm(false);
  expect(preview()).toEqual([]);
  expect(() => deploy("away")).toThrow(/helm/);
  w.helm(true);
  expect(() => deploy("overlap", { x, y })).toThrow(/place/);
  deploy("place");
  deploy("place");
  expect(() => deploy("another")).toThrow(/already/);
  expect(
    [...db.inventoryItem.iter()].some((i) => i.definitionId === "station-core"),
  ).toBe(false);
  const home = db.ownStation.characterId.find(characterId)!.shipId;
  expect(shipPrefabBinding(db, home)!.doc).toMatchObject({
    station: true,
    sizeClass: "S",
    markings: { name: "STATION 01" },
  });
  expect(gridStorageOf(db, home)).toHaveLength(1);
  expect(db.shipBuildQueue.shipId.find(home)?.status).toBe("active");
  w.operator((ctx) => {
    const wake = ctx.db.shipBuildWake.shipId.find(home)!;
    const queue = ctx.db.shipBuildQueue.shipId.find(home)!;
    ctx.db.shipBuildQueue.shipId.update({ ...queue, stepFinishesMicros: 0n });
    wakeShipBuildQueue(ctx, { wake });
  });
  expect(db.shipBuildQueue.shipId.find(home)).toBeFalsy();
}, 120000);
