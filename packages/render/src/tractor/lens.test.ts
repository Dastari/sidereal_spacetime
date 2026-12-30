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
