import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawActionRows, type ActionTipRow } from "./kit/overlays/action-tip";
import { createObjectDetailsUI } from "./object-details";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("the card of a thing has the rows of its tooltip, and runs them by the same name", () => {
  const chosen: string[] = [],
    f = kitFixture(),
    choose = (id: string) => chosen.push(id),
    card = createObjectDetailsUI(f.ui, { action() {}, close() {}, choose }),
    rows: ActionTipRow[] = [
      { id: "open-storage", label: "Open gun locker", key: "E", allowed: true },
      { id: "lift", label: "Lift", allowed: false, why: "Too far away" },
    ],
    // What the thing itself would do never stands in the card on its own.
    thing = {
      placementId: "prefab:socket:a",
      name: "Gun locker",
      category: "Furniture",
      stats: [],
      actions: [{ id: "other", label: "Other", enabled: true }],
    };
  f.ui.draw = () => card.draw(thing, false, rows);
  f.paint();
  const inCard = f.ui.hits
    .filter((hit) => hit.id.startsWith("object-action"))
    .map((hit) => hit.id.replace("object-action", ""));
  f.click("Open gun locker");
  f.click("Lift");
  expect(chosen).toEqual(["open-storage"]);

  f.ui.draw = () =>
    void drawActionRows(f.ui, "tip", { x: 0, y: 0, w: 300 }, rows, {
      row: 28,
      choose,
    });
  f.paint();
  expect(f.ui.hits.map((hit) => hit.id.replace("tip", ""))).toEqual(inCard);
});

test("a tall equipment window can scroll on its first paint", () => {
  const { ui } = kitFixture(1440, 900);
  const card = createObjectDetailsUI(ui, { action() {}, close() {} });
  ui.draw = () =>
    card.draw({
      placementId: "prefab:mount:reactor",
      name: "Reactor",
      category: "Power",
      stats: Array.from({ length: 20 }, (_, i) => ({
        label: "Output " + i,
        value: "1 MW",
      })),
      actions: [],
    });
  ui.paint();
  expect(
    ui.hits.find((h) => h.id === "object-details-scroll")?.wheel?.(18, 0),
  ).toBe(true);
});

test("the inspect window drops the repeated heading name from actions while keeping other targets, normal refusals and full spoken labels", () => {
  const f = kitFixture();
  const drawn: string[] = [];
  f.ui.ctx.fillText = (text: string) => void drawn.push(text);
  const card = createObjectDetailsUI(f.ui, { action() {}, close() {} });
  const rows: ActionTipRow[] = [
    {
      id: "open-storage",
      label: "Open",
      object: "Gun locker",
      key: "E",
      allowed: true,
    },
    { id: "lock", label: "Lock", allowed: true },
    {
      id: "take",
      label: "Take",
      object: "5.7 mm rifle",
      key: "X",
      allowed: true,
    },
    {
      id: "lift",
      label: "Carry",
      object: "Gun locker",
      allowed: false,
      why: "Too far away",
    },
  ];
  f.ui.draw = () => {
    drawn.length = 0;
    card.draw(
      {
        placementId: "prefab:socket:a",
        name: "Gun locker",
        category: "Furniture",
        stats: [],
        actions: [],
      },
      false,
      rows,
    );
  };
  f.paint();
  expect(drawn.filter((t) => t === "GUN LOCKER")).toHaveLength(1);
  expect(drawn).toContain("OPEN");
  expect(drawn).toContain("LOCK");
  expect(drawn).toContain("TAKE");
  expect(drawn).toContain("5.7 mm RIFLE");
  expect(drawn).toContain("CARRY");
  expect(drawn).toContain("Too far away");
  expect(f.find("object-action-open-storage").label).toBe("Open gun locker");
  expect(f.find("object-action-take").label).toBe("Take 5.7 mm rifle");
});
