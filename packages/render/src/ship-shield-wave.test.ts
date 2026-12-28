import { expect, it, vi } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { hullSurfaceAt, prefabEvaModel } from "@sidereal/sim/eva";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  createCombatBatch,
  Shape,
  type RibbonPoint,
} from "./ship-activation-batch";
import {
  createShieldWaves,
  shieldLoops,
  shieldTint,
  type ShieldImpactEvent,
} from "./ship-shield-wave";

const catalog = defaultPrefabComponentCatalog();
const wren = prefabById("fed.s.wren")!;
it("fits the full fleet without travelling through a wing root or internal seam", () => {
  for (const doc of PREFAB_SHIPS) {
    const model = prefabEvaModel(doc, catalog);
    const loops = shieldLoops(model, 0.45);
    expect(loops.length, doc.id).toBeGreaterThan(0);
    for (const loop of loops) {
      expect(Number.isFinite(loop.length)).toBe(true);
      expect(
        loop.points.some((p) => hullSurfaceAt(model, [p.x, p.y]) !== undefined),
        doc.id,
      ).toBe(false);
    }
  }
  const [loop] = shieldLoops(prefabEvaModel(wren, catalog), 0.45);
  expect(Math.max(...loop.points.map((p) => p.x))).toBeCloseTo(5.95);
  expect(Math.max(...loop.points.map((p) => p.y))).toBeCloseTo(6.45);
});
it("uses blue at full local charge and red after collapse", () => {
  expect(shieldTint(0) >> 16).toBeGreaterThan(shieldTint(0) & 255);
  expect(shieldTint(1) & 255).toBeGreaterThan(shieldTint(1) >> 16);
  expect(shieldTint(-1)).toBe(shieldTint(0));
  expect(shieldTint(2)).toBe(shieldTint(1));
});
it("travels in both directions from the contact, follows the rotating root and vanishes without replay", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("target", scene);
    const batch = createCombatBatch(scene);
    const wave = createShieldWaves();
    const contact = {
      key: "ship:0",
      shipId: "ship",
      sequence: 1n,
      activatedMicros: 1000000n,
      localX: 0,
      localY: 6.45,
      strength: 0.86,
      absorbed: 25,
      kind: "kinetic",
      sector: 0,
      offsetM: 0.45,
    };
    const points: RibbonPoint[] = [];
    vi.spyOn(batch, "ribbon").mockImplementation((shape, _, a, b, col) => {
      expect(shape).toBe(Shape.Shield);
      expect(col).toBe(shieldTint(contact.strength));
      points.push({ ...a }, { ...b });
    });
    const draw = (t: number, rows: ShieldImpactEvent[]) => {
      points.length = 0;
      wave(
        rows,
        () => ({ root, doc: wren, catalog }),
        t,
        1000 + t,
        batch,
        1,
        false,
      );
    };
    draw(0, []);
    expect(points).toHaveLength(0);
    draw(5, [contact]);
    const front = points.reduce((a, b) => (a.energy > b.energy ? a : b));
    expect(front.z).toBeCloseTo(-6.45);
    expect(Math.abs(front.x)).toBeLessThan(0.25);
    root.rotation.y = Math.PI / 2;
    root.position.x = 10;
    draw(190, [contact]);
    expect(points.some((p) => p.energy > 0.6 && p.z > 2)).toBe(true);
    expect(points.some((p) => p.energy > 0.6 && p.z < -2)).toBe(true);
    expect(points.every((p) => p.x > 3 && p.x < 17)).toBe(true);
    draw(960, [contact]);
    expect(points.length).toBeGreaterThan(0);
    draw(1460, [contact]);
    expect(points).toHaveLength(0);
    draw(1475, [{ ...contact, sequence: 2n, activatedMicros: 2475000n }]);
    expect(points.length).toBeGreaterThan(0);
  } finally {
    engine.dispose();
  }
});

it("breaks into pieces where its last charge is gone, and only there", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("target", scene),
      batch = createCombatBatch(scene),
      piece = vi.spyOn(batch, "piece"),
      hit = {
        ...{ key: "ship:0", shipId: "ship", activatedMicros: 1000000n },
        ...{ localX: 0, localY: 6.45, absorbed: 25, kind: "kinetic" },
        ...{ sector: 0, offsetM: 0.45 },
      },
      pieces = (strength: number) => {
        piece.mockClear();
        const wave = createShieldWaves();
        for (const t of [0, 300])
          wave(
            [{ ...hit, sequence: 1n, strength }],
            () => ({ root, doc: wren, catalog }),
            ...([t, 1000 + t, batch, 1, false] as const),
          );
        return piece.mock.calls;
      };
    expect(pieces(0.3)).toHaveLength(0);
    const broken = pieces(0);
    expect(broken.length).toBeGreaterThan(20);
    // They leave from the side that was hit, not from all around the ship.
    expect(broken.every((call) => call[3] < 3)).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("does not light up the room of those inside like the hull seen from outside", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("own", scene),
      batch = createCombatBatch(scene),
      flash = vi.spyOn(batch, "flash"),
      hit = {
        ...{ key: "ship:0", shipId: "ship", activatedMicros: 1000000n },
        ...{ localX: 0, localY: 6.45, absorbed: 25, kind: "kinetic" },
        ...{ sector: 0, offsetM: 0.45, sequence: 1n, strength: 0 },
      },
      light = (cabin?: string) => {
        flash.mockClear();
        createShieldWaves()(
          [hit],
          () => ({ root, doc: wren, catalog }),
          ...([5, 1005, batch, 1, false, cabin] as const),
        );
        const [[, , , size, , power]] = flash.mock.calls as number[][];
        return size! ** 2 * power!;
      };
    expect(light("ship")).toBeLessThan(0.2 * light());
    expect(light("ship")).toBeGreaterThan(0);
    expect(light("other")).toBe(light());
  } finally {
    engine.dispose();
  }
});

it("bridges the Bastion's wing notches with one convex rim for the roof and the deck", () => {
  const model = prefabEvaModel(prefabById("fed.l.bastion")!, catalog);
  const loops = shieldLoops(model, 0.45);
  expect(loops).toHaveLength(1);
  const { rim } = loops[0];
  for (let i = 0; i < rim.length; i++) {
    const [x, y] = rim[i],
      [u, v] = rim[(i + 1) % rim.length];
    for (const [a, b] of rim)
      expect((u - x) * (b - y) - (v - y) * (a - x)).toBeGreaterThanOrEqual(
        -1e-8,
      );
  }
});

it("runs its light round a large ship in few steps, and equally bright in every picture", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("target", scene),
    doc = prefabById("rj.l.maw-plan")!,
    batch = createCombatBatch(scene),
    wave = createShieldWaves(),
    contact = {
      ...{ key: "ship:0", shipId: "ship", sequence: 1n, offsetM: 0.8 },
      ...{ activatedMicros: 1000000n, localX: 3.7, localY: 40, sector: 0 },
      ...{ strength: 0.86, absorbed: 25, kind: "kinetic" },
    };
  let lights: number[] = [];
  vi.spyOn(batch, "ribbon").mockImplementation(
    (_, __, a, b) => void lights.push(a.energy, b.energy),
  );
  let last = Infinity;
  for (let t = 0; t <= 1230; t += 16) {
    lights = [];
    wave(
      ...([t ? [contact] : [], () => ({ root, doc, catalog })] as const),
      ...([t, 1000 + t, batch, 1, false] as const),
    );
    if (t < 200) continue;
    expect(lights.length).toBeLessThan(2 * 110);
    const brightest = Math.max(...lights);
    // It only fades: a front between two steps does not flicker.
    expect(brightest).toBeLessThan(last + 0.005);
    expect(brightest).toBeGreaterThan(last === Infinity ? 0.3 : last - 0.04);
    last = brightest;
  }
  scene.getEngine().dispose();
});
