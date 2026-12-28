import { expect, it, vi, afterEach } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import { createOrdnance } from "./ship-ordnance";
import { createMountEffects, type MountFrame } from "./ship-activation";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});
const missile = {
  id: "observer-only",
  payload: "he",
  vx: 320,
  vy: 0,
  x: 1e8,
  y: 21,
  launchedMicros: 1000000n,
  updatedMicros: 1000000n,
};
const impact = {
  id: missile.id,
  payload: "he",
  x: 1e8 + 48,
  y: 21,
  hit: true,
  radiusM: 6,
  impactMicros: 1000000n,
};

function probe() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const update = vi.spyOn(engine, "updateDynamicVertexBuffer");
  const effects = createMountEffects(scene);
  return (now: number, input: Partial<MountFrame>, reduced = false) => {
    update.mockClear();
    effects.update([], undefined, () => undefined, now, reduced, 1000 + now, {
      x: 1e8,
      y: 20,
      ...input,
    });
    expect(scene.meshes.length).toBeLessThanOrEqual(1);
    expect(scene.lights).toHaveLength(0);
    const mesh = scene.meshes[0];
    const call = update.mock.calls.at(-1);
    if (!call) {
      expect(mesh?.isEnabled() ?? false).toBe(false);
      return (_shape: Shape) => [];
    }
    expect(update).toHaveBeenCalledTimes(1);
    const data = call[1];
    const strips = Array.from(
      { length: mesh.subMeshes[0].indexCount / 6 },
      (_, i) => {
        const offset = i * 40;
        return {
          shape: data[offset + 9],
          startX: (data[offset] + data[offset + 10]) / 2,
          endX: (data[offset + 20] + data[offset + 30]) / 2,
          z: (data[offset + 22] + data[offset + 32]) / 2,
        };
      },
    );
    return (shape: Shape) =>
      strips.filter((s) => Math.floor(s.shape) === shape);
  };
}
it("coasts and interpolates actual scoped positions across origin changes and removes unobserved missiles", () => {
  const draw = probe();
  const at = (t: number, x = 1e8) =>
    draw(t, {
      x,
      missiles: [
        {
          ...missile,
          x: 1e8 + 0.32 * t,
          updatedMicros: 1000000n + BigInt(t * 1000),
        },
      ],
    });
  expect(at(0)(Shape.Missile)[0].endX).toBeCloseTo(0);
  at(50);
  const next = at(100, 1e8 + 7);
  expect(next(Shape.Missile)[0].endX).toBeCloseTo(9);
  expect(next(Shape.Missile)[0].z).toBeCloseTo(-1);
  expect(next(Shape.Wake).length).toBeGreaterThan(0);
  // At 20 Hz this frame also receives a new sample. It must not stall.
  expect(at(150)(Shape.Missile)[0].endX).toBeCloseTo(32);
  // Out of sight: it goes out where it was seen last, within a third of a second.
  const going = draw(200, { x: 1e8 });
  expect(going(Shape.Missile)[0].endX).toBeCloseTo(48);
  expect(draw(280, { x: 1e8 })(Shape.Missile)[0].endX).toBeLessThan(65);
  for (const t of [380, 480]) draw(t, { x: 1e8 });
  const retired = draw(560, { x: 1e8 + 100 });
  expect(retired(Shape.Missile)).toHaveLength(0);
  expect(retired(Shape.Smoke).length).toBeGreaterThan(10);
  expect(retired(Shape.Smoke)[0].startX).toBeLessThan(-90);
  expect(draw(2100, {})(Shape.Smoke)).toHaveLength(0);
});
it("grows out of nothing when it flies into sight, but not at its tube", () => {
  const level = (launchedMicros: bigint) => {
    const draw = createOrdnance(),
      seen: number[] = [],
      batch = {
        fog: { trail() {}, blast() {} },
        flash() {},
        ribbon() {},
        piece() {},
        strip: (shape: Shape, ...rest: number[]) =>
          void (shape === Shape.Missile && seen.push(rest.at(-1)!)),
      } as unknown as CombatBatch;
    for (const now of [0, 100, 200, 300, 400])
      draw(
        [{ ...missile, launchedMicros }],
        [],
        { x: 1e8, y: 20 },
        now,
        9000 + now,
        batch,
        1,
        true,
      );
    return seen.map((v) => +(v / 1.2).toFixed(2));
  };
  expect(level(8_900_000n)).toEqual([1, 1, 1, 1, 1]);
  expect(level(5_000_000n)).toEqual([0, 0.33, 0.67, 1, 1]);
});
it.each(["he", "cluster", "emp"])(
  "uses actual splash radius and a distinct %s detonation, then retires the event",
  (payload) => {
    const draw = probe();
    const row = { ...impact, payload };
    const input = { ordnanceImpacts: [row], missiles: [missile] };
    draw(0, { missiles: [missile] });
    draw(5, input);
    const frame = draw(300, input);
    expect(frame(Shape.Missile)).toHaveLength(0);
    const rings = frame(Shape.Shock);
    expect(rings.length).toBe(payload === "emp" ? 2 : 1);
    const width = rings[0].endX - rings[0].startX;
    expect(width * 0.94 * 0.5).toBeLessThanOrEqual(row.radiusM);
    expect(width).toBeGreaterThan(6);
    expect(frame(Shape.Beam).length > 0).toBe(payload === "emp");
    // Fire for all but the electric one, and a ball of it for each small charge.
    const fires = frame(Shape.Fire).length;
    expect(fires > 0).toBe(payload !== "emp");
    expect(fires > 5).toBe(payload === "cluster");
    expect(draw(5000, input)(Shape.Flash)).toHaveLength(0);
  },
);
it("suppresses harmless expiry and stale impact replay", () => {
  const draw = probe();
  expect(
    draw(0, { ordnanceImpacts: [{ ...impact, hit: false }] })(Shape.Flash),
  ).toHaveLength(0);
  expect(
    draw(2000, { ordnanceImpacts: [{ ...impact, id: "old" }] })(Shape.Flash),
  ).toHaveLength(0);
});
it("shows stationary cues without trails or expanding fronts under reduced motion", () => {
  const draw = probe();
  const frame = draw(0, { missiles: [missile] }, true);
  expect(frame(Shape.Missile)).toHaveLength(1);
  expect(frame(Shape.Trail)).toHaveLength(0);
  const end = draw(60, { ordnanceImpacts: [impact] }, true);
  expect(end(Shape.Flash)).toHaveLength(1);
  expect(end(Shape.Shock)).toHaveLength(0);
});
it("keeps a close-packed salvo's pressure front readable", () => {
  const draw = probe();
  const ordnanceImpacts = Array.from({ length: 8 }, (_, i) => ({
    ...impact,
    id: String(i),
    x: impact.x + i * 0.16,
  }));
  draw(0, { ordnanceImpacts });
  expect(draw(90, { ordnanceImpacts })(Shape.Shock)).toHaveLength(1);
});

it("eases a turn over the authoritative step while keeping a bounded coast", () => {
  const draw = probe();
  draw(0, { missiles: [{ ...missile, vx: 24 }] });
  const turned = {
    ...missile,
    x: missile.x + 0.6,
    y: missile.y + 0.6,
    vx: 0,
    vy: 24,
    updatedMicros: 1050000n,
  };
  draw(50, { missiles: [turned] });
  const midway = draw(75, { missiles: [turned] })(Shape.Missile)[0];
  expect(midway.endX).toBeCloseTo(0.3);
  expect(midway.z).toBeCloseTo(-1.3);
  expect(midway.endX - midway.startX).toBeCloseTo(1.25 / Math.sqrt(2));
  const settled = draw(600, { missiles: [turned] })(Shape.Missile)[0];
  expect(settled.endX).toBeCloseTo(0.6);
  expect(settled.z).toBeCloseTo(-1.6 - 24 * 0.035);
  expect(draw(930, { missiles: [turned] })(Shape.Missile)[0]).toEqual(settled);
});
it("keeps each missile body in the server salvo without multiplying draw calls", () => {
  const draw = probe();
  const missiles = Array.from({ length: 12 }, (_, i) => ({
    ...missile,
    id: String(i),
    y: missile.y + i * 0.16,
  }));
  const bodies = draw(0, { missiles })(Shape.Missile);
  expect(bodies).toHaveLength(12);
  for (let i = 0; i < 12; i++) expect(bodies[i].z).toBeCloseTo(-1 - 0.16 * i);
});

it("draws as many rounds of a pod side by side as one can tell apart", () => {
  // Twelve rounds 16 cm apart, as the server fires them.
  const salvo = Array.from({ length: 12 }, (_, i) => ({
    ...missile,
    ...{ id: `round-${i}`, y: 20 + i * 0.16 },
  }));
  const seen = (pixelsPerM: number, missiles = salvo) =>
    probe()(0, { missiles, pixelsPerM })(Shape.Missile).map(({ z }) => -z);
  expect(seen(22)).toHaveLength(12);
  const high = seen(6).sort((a, b) => a - b);
  expect(high.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < high.length; i++)
    expect((high[i]! - high[i - 1]!) * 6).toBeGreaterThan(4);
  // The last one that still flies is always there.
  for (const one of salvo) expect(seen(6, [one])).toHaveLength(1);
  // Two of them, side by side, are never both left out.
  expect(seen(6, salvo.slice(5, 7))).toHaveLength(1);
});

it("a missile that was shot down breaks up without the wave of its warhead", () => {
  const draw = probe(),
    input = {
      ordnanceImpacts: [{ ...impact, payload: "intercept", radiusM: 1.5 }],
    };
  draw(0, { missiles: [missile] });
  draw(5, input);
  const frame = draw(200, input);
  expect(frame(Shape.Shock)).toHaveLength(0);
  expect(frame(Shape.Fire).length).toBeGreaterThan(0);
  // Its pieces fly on the way that it flew.
  const chips = frame(Shape.Chip),
    middle = chips.reduce((n, c) => n + c.startX, 0) / chips.length;
  expect(chips.length).toBeGreaterThan(3);
  expect(middle).toBeGreaterThan(48.3);
});
