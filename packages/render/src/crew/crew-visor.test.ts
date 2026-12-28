import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import "@babylonjs/loaders/glTF";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_STUDY,
  CREW_VISORS,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { visorContract } from "@sidereal/content/eva-rating";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { neckwearWidth } from "./crew-neckwear";
import type { VisorEvent } from "./crew-visor";
import { createVoxelCrewVisual } from "./voxel-crew";

const read = (url: string) => {
  const data = readFileSync(
    new URL(
      "../../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    ),
  );
  return url.endsWith(".pack") ? gunzipSync(data) : data;
};
const bytes = (file: string) => new Uint8Array(read(crewStudyUrl(file)));
const HELMETS = Object.keys(CREW_VISORS.parts);
/** A worn item for each drawn helmet. */
const WORN: Record<string, string> = {
  "headwear.eva_helmet": "wardrobe-suit-helmet",
  "headwear.medic_helmet": "crew-medic-helmet",
  "headwear.pilot_helmet": "crew-pilot-helmet",
  "armor.helmet.t1": "wardrobe-study-eva-salvage-helmet",
  "armor.helmet.t2": "wardrobe-study-eva-recon-helmet",
  "armor.helmet.t3": "crew-marine-helmet",
};

let stage: Awaited<ReturnType<typeof wearer>>;
async function wearer() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("view", new Vector3(0, 1, -5), scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("wearer", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const events: VisorEvent[] = [];
  const onFrame = vi.fn();
  const outfit = createStudyCrewOutfit(scene, crew, {
    face: false,
    load: (url) =>
      SceneLoader.LoadAssetContainerAsync(
        "",
        new Uint8Array(read(url)),
        scene,
        undefined,
        ".glb",
      ),
    onFrame,
    onVisor: (event) => events.push(event),
  });
  const observers = () =>
    scene.onBeforeRenderObservable.observers.filter(
      (o) => !o._willBeUnregistered,
    ).length;
  return { engine, scene, crew, events, onFrame, outfit, observers };
}
const settled = () =>
  vi.waitFor(() => expect(stage.outfit.pending).toBe(0), {
    timeout: 5000,
    interval: 5,
  });
async function wear(helmet: string, visorOpen?: boolean, more = {}) {
  stage.outfit.apply({
    bodyType: "male",
    hairStyle: "none",
    equippedComponents: { helmet: WORN[helmet] ?? helmet },
    visorOpen,
    ...more,
  });
  await settled();
}
const frame = (ms: number) => {
  stage.engine.getDeltaTime = () => ms;
  stage.scene.render();
};
const joint = (name: string) =>
  stage.crew.root
    .getDescendants(false)
    .concat(stage.scene.transformNodes)
    .find((n) => n.name === name && !n.isDisposed()) as TransformNode;
/** Degrees each moving part stands away from closed. */
const turned = (helmet: string) =>
  visorContract(helmet)!.nodes.map((name) => {
    const q = joint(name).rotationQuaternion!;
    return (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
  });
const enabled = (part: string) =>
  stage.crew.root
    .getChildMeshes()
    .filter((m) => m.isEnabled() && m.name.includes(part)) as Mesh[];
type Point = [number, number, number];
/** Drawn triangles in voxels on the wearer, who stands still and faces -Z. Only those of the given
 * joints, or all. */
const drawn = (mesh: Mesh, moving?: ReadonlySet<number>) => {
  stage.scene.render();
  mesh.skeleton!.prepare(true);
  const points = mesh.getPositionData(true)!;
  const joints = mesh.getVerticesData("matricesIndices")!;
  const indices = mesh.getIndices()!;
  const at = (i: number) =>
    [0, 1, 2].map((c) => points[3 * i + c] * 32) as Point;
  const out: Point[][] = [];
  for (let i = 0; i < indices.length; i += 3)
    if (!moving || moving.has(joints[4 * indices[i]]))
      out.push([at(indices[i]), at(indices[i + 1]), at(indices[i + 2])]);
  return out;
};
/** Whether something stands before this point of the face, seen from the front. */
const hides = (triangles: Point[][], x: number, y: number) =>
  triangles.some(([a, b, c]) => {
    const area = (p: Point, q: Point, px: number, py: number) =>
      (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
    const whole = area(a, b, c[0], c[1]);
    if (Math.abs(whole) < 1e-6) return false;
    const w = [area(b, c, x, y), area(c, a, x, y), area(a, b, x, y)].map(
      (v) => v / whole,
    );
    return (
      w.every((v) => v >= 0) && w[0] * a[2] + w[1] * b[2] + w[2] * c[2] < -6
    );
  });
const ACROSS = [-5.2, -3.1, -1.2, 0.7, 2.9, 5.2];
const points = (rows: number[]) =>
  ACROSS.flatMap((x) => rows.map((y) => [x, y]));
/** Chin to brow, and the eyes and nose, which no chin guard or brow may cover. */
const FACE = points([43.3, 45.2, 47.1, 49.3]);
const EYES = points([44.8, 46, 47.1, 48]);

beforeEach(async () => {
  stage = await wearer();
});
afterEach(() => {
  stage.outfit.dispose();
  stage.crew.dispose();
  stage.scene.dispose();
  stage.engine.dispose();
});

it("covers every helmet that has a visor", () => {
  expect(Object.keys(WORN).sort()).toEqual([...HELMETS].sort());
});

it.each(HELMETS)(
  "%s opens and closes in its own time, turns back half way, and costs nothing at rest",
  async (helmet) => {
    const visor = visorContract(helmet)!;
    const ms = visor.seconds * 1000;
    const full = visor.nodes.map((n) =>
      Math.max(...visor.open[n].rotateDeg.map(Math.abs)),
    );
    await wear(helmet, false);
    expect(stage.outfit.armour.helmet).toBe(helmet);
    expect(Math.max(...turned(helmet))).toBeLessThan(0.01);
    const idle = stage.observers();
    expect(stage.events).toEqual([]);

    await wear(helmet, true);
    expect(stage.events).toEqual([{ open: true, seconds: visor.seconds }]);
    expect(stage.observers()).toBe(idle + 1);
    frame(500);
    expect(Math.max(...turned(helmet))).toBeLessThan(0.01);
    frame(ms / 2);
    const half = turned(helmet);
    half.forEach((deg, i) => {
      expect(deg).toBeGreaterThan(full[i] * 0.2);
      expect(deg).toBeLessThan(full[i] * 0.8);
    });
    // Back from half way: from the same pose, in the time that is left.
    await wear(helmet, false);
    expect(turned(helmet)).toEqual(half);
    expect(stage.events[1].open).toBe(false);
    expect(stage.events[1].seconds).toBeCloseTo(visor.seconds / 2, 3);
    frame(ms / 2 + 1);
    expect(Math.max(...turned(helmet))).toBeLessThan(0.01);
    expect(stage.observers()).toBe(idle);

    await wear(helmet, true);
    frame(16);
    frame(ms + 1);
    turned(helmet).forEach((deg, i) => expect(deg).toBeCloseTo(full[i], 1));
    expect(stage.observers()).toBe(idle);
    const frames = stage.onFrame.mock.calls.length;
    frame(16);
    frame(16);
    expect(stage.onFrame).toHaveBeenCalledTimes(frames);
  },
);

it("every helmet hides the head when closed; open it leaves the face free and stays close to the shell", () =>
  every(HELMETS, async (helmet) => {
    /** How high each corner of the skin of the head is, by its place in the picture of the face. */
    const skin = () => {
      const out = new Map<string, number>();
      for (const mesh of enabled("GEO-crew-head")) {
        const at = mesh.getVerticesData("position")!,
          uv = mesh.getVerticesData("uv")!,
          n = mesh.getVerticesData("normal")!;
        for (const i of new Set(mesh.getIndices()!))
          out.set(
            [mesh.name, uv[2 * i], uv[2 * i + 1], n[3 * i], n[3 * i + 2]]
              .concat(at[3 * i], at[3 * i + 2])
              .join(),
            at[3 * i + 1] * 32,
          );
      }
      return out;
    };
    stage.outfit.apply({ bodyType: "male", equippedComponents: {} });
    await settled();
    const bare = skin();
    await wear(helmet, false, {
      hairStyle: "hair.long_wavy",
      facialHair: "full",
    });
    const head = () => enabled("GEO-crew-head").length > 0;
    expect(head()).toBe(false);
    const meshes = enabled(helmet);
    const bones = meshes[0].skeleton!.bones;
    const moving = new Set(
      visorContract(helmet)!.nodes.map((name) =>
        bones.findIndex((b) => b.name === name),
      ),
    );
    expect([...moving].every((i) => i >= 0)).toBe(true);
    const visorAt = () => meshes.flatMap((m) => drawn(m, moving));
    const closed = visorAt();
    const covered = (face: number[][]) =>
      face.filter(([x, y]) =>
        hides(
          meshes.flatMap((m) => drawn(m)),
          x,
          y,
        ),
      ).length;
    expect(closed.length).toBeGreaterThan(20);
    expect(covered(FACE)).toBe(FACE.length);

    await wear(helmet, true, {
      hairStyle: "hair.long_wavy",
      facialHair: "full",
    });
    frame(16);
    frame(1000);
    expect(head()).toBe(true);
    expect(covered(EYES)).toBe(0);
    // Up into the brow or back to the ears, never down into the collar.
    const low = (list: Point[]) => Math.min(...list.map(([, y]) => y));
    expect(low(visorAt().flat())).toBeGreaterThan(low(closed.flat()) - 1);
    // Clear of slung guns and packs behind, and no wider than a shoulder.
    const open = visorAt().flat();
    expect(Math.max(...open.map(([, , z]) => z))).toBeLessThan(12);
    expect(Math.max(...open.map(([x]) => Math.abs(x)))).toBeLessThan(16);
    for (const part of ["hair.", "facial."])
      for (const mesh of enabled(part)) {
        const box = mesh.getVerticesData("position")!;
        const used = new Set(mesh.getIndices()!);
        for (const i of used) {
          expect(Math.abs(box[3 * i]) * 32).toBeLessThan(8.7);
          expect(box[3 * i + 1] * 32).toBeGreaterThan(42.9);
          expect(box[3 * i + 1] * 32).toBeLessThan(51.5);
          expect(box[3 * i + 2] * 32).toBeGreaterThan(-8.7);
        }
      }
    expect(enabled("facial.").length).toBeGreaterThan(0);
    // The jaw does not hang out below the shell.
    const lowest = () =>
      Math.min(
        ...enabled("GEO-crew-head").flatMap((mesh) => {
          const at = mesh.getVerticesData("position")!;
          return [...mesh.getIndices()!].map((i) => at[3 * i + 1] * 32);
        }),
      );
    expect(lowest()).toBeCloseTo(43, 2);
    // The openings sit high, so the face stands higher behind them than on a bare neck.
    const raised = [...skin()].flatMap(([uv, y]) =>
      bare.has(uv) && bare.get(uv)! > 41 && bare.get(uv)! < 47
        ? [y - bare.get(uv)!]
        : [],
    );
    expect(raised.length).toBeGreaterThan(3);
    // Two corners may share a place in the picture, so not each one counts.
    raised.sort((a, b) => a - b);
    expect(raised[raised.length >> 1]).toBeCloseTo(3, 2);

    await wear(helmet, false, {
      hairStyle: "hair.long_wavy",
      facialHair: "full",
    });
    // The face stays until the glass is shut.
    frame(16);
    frame(100);
    expect(head()).toBe(true);
    frame(1000);
    expect(head()).toBe(false);
    stage.outfit.apply({ bodyType: "male", equippedComponents: {} });
    await settled();
    expect(lowest()).toBeCloseTo(39, 1);
    expect(enabled("facial.")).toEqual([]);
  }));

it("shows the right state at once when a wearer comes into view, dresses, or the state was unknown", async () => {
  const eva = "headwear.eva_helmet";
  await wear(eva, true);
  expect(turned(eva)[0]).toBeGreaterThan(50);
  // Another helmet, put on with the visor shut.
  await wear("armor.helmet.t3", false);
  expect(Math.max(...turned("armor.helmet.t3"))).toBeLessThan(0.01);
  await wear(eva, undefined);
  await wear(eva, true);
  expect(turned(eva)[0]).toBeGreaterThan(50);
  expect(stage.events).toEqual([]);
});

it("reduced motion shows the new state at once, and makes no move to hear", async () => {
  const eva = "headwear.eva_helmet";
  stage.crew.update({ moving: false, seated: false, reducedMotion: true });
  await wear(eva, false);
  const idle = stage.observers();
  await wear(eva, true);
  expect(turned(eva)[0]).toBeGreaterThan(50);
  expect(stage.observers()).toBe(idle);
  expect(stage.events).toEqual([]);
});

it("hides neckwear under a sealed helmet, also with its visor open, and shows it with any hat", async () => {
  const scarf = "wear.scarf.layover.common";
  const dress = async (helmet?: string, visorOpen = false) => {
    stage.outfit.apply({
      bodyType: "male",
      hairStyle: "none",
      equippedComponents: {
        neck: "wardrobe-wear-scarf-layover-common",
        ...(helmet ? { helmet } : {}),
      },
      visorOpen,
    });
    await settled();
    return enabled(scarf).length > 0;
  };
  expect(await dress()).toBe(true);
  expect(await dress("wardrobe-wear-hat-drifter-common")).toBe(true);
  expect(await dress("wardrobe-study-goggles_blue")).toBe(true);
  for (const helmet of [
    "wardrobe-suit-helmet",
    "crew-marine-helmet",
    "wardrobe-armor-helmet-cordon-common",
  ]) {
    expect(await dress(helmet), helmet).toBe(false);
    expect(await dress(helmet, true), helmet).toBe(false);
    // Still worn, and back at once when the helmet comes off.
    expect(stage.outfit.armour.neck).toBe(scarf);
    expect(await dress(), helmet).toBe(true);
  }
});

it("widens neckwear for a collar and hides it where no width clears the collar", async () => {
  const width = async (chest?: string) => {
    stage.outfit.apply({
      bodyType: "male",
      hairStyle: "none",
      equippedComponents: {
        neck: "wardrobe-wear-scarf-layover-common",
        ...(chest ? { chest } : {}),
      },
    });
    await settled();
    const shown = enabled("wear.scarf.layover.common");
    if (!shown.length) return;
    return Math.max(
      ...shown.flatMap((mesh) =>
        Array.from(mesh.getVerticesData("position")!).filter(
          (_, i) => i % 3 === 0,
        ),
      ),
    );
  };
  const bare = (await width())!;
  const wide = (await width("wardrobe-armor-chest-beacon-rare"))!;
  expect(wide / bare).toBeCloseTo(
    1 +
      neckwearWidth("wear.scarf.layover.common", ["armor.chest.beacon.rare"])! /
        100,
    4,
  );
  expect(wide).toBeGreaterThan(bare);
  expect(await width("wardrobe-armor-chest-sapper-rare")).toBeUndefined();
  expect(stage.outfit.armour.neck).toBe("wear.scarf.layover.common");
  expect(await width()).toBeCloseTo(bare, 6);
});
