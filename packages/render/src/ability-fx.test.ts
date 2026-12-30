import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { createAbilityFx, createPartMark } from "./ability-fx";

test("Cover Me draws a line from the guardian to everybody it covers and the viewer sees", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    bodies = new Map(
      [
        ["guard", 0],
        ["friend", 4],
      ].map(([id, x]) => {
        const root = new TransformNode(id as string, scene);
        root.position.x = x as number;
        return [id as string, { root }];
      }),
    );
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  const fx = createAbilityFx(scene, ship, {
    bodyOf: (id) => bodies.get(id),
    reducedMotion: () => true,
  });
  fx.sync([
    {
      key: "k",
      characterId: "guard",
      ability: "cover-me",
      target: "friend,unseen",
    },
  ]);
  scene.render();
  const lines = scene.meshes.filter((m) => m.name === "ability-line");
  expect(lines.map((m) => m.isEnabled())).toEqual([true, false]);
  const { min, max } = lines[0]!.getHierarchyBoundingVectors();
  expect([min.x, max.x].map((v) => Math.round(v))).toEqual([0, 4]);
  fx.sync([]);
  expect(scene.meshes).toHaveLength(0);
  fx.dispose();
  engine.dispose();
});

test("the light of Last Stand goes out after its second, before the ring does", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    body = { root: new TransformNode("body", scene) };
  let ms = 0;
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  const fx = createAbilityFx(scene, ship, {
    bodyOf: () => body,
    reducedMotion: () => false,
    now: () => ms,
  });
  fx.sync([{ key: "k", characterId: "a", ability: "last-stand" }]);
  const shown = (name: string) => {
    scene.render();
    return scene.meshes.find((m) => m.name === name)!.isEnabled();
  };
  expect(shown("ability-light")).toBe(true);
  ms = ABILITY_RULES.lastStandSafeMs + 1;
  expect(shown("ability-light")).toBe(false);
  expect(shown("ability-ring")).toBe(true);
  fx.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});

test("joining Last Stand near or after the safe deadline never renews protection", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    body = { root: new TransformNode("body", scene) },
    cue = {
      key: "k",
      characterId: "a",
      ability: "last-stand",
      startedMicros: 1_780_272_000_000_000n,
      startedAt: 2500,
    },
    end = cue.startedAt + ABILITY_RULES.lastStandSafeMs;
  let ms = end - 50;
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  const fx = createAbilityFx(scene, ship, {
    bodyOf: () => body,
    reducedMotion: () => false,
    now: () => ms,
  });
  fx.sync([cue]);
  const light = () => scene.getMeshByName("ability-light")!;
  expect(light().isEnabled()).toBe(true);
  expect(light().visibility).toBeCloseTo(
    0.2 + (0.45 * 50) / ABILITY_RULES.lastStandSafeMs,
  );
  ms = end;
  scene.render();
  expect(light().isEnabled()).toBe(false);
  fx.sync([]);
  ms += 100;
  fx.sync([cue]);
  expect(light().isEnabled()).toBe(false);
  expect(scene.getMeshByName("ability-ring")!.isEnabled()).toBe(true);
  // A later use can replace the same key without an empty snapshot in between.
  ms += ABILITY_RULES.lastStandWaitMs;
  fx.sync([
    {
      ...cue,
      startedMicros: cue.startedMicros + BigInt(ms - cue.startedAt) * 1000n,
      startedAt: ms,
    },
  ]);
  expect(light().isEnabled()).toBe(true);
  expect(scene.meshes).toHaveLength(2);
  fx.dispose();
  engine.dispose();
});

test("a thrown medkit flies in an arc to where the person is now, and is gone when it lands", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    root = (id: string, x: number) => {
      const node = new TransformNode(id, scene);
      node.position.x = x;
      return { root: node };
    },
    bodies = new Map([
      ["medic", root("medic", 0)],
      ["hurt", root("hurt", 10)],
    ]);
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  let clock = 0;
  const fx = createAbilityFx(scene, ship, {
    bodyOf: (id) => bodies.get(id),
    reducedMotion: () => true,
    now: () => clock,
    loadKit: async () => new TransformNode("kit", scene),
  });
  const cue = {
    ...{ key: "k", characterId: "medic", ability: "throw-medkit" },
    ...{ target: "hurt", startedMicros: 5n, untilMicros: 800_005n },
  };
  fx.sync([cue]);
  await Promise.resolve();
  const kit = () =>
    scene.transformNodes.find((n) => n.name !== "kit" && /kit/.test(n.name));
  clock = 400;
  scene.render();
  expect(kit()!.position.x).toBeCloseTo(5);
  expect(kit()!.position.y).toBeGreaterThan(1.6);
  bodies.get("hurt")!.root.position.x = 12;
  clock = 790;
  scene.render();
  expect(kit()!.position.x).toBeGreaterThan(11.5);
  clock = 801;
  scene.render();
  expect(kit()!.isEnabled()).toBe(false);
  fx.sync([]);
  expect(kit()).toBeUndefined();
  expect(scene.meshes).toHaveLength(0);
  fx.dispose();
  engine.dispose();
});

test("a throw follows the server clock across observer and target visibility changes", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    medic = { root: new TransformNode("medic", scene) },
    hurt = { root: new TransformNode("hurt", scene) },
    cue = {
      key: "k",
      characterId: "medic",
      ability: "throw-medkit",
      target: "hurt",
      startedMicros: 1_780_272_000_000_000n,
      untilMicros: 1_780_272_000_350_000n,
      startedAt: 2500,
    };
  hurt.root.position.x = 0.6;
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  let ms = cue.startedAt + 200;
  const fx = createAbilityFx(scene, ship, {
    bodyOf: (id) => (id === "medic" ? medic : hurt),
    reducedMotion: () => true,
    now: () => ms,
    loadKit: async () => new TransformNode("kit", scene),
  });
  const kit = () =>
    scene.transformNodes.find((n) => n.name !== "kit" && /kit/.test(n.name));
  fx.sync([cue]);
  await Promise.resolve();
  scene.render();
  expect(kit()!.position.x).toBeCloseTo((0.6 * 200) / 350);
  hurt.root.setEnabled(false);
  scene.render();
  expect(kit()!.isEnabled()).toBe(false);
  hurt.root.setEnabled(true);
  fx.sync([{ ...cue, target: "" }]);
  expect(kit()).toBeUndefined();
  expect(scene.getMeshByName("ability-streak")).toBeNull();
  ms += 100;
  fx.sync([cue]);
  expect(kit()!.position.x).toBeCloseTo((0.6 * 300) / 350);
  ms += 50;
  scene.render();
  expect(kit()!.isEnabled()).toBe(false);
  expect(scene.getMeshByName("ability-streak")!.isEnabled()).toBe(false);
  fx.sync([]);
  fx.sync([cue]);
  expect(kit()).toBeUndefined();
  expect(scene.getMeshByName("ability-streak")!.isEnabled()).toBe(false);
  fx.dispose();
  engine.dispose();
});

test("Called Shot flashes on the marked part while that ship is drawn", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("prey", scene),
    doc = prefabById("fed.s.wren")!,
    catalog = defaultPrefabComponentCatalog(),
    part = prefabShipObjects(doc, catalog).find((o) => o.attach === "top")!;
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  let drawn = true;
  const mark = createPartMark(
    scene,
    (id) => (drawn && id === "prey" ? { root, doc, catalog } : undefined),
    () => true,
  );
  const cue = (target: string) => [
    { key: "k", characterId: "me", ability: "called-shot", target },
  ];
  const shown = () => scene.meshes.filter((m) => m.name === "part-mark");
  const paints = () =>
    scene.materials.filter((m) => m.name.startsWith("part-mark"));
  expect(paints()).toHaveLength(0);
  mark.sync(cue("prey|" + part.id));
  scene.render();
  expect(paints()).toHaveLength(2);
  expect(shown()).toHaveLength(1);
  expect(shown()[0]!.parent!.parent).toBe(root);
  const ring = scene.getMeshByName("part-mark-ring")!,
    near = ring.scaling.x;
  scene.activeCamera!.position.y += 400;
  scene.render();
  expect(ring.scaling.x).toBeGreaterThan(near * 2);
  drawn = false;
  scene.render();
  expect(shown()).toHaveLength(0);
  drawn = true;
  scene.render();
  mark.sync(cue(""));
  expect(shown()).toHaveLength(0);
  expect(paints()).toHaveLength(2);
  mark.dispose();
  expect(paints()).toHaveLength(0);
  engine.dispose();
});
