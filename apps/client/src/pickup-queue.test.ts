import { test, expect, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { createPickupQueue } from "./pickup-queue";

test("sends only explicit pile IDs once, mirrors private progress and never chains collection on a removal", async () => {
  const refresh = vi.fn(),
    queue = createPickupQueue(refresh);
  let row:
    | {
        remaining: string[];
        total: number;
        status: string;
        reason: string;
        skipped: number;
      }
    | undefined;
  let notify = () => {};
  const orderShipPickups = vi.fn(async () => {}),
    cancelShipPickups = vi.fn(async () => {});
  const helm = {
    shipId: "mine",
    c: {
      reducers: { orderShipPickups, cancelShipPickups },
      db: {
        ownShipPickupQueue: {
          shipId: { find: () => row },
          onInsert: vi.fn(),
          onUpdate: (cb: () => void) => {
            notify = cb;
          },
          onDelete: vi.fn(),
          removeOnInsert: vi.fn(),
          removeOnUpdate: vi.fn(),
          removeOnDelete: vi.fn(),
        },
      },
    } as unknown as DbConnection,
  };
  const stop = queue.listen(helm);
  queue.select([
    "asteroid:big~3",
    "salvage:ore.a",
    "salvage:ore.a",
    "salvage:load:crate:2",
  ]);
  queue.start(helm, "drone", [...queue.selected]);
  await Promise.resolve();
  expect(orderShipPickups).toHaveBeenCalledExactlyOnceWith({
    shipId: "mine",
    salvageIds: ["ore.a", "load:crate:2"],
    drone: true,
  });
  expect(queue.running).toBe(false);
  row = {
    remaining: ["load:crate:2"],
    total: 2,
    status: "Drone deployed",
    skipped: 1,
    reason: "Too far away",
  };
  notify();
  expect(queue.running).toBe(true);
  expect(queue.message).toContain("1/2");
  expect(queue.message).toContain("Too far away");
  expect([...queue.selected]).toEqual(["salvage:load:crate:2"]);
  queue.cancel(helm);
  expect(cancelShipPickups).toHaveBeenCalledExactlyOnceWith({ shipId: "mine" });
  row = undefined;
  notify();
  expect(queue.running).toBe(false);
  expect(orderShipPickups).toHaveBeenCalledTimes(1);
  stop();
});
