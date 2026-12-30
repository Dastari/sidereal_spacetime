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

test("a gun edits its group's mode independently of barrel selection and membership", () => {
  const f = kitFixture(),
    setGroupMode = vi.fn(),
    assignGroup = vi.fn(),
    fireMode = vi.fn();
  const card = createObjectDetailsUI(f.ui, {
    action() {},
    close() {},
    setGroupMode,
    assignGroup,
    fireMode,
  });
  f.ui.draw = () =>
    card.draw(
      {
        placementId: "mount:a",
        name: "Cannon",
        category: "Gun",
        stats: [],
        actions: [],
        fireGroup: 3,
        groupMode: "Together",
        barrelMode: "rotating",
        canChangeMode: true,
      },
      false,
    );
  f.paint();
  f.click("group-mode-3-Alternate");
  f.click("group-mode-3-Round robin");
  expect(setGroupMode.mock.calls).toEqual([
    ["mount:a", 3, "Alternate"],
    ["mount:a", 3, "Round robin"],
  ]);
  expect(assignGroup).not.toHaveBeenCalled();
  expect(fireMode).not.toHaveBeenCalled();
  f.click("fire-mode-salvo");
  f.click("assign-group-2");
  expect(fireMode).toHaveBeenCalledWith("mount:a", "salvo");
  expect(assignGroup).toHaveBeenCalledWith("mount:a", 2);
});
