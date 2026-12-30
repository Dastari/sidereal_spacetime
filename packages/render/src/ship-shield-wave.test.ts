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
import {
  createShieldHazardWaves,
  hazardShieldColors,
  type ShieldHazardLoad,
} from "./ship-shield-hazard";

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

it("shows waves on a charged shield for radiation, plasma and thermal loads, and none without charge or outside", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("target", scene),
      batch = createCombatBatch(scene),
      fullSectors = Array.from({ length: 8 }, (_, sector) => ({
        sector,
        charge: 0.9,
      })),
      emptySectors = Array.from({ length: 8 }, (_, sector) => ({
        sector,
        charge: 0,
      })),
      ribbons: { z: number; x: number; energy: number; colour: number }[] = [],
      domes: { colour: number; age: number }[] = [],
      flashes: { x: number; z: number; colour: number; power: number }[] = [],
      sparks: number[] = [];

    vi.spyOn(batch, "ribbon").mockImplementation((shape, _, a, b, colour) => {
      expect(shape).toBe(Shape.Shield);
      ribbons.push(
        { x: a.x, z: a.z, energy: a.energy, colour },
        { x: b.x, z: b.z, energy: b.energy, colour },
      );
    });
    vi.spyOn(batch, "shieldSurface").mockImplementation(
      (
        _,
        __,
        ___,
        ____,
        _____,
        ______,
        _______,
        ________,
        _________,
        colour,
        age,
      ) => {
        domes.push({ colour, age });
      },
    );
    vi.spyOn(batch, "flash").mockImplementation(
      (x, _, z, __, colour, power) => {
        flashes.push({ x, z, colour, power });
      },
    );
    vi.spyOn(batch, "strip").mockImplementation((shape) => {
      if (shape === Shape.Tracer) sparks.push(1);
    });

    const run = (
      loads: readonly ShieldHazardLoad[],
      opts?: {
        steps?: number;
        dt?: number;
        startMs?: number;
        reduced?: boolean;
        calm?: boolean;
        pieces?: number;
        cabinShip?: string;
      },
    ) => {
      ribbons.length = 0;
      domes.length = 0;
      flashes.length = 0;
      sparks.length = 0;
      const waves = createShieldHazardWaves(),
        steps = opts?.steps ?? 80,
        dt = opts?.dt ?? 50,
        start = opts?.startMs ?? 1000;
      for (let i = 0; i < steps; i++)
        waves.update(
          loads,
          () => ({ root, doc: wren, catalog }),
          0,
          0,
          start + i * dt,
          batch,
          1,
          opts?.reduced ?? false,
          opts?.calm ?? false,
          opts?.pieces ?? 1,
          opts?.cabinShip,
        );
    };

    const baseLoad = (
      kind: ShieldHazardLoad["kind"],
      overrides?: Partial<ShieldHazardLoad>,
    ): ShieldHazardLoad => ({
      shipId: "ship",
      kind,
      dose: 0.7,
      share: 0.75,
      startsAtMs: 1000,
      sourceX: kind === "radiation" ? 0 : undefined,
      sourceY: kind === "radiation" ? 5000 : undefined,
      sectors: fullSectors,
      ...overrides,
    });

    // 1. Charged shield under each harm kind produces rim and dome waves.
    for (const kind of ["radiation", "plasma", "thermal"] as const) {
      run([baseLoad(kind)]);
      expect(ribbons.length, `${kind} rim ribbons`).toBeGreaterThan(0);
      expect(domes.length, `${kind} dome spans`).toBeGreaterThan(0);
      expect(flashes.length, `${kind} contact glints`).toBeGreaterThan(0);
      if (kind === "radiation") {
        // Star is due North (+Y => Babylon -Z): every radiation contact stays on the star-facing side.
        expect(flashes.every((f) => f.z < 0)).toBe(true);
      } else {
        // Storms strike from all sides (both North -Z and South +Z).
        expect(flashes.some((f) => f.z < -1)).toBe(true);
        expect(flashes.some((f) => f.z > 1)).toBe(true);
      }
    }

    // 2. Plasma never puts cyan beside magenta on a full shield.
    const plasmaFull = hazardShieldColors("plasma", 1);
    const waveG = (plasmaFull.wave >> 8) & 255;
    expect(waveG).toBeLessThan(110);
    expect(plasmaFull.wave).not.toBe(hazardShieldColors("radiation", 1).wave);

    // 3. Deeper inside is stronger and more frequent than near the edge.
    run([baseLoad("radiation", { dose: 0.02, share: 0.15 })]);
    const edgeFlashes = flashes.length,
      edgePeak = Math.max(0, ...ribbons.map((r) => r.energy));
    run([baseLoad("radiation", { dose: 0.9, share: 0.95 })]);
    const deepFlashes = flashes.length,
      deepPeak = Math.max(0, ...ribbons.map((r) => r.energy));
    expect(deepFlashes).toBeGreaterThan(edgeFlashes);
    expect(deepPeak).toBeGreaterThan(edgePeak);

    // 4. Low quality has fewer waves, not none; cabin hides roof dome; calm hides dome.
    run([baseLoad("plasma")], { pieces: 0.4 });
    expect(ribbons.length).toBeGreaterThan(0);
    run([baseLoad("radiation")], { cabinShip: "ship" });
    expect(domes).toHaveLength(0);
    expect(ribbons.length).toBeGreaterThan(0);
    run([baseLoad("plasma")], { calm: true });
    expect(domes).toHaveLength(0);
    expect(ribbons.length).toBeGreaterThan(0);

    // 5. Before startsAtMs, outside, or without shield charge: ZERO shield waves.
    run([baseLoad("radiation", { startsAtMs: 99_999 })]);
    expect(ribbons).toHaveLength(0);
    expect(domes).toHaveLength(0);
    run([]);
    expect(ribbons).toHaveLength(0);
    run([baseLoad("plasma", { dose: 0, share: 0 })]);
    expect(ribbons).toHaveLength(0);
    run([baseLoad("radiation", { sectors: emptySectors, bare: false })]);
    expect(ribbons).toHaveLength(0);
    expect(domes).toHaveLength(0);
    expect(sparks).toHaveLength(0);

    // 6. When shield is gone and bare hull takes radiation, no shield waves, only sparse hull sparks.
    run([baseLoad("radiation", { sectors: emptySectors, bare: true })]);
    expect(ribbons).toHaveLength(0);
    expect(domes).toHaveLength(0);
    expect(sparks.length).toBeGreaterThan(0);
  } finally {
    engine.dispose();
  }
});
