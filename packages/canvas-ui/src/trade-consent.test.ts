import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createPlayerTrade, type PlayerTrade } from "./player-trade";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("requires a fresh press when a partner edits the offer while Accept is held", () => {
  const f = kitFixture(960, 540);
  const send = vi.fn();
  const view = createPlayerTrade(f.ui, send);
  const side = { name: "Player", credits: 10n, accepted: false, items: [] };
  const trade: PlayerTrade = {
    id: "exchange",
    revision: 3n,
    expires: 0n,
    incoming: false,
    unlock: 0n,
    balance: 10n,
    mine: side,
    theirs: { ...side, credits: 100n },
    message: "",
    change: "",
  };
  f.ui.draw = () =>
    view.draw(
      trade,
      {
        items: [],
        containers: [],
        revision: "1",
        hotbar: [],
        carriedMassKg: 0,
        carryLimitKg: 10,
      },
      false,
      "",
    );
  f.paint();
  const { x, y, w, h } = f.find("Accept").rect;
  f.pointer("pointerdown", x + w / 2, y + h / 2);
  trade.theirs.credits = 1n;
  trade.revision++;
  trade.unlock = BigInt(Date.now() + 2000) * 1000n;
  f.paint();
  trade.unlock = 0n;
  f.paint();
  f.pointer("pointerup", x + w / 2, y + h / 2);
  f.key("Enter", { repeat: true });
  expect(send).not.toHaveBeenCalled();
  f.click("Accept");
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ action: "accept", revision: 4n }),
  );
});
