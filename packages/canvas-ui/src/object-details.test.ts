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

test("a screen inspect window has one close button, no nested screen or Full window, and every control works", () => {
  const f = kitFixture(1440, 900);
  let closed = 0;
  const chosen: string[] = [];
  const card = createObjectDetailsUI(f.ui, {
    action() {},
    close: () => void closed++,
    choose: (id) => chosen.push(id),
  });
  const rows: ActionTipRow[] = [
    { id: "use-screen", label: "Use the screen", key: "E", allowed: true },
  ];
  const screenThing = {
    placementId: "station:machine:page:post-s/side",
    name: "Power console",
    category: "Screen",
    noPicture: true,
    distance: 0.8,
    stats: [],
    actions: [],
  };
  f.ui.draw = () => card.draw(screenThing, false, rows);
  f.paint();
  const labels = f.ui.hits.map((h) => h.label);
  const closeHits = f.ui.hits.filter(
    (h) => h.id.includes("close") || /^close/i.test(h.label),
  );
  expect(closeHits).toHaveLength(1);
  expect(f.ui.hits.some((h) => h.id === "screen-page")).toBe(false);
  expect(labels.some((l) => /full window/i.test(l))).toBe(false);
  f.click("Use the screen");
  expect(chosen).toEqual(["use-screen"]);
  closeHits[0]!.action?.();
  expect(closed).toBe(1);
});
