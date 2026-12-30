import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { bakeHull } from "./distant-hull";
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { moldedLightRig, refreshMoldedFinishes } from "../molded-plastic";
import { configureShipBatches } from "./ship-palette";
import { ShipSkin } from "../structure/skin";
import { PLAIN_AT } from "../structure/skin-map";
import { createViewCalm, HOLD_MS } from "../view-calm";
import { stationIdleInput } from "../render-quality";
import {
  compactExterior,
  formationBank,
  stepDistantHull,
} from "./compact-exterior";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";

it("preserves paint and positions, switches with hysteresis and releases both tiers", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("prototype", scene);
    const parts = Array.from({ length: 10 }, (_, i) => {
      const mesh = CreateBox("hull" + i, {}, scene);
      mesh.position.x = i * 2;
      mesh.parent = root;
      const m = new PBRMaterial("h" + i, scene);
      m.directIntensity = 0.6;
      m.albedoColor.r = 0.4;
      if (i === 8) m.alpha = 0.5;
      if (i === 9) m.emissiveColor.g = 1;
      mesh.material = m;
      return { mesh };
    });
    const meshes = parts.map((p) => p.mesh);
    expect(compactExterior(meshes.slice(0, 7))).toBeUndefined();
    const sizes: number[] = [];
    const bank = formationBank(
      root,
      () => parts,
      (mesh) => ({ mesh }),
      (selected) => {
        sizes.push(selected.length);
      },
    );
    const ship = new TransformNode("ship", scene);
    const tier = bank.instance(ship, "w");
    tier.prepareFull(240);
    tier.prepareFull(200);
    expect(sizes).toEqual([10]);
    tier.prepareFull(180);
    tier.prepareFull(210);
    expect(sizes).toEqual([10, 3]);
    const compact = bank.sources[0];
    expect(compact.getTotalIndices()).toBe(8 * 36);
    expect((compact.material as PBRMaterial).directIntensity).toBe(0.6);
    expect(compact.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(14.5);
    expect(compact.getVerticesData("color")?.[0]).toBeCloseTo(0.4);
    tier.prepareFull(240);
    tier.prepareFull(161);
    expect(sizes).toEqual([10, 3]);
    tier.releaseFull();
    expect(ship.getChildren()).toHaveLength(0);
    bank.dispose();
    expect(compact.isDisposed()).toBe(true);
    expect(meshes.every((m) => !m.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("keeps the panel lines of a hull on the merged ship and leaves its machines plain", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      parts = Array.from({ length: 8 }, (_, i) => {
        const mesh = CreateBox("part" + i, {}, scene);
        mesh.material = new PBRMaterial("paint" + i, scene);
        return mesh;
      }),
      hull = parts[3]!,
      own = Float32Array.from({ length: 48 }, (_, i) => (i + 1) / 64);
    new ShipSkin(hull.material as PBRMaterial);
    hull.setVerticesData("shipSkin", own, false, 2);
    const { mesh } = compactExterior(parts)!,
      skin = mesh.getVerticesData("shipSkin")!;
    expect([...skin.slice(3 * 48, 4 * 48)]).toEqual([...own]);
    expect(skin[0]).toBeCloseTo(PLAIN_AT[0]);
    expect(skin[4 * 48 + 1]).toBeCloseTo(PLAIN_AT[1]);
    expect(mesh.material!.pluginManager!.getPlugin("ShipSkin")).toBeTruthy();
  } finally {
    engine.dispose();
  }
});

it.each([
  {
    hull: "an old hull",
    skinned: false,
    each: 8001,
    sizes: [125, 160, 181],
    metal: 0.24,
  },
  // It keeps its panel lines and engine lights for longer, and its white stays white.
  // A small one gets its better far version as well.
  {
    hull: "a new hull",
    skinned: true,
    each: 801,
    sizes: [90, 108, 113],
    metal: 0,
  },
])(
  "shares one worker and painted proxy of $hull, switches with hysteresis and cancels abandoned bakes",
  async ({ skinned, each, sizes: [far, between, near], metal }) => {
    const jobs: HullWorker[] = [];
    class HullWorker {
      terminate = vi.fn();
      onmessage?: (event: { data: unknown }) => void;
      postMessage(surface: Parameters<typeof bakeHull>[0]) {
        this.data = surface;
        jobs.push(this);
      }
      data?: Parameters<typeof bakeHull>[0];
    }
    vi.stubGlobal("Worker", HullWorker);
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const root = new TransformNode("bank", scene);
      const parts = Array.from({ length: 8 }, (_, i) => {
        const mesh = CreateBox("source" + i, {}, scene);
        const indices = mesh.getIndices()!;
        mesh.setIndices(
          Array.from({ length: each }, (_, j) => indices[j % indices.length]),
        );
        mesh.material = new PBRMaterial("paint", scene);
        return { mesh };
      });
      if (skinned) {
        const { mesh } = parts[0]!;
        new ShipSkin(mesh.material as PBRMaterial);
        mesh.setVerticesData("shipSkin", new Float32Array(48), false, 2);
      }
      function create() {
        const proxy = CreateBox("proxy", {}, scene);
        proxy.material = new PBRMaterial("far", scene);
        return formationBank(
          root,
          () => parts,
          (mesh) => ({ mesh }),
          (group, parent) => {
            for (const p of group)
              p.mesh.createInstance("instance").parent = parent;
          },
          proxy,
          {
            colour: new Color3(1, 0.5, 0),
            jets: [-1, 1].map((x) => ({
              id: `mount-engine${x}`,
              radius: 0.5,
              nozzleX: x,
              nozzleY: -9,
              height: 1,
              exhaustX: 0,
              exhaustY: -1,
            })),
          },
        );
      }
      const bank = create(),
        next = create(),
        abandoned = create();
      const ship = new TransformNode("hull", scene);
      const coarse = new TransformNode("coarse", scene);
      const proxy = CreateBox("distant", {}, scene);
      proxy.parent = coarse;
      const a = bank.instance(ship, "a", coarse);
      a.prepareFull(far);
      bank.instance(new TransformNode("b", scene), "b").prepareFull(far - 5);
      next.instance(new TransformNode("c", scene), "c").prepareFull(120);
      abandoned.instance(new TransformNode("d", scene), "d").prepareFull(120);
      await Promise.resolve();
      expect(jobs).toHaveLength(1);
      abandoned.dispose();
      expect(bank.prepareProxy()).toBe(false);
      expect(bank.sources).toHaveLength(1);
      expect(bank.hasShell()).toBe(false);
      a.updateMotion(0.016, 80, "proxy");
      expect(proxy.isEnabled()).toBe(true);
      // Only one box needs covering. Skip synthetic copies used to cross the scheduling threshold.
      const surface = jobs[0].data!;
      surface.indices.fill(0, 36);
      const data = bakeHull(surface);
      jobs[0].onmessage!({ data });
      await Promise.resolve();
      expect(bank.prepareProxy()).toBe(true);
      expect(jobs).toHaveLength(2);
      expect(bank.hasShell()).toBe(true);
      for (const px of [72, 43, 39, 47, 55]) {
        a.updateMotion(0.016, px, "proxy");
        expect(proxy.isEnabled()).toBe(false);
        expect(
          coarse.getChildMeshes().filter((m) => m.isEnabled()),
        ).toHaveLength(1);
      }
      a.updateMotion(0.016, 68, "hidden");
      expect(proxy.isEnabled()).toBe(true);
      a.updateMotion(0.016, 125, "full");
      expect(jobs[0].terminate).toHaveBeenCalledOnce();
      const visible = () =>
        ship
          .getChildMeshes()
          .filter((m) => m.isEnabled())
          .map((m) => m.getTotalIndices());
      a.prepareFull(far);
      expect(visible()).toEqual([data!.indices.length + 2 * 24]);
      a.prepareFull(between);
      expect(visible()).toEqual([data!.indices.length + 2 * 24]);
      a.prepareFull(near);
      expect(visible()).toEqual([8 * each]);
      a.prepareFull(between);
      expect(visible()).toEqual([8 * each]);
      const simple = bank.sources.find(({ name }) => name.endsWith(":relief"))!;
      const paint = simple.material as PBRMaterial;
      refreshMoldedFinishes(scene);
      expect(paint.metallic).toBe(metal);
      // Its level roofs must not mirror the sky, or red turns pink and dark blue grey.
      expect(paint.roughness).toBeGreaterThan(0.6);
      // Every triangle looks outwards, also those of the lights.
      const place = simple.getVerticesData("position")!,
        order = simple.getIndices()!,
        outwards = (from: number) => {
          const [a, b, c] = [0, 1, 2].map((k) =>
              Vector3.FromArray(place, 3 * order[from + k]!),
            ) as [Vector3, Vector3, Vector3],
            middle =
              from < data!.indices.length
                ? Vector3.Zero()
                : new Vector3(a.x > 0 ? 1 : -1, 1, 9.2);
          return Math.sign(
            Vector3.Dot(
              Vector3.Cross(b.subtract(a), c.subtract(a)),
              a
                .add(b)
                .add(c)
                .scale(1 / 3)
                .subtract(middle),
            ),
          );
        };
      expect(
        new Set(
          Array.from({ length: 16 }, (_, k) =>
            outwards(data!.indices.length + 3 * k),
          ),
        ),
      ).toEqual(new Set([outwards(0)]));
      // Its engines still shine, behind the stern, and the hull does not.
      expect(paint.emissiveColor.asArray()).toEqual([1, 0.5, 0]);
      const at = simple.getVerticesData("position")!,
        light = simple.getVerticesData("uv2")!;
      expect(
        light.filter((_, i) => i % 2 === 0 && light[i]! > 0.5),
      ).toHaveLength(12);
      expect(Math.max(...at.filter((_, i) => i % 3 === 2))).toBeCloseTo(
        9 + 1.6 * 0.6,
      );
      // The crudest version wears the same, and its engines shine at the same places.
      const crude = scene.getMeshByName("proxy") as Mesh;
      expect(crude.material).toBe(paint);
      expect(crude.metadata.unlit).toBe(simple.metadata.unlit);
      const stern = (mesh: Mesh) => {
        const uv2 = mesh.getVerticesData("uv2")!;
        return Array.from(
          mesh.getVerticesData("position")!,
          Math.fround,
        ).filter((_, i) => uv2[2 * Math.floor(i / 3)]! > 0.5);
      };
      expect(stern(crude)).toHaveLength(36);
      expect(stern(crude)).toEqual(stern(simple));
      a.releaseFull();
      next.dispose();
      bank.dispose();
      await Promise.resolve();
      expect(jobs[1].terminate).toHaveBeenCalledOnce();
      expect(jobs).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
      engine.dispose();
    }
  },
);

it("builds a distant design once, in slices, and drops unfinished buffers on departure", () => {
  const engine = new NullEngine();
  vi.stubGlobal("Worker", class {});
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("bank", scene);
    const parts = Array.from({ length: 10 }, (_, i) => {
      const mesh = CreateBox("part" + i, {}, scene);
      mesh.material = new PBRMaterial("paint", scene);
      return { mesh };
    });
    const proxy = CreateBox("proxy", {}, scene);
    const bank = formationBank(
      root,
      () => parts,
      (mesh) => ({ mesh }),
      () => {},
      proxy,
    );
    const original = scene.meshes.length;
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 4));
    const frame = () => stepDistantHull(scene, false);
    const calm = createViewCalm(scene);
    calm(0, ["inside"], false);
    calm(1, ["outside"], false);
    bank.prepareProxy();
    bank.prepareProxy();
    frame();
    calm(1 + HOLD_MS, ["outside"], false);
    stepDistantHull(scene, true);
    const resume = stationIdleInput(scene, () => false);
    frame();
    resume();
    expect(clock).toBe(0);
    frame();
    expect(bank.sources).toHaveLength(0);
    expect(scene.meshes).toHaveLength(original);
    for (let i = 0; i < 50 && scene.meshes.length === original; i++) frame();
    expect(scene.meshes).toHaveLength(original + 1);
    expect(scene.meshes.at(-1)?.isVisible).toBe(false);
    expect(bank.sources).toHaveLength(0);
    bank.dispose();
    for (let i = 0; i < 20; i++) frame();
    expect(scene.meshes).toHaveLength(original);
    expect(bank.sources).toHaveLength(0);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    engine.dispose();
  }
});

it("takes a lost engine and its light off the small shapes of one ship until it is mended", async () => {
  const jobs: { data: any; onmessage?: (event: { data: unknown }) => void }[] =
    [];
  vi.stubGlobal(
    "Worker",
    class {
      data: unknown;
      terminate() {}
      postMessage(data: unknown) {
        this.data = data;
        jobs.push(this);
      }
    },
  );
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("bank", scene),
      box = (name: string, z: number) => {
        const mesh = CreateBox(name, { size: 4 }, scene);
        mesh.position.z = z;
        mesh.material = new PBRMaterial(name, scene);
        return mesh;
      },
      parts = Array.from({ length: 8 }, (_, i) => ({ mesh: box("hull", i) })),
      motor = parts[7]!.mesh,
      indices = motor.getIndices()!,
      proxy = box("proxy", 0);
    motor.position.z = 12;
    motor.setIndices(Array.from({ length: 6000 }, (_, j) => indices[j % 36]!));
    new ShipSkin(motor.material as PBRMaterial);
    motor.setVerticesData("shipSkin", new Float32Array(48), false, 2);
    motor.metadata = {
      authoredStudy: {
        placementRanges: [
          { object: "hull:0", indexStart: 0, indexCount: 0 },
          { object: "propulsion:main", indexStart: 0, indexCount: 6000 },
        ],
      },
    };
    const jet = { radius: 0.5, nozzleX: 0, nozzleY: -14, height: 1 },
      bank = formationBank(
        root,
        () => parts,
        (mesh) => ({ mesh }),
        (group, parent) => {
          for (const p of group)
            p.mesh.createInstance("instance").parent = parent;
        },
        proxy,
        {
          colour: new Color3(1, 0.5, 0),
          jets: [{ ...jet, id: "mount-main", exhaustX: 0, exhaustY: -1 }],
        },
      ),
      answer = async () => {
        await Promise.resolve();
        const job = jobs.at(-1)!;
        job.onmessage!({ data: bakeHull(job.data) });
      },
      coarse = new TransformNode("coarse", scene),
      ship = new TransformNode("ship", scene),
      whole = CreateBox("whole", {}, scene);
    whole.parent = coarse;
    const a = bank.instance(ship, "a", coarse),
      /** How far aft the ship reaches that is drawn at this size. */
      aft = (level: "proxy" | "hidden") => {
        a.updateMotion(1, 40, level);
        const shown = coarse.getChildMeshes().filter((m) => m.isEnabled());
        expect(shown).toHaveLength(1);
        const source = (shown[0] as InstancedMesh).sourceMesh ?? shown[0];
        return source === whole
          ? "whole"
          : source.getBoundingInfo().boundingBox.maximum.z;
      };
    bank.prepareProxy();
    expect(bank.sources).toHaveLength(0);
    for (let i = 0; i < 40 && !bank.sources.length; i++)
      stepDistantHull(scene, false);
    await answer();
    expect(aft("proxy")).toBeGreaterThan(13.9);
    a.lostMounts(["main"]);
    // The whole one is seen until the other is there.
    expect(aft("proxy")).toBeGreaterThan(13.9);
    expect(jobs).toHaveLength(1);
    await answer();
    expect(jobs).toHaveLength(2);
    expect(aft("proxy")).toBeLessThan(8.3);
    expect(aft("hidden")).toBeLessThan(8.3);
    const meshes = scene.meshes.length;
    a.lostMounts([]);
    expect(aft("hidden")).toBe("whole");
    expect(aft("proxy")).toBeGreaterThan(13.9);
    expect(scene.meshes.length).toBeLessThan(meshes);
  } finally {
    engine.dispose();
    vi.unstubAllGlobals();
  }
});

it("keeps a hull in the picture while the one without a lost part is made", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const parts = Array.from({ length: 8 }, (_, i) => {
      const mesh = CreateBox("hull" + i, {}, scene);
      mesh.material = new PBRMaterial("paint" + i, scene);
      return { mesh };
    });
    const [, turret] = parts;
    turret!.mesh.metadata = {
      authoredStudy: {
        placementRanges: [
          { object: "mount:gun", indexStart: 0, indexCount: 36 },
        ],
      },
    };
    const made: InstancedMesh[] = [];
    let ready = true;
    const bank = formationBank(
      new TransformNode("bank", scene),
      () => parts,
      (mesh) => ({ mesh }),
      (group, parent) => {
        for (const { mesh } of group) {
          const copy = mesh.createInstance("copy");
          copy.parent = parent;
          copy.isReady = () => ready;
          made.push(copy);
        }
      },
    );
    const shown = () =>
      made.filter((copy) => !copy.isDisposed() && copy.isEnabled()).length;
    const ship = bank.instance(new TransformNode("ship", scene), "w");
    for (const px of [300, 180]) {
      ship.lostMounts([]);
      ship.prepareFull(px);
      ship.prepareFull(px);
      const whole = shown();
      expect(whole).toBeGreaterThan(0);
      // The shaders of the new one are not there yet.
      ready = false;
      expect(ship.lostMounts(["gun"])).toBe(true);
      expect(shown()).toBe(whole);
      for (let i = 0; i < 5; i++) {
        ship.prepareFull(px);
        expect(shown()).toBeGreaterThanOrEqual(whole);
      }
      ready = true;
      ship.prepareFull(px);
      // Seven of the eight parts near by; from the helm of another ship still one hull, without the gun.
      expect(shown()).toBe(px > 195 ? 7 : whole);
    }
    ship.lostMounts([]);
    ship.releaseFull();
    expect(made.every((copy) => copy.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});
it("builds the shaders of the single parts before a gun is lost and lights the cut part like the whole one", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const parts = Array.from({ length: 8 }, (_, i) => {
      const mesh = CreateBox("hull" + i, {}, scene);
      mesh.material = new PBRMaterial("paint" + i, scene);
      return { mesh };
    });
    const { mesh } = parts[1]!;
    mesh.setIndices([...mesh.getIndices()!, ...mesh.getIndices()!]);
    mesh.metadata = {
      authoredStudy: {
        placementRanges: [
          { object: "mount:gun", indexStart: 0, indexCount: 36 },
          { object: "hull", indexStart: 36, indexCount: 36 },
        ],
      },
    };
    const rig = moldedLightRig(scene);
    rig.include(parts.map((part) => part.mesh));
    const lights = mesh.lightSources.length;
    const asked = parts.map((part) => vi.spyOn(part.mesh, "isReady"));
    const placed: Mesh[] = [];
    const bank = formationBank(
      new TransformNode("bank", scene),
      () => parts,
      (mesh) => ({ mesh }),
      (group) => placed.push(...group.map((part) => part.mesh)),
    );
    const ship = bank.instance(new TransformNode("ship", scene), "w");
    // From far the parts are one hull.
    ship.prepareFull(180);
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    for (const spy of asked) expect(spy).toHaveBeenCalledWith(true, true);
    ship.lostMounts(["gun"]);
    ship.prepareFull(300);
    const cut = placed.find(({ name }) => name === "hull1:damaged")!;
    expect(cut.lightSources).toHaveLength(lights);
    expect(lights).toBeGreaterThan(1);
  } finally {
    engine.dispose();
  }
});

it("draws a ship that lost a gun and its lamp as one hull and one lamp mesh, on the corners of the whole one", () => {
  const engine = new NullEngine();
  Object.assign(engine.getCaps(), { textureFloat: true, maxTextureSize: 2048 });
  try {
    const scene = new Scene(engine);
    configureShipBatches(scene);
    const range = (object: string, indexStart = 0) => ({
      authoredStudy: {
        placementRanges: [{ object, indexStart, indexCount: 36 }],
      },
    });
    const parts = Array.from({ length: 12 }, (_, i) => {
      const mesh = CreateBox("part" + i, {}, scene),
        lamp = i > 8,
        paint = (mesh.material = new PBRMaterial(
          lamp ? "emit_a@" + i : "paint" + i,
          scene,
        ));
      if (lamp) {
        paint.metadata = { moldedFinish: "emissive" };
        paint.emissiveColor.set(1, 0.5, 0);
        paint.backFaceCulling = false;
        paint.twoSidedLighting = true;
        mesh.sideOrientation = 1;
      }
      if (i === 1 || i === 10) mesh.metadata = range("mount:gun");
      else if (lamp) mesh.metadata = range("hull");
      return { mesh };
    });
    const placed: InstancedMesh[] = [];
    const bank = formationBank(
      new TransformNode("bank", scene),
      () => parts,
      (mesh) => ({ mesh }),
      (group, parent) => {
        for (const { mesh } of group) {
          const copy = mesh.createInstance("copy");
          copy.parent = parent;
          copy.isReady = () => true;
          placed.push(copy);
        }
      },
    );
    const shown = () =>
        placed
          .filter((copy) => !copy.isDisposed() && copy.isEnabled())
          .map(({ sourceMesh }) => sourceMesh),
      triangles = (mesh: Mesh) => {
        const all = mesh.getIndices()!;
        let n = 0;
        for (let i = 0; i < all.length; i += 3)
          if (all[i] !== all[i + 1] || all[i] !== all[i + 2]) n++;
        return n;
      };
    const ship = bank.instance(new TransformNode("ship", scene), "w"),
      other = bank.instance(new TransformNode("other", scene), "v");
    ship.prepareFull(150);
    const whole = shown();
    expect(whole.map(triangles)).toEqual([9 * 12, 3 * 12]);
    ship.lostMounts(["gun"]);
    ship.prepareFull(150);
    ship.prepareFull(150);
    const cut = shown();
    expect(cut.map(triangles)).toEqual([8 * 12, 2 * 12]);
    for (const [i, mesh] of cut.entries()) {
      expect(mesh.material).toBe(whole[i]!.material);
      expect(mesh.getVertexBuffer("position")!.getBuffer()).toBe(
        whole[i]!.getVertexBuffer("position")!.getBuffer(),
      );
    }
    // Its lamps still follow the engines, though no whole ship is there to be seen.
    const glow = (cut[1]!.material as PBRMaterial)
        .emissiveTexture as RawTexture,
      update = vi.spyOn(glow, "update");
    (parts[11]!.mesh.material as PBRMaterial).emissiveColor.set(0, 0, 1);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(update).toHaveBeenCalledOnce();
    // The corners stay when the damaged ship goes.
    ship.lostMounts([]);
    ship.prepareFull(150);
    ship.prepareFull(150);
    expect(cut.every((mesh) => mesh.isDisposed())).toBe(true);
    other.prepareFull(150);
    expect(new Set(shown())).toEqual(new Set(whole));
    for (const mesh of whole)
      expect(mesh.getVertexBuffer("position")!.getBuffer()).toBeTruthy();
    // And a damaged one goes with the design it belongs to.
    ship.lostMounts(["gun"]);
    ship.prepareFull(150);
    const last = shown().filter((mesh) => !whole.includes(mesh));
    expect(last).toHaveLength(2);
    bank.dispose();
    expect(last.every((mesh) => mesh.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("enqueues assembled exterior meshes into the bounded WebGPU pipeline prewarmer on WebGPU (#3266)", () => {
  const engine = new NullEngine();
  Object.defineProperty(engine, "isWebGPU", { value: true });
  (
    engine as unknown as { createRenderPipelineAsync: () => Promise<unknown> }
  ).createRenderPipelineAsync = vi.fn(async () => ({}));
  try {
    const scene = new Scene(engine);
    const prewarmer = createWebGPUPipelinePrewarm(scene);
    const root = new TransformNode("bank", scene);
    const parts = Array.from({ length: 10 }, (_, i) => {
      const mesh = CreateBox("hull" + i, {}, scene);
      mesh.position.x = i * 2;
      mesh.parent = root;
      mesh.material = new PBRMaterial("paint" + i, scene);
      return { mesh };
    });
    const bank = formationBank(
      root,
      () => parts,
      (mesh) => ({ mesh }),
      () => {},
    );
    const ship = bank.instance(new TransformNode("ship", scene), "w");
    ship.prepareFull(180);
    const diag = prewarmer.snapshot();
    expect(diag.queued).toBeGreaterThan(0);
    expect(diag.byTag["ship-bank"].queued).toBeGreaterThan(0);
    ship.releaseFull();
    bank.dispose();
    prewarmer.dispose();
  } finally {
    engine.dispose();
  }
});
