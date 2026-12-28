import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import { createMountEffects } from "./ship-activation";
import {
  createFlashLimit,
  createShipImpacts,
  STRONG_FLASHES,
  type Hit,
} from "./ship-impacts";
import { createStruckQuery } from "./struck-surface";
import { hullSurfaceAt, prefabEvaModel } from "@sidereal/sim/eva";

type Drawn = { shape: Shape; x: number; z: number; colour: number };
function paper() {
  const drawn: Drawn[] = [];
  const note = (shape: Shape, x: number, z: number, colour: number) =>
    void drawn.push({ shape, x, z, colour });
  const batch = {
    strip: (s: Shape, x: number, _y: number, z: number, ...r: number[]) =>
      note(s, x, z, r[4]!),
    piece: (s: Shape, x: number, _y: number, z: number, ...r: number[]) =>
      note(s, x, z, r[2]!),
    flash: (x: number, _y: number, z: number, _r: number, colour: number) =>
      note(Shape.Flash, x, z, colour),
  } as unknown as CombatBatch;
  return {
    batch,
    take: (shape: Shape) => drawn.filter((d) => d.shape === shape),
    clear: () => void (drawn.length = 0),
  };
}
const frame = { x: 0, y: 0 };
const hit = (more: Partial<Hit> = {}): Hit => ({
  ...{ kind: "shell", x: 0, y: 3, z: 0, dx: 1, dz: 0, size: 1 },
  ...more,
});

it("throws the paint of the ship off its hull and keeps the burn on it as it turns", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    doc = prefabById("fed.m.wayfarer-plan")!,
    hull = { root, doc, catalog: defaultPrefabComponentCatalog() };
  root.position.x = 20;
  const struck = createStruckQuery({
    hulls: () => [hull],
    rocks: () => [{ x: 60, y: 0, radius: 8, kind: "asteroid" }],
    at: () => frame,
  });
  expect(struck(-30, 0)).toBeUndefined();
  expect(struck(52, 0)?.kind).toBe("rock");
  const side = struck(20, 0)!;
  expect(side).toMatchObject({ kind: "hull", root });

  const impacts = createShipImpacts(),
    { batch, take, clear } = paper();
  impacts.add(hit({ x: 12, struck: side }), 0, frame);
  impacts.draw(batch, frame, 1500, 1, () => 1, false);
  expect(take(Shape.Chip).length).toBeGreaterThan(5);
  const [burn] = take(Shape.Burn);
  expect(burn!.x).toBeGreaterThan(12);
  clear();
  root.rotation.y = Math.PI;
  impacts.draw(batch, frame, 1600, 1, () => 1, false);
  expect(take(Shape.Burn)[0]!.x).toBeCloseTo(40 - burn!.x);
  // Hours later nothing is left to draw or to keep.
  impacts.draw(batch, frame, 1e7, 1, () => 1, false);
  expect(impacts.size).toBe(0);
});

it("sends the lightning of an EMP over the hull, or along a shield in its colour", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    doc = prefabById("fed.m.wayfarer-plan")!,
    catalog = defaultPrefabComponentCatalog(),
    struck = createStruckQuery({
      hulls: () => [{ root, doc, catalog }],
      rocks: () => [],
      at: () => frame,
    })(-6, 0)!,
    model = prefabEvaModel(doc, catalog),
    bolts = (more: Partial<Hit>) => {
      const impacts = createShipImpacts(),
        { batch, take } = paper();
      impacts.add(hit({ kind: "emp", x: -6.5, size: 6, ...more }), 0, frame);
      for (let now = 50; now < 1900; now += 50)
        impacts.draw(batch, frame, now, 1, () => 1, false);
      return take(Shape.Wake);
    };
  const seen = bolts({ struck });
  expect(seen.length).toBeGreaterThan(200);
  // Nearly all joints lie on the hull; the shaking may carry one a hand over the edge.
  const on = seen.filter(({ x, z }) => hullSurfaceAt(model, [x, -z]));
  expect(on.length / seen.length).toBeGreaterThan(0.9);
  expect(Math.max(...seen.map(({ x }) => x))).toBeGreaterThan(-3);
  const colours = new Set(bolts({ shield: 0xff4070 }).map((b) => b.colour));
  expect(colours.has(0xff4070)).toBe(true);
  expect(colours.has(0x2f8bff)).toBe(false);
});

it("leaves no pieces of a hull behind a shield", () => {
  const impacts = createShipImpacts(),
    { batch, take } = paper();
  impacts.add(hit({ shield: 0x1cb3ff }), 0, frame);
  impacts.draw(batch, frame, 100, 1, () => 1, false);
  expect(take(Shape.Tracer).length).toBeGreaterThan(5);
  for (const shape of [Shape.Chip, Shape.Burn, Shape.Fire])
    expect(take(shape)).toHaveLength(0);
});

it("allows three strong flashes a second and stays bounded in a long fight", () => {
  const limit = createFlashLimit();
  const full = Array.from({ length: 40 }, (_, i) => limit(i * 100, 4)).filter(
    (gain) => gain === 1,
  );
  // Four seconds.
  expect(full.length).toBeLessThanOrEqual(4 * STRONG_FLASHES);
  expect(full.length).toBeGreaterThan(8);
  expect(limit(4000, 0.5)).toBe(1);

  const impacts = createShipImpacts();
  for (let i = 0; i < 5000; i++) impacts.add(hit({ x: i * 5 }), i, frame);
  expect(impacts.size).toBeLessThan(200);
});

it("lets a shield answer when the shot arrives, not when it leaves", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("a", scene),
    other = new TransformNode("b", scene),
    catalog = defaultPrefabComponentCatalog(),
    ships = {
      a: { root, doc: prefabById("fed.s.wren")!, catalog },
      b: { root: other, doc: prefabById("fed.m.wayfarer-plan")!, catalog },
    } as const;
  other.position.z = -80;
  const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
  const effects = createMountEffects(scene),
    shot = {
      ...{ key: "a/turret", shipId: "a", mountId: "turret", hit: true },
      ...{ sequence: 1n, activatedMicros: 5_000_000n, localHeading: 0 },
      ...{ distanceM: 54, componentId: "autocannon.lg" },
    },
    shapes = (now: number, fire: boolean) => {
      effects.update(
        fire ? [shot] : [],
        "a",
        (id) => ships[id as "a"],
        now,
        false,
        5000,
        {
          ...{ x: 0, y: 0 },
          shieldImpacts: fire
            ? [
                {
                  ...{ key: "b|0", shipId: "b", sector: 0, sequence: 1n },
                  ...{ activatedMicros: 5_000_000n, kind: "kinetic" },
                  ...{ localX: 0, localY: -80 + 54, strength: 1, absorbed: 90 },
                  offsetM: 0.8,
                },
              ]
            : [],
        },
      );
      const [, data, , bytes] = uploads.mock.calls.at(-1) ?? [];
      return Array.from(
        { length: (bytes ?? 0) / 160 },
        (_, i) => (data as Float32Array)[i * 40 + 9],
      );
    };
  shapes(-1, false);
  expect(shapes(0, true)).not.toContain(Shape.Shield);
  expect(shapes(200, true)).not.toContain(Shape.Shield);
  expect(shapes(700, true)).toContain(Shape.Shield);
});

it("puts no burn in the space beside a narrow bow", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    doc = prefabById("rj.l.maw-plan")!,
    catalog = defaultPrefabComponentCatalog(),
    model = prefabEvaModel(doc, catalog),
    struck = createStruckQuery({
      hulls: () => [{ root, doc, catalog }],
      rocks: () => [],
      at: () => frame,
    });
  let burns = 0;
  // Shots from ahead end up to two metres before the edge, along the whole bow.
  for (let x = -10; x <= 8; x += 0.5)
    for (let z = -23; z <= -6; z += 0.5) {
      const impacts = createShipImpacts(),
        { batch, take } = paper();
      impacts.add(hit({ x, z, dx: 0, dz: 1, struck: struck(x, z) }), 0, frame);
      impacts.draw(batch, frame, 16, 1, () => 1, false);
      for (const burn of take(Shape.Burn)) {
        burns++;
        expect(hullSurfaceAt(model, [burn.x, -burn.z])).toBeDefined();
      }
    }
  expect(burns).toBeGreaterThan(400);
  scene.dispose();
});
