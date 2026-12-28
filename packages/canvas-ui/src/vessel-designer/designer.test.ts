import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createDesignerReview,
  createShipChooser,
  createShipDesigner,
  designerLayout,
  drawDesignerWorld,
  type ShipDesignerProps,
} from ".";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function open(
  width: number,
  over: Partial<ShipDesignerProps> = {},
  height = 800,
) {
  const f = kitFixture(width, height),
    screen = createShipDesigner(f.ui),
    calls = { pick: vi.fn(), review: vi.fn(), undo: vi.fn(), out: vi.fn() };
  const props: ShipDesignerProps = {
    ...{ title: "Ship builder", shipName: "Wren" },
    place: "Berth",
    undo: { label: "Add Chair", run: calls.undo },
    leave: () => {},
    shelf: {
      groups: [
        {
          id: "machines",
          label: "Machines",
          icon: "reactor",
          note: "Only machines that fit on the floor are here.",
          parts: [
            {
              id: "bunk",
              name: "Crew bunk",
              size: "2 × 1 tiles",
              price: "600 cr",
            },
            { id: "core", name: "Core", price: "9 cr", off: "Sold out" },
          ],
        },
      ],
      pick: calls.pick,
    },
    piece: {
      name: "Table",
      detail: "CABIN",
      actions: [
        { id: "out", label: "Take out", icon: "remove", run: calls.out },
      ],
    },
    numbers: [],
    problems: [],
    order: {
      prices: [{ label: "CREW BUNK", price: "600 cr" }],
      ...{ total: "600 cr", label: "Check and pay", review: calls.review },
    },
    ...over,
  };
  f.ui.draw = () => void screen.draw(props);
  f.ui.paint();
  return { ...f, calls };
}
const press = (ui: ReturnType<typeof open>["ui"], id: string) => {
  const hit = ui.hits.find((h) => h.id === id);
  if (!hit) throw Error(`No ${id}`);
  hit.action?.();
};

test("undo, the chosen piece and the check work on every width", () => {
  for (const width of [1920, 1366, 900, 390]) {
    const tryDraft = vi.fn();
    const { ui, calls } = open(width, { tryDraft });
    press(ui, "designer-try");
    expect(tryDraft).toHaveBeenCalledOnce();
    press(ui, "designer-undo");
    press(ui, "designer-piece-out");
    expect(calls.undo).toHaveBeenCalledOnce();
    expect(calls.out).toHaveBeenCalledOnce();
    if (designerLayout(width, 800).ship) {
      press(ui, "designer-review");
      expect(calls.review).toHaveBeenCalledOnce();
    }
    ui.dispose();
  }
});
test("a part that cannot be had says why and cannot be taken", () => {
  const { ui, calls } = open(1920);
  const row = (id: string) =>
    ui.hits.find((h) => h.id === `designer-parts:${id}`)!;
  expect(row("core").disabled).toBe(true);
  row("bunk").action?.();
  expect(calls.pick).toHaveBeenCalledWith("bunk");
  ui.dispose();
});
test("nobody can pay for a design with a problem", () => {
  const { ui } = open(1920, { problems: ["The ship has no bunk."] });
  expect(ui.hits.find((h) => h.id === "designer-review")?.disabled).toBe(true);
  ui.dispose();
});
test("without money there is nothing to pay, and the problems still show", () => {
  const { ui } = open(1920, {
    ...{ order: undefined, problems: ["The ship has no bunk."] },
  });
  expect(ui.hits.some((h) => h.id === "designer-review")).toBe(false);
  expect(ui.hits.some((h) => h.id === "designer-undo")).toBe(true);
  ui.dispose();
});
test("the ship keeps an open middle between the panels", () => {
  for (const width of [1920, 1366, 900, 390]) {
    const { world } = designerLayout(width, 800);
    expect(world.w).toBeGreaterThan(300);
    expect(world.h).toBeGreaterThan(300);
  }
});

test("the buttons for the camera do not lie under another control", () => {
  for (const touch of [false, true])
    for (const width of [1920, 1366, 900, 390, 360]) {
      const names = [
          ...["nearer", "farther", "turnLeft", "turnRight", "whole"],
          "floor",
        ],
        camera = Object.fromEntries(names.map((name) => [name, vi.fn()])),
        toggle = vi.fn(),
        { ui, paint } = open(width, {
          camera: {
            ...(camera as unknown as NonNullable<ShipDesignerProps["camera"]>),
            roof: { on: false, toggle },
            sides: { on: true, toggle },
          },
        });
      if (touch) {
        ui.pointerType = "touch";
        paint();
      }
      const row = ui.hits.filter((h) => h.id.startsWith("designer-camera-"));
      expect(row).toHaveLength(8);
      for (const { id, rect: r, action } of row) {
        expect(r.x, `${width}: ${id} on the screen`).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(width);
        expect(r.w).toBeGreaterThanOrEqual(36);
        for (const { id: other, rect: q } of ui.hits)
          if (other !== id && !other.startsWith("designer-world"))
            expect(
              r.x + r.w <= q.x ||
                q.x + q.w <= r.x ||
                r.y + r.h <= q.y ||
                q.y + q.h <= r.y,
              `${width}: ${id} on ${other}`,
            ).toBe(true);
        action?.();
      }
      for (const run of Object.values(camera))
        expect(run).toHaveBeenCalledOnce();
      expect(toggle).toHaveBeenCalledTimes(2);
      ui.dispose();
    }
});

test("review dialog supports a price-changed notice and custom primary label", () => {
  const f = kitFixture(1366, 800),
    review = createDesignerReview(f.ui),
    accept = vi.fn();
  f.ui.draw = () =>
    review.draw({
      changes: [],
      prices: [{ label: "CREW BUNK SM", price: "1,288 cr" }],
      total: "1,288 cr",
      purse: "60,000 cr",
      changed: {
        title: "The price has changed",
        detail: "It was 1,030 cr when this page opened, and is now 1,288 cr.",
      },
      acceptLabel: "Accept new price",
      accept,
      closed: () => {},
    });
  review.open();
  f.ui.paint();
  const pay = f.ui.hits.find((h) => h.id === "designer-check-pay");
  expect(pay?.label).toBe("Accept new price");
  expect(pay?.disabled).toBeFalsy();
  pay?.action?.();
  expect(accept).toHaveBeenCalledOnce();
  f.ui.dispose();
});

test("ship panel notice renders update action when present (#1065)", () => {
  const apply = vi.fn();
  const { ui } = open(1920, {
    notice: {
      tone: "primary",
      title: "Newer design available (r2)",
      detail: "Cooling +20 kW",
      action: { label: "Apply update", run: apply },
    },
  });
  expect(ui.hits.filter((h) => h.id === "designer-notice-action")).toHaveLength(
    1,
  );
  const btn = ui.hits.find((h) => h.id === "designer-notice-action");
  expect(btn?.label).toBe("Apply update");
  btn?.action?.();
  expect(apply).toHaveBeenCalledOnce();
  ui.dispose();
});

test("world overlay projects polygonal boxes for slope and arc hull tiles (#940)", () => {
  const f = kitFixture(1024, 768);
  const projected: [number, number, number][] = [];
  f.ui.draw = () =>
    drawDesignerWorld(
      f.ui,
      { x: 0, y: 0, w: 1024, h: 768 },
      {
        project: (x, y, z) => {
          projected.push([x, y, z]);
          return { x: 400 + x * 40, y: 400 - y * 40 - z * 20 };
        },
        held: {
          boxes: [
            {
              rect: [2, 3, 4, 4],
              z: [0, 2.31],
              polygon: [
                [2, 3],
                [4, 3],
                [2, 4],
              ],
            },
          ],
          label: "Slope 1:2 fits here",
        },
      },
    );
  f.ui.paint();
  // Triangle has 3 vertices × 2 z-levels = 6 projected points (never the missing [4, 4] box corner).
  expect(projected.some(([x, y]) => x === 4 && y === 4)).toBe(false);
  expect(projected.some(([x, y]) => x === 4 && y === 3)).toBe(true);
  expect(projected.some(([x, y]) => x === 2 && y === 4)).toBe(true);
  f.ui.dispose();
});

test("one ship is chosen from the list, and one that cannot be had says why", () => {
  for (const width of [1366, 390]) {
    const f = kitFixture(width, 800),
      chooser = createShipChooser(f.ui),
      accept = vi.fn(),
      ship = (id: string, off?: string) => ({
        ...{ id, name: id, detail: "Size S", outline: [], facts: [] },
        ...{ accept: `Take ${id}`, ...(off ? { off } : {}) },
      }),
      groups = [
        { id: "here", label: "Here", ships: [ship("wren"), ship("mule")] },
        { id: "new", label: "New", ships: [ship("hull", "Needs plan M")] },
      ];
    f.ui.draw = () => chooser.draw({ groups, accept, closed: () => {} });
    chooser.open("wren");
    f.ui.paint();
    const hit = (id: string) => f.ui.hits.find((h) => h.id === id)!;
    hit("designer-ships-list:hull").action?.();
    f.ui.paint();
    expect(hit("designer-ships-take")).toMatchObject({ disabled: true });
    hit("designer-ships-list:mule").action?.();
    f.ui.paint();
    expect(hit("designer-ships-take").label).toBe("Take mule");
    hit("designer-ships-take").action?.();
    expect(accept).toHaveBeenCalledWith("mule");
    expect(chooser.isOpen()).toBe(false);
    f.ui.dispose();
  }
});
test("the list of what a ship needs leaves room for the price on every height", () => {
  const { ui } = open(1366, {
    checklist: {
      ...{ title: "Before the ship can fly", next: "Next: an engine" },
      items: Array.from({ length: 9 }, (_, i) => ({
        ...{ id: `${i}`, label: `Need ${i}`, done: i < 3 },
      })),
    },
    ships: () => {},
  });
  expect(ui.hits.some((h) => h.id === "designer-other-ship")).toBe(true);
  expect(ui.hits.some((h) => h.id === "designer-review")).toBe(true);
  ui.dispose();
});

test("what a new ship needs stays under the heading of its panel, however long the bill is", () => {
  const { ui, paint } = open(
    1280,
    {
      problems: [
        "A gun looks into the hull of the ship.",
        "The hull has a hole.",
      ],
      checklist: {
        title: "Before the ship can fly",
        items: Array.from({ length: 9 }, (_, i) => ({
          ...{ id: `${i}`, label: `Need ${i}`, done: i < 3 },
        })),
        next: "The drones can begin now. The rest may also follow at the berth. Next: put in a reactor.",
      },
      order: {
        prices: Array.from({ length: 12 }, (_, i) => ({
          ...{ label: `Material ${i}`, price: "40 of 40", detail: "Station" },
        })),
        ...{ total: "36 min", label: "Check and start", review: () => {} },
      },
    },
    720,
  );
  const words = vi.fn<(text: string, x: number, y: number) => void>();
  ui.ctx.fillText = words;
  paint();
  const at = (text: string) =>
    words.mock.calls.find(([t]) => t.toLowerCase() === text)![2];
  expect(at("before the ship can fly")).toBeGreaterThan(at("wren") + 24);
  ui.dispose();
});

test.each([
  [960, 540],
  [844, 390],
])(
  "short ship panel keeps its tabs clear and scrolls to the last material at %i × %i",
  (w, h) => {
    const review = vi.fn();
    const f = open(
      w,
      {
        checklist: {
          title: "Before the ship can fly",
          items: Array.from({ length: 9 }, (_, i) => ({
            id: String(i),
            label: "Need " + i,
            done: i < 3,
          })),
          next: "The drones can begin now. The rest may also follow at the berth. Next: put in a reactor.",
        },
        order: {
          prices: Array.from({ length: 12 }, (_, i) => ({
            label: "Material " + i,
            price: "40 of 40",
            detail: "Station",
          })),
          total: "19 min",
          label: "Check and start",
          review,
        },
      },
      h,
    );
    f.click("designer-sides-ship");
    const words = vi.fn<(text: string, x: number, y: number) => void>();
    f.ui.ctx.fillText = words;
    const at = (text: string) =>
      words.mock.calls.find(([t]) => t.toLowerCase() === text)?.[2];
    f.paint();
    const tabs = f.ui.hits.find(
      (hit) => hit.id === "designer-sides-ship",
    )!.rect;
    expect(at("before the ship can fly")).toBeGreaterThan(tabs.y + tabs.h);
    f.wheel(100, tabs.y + tabs.h + 35, 5000);
    words.mockClear();
    f.paint();
    expect(at("material 11")).toBeGreaterThan(tabs.y + tabs.h);
    expect(at("material 11")).toBeLessThan(at("to pay")!);
    f.click("designer-review");
    expect(review).toHaveBeenCalledOnce();
    f.ui.dispose();
  },
);

test.each([680, 1366])(
  "a warning can repair the draft without accepting the order at %i",
  (width) => {
    const f = kitFixture(width, 768),
      review = createDesignerReview(f.ui),
      add = vi.fn(),
      pay = vi.fn();
    f.ui.draw = () =>
      review.draw({
        changes: [],
        prices: [],
        total: "20 cr",
        purse: "50 cr",
        warning: {
          tone: "warning",
          title: "9 of 8 controls in use",
          detail: "One core costs 12 cr.",
          action: { label: "Add a Computer core SM", run: add },
        },
        acceptLabel: "Pay · parts without control",
        accept: pay,
        closed: () => {},
      });
    review.open();
    f.ui.paint();
    f.click("designer-warning-action");
    expect(add).toHaveBeenCalledOnce();
    expect(pay).not.toHaveBeenCalled();
    expect(review.isOpen()).toBe(true);
    expect(f.ui.hits.find((h) => h.id === "designer-check-pay")?.label).toBe(
      "Pay · parts without control",
    );
    f.ui.dispose();
  },
);
