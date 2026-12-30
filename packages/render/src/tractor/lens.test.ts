import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { machineryMotion, playback } from "../orbital-motion";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabOrigin,
  placeMount,
  volumeGeometry,
} from "@sidereal/content/ship-prefab";
import { expect, it } from "vitest";
import { createMountEffects } from "../ship-activation";
import { createTractor } from "./index";

it("keeps a direct beam on the occupied lens through a turn, camera shift, and loss of that fit", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const root = new TransformNode("ship", scene);
    const base = prefabById("fed.l.bastion-plan")!;
    const mount = base.mounts.find((m) => m.id === "tractor")!;
    const extra = { ...mount, id: "second", at: [21, 5] as [number, number] };
    const doc = { ...base, mounts: [...base.mounts, extra] };
    const catalog = defaultPrefabComponentCatalog();
    const [ox, oy] = prefabOrigin(doc);
    const { anchor, anchorZ } = placeMount(
      extra,
      catalog.get(extra.component),
      doc.volumes.map(volumeGeometry),
      doc,
    );
    const fx = createMountEffects(scene);
    const tractor = createTractor(scene, () => {});
    const load = {
      id: "item",
      shipId: "s",
      mountId: extra.id,
      startedMs: 0,
      phase: "approach" as const,
      points: [],
      direct: { x: 1200, y: -560, seconds: 2 },
    };
    for (const i of [0, 1, 2, 3]) {
      root.rotation.y = i * 0.68;
      root.position.set(7 + i, 0.8, -6 * i);
      const camera = { x: 1150 + 5 * i, y: -580 - 3 * i };
      tractor.begin(
        {
          loads: [load],
          heads: [{ shipId: "s", mountId: mount.id, lamp: "ready" }],
        },
        () => root,
        camera,
        1000 * i,
        0.016, // Frame time can be capped even when the server clock advances.
      );
      fx.update(
        [],
        "s",
        () => ({ root, doc: i === 3 ? base : doc, catalog }),
        1000 * i,
        i === 2,
        1000 * i,
        { ...camera, tools: tractor.tools },
      );
      tractor.afterAim(camera);
      const tool = tractor.tools.find((t) => t.mountId === extra.id)!;
      const pile = tractor.lifted("item");
      if (i === 3) {
        expect(tool.muzzle).toBeUndefined();
        expect(pile).toBeUndefined();
        continue;
      }
      const foot = Vector3.TransformCoordinates(
        new Vector3(oy - anchor[1], anchorZ / 16, ox - anchor[0]),
        root.computeWorldMatrix(true),
      );
      expect(Vector3.Distance(tool.foot!, foot)).toBeLessThan(1e-5);
      const offset = tool.muzzle!.subtract(foot);
      expect(offset.y).toBeCloseTo(1.68);
      expect(Math.hypot(offset.x, offset.z)).toBeCloseTo(0.318);
      if (i === 2) {
        expect(pile!.x - camera.x).toBeCloseTo(tool.muzzle!.x);
        expect(camera.y - pile!.y).toBeCloseTo(tool.muzzle!.z);
        expect(pile!.h).toBeCloseTo(tool.muzzle!.y);
      }
    }
    tractor.dispose();
  } finally {
    engine.dispose();
  }
});

it("shows an open drone lift on reduced motion and closes it when the last drone docks", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const leaf = CreateBox("door", {}, scene);
    leaf.alwaysSelectAsActiveMesh = true;
    leaf.metadata = {
      orbitalJoint: "hatchL0",
      orbitalPiece: "module.drone-bay.lg",
      authoredStudy: {
        placementRanges: [
          { object: "mount:bay", piece: "module.drone-bay.lg" },
        ],
      },
    };
    const controls = playback();
    controls.paused = true;
    const step = machineryMotion([leaf], controls)!;
    step(0.1);
    expect(leaf.rotationQuaternion!.w).toBeCloseTo(1);
    controls.activeMounts = new Set(["mount:bay"]);
    step(0.1);
    expect(leaf.rotationQuaternion!.w).toBeCloseTo(Math.cos(1.9 / 2));
    controls.activeMounts = undefined;
    step(0.1);
    expect(leaf.rotationQuaternion!.w).toBeCloseTo(1);
    scene.dispose();
  } finally {
    engine.dispose();
  }
});

it("aims once per fitted head and keeps every load on its own path when the first lane frees", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("ship", scene);
    const tractor = createTractor(scene, () => {});
    const loads = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      shipId: "s",
      mountId: i < 6 ? "port" : "starboard",
      startedMs: 0,
      phase: "approach" as const,
      points: [],
      direct: { x: 95 + i, y: 30 + 2 * i, seconds: 2 },
    }));
    const camera = { x: 20, y: 10 };
    const frame = (rows: typeof loads, ms: number) => {
      tractor.begin({ loads: rows, heads: [] }, () => root, camera, ms, 0.1);
      expect(tractor.tools).toHaveLength(2);
      for (const tool of tractor.tools) {
        const x = tool.mountId === "port" ? -3 : 3;
        tool.muzzle = new Vector3(x, 4, 0);
      }
      tractor.afterAim(camera);
    };
    frame(loads, 0);
    expect(tractor.tools[0]!.target).toEqual({ x: 97.5, y: 35 });
    frame([...loads].reverse(), 1000);
    expect(tractor.tools[0]!.target).toEqual({ x: 97.5, y: 35 });
    // Even at maximum detail two full fans fit the shared batch.
    const draws = tractor.draw(() => root, 25, { plain: false, detail: 1 })!;
    expect(draws.soft).toBeGreaterThan(1200);
    expect(draws.soft).toBeLessThan(4096);
    for (const load of loads) {
      const x = load.mountId === "port" ? 17 : 23;
      expect(tractor.lifted(load.id)!.x).toBeCloseTo(
        load.direct.x + (x - load.direct.x) * 0.5 ** 1.5,
      );
    }
    const backfill = {
      ...loads[0]!,
      id: "next",
      direct: { x: 101, y: 42, seconds: 2 },
    };
    frame([...loads.slice(1), backfill], 2000);
    expect(tractor.lifted("0")).toBeUndefined();
    expect(tractor.tools[0]!.target).toEqual({ x: 98.5, y: 37 });
    expect(tractor.lifted("next")!.x).toBe(101);
    for (const load of loads.slice(1))
      expect(tractor.lifted(load.id)!.x).toBe(
        load.mountId === "port" ? 17 : 23,
      );
    tractor.dispose();
  } finally {
    engine.dispose();
  }
});

it("keeps both Albatross SM projectors on their own glass through a turn", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const root = new TransformNode("ship", scene);
    const doc = prefabById("fed.l.albatross-plan")!;
    const catalog = defaultPrefabComponentCatalog();
    const fx = createMountEffects(scene);
    const tractor = createTractor(scene, () => {});
    const loads = doc.mounts
      .filter((m) => m.component === "tractor-projector.sm")
      .map((m, i) => ({
        id: "cargo-" + i,
        mountId: m.id,
        shipId: "ship",
        phase: "approach" as const,
        points: [],
        startedMs: 0,
        direct: { x: i ? -18 : 18, y: 20, seconds: 1 },
      }));
    const camera = { x: 0, y: 0 };
    for (const ms of [0, 1000]) {
      root.rotation.y = ms / 800;
      tractor.begin({ loads, heads: [] }, () => root, camera, ms, 0.05);
      fx.update([], "ship", () => ({ root, doc, catalog }), ms, true, ms, {
        ...camera,
        tools: tractor.tools,
      });
      tractor.afterAim(camera);
    }
    expect(tractor.tools).toHaveLength(2);
    const [a, b] = tractor.tools;
    expect(Vector3.Distance(a!.muzzle!, b!.muzzle!)).toBeGreaterThan(16);
    for (const load of loads) {
      const lens = tractor.tools.find(
        (t) => t.mountId === load.mountId,
      )!.muzzle!;
      const pile = tractor.lifted(load.id)!;
      expect(pile.x).toBeCloseTo(lens.x);
      expect(pile.y).toBeCloseTo(-lens.z);
      expect(pile.h).toBeCloseTo(lens.y);
    }
    tractor.dispose();
  } finally {
    engine.dispose();
  }
});

it("lands a whole crate intact on its support and stows only the item at the lid", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("ship", scene);
    const tractor = createTractor(scene, () => {});
    const crate = "load:crate:first";
    const item = "load:item:ore";
    for (const drone of [false, true]) {
      for (const h of [0, 1]) {
        const load = (id: string, target: number) => ({
          id,
          shipId: "s",
          mountId: drone ? "bay" : "tractor",
          drone,
          startedMs: 0,
          stored: true,
          phase: "inside" as const,
          points: [
            { x: 12.6, y: -9, h: 1.2, s: 0 },
            { x: 10, y: -9, h: 1.2, s: 0.63 },
            { x: 9.55, y: -9, h: 1.2, s: 0.81 },
            { x: 8.5, y: -9.5, h: 1.2, s: 1.53 },
            { x: 8.5, y: -9.5, h: target, s: 1.8 },
          ],
        });
        tractor.begin(
          { loads: [load(crate, h), load(item, h + 1)], heads: [] },
          () => root,
          { x: 0, y: 0 },
          1800,
          0.1,
        );
        expect(tractor.lifted(crate)).toMatchObject({
          x: 8.5,
          y: -9.5,
          h,
          size: 1,
        });
        expect(tractor.lifted(item)!.size).toBeLessThan(0.2);
        expect(tractor.lifted(item)!.h).toBeCloseTo(h + 1);
      }
    }
    tractor.dispose();
  } finally {
    engine.dispose();
  }
});
