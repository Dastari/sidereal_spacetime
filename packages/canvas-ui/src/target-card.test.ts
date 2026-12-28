import { expect, it, vi } from "vitest";
import { targets } from "../../../scripts/game-ui-review/targets";
import type { DockingPanelState } from "./docking-panel";
import { kitFixture } from "./kit/test-fixture";
import {
  cardActions,
  cardCells,
  drawTargetCard,
  fitTargetCard,
  targetCard,
  targetCardRect,
} from "./target-card";

const docking = {
    requestBerth: vi.fn(),
    cancelBerth: vi.fn(),
    dockByItself: vi.fn(),
    undockByItself: vi.fn(),
    leaveBerth: vi.fn(),
    moveCargo: vi.fn(),
    stopCargo: vi.fn(),
  },
  choose = vi.fn();
const screen = () => {
  const f = kitFixture(1280, 720);
  f.ui.draw = () => {};
  f.paint();
  return f.ui;
};
const orders = (kind: string, berth?: Partial<DockingPanelState>) => {
  const { view } = targets[kind]!;
  return cardActions(
    berth ? { ...view, docking: { ...view.docking!, ...berth } } : view,
    choose,
    docking as never,
  );
};
const model = (kind: string, aim?: Parameters<typeof targetCard>[3]) => {
  const { details, view } = targets[kind]!;
  return targetCard(details, view, orders(kind), aim);
};

it("offers for each kind only what can be done now, the most useful first", () => {
  expect(
    Object.fromEntries(
      Object.keys(targets).map((kind) => [
        kind,
        orders(kind).map(({ id }) => id),
      ]),
    ),
  ).toMatchInlineSnapshot(`
    {
      "gate": [
        "gate-open",
        "fly",
      ],
      "planet": [
        "fly",
      ],
      "rock": [
        "mine-start",
        "fly",
      ],
      "ship": [
        "fly",
      ],
      "station": [
        "dock-ask",
        "fly",
      ],
      "unknown": [
        "fly",
      ],
      "wreck": [
        "fly",
      ],
    }
  `);
});

it("asks for any berth, then has the ship flown in, then out", () => {
  orders("station")[0]!.run();
  expect(docking.requestBerth).toHaveBeenCalledWith("");
  const assigned = orders("station", { phase: "assigned", berthId: "P1" });
  expect(assigned[0]!.id).toBe("dock-self");
  assigned[0]!.run();
  expect(docking.dockByItself).toHaveBeenCalledWith(true);
  const docked = orders("station", { phase: "docked", berthId: "P1" });
  expect(docked[0]!.id).toBe("dock-out");
  // Stopped halfway out: it can be asked again.
  const leaving = { phase: "departing", berthId: "P1" } as const;
  expect(orders("station", leaving)[0]!.id).toBe("dock-out");
  expect(
    orders("station", { ...leaving, flies: "out" }).map(({ id }) => id),
  ).not.toContain("dock-out");
  // Somebody else flies: there is nothing to order.
  expect(
    orders("station", { control: false, phase: "assigned" }).map(
      ({ id }) => id,
    ),
  ).not.toContain("dock-self");
});

it("says what is left of it, and what nobody aboard knows", () => {
  const known = model("ship", { part: { name: "Engine", percent: 45 } });
  expect(known.meters.map(({ label, percent }) => [label, percent])).toEqual([
    ["Shield", 18],
    ["Hull", 62],
    ["Engine", 45],
  ]);
  // Nothing under the guns is not the same as nothing known.
  expect(model("ship", {}).meters[2]).toMatchObject({
    ...{ label: "Aimed part", empty: true },
  });
  const blind = model("unknown");
  expect(blind.meters.map(({ percent }) => percent)).toEqual([
    undefined,
    undefined,
  ]);
  expect(blind.note).toBe("Bring the contact into scanner coverage.");
  expect(model("rock").meters).toEqual([]);
});

it("draws every kind inside its card, with or without thumbs", () => {
  for (const [pointer, least] of [
    ["mouse", 30],
    ["touch", 40],
  ] as const)
    for (const kind of Object.keys(targets)) {
      const ui = screen();
      ui.pointerType = pointer;
      const card = model(
          kind,
          kind === "ship"
            ? { part: { name: "Engine", percent: 45 } }
            : undefined,
        ),
        r = targetCardRect(ui, card, 60),
        more = vi.fn(),
        close = vi.fn();
      expect(r.h, kind).toBeLessThanOrEqual(pointer === "mouse" ? 150 : 170);
      drawTargetCard(ui, r, card, targets[kind]!.readings, { more, close });
      for (const { id, rect } of ui.hits) {
        expect(rect.x, id).toBeGreaterThanOrEqual(r.x);
        expect(rect.x + rect.w, id).toBeLessThanOrEqual(r.x + r.w);
        expect(rect.y + rect.h, id).toBeLessThanOrEqual(r.y + r.h);
        expect(Math.min(rect.w, rect.h), id).toBeGreaterThanOrEqual(least);
      }
      ui.hits.find(({ id }) => id === "target-more")!.action!();
      ui.hits.find(({ id }) => id === "object-details-close")!.action!();
      expect([more, close].map((run) => run.mock.calls.length)).toEqual([1, 1]);
    }
});

it("leaves out the advice, then the meters, where the window is low, and then is no card", () => {
  const ui = screen(),
    card = { ...model("ship"), note: "Turn the ship: no gun bears on it." },
    full = targetCardRect(ui, card, 0).h,
    at = (floor: number) => fitTargetCard(ui, card, 0, floor)?.model;
  expect(at(full)).toEqual(card);
  expect(at(full - 1)?.note).toBeUndefined();
  expect(at(full - 1)?.meters).toHaveLength(2);
  // Without a panel the meters are its ring and take no room of their own.
  expect(at(100)?.meters).toHaveLength(2);
  expect(at(60)).toBeUndefined();
  // A small touch screen has the card with a panel.
  Object.assign(ui, { pointerType: "touch", width: 844, height: 390 });
  const high = targetCardRect(ui, card, 0).h;
  expect(at(high - 1)?.meters).toHaveLength(2);
  expect(at(high - 24)?.meters).toEqual([]);
});

it("gives the first order its words, and the others their sign where there is little room", () => {
  const ui = screen(),
    all = orders("gate"),
    cells = (room: number) =>
      cardCells(ui, all, room, 44).map(({ cell }) => cell.text);
  expect(cells(400)).toEqual(all.map(({ label }) => label));
  const tight = cells(190);
  expect(tight[0]).toBe(all[0]!.label);
  expect(tight.slice(1).every((text) => !text)).toBe(true);
});
