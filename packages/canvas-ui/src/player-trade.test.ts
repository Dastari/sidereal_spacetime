import { it, expect, vi, afterEach } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createPlayerTrade, tradeBag, type PlayerTrade } from "./player-trade";
import { drawTransferSlot } from "./slot-grid";
import type { InventoryState } from "./inventory";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reviews server terms, takes storage drops without moving items and accepts only the displayed revision", () => {
  const f = kitFixture(1280, 720);
  vi.stubGlobal("Image", class {});
  const side = { name: "Player", credits: 0n, accepted: false, items: [] };
  const t: PlayerTrade = {
    id: "test",
    revision: 7n,
    expires: 0n,
    incoming: false,
    unlock: 0n,
    balance: 10n,
    mine: side,
    theirs: { ...side, credits: 1n },
    message: "",
    change: "",
  };
  const item = {
    id: "one",
    containerId: "pack",
    definitionId: "medkit",
    quantity: 1,
    equipmentSlot: "" as const,
    x: 0,
    y: 0,
    rotated: false,
  };
  const bag: InventoryState = {
    items: [item],
    containers: [
      {
        id: "pack",
        name: "Pack",
        parentItemId: "",
        placementId: "",
        kind: "grid",
        width: 2,
        height: 2,
        carried: true,
        capacityLitres: 0,
        liquidType: "",
        amountLitres: 0,
        maxMassKg: 10,
      },
    ],
    revision: "1",
    hotbar: [],
    carriedMassKg: 0,
    carryLimitKg: 10,
  };
  const canister = { ...item, id: "tank", definitionId: "resource-canister" };
  const contents = {
    ...bag.containers[0]!,
    id: "inside",
    parentItemId: canister.id,
    kind: "liquid" as const,
    amountLitres: 1,
  };
  const withCanister = {
    ...bag,
    items: [item, canister],
    containers: [...bag.containers, contents],
  };
  expect(tradeBag(withCanister)).toEqual([item]);
  contents.amountLitres = 0;
  expect(tradeBag(withCanister)).toEqual([item, canister]);
  const send = vi.fn(),
    trade = createPlayerTrade(f.ui, send);
  f.ui.draw = () => {
    drawTransferSlot(
      f.ui,
      { x: 12, y: 12, w: 50, h: 50 },
      { id: "storage", label: "Medkit", stack: item, draggable: true },
    );
    trade.draw(t, bag, false, "");
  };
  f.paint();
  const target = f.find("trade-mine0").rect;
  f.drag("storage", target.x + target.w / 2 - 37, target.y + target.h / 2 - 37);
  expect(send).toHaveBeenCalledWith({
    id: "test",
    revision: 7n,
    action: "item",
    itemId: "one",
    amount: 1n,
  });
  expect(bag.items[0]?.containerId).toBe("pack");
  t.revision = 8n;
  t.unlock = BigInt(Date.now() + 2000) * 1000n;
  f.paint();
  f.click("trade-confirm");
  expect(send).toHaveBeenCalledTimes(1);
  t.unlock = 0n;
  f.paint();
  f.click("trade-confirm");
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: "accept", revision: 8n }),
  );
});
