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
test.each(["riftjack", "federation"] as const)(
  "Inspect embeds a %s keypad and a removable inventory card",
  (theme) => {
    const f = kitFixture(900, 800),
      submit = vi.fn(),
      choose = vi.fn(),
      close = vi.fn();
    Object.assign(document, {
      createElement: () => ({ getContext: () => null }),
    });
    const inspect = createObjectDetailsUI(f.ui, { action() {}, close });
    const panel = {
      target: "desk",
      label: "Terminal",
      faction: "Federation",
      status: "Locked",
      grade: 2,
      theme,
      actions: [
        "Use code",
        "Use card",
        "Sign in",
        "Hack Terminal",
        "Bypass Security",
      ],
      advice: [
        {
          action: "Use code",
          enabled: true,
          detail: "038529",
          requirement: "",
          warning: "",
        },
      ],
    };
    const item = {
      id: "blue",
      definitionId: "key-card",
      containerId: "pack",
      equipmentSlot: "" as const,
      x: 0,
      y: 0,
      rotated: false,
    };
    const inventory = {
      items: [{ ...item, equipmentSlot: "hand" as const }],
      containers: [],
      carriedMassKg: 0,
      carryLimitKg: 20,
      hotbar: [],
      revision: "1",
    };
    const state = {
      placementId: "desk",
      name: "Terminal",
      category: "Access",
      actions: [],
      stats: [],
      access: { panel, choose, options: { inventory, submit } },
    };
    f.ui.draw = () => inspect.draw(state);
    f.paint();
    expect(f.has("lock-close")).toBe(false);
    expect(f.has("lock-key-1")).toBe(true);
    f.click("lock-key-1");
    f.click("lock-key-CLR");
    for (const key of "038529") f.click("lock-key-" + key);
    f.click("lock-key-OK");
    expect(submit).toHaveBeenCalledWith("Use code", "038529");
    expect(f.has("lock-key-saved")).toBe(false);
    f.click("lock-key-OK");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(choose).not.toHaveBeenCalled();
    expect(f.has("object-action-Sign in")).toBe(true);
    expect(f.has("object-action-Hack Terminal")).toBe(true);
    expect(f.has("object-action-Bypass Security")).toBe(true);
    f.click("lock-card-blue");
    expect(submit).toHaveBeenLastCalledWith("Use card", "blue");
    panel.actions = ["Remove card", "Sign in"];
    f.paint();
    expect(f.has("lock-card-blue")).toBe(false);
    expect(f.has("lock-key-1")).toBe(false);
    f.click("lock-remove");
    expect(choose).toHaveBeenLastCalledWith("Remove card");
    inspect.close();
    expect(choose).toHaveBeenLastCalledWith("Dismiss");
    expect(close).not.toHaveBeenCalled();
  },
);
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
