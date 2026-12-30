import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { gameAudio } from "./game-audio";
import { buyStationRepair, watchRepairResults } from "./station-repair";
vi.mock("./game-audio", () => ({
  gameAudio: { prepare: vi.fn(), play: vi.fn() },
}));
it("receipts an accepted repair only for the buyer still aboard", async () => {
  const actor = { id: "me", connected: true, shipId: "ship" };
  const offer = {
    stationId: "station",
    shipId: "ship",
    excluded: [],
    goodsJson: "{}",
    shortJson: "[]",
    credits: 25,
  };
  const buyShipRepair = vi.fn(async () => {});
  const connection = {
    isActive: true,
    db: {
      ownCharacterWallet: { iter: () => [] },
      ownCharacters: { iter: () => [actor] },
      ownStationRepairOffer: { iter: () => [offer] },
    },
    reducers: { buyShipRepair },
  } as unknown as DbConnection;
  buyShipRepair.mockRejectedValueOnce(new Error("price changed"));
  await expect(buyStationRepair(connection, "ship", 25)).rejects.toThrow(
    "price changed",
  );
  offer.credits = 40;
  const accepted = buyStationRepair(connection, "ship", 25);
  expect(gameAudio.play).not.toHaveBeenCalled();
  await accepted;
  expect(buyShipRepair).toHaveBeenCalledWith(
    expect.objectContaining({ mostCredits: 25 }),
  );
  const stale = buyStationRepair(connection, "ship", 25);
  actor.shipId = "other";
  await stale;
  expect(gameAudio.play).toHaveBeenCalledExactlyOnceWith("buy", 0.6);
});

it("announces a fresh station result once and removes both listeners", () => {
  const announce = vi.fn();
  const reports = {
    onInsert: vi.fn(),
    onUpdate: vi.fn(),
    removeOnInsert: vi.fn(),
    removeOnUpdate: vi.fn(),
  };
  const db = {
    ownStationRepairReport: reports,
    ownShips: { id: { find: () => ({ name: "Tern" }) } },
  } as unknown as DbConnection["db"];
  const dispose = watchRepairResults(db, announce);
  const insert = reports.onInsert.mock.calls[0]![0],
    update = reports.onUpdate.mock.calls[0]![0];
  const row = {
    outcome: "stopped",
    requested: 4,
    ordered: 3,
    repaired: 1,
    charged: 102,
    refunded: 64,
    endedMicros: 40n,
  };
  expect(announce).not.toHaveBeenCalled();
  insert({}, row);
  update({}, row, row);
  expect(announce).toHaveBeenCalledExactlyOnceWith(
    "Tern · Stopped",
    "1 of 4 repaired · 102 cr charged · 64 cr returned",
  );
  update({}, row, {
    ...row,
    outcome: "complete",
    repaired: 4,
    ordered: 4,
    refunded: 0,
    endedMicros: 50n,
  });
  expect(announce).toHaveBeenLastCalledWith(
    "Tern · Complete",
    "4 of 4 repaired · 102 cr paid",
  );
  dispose();
  expect(reports.removeOnInsert).toHaveBeenCalledWith(insert);
  expect(reports.removeOnUpdate).toHaveBeenCalledWith(update);
});
