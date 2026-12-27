import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createDeveloperSystem,
  systemLayout,
  type DeveloperSystemProps,
} from "./system";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const world = (id: string, x: number, y: number, parentId?: string) => ({
  ...{ id, name: id, kind: parentId ? "planet" : "star", radius: 30 },
  ...{ x, y, parentId },
});
function open(over: Partial<DeveloperSystemProps> = {}) {
  const f = kitFixture(1400, 800),
    view = createDeveloperSystem(f.ui, "map"),
    state: DeveloperSystemProps = {
      outliner: { nodes: [], total: 2, select: vi.fn(), goTo: vi.fn() },
      ...{ tools: [], title: "Home", detail: "", select: vi.fn() },
      map: {
        edge: { x: 0, y: 0, radius: 1e7 },
        bodies: [world("sun", 0, 0), world("cers", 5e6, 5e6, "sun")],
        ...{ areas: [], things: [] },
      },
      ...{ selected: "cers", move: vi.fn() },
      ...over,
    };
  f.ui.draw = () => view.draw({ x: 0, y: 0, w: 1400, h: 800 }, state);
  f.paint();
  const middle = (name: string) => {
    const { x, y, w, h } = f.find(name).rect;
    return { x: x + w / 2, y: y + h / 2 };
  };
  const pull = (name: string, dx: number, dy: number) => {
    const { x, y } = middle(name);
    f.pointer("pointermove", x, y);
    f.pointer("pointerdown", x, y);
    // The control is made anew in every picture.
    for (const part of [0.5, 1]) {
      f.pointer("pointermove", x + dx * part, y + dy * part);
      f.paint();
    }
    f.pointer("pointerup", x + dx, y + dy);
    f.paint();
  };
  return { ...f, state, pull, middle };
}

it("leaves room for the map at every size", () => {
  for (const w of [360, 900, 1400])
    for (const form of [false, true]) {
      const at = systemLayout({ x: 0, y: 0, w, h: 800 }, form);
      expect(at.map.w).toBeGreaterThan(w * 0.4);
      expect(at.map.h).toBeGreaterThan(400);
      expect(!!at.form).toBe(form);
      if (at.form && at.form.y === 0)
        expect(at.form.x).toBeGreaterThanOrEqual(at.map.x + at.map.w);
    }
});
it("moves what is selected by as much as the pointer, north up", () => {
  const { pull, state, middle } = open(),
    sun = middle("sun"),
    cers = middle("cers"),
    metres = 5e6 / (cers.x - sun.x);
  pull("map-body-cers", 60, -40);
  const calls = vi.mocked(state.move!).mock.calls;
  expect(calls.slice(0, -1).every(([, , done]) => !done)).toBe(true);
  const [id, to, done] = calls.at(-1)!;
  expect([id, done]).toEqual(["cers", true]);
  expect(to.x).toBeCloseTo(5e6 + 60 * metres, -3);
  expect(to.y).toBeCloseTo(5e6 + 40 * metres, -3);
});
it("does not move a world that is not selected", () => {
  const f = open(),
    { pull, state } = f;
  pull("map-body-sun", 60, 40);
  expect(state.move).not.toHaveBeenCalled();
  f.click("map-body-sun");
  expect(state.select).toHaveBeenLastCalledWith("sun");
});
it("never writes one name over another, and always the chosen one", () => {
  const point = (id: string, x: number) => ({
      ...{ id, name: id, x, y: 0 },
      ...{ icon: "station" as const, color: "#fff" },
    }),
    // All of them within a few pixels of the star.
    at = { edge: { x: 0, y: 0, radius: 1e7 }, areas: [], things: [] },
    map = {
      ...at,
      bodies: [world("sun", 0, 0)],
      points: ["berth depot", "north gate", "south gate", "far depot"].map(
        (name, i) => point(name, i * 2e4),
      ),
    };
  const f = open({ map, selected: "south gate" }),
    c = f.ui.ctx,
    said = new Map<string, { x: number; y: number; w: number; h: number }>();
  c.fillText = (text: string, x: number, y: number) => {
    if (!/depot|gate|sun/i.test(text)) return;
    const w = text.length * 7,
      left = { center: w / 2, right: w }[c.textAlign as string] ?? 0;
    said.set(text, { x: x - left, y, w, h: 12 });
  };
  f.paint();
  const boxes = [...said].map(([text, box]) => ({ text, ...box }));
  expect(boxes.map(({ text }) => text)).toContain("SOUTH GATE");
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1))
      expect(
        a.x < b.x + b.w &&
          b.x < a.x + a.w &&
          a.y < b.y + b.h &&
          b.y < a.y + a.h,
        a.text + " / " + b.text,
      ).toBe(false);
});
it("puts a new thing where the map is pressed, also on top of another", () => {
  const put = vi.fn(),
    f = open({ placing: { label: "Click", put } }),
    // The middle of the picture, below the bar, is the middle of the system.
    { map } = systemLayout({ x: 0, y: 0, w: 1400, h: 800 }, false);
  f.clickAt(map.x + map.w / 2, map.y + (map.h + 52) / 2);
  const [to] = put.mock.calls[0]!;
  expect(Math.hypot(to.x, to.y)).toBeLessThan(1e5);
  expect(f.state.select).not.toHaveBeenCalled();
});
it("selects and drags jump gate and service depot point marks", () => {
  const f = open({
    selected: "gates:g1",
    map: {
      edge: { x: 0, y: 0, radius: 1e7 },
      bodies: [world("sun", 0, 0)],
      areas: [],
      points: [
        {
          id: "gates:g1",
          name: "Acubens gate",
          icon: "jump-gate",
          color: "#4fd1c5",
          x: 4e6,
          y: 2e6,
          heading: 0.5,
        },
        {
          id: "depots:d1",
          name: "Berth depot",
          icon: "fuel",
          color: "#d4a660",
          x: -4e6,
          y: -2e6,
          radiusM: 400,
        },
      ],
      things: [],
    },
  });
  f.click("map-point-depots:d1");
  expect(f.state.select).toHaveBeenLastCalledWith("depots:d1");
  f.pull("map-point-gates:g1", 40, -20);
  const [id, to, done] = vi.mocked(f.state.move!).mock.calls.at(-1)!;
  expect([id, done]).toEqual(["gates:g1", true]);
  expect(to.x).toBeGreaterThan(4e6);
  expect(to.y).toBeGreaterThan(2e6);
});

it("paints blob field strokes on drag and click without selecting bodies or moving", () => {
  const stroke = vi.fn();
  const f = open({
    paint: {
      op: "add",
      label: "Paint field (Add). Drag on the map. Esc stops",
      radiusM: 4e5,
      stroke,
    },
    map: {
      edge: { x: 0, y: 0, radius: 1e7 },
      bodies: [world("sun", 0, 0)],
      areas: [
        {
          id: "fields:ring-1",
          name: "Ring",
          color: "#d4a660",
          outline: [
            { x: -2e6, y: -2e6 },
            { x: 2e6, y: -2e6 },
            { x: 2e6, y: 2e6 },
            { x: -2e6, y: 2e6 },
          ],
          holes: [
            [
              { x: -1e6, y: -1e6 },
              { x: 1e6, y: -1e6 },
              { x: 1e6, y: 1e6 },
              { x: -1e6, y: 1e6 },
            ],
          ],
        },
      ],
      previewDots: [
        { x: 1.5e6, y: 0, radius: 10, color: "#e8804a", find: true },
      ],
      things: [],
    },
  });

  // Dragging across the map emits start -> move -> end in world metres.
  const { map } = systemLayout({ x: 0, y: 0, w: 1400, h: 800 }, false);
  const sx = map.x + map.w * 0.45;
  const sy = map.y + map.h * 0.55;
  f.pointer("pointermove", sx, sy);
  f.pointer("pointerdown", sx, sy);
  f.pointer("pointermove", sx + 40, sy - 30);
  f.paint();
  f.pointer("pointerup", sx + 40, sy - 30);
  f.paint();

  const phases = stroke.mock.calls.map((c) => c[1]);
  expect(phases[0]).toBe("start");
  expect(phases).toContain("move");
  expect(phases.at(-1)).toBe("end");
  expect(stroke.mock.calls.at(-1)![0].x).toBeGreaterThan(
    stroke.mock.calls[0]![0].x,
  );
  expect(f.state.select).not.toHaveBeenCalled();

  // Single click dab also emits start -> end.
  stroke.mockClear();
  f.clickAt(sx, sy);
  expect(stroke.mock.calls.map((c) => c[1])).toEqual(["start", "end"]);
});
