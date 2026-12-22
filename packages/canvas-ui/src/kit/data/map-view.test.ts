import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import {
  createMapView,
  easeCamera,
  mapPixel,
  mapPlace,
  zoomCamera,
  type MapScene,
  type MapViewProps,
} from "./map-view";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const area = { x: 11, y: 31, w: 1010, h: 540 };
const start = { x: -32931, y: 3881, scale: 4 };
it("keeps the place under the pointer, north up, at every zoom and at the limits", () => {
  const p = { x: 112, y: 90 };
  const place = mapPlace(start, area, p);
  expect(place.y).toBeGreaterThan(start.y);
  for (const ratio of [0.0001, 0.7, 2, 1e10]) {
    const to = zoomCamera(start, area, p, ratio, [0.08, 4e6]);
    for (const t of [0, 0.1, 0.55, 0.92, 1]) {
      const at = mapPixel(easeCamera(start, to, t), area, place);
      expect(at.x).toBeCloseTo(p.x);
      expect(at.y).toBeCloseTo(p.y);
    }
  }
});

/** Two decks' worth of rooms with a hole, a door, a walk and two marks. */
const scene: MapScene = {
  bounds: [0, 0, 100, 50],
  grid: 1,
  areas: [
    {
      id: "hall",
      name: "Hall",
      press: true,
      loops: [
        [
          [0, 0],
          [50, 0],
          [50, 50],
          [0, 50],
        ],
      ],
    },
    {
      id: "store",
      name: "Store",
      tone: "quiet",
      loops: [
        [
          [50, 0],
          [100, 0],
          [100, 50],
          [50, 50],
        ],
      ],
    },
  ],
  lines: [
    {
      id: "door",
      look: "door",
      color: "#ffffff",
      points: [
        [50, 20],
        [50, 24],
      ],
    },
  ],
  marks: [
    { id: "a", at: [75, 25], label: "Pump", text: "1", press: true },
    { id: "b", at: [75, 25], label: "Valve", text: "2", press: true },
  ],
  spread: true,
};
function open(props: MapViewProps = {}, shown = scene) {
  const f = kitFixture(800, 500);
  const map = createMapView(f.ui, "map", {
    label: "Deck plan",
    limits: [0.02, 1],
    margin: 20,
    reducedMotion: () => true,
  });
  const box = { x: 0, y: 0, w: 800, h: 500 };
  const state = { props };
  f.ui.draw = () => void map.draw(box, shown, state.props);
  f.ui.modal = true;
  f.paint();
  return { ...f, click: (id: string) => f.click(id), map, state };
}
it("fits the scene, then keeps the place a visitor moved or zoomed to", () => {
  const { map, drag, wheel, click, paint } = open();
  expect(map.camera).toEqual({ x: 50, y: 25, scale: 100 / 760 });
  drag("map-plot", 80, -40);
  expect(map.camera.x).toBeCloseTo(50 - 80 * map.camera.scale);
  expect(map.camera.y).toBeCloseTo(25 - 40 * map.camera.scale);
  const before = map.camera.scale;
  wheel(200, 200, -100);
  expect(map.camera.scale).toBeCloseTo(before / 1.4);
  click("map-fit");
  paint();
  expect(map.camera.x).toBe(50);
  for (let i = 0; i < 9; i++) click("map-in");
  expect(map.camera.scale).toBeCloseTo(0.02);
});
it("chooses pressable places and marks; a pan never presses one", () => {
  const onSelect = vi.fn(),
    onPlace = vi.fn();
  const { click, drag, has, find, clickAt } = open({ onSelect, onPlace });
  expect(has("map-area-store")).toBe(false);
  drag("map-area-hall", 30, 0);
  expect(onSelect).not.toHaveBeenCalled();
  click("map-fit");
  click("map-area-hall");
  click("map-mark-b");
  expect(onSelect.mock.calls).toEqual([["hall"], ["b"]]);
  // Two marks at one place stand beside each other.
  const [a, b] = [find("map-mark-a").rect, find("map-mark-b").rect];
  expect(Math.abs(a.x - b.x) >= a.w || Math.abs(a.y - b.y) >= a.h).toBe(true);
  clickAt(500, 420);
  const [at] = onPlace.mock.calls[0];
  expect(at[0]).toBeGreaterThan(50);
  expect(at[1]).toBeLessThan(25);
});
it("spreads marks beside a caption and not under it", () => {
  const clear = open({}, scene).find("map-mark-a").rect;
  const { find } = open({}, { ...scene, keepClear: [clear] });
  for (const id of ["map-mark-a", "map-mark-b"]) {
    const m = find(id).rect;
    expect(
      m.x >= clear.x + clear.w ||
        clear.x >= m.x + m.w ||
        m.y >= clear.y + clear.h ||
        clear.y >= m.y + m.h,
    ).toBe(true);
  }
});
it("moves with the arrow keys and zooms with plus, minus and Home", () => {
  const { map, key, ui, paint } = open();
  ui.keyboard = true;
  ui.focus = "map-plot";
  paint();
  const { x, scale } = map.camera;
  key("ArrowRight");
  expect(map.camera.x).toBeCloseTo(x + 60 * scale);
  key("+");
  expect(map.camera.scale).toBeCloseTo(scale * 0.7);
  key("Home");
  expect(map.camera).toEqual({ x: 50, y: 25, scale });
});
it("paints a caller's own layers under and over the scene in the same frame", () => {
  const order: string[] = [];
  open({
    tools: false,
    under: (f) => {
      order.push("under");
      const [x, y] = f.pixel([50, 25]);
      expect([x, y]).toEqual([400, 250]);
      expect(f.place(x, y)).toEqual([50, 25]);
    },
    over: () => void order.push("over"),
  });
  expect(order.slice(0, 2)).toEqual(["under", "over"]);
});

it("draws the dark edge of every piece of a way before any of its colour", () => {
  const { ui, paint } = kitFixture(400, 300);
  const widths: number[] = [];
  Object.assign(ui.ctx, { stroke: () => widths.push(ui.ctx.lineWidth) });
  const view = createMapView(ui, "map", { label: "Map", limits: [0.01, 10] });
  const way = (id: string, x: number) =>
    ({
      id,
      look: "way",
      color: "gold",
      points: [
        [x, 0],
        [x + 9, 0],
      ],
    }) as const;
  ui.draw = () => {
    widths.length = 0;
    view.draw(
      { x: 0, y: 0, w: 400, h: 300 },
      { bounds: [0, 0, 20, 20], lines: [way("a", 0), way("b", 9)] },
      { tools: false },
    );
  };
  paint();
  expect(widths.filter((w) => w === 8 || w === 4)).toEqual([8, 8, 4, 4]);
});
