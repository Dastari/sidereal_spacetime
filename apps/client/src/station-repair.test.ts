import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { gameAudio } from "./game-audio";
import { buyStationRepair } from "./station-repair";
vi.mock("./game-audio", () => ({
  gameAudio: { prepare: vi.fn(), play: vi.fn() },
}));
it("receipts an accepted repair only for the buyer still aboard", async () => {
  const actor = { id: "me", connected: true, shipId: "ship" };
  const offer = {
    stationId: "station",
    shipId: "ship",
    goodsJson: "{}",
    shortJson: "[]",
    credits: 25,
  };
  const buyShipRepair = vi.fn(async () => {});
  const connection = {
    isActive: true,
    db: {
      ownCharacters: { iter: () => [actor] },
      ownRepairOffer: { iter: () => [offer] },
    },
    reducers: { buyShipRepair },
  } as unknown as DbConnection;
  buyShipRepair.mockRejectedValueOnce(new Error("price changed"));
  await expect(buyStationRepair(connection, "ship")).rejects.toThrow(
    "price changed",
  );
  const accepted = buyStationRepair(connection, "ship");
  expect(gameAudio.play).not.toHaveBeenCalled();
  await accepted;
  const stale = buyStationRepair(connection, "ship");
  actor.shipId = "other";
  await stale;
  expect(gameAudio.play).toHaveBeenCalledExactlyOnceWith("buy", 0.6);
});
