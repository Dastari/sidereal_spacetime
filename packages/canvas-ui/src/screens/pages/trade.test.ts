import { expect, test } from "vitest";
import { sampleShop } from "../../shop-gallery";
import type { ShopView } from "../../shop-parts";
import { createTradeSource } from "./trade";

const PATROL = sampleShop({ invalidate() {} }, "orion-quartermaster").view()
  .jobs![0]!;
function desk(shopId = "weapons", more: Partial<ShopView> = {}) {
  const { view, actions } = sampleShop({ invalidate() {} }, shopId),
    bought: unknown[][] = [];
  let state = more,
    windows = 0;
  const page = createTradeSource(
    () => ({ ...view(), ...state }),
    { ...actions, buy: (...asked) => void bought.push(asked) },
    { change() {}, window: () => void windows++ },
  );
  return {
    ...{ page, bought, sheet: () => page.sheet() },
    set: (next: Partial<ShopView>) => (state = { ...more, ...next }),
    windows: () => windows,
    key: (id: string) => page.sheet().keys!.find((k) => k.id === id)!,
    tile: (id: string) => page.sheet().tiles!.find((t) => t.id === id)!.run!(),
  };
}

test("a thing is bought at the price shown, and the page says what the server decided", () => {
  const { sheet, bought, set, key, tile, page } = desk();
  tile("kind-" + sheet().tiles![0]!.label);
  const [first] = sheet().table!.rows;
  first!.run!();
  const balance = 2_400;
  set({ balance });
  key("buy").run();
  const [[id, count, price]] = bought as [[string, number, number]];
  expect([id, count]).toEqual([first!.id, 1]);
  // On its way nothing is claimed, whatever else moves the money.
  set({ balance: balance - 5, pending: true });
  expect(sheet().deal!.answer).toBeUndefined();
  set({ balance, notice: { tone: "danger", text: "Sold out" } });
  expect(sheet().deal!.answer).toMatchObject({ word: "Refused" });
  set({ balance: balance - price });
  expect(sheet().deal!.answer).toMatchObject({ word: "Bought" });
  key("again").run();
  expect(sheet().deal!.answer).toBeUndefined();
  // Two steps back is the first page, and there the glass is left.
  expect([page.back!(), page.back!()]).toEqual([true, false]);
});

test("all that the counter does is still reached from its glass", () => {
  const job = { ...PATROL, id: "j", name: "Patrol" },
    jobs = [job] as unknown as ShopView["jobs"],
    { sheet, tile, key, windows, set, page } = desk("weapons", { jobs });
  key("window").run();
  // A closed counter still pays for the work that it gave out.
  set({ closed: "Closed for you" });
  expect(sheet().figure!.value).toBe("Closed");
  tile("jobs");
  expect(sheet().title).toBe("Patrol");
  page.back!();
  key("window").run();
  expect(windows()).toBe(2);
  // A counter of a faction takes nothing back.
  set({ faction: { name: "Watch", earned: 0 } });
  expect(sheet().tabs!.map(({ id }) => id)).toEqual(["buy"]);
});
