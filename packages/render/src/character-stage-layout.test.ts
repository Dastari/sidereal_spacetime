import { describe, expect, it } from "vitest";
import {
  createStageLayout,
  fitPlate,
  floorPoint,
  HANGAR_PLATE,
  MOVE_MS,
  PLATFORM,
  plateProjection,
  platePoint,
  projectStage,
  stagePauseMs,
  STAGE_SUBJECTS,
  type StageRect,
} from "./character-stage-layout";
import { every } from "@sidereal/content/test-every";

const SIZES = [
  [3440, 1440],
  [1920, 1080],
  [1366, 768],
  [1024, 768],
  [844, 390],
  [390, 844],
] as const;
/** Clip-space transform, the way WebGL applies the matrix. */
function clip(m: readonly number[], x: number, y: number, z: number) {
  const row = (i: number) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i];
  return { x: row(0) / row(3), y: row(1) / row(3), z: row(2) / row(3) };
}

describe("hangar camera", () => {
  it("round-trips floor points through the painting", () => {
    for (const [x, y] of [
      [836, 737],
      [120, 900],
      [1500, 560],
    ]) {
      const at = platePoint(floorPoint(x, y));
      expect(at.x).toBeCloseTo(x, 6);
      expect(at.y).toBeCloseTo(y, 6);
    }
  });
  it("sends floor lines that run away from the viewer to the vanishing point", () => {
    const far = platePoint({ x: 3, y: 0, z: -1e6 });
    expect(far.x).toBeCloseTo(HANGAR_PLATE.vanishX, 1);
    expect(far.y).toBeCloseTo(HANGAR_PLATE.horizonY, 1);
  });
  it("puts 3D points on the same pixels as the interface at every size", () =>
    every(SIZES, (w, h) => {
      const region = { x: 0, y: 0, w, h };
      const view = fitPlate(region, region, STAGE_SUBJECTS.crew);
      const m = plateProjection(view, w, h);
      for (const p of [
        { x: 0, y: 0, z: -4 },
        { x: -1.4, y: 1.78, z: -5.2 },
        { x: 2, y: 0.24, z: -3.1 },
      ]) {
        const screen = projectStage(p, view);
        const at = clip(m, p.x, p.y - HANGAR_PLATE.eyeHeight, p.z);
        expect(((at.x + 1) / 2) * w).toBeCloseTo(screen.x, 4);
        expect(((1 - at.y) / 2) * h).toBeCloseTo(screen.y, 4);
      }
    }));
  it("covers the whole region at every size", () =>
    every(SIZES, (w, h) => {
      const region = { x: 0, y: 0, w, h };
      for (const free of [
        region,
        { x: 0, y: 0, w: w / 3, h: h / 2 },
        { x: w / 2, y: h / 2, w: w / 2, h: h / 2 },
      ])
        for (const subject of Object.values(STAGE_SUBJECTS)) {
          const v = fitPlate(region, free, subject);
          expect(v.x).toBeGreaterThanOrEqual(-1e-9);
          expect(v.y).toBeGreaterThanOrEqual(-1e-9);
          expect(v.x + w / v.scale).toBeLessThanOrEqual(
            HANGAR_PLATE.width + 1e-6,
          );
          expect(v.y + h / v.scale).toBeLessThanOrEqual(
            HANGAR_PLATE.height + 1e-6,
          );
        }
    }));
  it("centres the subject in the free area when the painting allows it", () => {
    const free: StageRect = { x: 400, y: 90, w: 860, h: 700 };
    const subject = STAGE_SUBJECTS.one;
    const view = fitPlate({ x: 0, y: 0, w: 1672, h: 941 }, free, subject);
    const x = (subject.x + subject.w / 2 - view.x) * view.scale;
    expect(x).toBeCloseTo(free.x + free.w / 2, 4);
  });
});

describe("standing places", () => {
  const settle = (layout: ReturnType<typeof createStageLayout>, at: number) => {
    layout.step(at + 5000);
    return Object.fromEntries(
      layout.spots.map((s, i) => [s.id ?? "empty-" + i, { ...s }]),
    );
  };
  it("gives one to four characters separate places with the selection in front", () => {
    for (let n = 1; n <= 4; n++) {
      const ids = ["a", "b", "c", "d"].slice(0, n);
      const layout = createStageLayout();
      layout.arrange({ ids, selected: ids.at(-1), platforms: 3 });
      layout.step(0);
      expect(layout.spots).toHaveLength(Math.max(3, n));
      expect(
        layout.spots
          .filter((s) => s.id)
          .map((s) => s.id)
          .sort(),
      ).toEqual(ids);
      const front = layout.spots.filter((s) => s.focus === 1);
      expect(front.map((s) => s.id)).toEqual([ids.at(-1)]);
      expect(new Set(layout.spots.map((s) => `${s.x},${s.z}`)).size).toBe(
        layout.spots.length,
      );
    }
  });
  it("leaves the centre empty when nobody is selected", () => {
    const layout = createStageLayout();
    layout.arrange({ ids: ["a", "b"], platforms: 3 });
    layout.step(0);
    expect(layout.spots[0].id).toBeUndefined();
    expect(layout.spots.slice(1).map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("trades places smoothly and keeps the uninvolved character still", () => {
    const layout = createStageLayout();
    const ids = ["a", "b", "c"];
    layout.arrange({ ids, selected: "a", platforms: 3 });
    const before = settle(layout, 0);
    layout.arrange({ ids, selected: "c", platforms: 3 });
    let last = layout.spots.find((s) => s.id === "c")!.x;
    expect(last).toBeCloseTo(before.c.x, 6);
    let largest = 0;
    for (let t = 0; t <= MOVE_MS; t += 16) {
      layout.step(5000 + t);
      const x = layout.spots.find((s) => s.id === "c")!.x;
      largest = Math.max(largest, Math.abs(x - last));
      last = x;
    }
    expect(largest).toBeLessThan(0.15);
    const after = settle(layout, 6000);
    for (const [now, then, focus] of [
      [after.c, before.a, 1],
      [after.a, before.c, 0],
    ] as const) {
      expect(now.x).toBeCloseTo(then.x, 9);
      expect(now.z).toBeCloseTo(then.z, 9);
      expect(now.focus).toBe(focus);
    }
    expect(after.b).toEqual(before.b);
    expect(layout.moving).toBe(false);
  });
  it("finishes a move before the next one and skips choices in between", () => {
    const layout = createStageLayout();
    const ids = ["a", "b", "c"];
    layout.arrange({ ids, selected: "a", platforms: 3 });
    settle(layout, 0);
    const front = () => layout.spots.find((s) => s.focus === 1)?.id;
    layout.arrange({ ids, selected: "b", platforms: 3 });
    layout.step(5000 + MOVE_MS / 2);
    const mid = layout.spots.map((s) => ({ id: s.id, x: s.x }));
    layout.arrange({ ids, selected: "a", platforms: 3 });
    layout.arrange({ ids, selected: "c", platforms: 3 });
    for (const s of mid)
      expect(layout.spots.find((n) => n.id === s.id)!.x).toBeCloseTo(s.x, 6);
    expect(layout.moving).toBe(true);
    layout.step(5000 + MOVE_MS);
    expect(front()).toBe("b");
    layout.step(5000 + MOVE_MS * 2);
    expect(front()).toBe("c");
    expect(layout.moving).toBe(false);
  });
  it.each([1, 0.75, 0.5])(
    "never moves characters through each other (spread %f)",
    (spread) => {
      for (let n = 2; n <= 4; n++) {
        const ids = ["a", "b", "c", "d"].slice(0, n);
        for (const selected of ids.slice(1)) {
          const layout = createStageLayout();
          layout.arrange({ ids, selected: "a", platforms: 3, spread });
          const before = settle(layout, 0);
          layout.arrange({ ids, selected, platforms: 3, spread });
          for (let t = 0; t <= MOVE_MS; t += 10) {
            layout.step(5000 + t);
            const seen = layout.spots.filter((s) => s.body > 0 || !s.id);
            seen.forEach((s, i) => {
              const still = Object.values(before).some(
                (b) => Math.hypot(b.x - s.x, b.z - s.z) < 1e-6,
              );
              for (const other of seen.slice(i + 1))
                // A platform that travels keeps clear of all the others.
                if (!still)
                  expect(
                    Math.hypot(s.x - other.x, s.z - other.z),
                  ).toBeGreaterThanOrEqual(PLATFORM.radius * 2);
            });
          }
          expect(MOVE_MS).toBeLessThan(500);
          expect(layout.moving).toBe(false);
          expect(layout.spots.every((s) => s.body === 1)).toBe(true);
        }
      }
    },
  );
  it("fades a character that has no clear way round", () => {
    const layout = createStageLayout();
    const ids = ["a", "b", "c", "d"];
    layout.arrange({ ids, selected: "a" });
    const before = settle(layout, 0);
    layout.arrange({ ids, selected: "d" });
    const d = () => layout.spots.find((s) => s.id === "d")!;
    layout.step(5000 + MOVE_MS * 0.4);
    expect(d()).toMatchObject({ x: before.d.x, z: before.d.z });
    expect(d().body).toBeLessThan(0.4);
    layout.step(5000 + MOVE_MS * 0.6);
    expect(d().x).toBeCloseTo(before.a.x, 9);
    expect(d().z).toBeCloseTo(before.a.z, 9);
    expect(d().body).toBeLessThan(0.4);
  });
  it("arrives at once with reduced motion", () => {
    const layout = createStageLayout();
    layout.arrange({ ids: ["a", "b"], selected: "a" });
    layout.step(1000, true);
    layout.arrange({ ids: ["a", "b"], selected: "b" });
    expect(layout.step(1001, true)).toBe(false);
    expect(layout.spots.find((s) => s.id === "b")).toMatchObject({ focus: 1 });
  });
  it("hides the others while one character is edited", () => {
    const layout = createStageLayout();
    layout.arrange({ ids: ["a", "b"], selected: "a", solo: true });
    layout.step(5000);
    expect(layout.spots.map((s) => [s.id, s.shown])).toEqual([
      ["a", 1],
      ["b", 0],
    ]);
  });
  it("snaps on resize and glides between framings", () => {
    const layout = createStageLayout();
    const a = { scale: 1, x: 0, y: 0 },
      b = { scale: 2, x: 100, y: 50 };
    layout.aim({ w: 800, h: 600 }, a);
    expect(layout.view).toEqual(a);
    layout.aim({ w: 800, h: 600 }, b);
    expect(layout.view.scale).toBeCloseTo(1, 6);
    layout.step(280);
    expect(layout.view.scale).toBeGreaterThan(1.2);
    expect(layout.view.scale).toBeLessThan(1.8);
    layout.aim({ w: 900, h: 600 }, a);
    expect(layout.view).toEqual(a);
  });
  it("forgets a character's rotation when asked", () => {
    const layout = createStageLayout();
    layout.turn("a", 0.4);
    layout.turn("a", NaN);
    expect(layout.turnOf("a")).toBeCloseTo(0.4);
    layout.resetTurn("a");
    expect(layout.turnOf("a")).toBe(0);
  });
});

it("leaves a slow computer to the loading, and a quick one alone", () => {
  expect(stagePauseMs(16)).toBe(0);
  expect(stagePauseMs(60)).toBe(240);
  expect(stagePauseMs(5000)).toBe(400);
});
