import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { shopDroneBays } from "./shop-drone-bays";

function counter(answer: unknown, yard?: string) {
  const shopDelivery = vi.fn(async () => JSON.stringify(answer));
  const ships = [
    { id: "a", name: "Kite" },
    { id: "b", name: "Plover" },
  ];
  const invalidate = vi.fn();
  const check = shopDroneBays(
    {
      procedures: { shopDelivery },
      db: { ownShips: { iter: () => ships } },
    } as unknown as DbConnection,
    "hull-and-paint",
    invalidate,
    yard,
  );
  return { ...check, shopDelivery, ships, invalidate };
}
it("checks once on demand and uses the names of currently owned ships only", async () => {
  const shop = counter({
    bays: [
      { shipId: "a", status: "powered" },
      { shipId: "b", status: "paused" },
      { shipId: "visitor", status: "full" },
    ],
  });
  expect(shop.shopDelivery).not.toHaveBeenCalled();
  expect(shop.read()).toMatch(/Checking/);
  await vi.waitFor(() => expect(shop.invalidate).toHaveBeenCalled());
  expect(shop.read()).toMatch(
    /KITE · powered, PLOVER · paused.*Open repair fabricator → Load repair drone/,
  );
  expect(shop.read()).not.toContain("full");
  shop.ships.shift();
  expect(shop.read()).not.toContain("KITE");
  expect(shop.shopDelivery).toHaveBeenCalledOnce();
});
it("offers a roof refit for the Wren and distinguishes a refused read", async () => {
  const wren = counter({ bays: [] }, "Ship Hall");
  wren.read();
  await vi.waitFor(() =>
    expect(wren.read()).toMatch(
      /No bay.*Ship Hall.*Change your ship.*Outside.*roof/,
    ),
  );
  const away = counter({ refused: "No counter" });
  away.read();
  away.close();
  await vi.waitFor(() => expect(away.read()).toMatch(/unavailable/));
  expect(away.read()).not.toContain("Ship Hall");
  expect(away.invalidate).not.toHaveBeenCalled();
});
