import "@babylonjs/loaders/glTF";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { componentPaint } from "@sidereal/content/ship-component-paint";
import { shipLampModel } from "@sidereal/content/ship-lamps";
import { expect, it, vi } from "vitest";
import { lampDetail } from "./detail";
import { createShipLampModels } from "./models";
import { createShipLampSources } from "./ships";

vi.mock("@babylonjs/core/Loading/sceneLoader", async (original) => {
  const loader =
    await original<typeof import("@babylonjs/core/Loading/sceneLoader")>();
  return {
    ...loader,
    LoadAssetContainerAsync(url: string, scene: Scene) {
      const file = new URL(
        "../../../../assets/runtime/" + url.replace("/assets/", ""),
        import.meta.url,
      );
      return loader.LoadAssetContainerAsync(
        Uint8Array.from(readFileSync(file)),
        scene,
        { pluginExtension: ".glb" },
      );
    },
  };
});

it("keeps one draw per lamp part, spending fewer triangles at distance and restoring every near index", async () => {
  const engine = new NullEngine({
    renderWidth: 576,
    renderHeight: 324,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine),
    camera = new FreeCamera("eye", new Vector3(0, 8, 0), scene),
    models = createShipLampModels(scene);
  const ship = {
    id: "ship",
    root: new TransformNode("ship", scene),
    doc: prefabById("fed.l.bastion-plan")!,
    state: { front: true, spot: true, heading: 0 },
  };
  const heads = createShipLampSources().step([ship], 0);
  const draw = (height: number) => {
    camera.position.set(0, height, 0.01);
    camera.setTarget(Vector3.Zero());
    models.update(heads);
    const groups = scene.meshes.filter(
      (m) => m.name.startsWith("ship-lamp:") && m.isEnabled(),
    );
    return {
      draws: groups.length,
      triangles: groups.reduce(
        (n, m) =>
          n + (m.subMeshes[0]!.indexCount * (m as Mesh).thinInstanceCount) / 3,
        0,
      ),
    };
  };
  try {
    await vi.waitFor(
      () => {
        draw(5);
        expect([...models.pieces.values()].reduce((a, b) => a + b, 0)).toBe(
          3 * heads.length,
        );
      },
      { timeout: 10000 },
    );
    const near = draw(5),
      middle = draw(24),
      far = draw(85);
    expect(near.triangles).toBe(8188);
    expect(middle.draws).toBe(near.draws);
    expect(far.draws).toBe(near.draws);
    expect(middle.triangles).toBeLessThan(near.triangles * 0.7);
    expect(far.triangles).toBeLessThan(near.triangles * 0.3);
    expect(draw(5)).toEqual(near);
  } finally {
    models.dispose();
    engine.dispose();
  }
}, 15000);

it("keeps the current detail while the camera hovers at a boundary", () => {
  for (const [level, pixels] of [
    [0, 36],
    [1, 12],
  ] as const) {
    expect(lampDetail(pixels * 1.04, level)).toBe(level);
    expect(lampDetail(pixels * 1.04, level + 1)).toBe(level + 1);
    expect(lampDetail(pixels * 1.2, level + 1)).toBe(level);
  }
});

it("batches a fleet by shape, keeping each paint, lamp switch and head independent", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    models = createShipLampModels(scene);
  const ships = [
    "fed.l.bastion-plan",
    "fed.m.wayfarer-plan",
    "fed.s.wren-plan",
    "cw.m.cutter-plan",
    "rj.l.maw-plan",
    "rj.m.marauder-plan",
    "rj.s.jackal-plan",
    "au.m.crescent-plan",
  ].map((id) => ({
    id,
    doc: prefabById(id)!,
    root: new TransformNode(id, scene),
    state: { front: false, spot: false, heading: 0 },
  }));
  const sources = createShipLampSources(),
    heads = sources.step(ships, 0);
  const active = () =>
    scene.meshes.filter(
      (m) => m.isEnabled() && m.name.startsWith("ship-lamp:"),
    ) as Mesh[];
  try {
    await vi.waitFor(
      () => {
        models.update(heads);
        expect([...models.pieces.values()].reduce((sum, v) => sum + v, 0)).toBe(
          3 * heads.length,
        );
      },
      { timeout: 15000 },
    );
    expect(active()).toHaveLength(6);
    const lamps = heads.filter((h) => h.place.spec.kind === "front");
    const body = active().find(
      (m) => m.name === "ship-lamp:front-light.md/head",
    )!;
    expect(body.thinInstanceCount).toBe(lamps.length);
    const red = body.getVertexBuffer("lampRed")!.getData() as Float32Array;
    const matrices = body.thinInstanceGetWorldMatrices();
    const colours = new Set<number>();
    lamps.forEach(({ ship, place }, i) => {
      const paint = componentPaint(
        ship.doc.theme,
        "module." + place.componentId,
        "primary",
      )!;
      expect(red[i * 4]).toBeCloseTo(paint[0]);
      colours.add(red[i * 4]!);
      expect(matrices[i]!.getRow(0)!.length()).toBeCloseTo(
        place.componentId === "front-light.md" ? 1 : 2 / 3,
      );
    });
    expect(colours.size).toBeGreaterThan(1);
    const first = lamps[0]!;
    const on = sources.step(
      [
        {
          ...first.ship,
          state: {
            front: true,
            spot: false,
            heading: 0,
            out: new Set([first.place.mountId]),
          },
        },
      ],
      0,
    );
    models.update(on, () => true);
    expect(on.filter((h) => h.lit).length).toBeGreaterThan(0);
    expect(models.pieces.get("front-light.md/out")).toBe(1);
    expect(models.pieces.get("front-light.md/bright")).toBe(
      on.filter((h) => h.lit).length,
    );
    models.update([]);
    expect(active()).toHaveLength(0);
  } finally {
    models.dispose();
    engine.dispose();
  }
}, 20000);

it("shares a size only while each painted part of the source models matches", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    for (const type of ["front-light", "spot-light"]) {
      const parts = async (size: string) => {
        const asset = await LoadAssetContainerAsync(
          shipLampModel(type + "." + size),
          scene,
        );
        const result = new Map(
          asset.meshes
            .filter((m) => m.material)
            .map((m) => [m.material!.name, m.getVerticesData("position")!]),
        );
        asset.dispose();
        return result;
      };
      const small = await parts("sm"),
        medium = await parts("md");
      expect(small.size).toBeGreaterThan(0);
      expect(medium.size).toBe(small.size);
      for (const [slot, points] of small) {
        const large = medium.get(slot)!;
        expect(large.length).toBe(points.length);
        let difference = 0;
        for (let i = 0; i < points.length; i++)
          difference = Math.max(
            difference,
            Math.abs(1.5 * points[i]! - large[i]!),
          );
        // The two exports round each vertex independently to five decimals.
        expect(difference, slot).toBeLessThan(0.000013);
      }
    }
  } finally {
    engine.dispose();
  }
});
