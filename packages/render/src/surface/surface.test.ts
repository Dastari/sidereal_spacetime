import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  HIT_MATERIAL,
  SURFACE_MATERIALS,
  surfaceRow,
} from "@sidereal/content/surface-materials";
import { BEFORE_LIGHTS, FUNCTIONS, readers, surfaceCode } from "./surface-code";
import { BEVELS, FAR_BORDER, facesOf, ROUND } from "./piece-faces";
import { SurfaceBatch } from "./surface-batch";
import { wearMap, WEAR_SIZE } from "@sidereal/content/surface-wear";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { reliefLayers } from "../../../../scripts/surface-relief/draw";
import { LAYERS, MARKS, RELIEF_MEANS } from "./relief-layers";
import {
  layerBytes,
  RELIEF_FILES,
  type Relief,
  type ReliefFile,
  reliefLayer,
  reliefPictures,
  shrinkLayer,
} from "./relief-file";
import { ShipSurfaces } from "./ship-surfaces";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { selectionPose } from "../component-preview";
import { sceneSurfaces, surfaceOf, surfaceTier } from "./open-surfaces";
import { QUALITY, setSceneQuality } from "../quality-presets";
import { tintShipPaint } from "../prefab-ship/ship-palette";
import { surfaceSystem, surfacesWanted } from "./surface-system";
import {
  SURFACE_COLOUR_PLACES,
  SURFACE_PARTS,
  surfaceMaterial,
  SurfaceStore,
  type SurfacePlugin,
  surfaceTable,
} from "./surface-plugin";
import { shaderBudget } from "../shader-budget";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { startStudioPrefilter } from "../studio-prefilter";

const square = (z: number, size = 1) => ({
  positions: [0, 0, z, size, 0, z, size, 0, z + size, 0, 0, z + size],
  normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  indices: [0, 1, 2, 0, 2, 3],
});

describe("one material system", () => {
  it("has a surface for every hit effect of today, and rust only on iron", () => {
    for (const [hit, id] of Object.entries(HIT_MATERIAL))
      if (hit !== "shield") expect(surfaceRow(id!)).toBeGreaterThanOrEqual(0);
    const rusty = SURFACE_MATERIALS.filter((m) => m.rust > 0).map((m) => m.id);
    expect(rusty).toEqual([
      "enamel",
      "steel",
      "casting",
      "deckplate",
      "grating",
      "powder",
    ]);
    expect(new Set(SURFACE_MATERIALS.map((m) => m.id)).size).toBe(
      SURFACE_MATERIALS.length,
    );
    expect(surfaceTable()).toHaveLength(SURFACE_MATERIALS.length * 32);
  });

  it("turns one text into both shader languages and leaves nothing of the dialect behind", () => {
    for (const gpu of [false, true]) {
      const code = readers(gpu) + surfaceCode(FUNCTIONS + BEFORE_LIGHTS, gpu);
      expect(code).not.toMatch(
        /\b(F|I|V[234]) \w|\b(FN|FETCH|SAMPLE|LOOP|DDX|DDY|IN)\b|\bV[234]\(/,
      );
      expect(code.split("{").length).toBe(code.split("}").length);
      expect(code).toMatch(
        gpu
          ? /fn surfRow\(column: i32, row: i32\) -> vec4f/
          : /vec4 surfRow\(int column, int row\)/,
      );
      if (gpu)
        expect(code).not.toMatch(/\bfloat\b|\bvec[234]\(|dFdx|texelFetch/);
      expect(code).toMatch(/if \(gap<=0\.0\) \{ break; \}/);
      expect(code).toMatch(/if \(surfMetal>0\.001 \|\| water>0\.001\)/);
      expect(code).toMatch(/if \(abs\(hx\)\+abs\(hy\)>0\.000001\)/);
    }
  });

  const still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    metres = (list: Uint16Array, corner: number) =>
      [...list.slice(corner * 4, corner * 4 + 4)].map(
        (x) => Math.round((x / 65535) * FAR_BORDER * 100) / 100,
      );

  it("finds plates, bevels and round places, and keeps every triangle where it was", () => {
    // A flat plate and a bevel that share two corners, then a strip that bends.
    const positions = [
        ...[0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
        ...[1, -0.02, 1.02, 0, -0.02, 1.02],
        ...[3, 0, 0, 4, 0, 0, 4, 0.2, 1, 3, 0.2, 1],
      ],
      normals = [
        ...Array.from({ length: 4 }, () => [0, 1, 0]).flat(),
        ...[0, 0.7071, 0.7071, 0, 0.7071, 0.7071],
        ...[0, 1, 0, 0, 1, 0, 0, 0.8, -0.6, 0, 0.8, -0.6],
      ],
      indices = [0, 2, 1, 0, 3, 2, 3, 5, 4, 3, 4, 2, 6, 8, 7, 6, 9, 8],
      faces = facesOf(positions, normals, indices),
      plates = [...faces.indices].map((i) => faces.plate[i]!);
    expect([...faces.indices].map((i) => faces.source[i])).toEqual(indices);
    expect(new Set(plates.slice(0, 6)).size).toBe(1);
    expect(plates[0]).toBeGreaterThan(BEVELS);
    expect(plates.slice(6, 12)).toEqual(Array(6).fill(BEVELS));
    expect(plates.slice(12)).toEqual(Array(6).fill(ROUND));
    // Only the two corners that the plate and the bevel share exist twice.
    expect(faces.source).toHaveLength(12);
  });

  it("puts models that are turned, stretched and mirrored into one mesh", () => {
    const batch = new SurfaceBatch(),
      key = { material: 3, first: 5, second: 6, part: 9 },
      // Turned by a quarter, twice as long, and 40 metres away.
      turned = [0, 0, -2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 40, 0, 0, 1],
      mirrored = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(batch.add(square(0), still, key)).toEqual({ index: 0, corner: 0 });
    expect(
      batch.add(square(0), turned, { ...key, part: 10, paint: 1 }),
    ).toEqual({ index: 6, corner: 4 });
    batch.add(square(0), mirrored, key);
    const out = batch.build();
    expect([...out.keys.slice(0, 4)]).toEqual([3, 5, 6, 0]);
    expect([...out.parts.slice(8, 10)]).toEqual([10, 1]);
    expect(metres(out.plates, 0)).toEqual([0, 0, 1, 1]);
    // The plate is one metre by two there, and its first corner lies at the far end of the long side.
    expect(metres(out.plates, 4)).toEqual([0, 2, 1, 0]);
    expect([...out.normals.slice(12, 15)]).toEqual([0, 1, 0]);
    expect([...out.indices.slice(0, 3)]).toEqual([0, 1, 2]);
    expect([...out.indices.slice(12, 15)]).toEqual([8, 10, 9]);
  });

  it("draws relief that repeats without a seam", () => {
    const size = 64,
      all = reliefLayers(size),
      step = (layer: number, x: number, x2: number) => {
        let sum = 0;
        for (let y = 0; y < size; y++) {
          const at = (layer * size + y) * size;
          sum += Math.abs(all[(at + x) * 4 + 2]! - all[(at + x2) * 4 + 2]!);
        }
        return sum / size;
      };
    for (let layer = 0; layer < LAYERS.length; layer++) {
      let inside = 0;
      for (let x = 0; x < size - 1; x++)
        inside = Math.max(inside, step(layer, x, x + 1));
      expect(step(layer, size - 1, 0), LAYERS[layer]).toBeLessThanOrEqual(
        inside * 1.6 + 2,
      );
    }
  });

  it("reads the files the game gets, layer by layer", () => {
    for (const [url, size, count] of [
      ["relief-512", 512, 21],
      ["relief-256", 256, 21],
      ["marks-256", 256, 5],
    ] as const) {
      const file = readFileSync(
          new URL(
            `../../../../assets/runtime/surface/r001/${url}.bin`,
            import.meta.url,
          ),
        ),
        bytes = new Uint8Array(file).buffer,
        pictures = reliefPictures(bytes, size, count);
      expect(
        pictures.every(
          (p) => String.fromCharCode(...p.slice(8, 12)) === "WEBP",
        ),
      ).toBe(true);
      const last = pictures.at(-1)!;
      expect(last.byteOffset + last.byteLength).toBe(bytes.byteLength);
      // A wrong head is found before anything is made of it.
      const wrong = (place: number, value: number) => {
        const copy = bytes.slice(0);
        new DataView(copy).setUint32(place * 4, value, true);
        return () => reliefPictures(copy, size, count);
      };
      expect(wrong(0, 2)).toThrow("layout 2");
      expect(wrong(1, 20)).toThrow("20 layers");
      expect(wrong(2, 128)).toThrow("size 128");
      expect(wrong(3, 5)).toThrow("cut off");
      expect(() => reliefPictures(bytes.slice(0, -1), size, count)).toThrow(
        "cut off",
      );
      expect(() => reliefPictures(bytes.slice(0, 7), size, count)).toThrow(
        "cut off",
      );
    }
    // Two by two tiles of one point: r g above b a.
    const out = new Uint8Array(4);
    reliefLayer([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0], 1, out);
    expect([...out]).toEqual([1, 2, 3, 4]);
    // Four points become one behind them.
    const small = new Uint8Array(layerBytes(2));
    small.set([0, 8, 0, 0, 4, 8, 0, 0, 8, 8, 0, 0, 12, 8, 0, 255]);
    shrinkLayer(small, 2);
    expect([...small.slice(16)]).toEqual([6, 8, 0, 64]);
  });

  it("shows the mean of each drawn layer until the file is there", () => {
    const size = 256,
      all = reliefLayers(size);
    for (const [layer, mean] of RELIEF_MEANS.entries())
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let i = 0; i < size * size; i++)
          sum += all[(layer * size * size + i) * 4 + c]!;
        expect(
          Math.abs(sum / size / size - mean[c]!),
          `${LAYERS[layer]} ${c}`,
        ).toBeLessThan(13);
      }
  });

  const relief = (name: ReliefFile): Relief => ({
      size: RELIEF_FILES[name].size,
      layers: Array.from({ length: name === "marks" ? 5 : 21 }, (_, i) =>
        new Uint8Array(layerBytes(RELIEF_FILES[name].size)).fill(i + 1),
      ),
    }),
    load = (name: ReliefFile) => Promise.resolve(relief(name)),
    capable = () => {
      const engine = new NullEngine(),
        caps = engine.getCaps();
      caps.textureHalfFloat = true;
      caps.texture2DArrayMaxLayerCount = 256;
      // This engine has no pictures with layers.
      vi.spyOn(engine, "createRawTexture2DArray").mockImplementation(
        (_, w, h) => engine.createRawTexture(null, w, h, 5, false, false, 1),
      );
      return engine;
    };

  it("builds at once and lets the relief come later, a layer a picture, into the texture that is there", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(surfacesWanted("")).toBe(true);
    expect(surfacesWanted("?surfaces=0")).toBe(false);
    const engine = capable(),
      scene = new Scene(engine),
      put = vi.fn();
    let come!: (relief: Relief) => void, fail!: (error: Error) => void;
    const late = vi.fn(
      (_: ReliefFile, _stop?: AbortSignal) =>
        new Promise<Relief>((done, failed) => ([come, fail] = [done, failed])),
    );
    expect(surfaceSystem(scene, "medium", late, false)).toBeUndefined();
    expect(late).not.toHaveBeenCalled();
    // The file never answers, and still the ship is there with its colours.
    const { store } = surfaceSystem(scene, "medium", late, true)!,
      { relief: picture } = store,
      held = (store as unknown as { held: Uint8Array }).held,
      frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    expect([...held.slice(0, 4)]).toEqual(RELIEF_MEANS[0]);
    const sent = vi.fn();
    Object.assign(engine, { updateTextureData: sent });
    frame();
    sent.mockClear();
    store.colour(0, [1, 0, 0]);
    frame();
    frame();
    expect(sent).toHaveBeenCalledOnce();

    // Lost: the next ship asks again, and only then.
    fail(Error("lost"));
    await new Promise((done) => setTimeout(done));
    surfaceSystem(scene, "medium", late, true);
    surfaceSystem(scene, "medium", late, true);
    expect(late.mock.calls.map(([name]) => name)).toEqual([256, 256]);
    Object.defineProperties(engine, {
      isWebGPU: { value: true },
      _device: { value: { queue: { writeTexture: put } } },
    });
    Object.assign(picture.getInternalTexture()!, {
      _hardwareTexture: { underlyingResource: {} },
    });
    come(relief(256));
    await new Promise((done) => setTimeout(done));
    for (let i = 1; i <= 2; i++) {
      frame();
      // All sizes of one layer.
      expect(put).toHaveBeenCalledTimes(9 * i);
    }
    expect(put.mock.lastCall![0]).toMatchObject({
      mipLevel: 8,
      origin: { z: 1 },
    });
    for (let i = 0; i < 40; i++) frame();
    expect(put).toHaveBeenCalledTimes(9 * LAYERS.length);
    expect(held.at(-1)).toBe(LAYERS.length);
    expect(store.relief).toBe(picture);
    // The world is closed: whatever is still on its way ends.
    const signal = late.mock.lastCall![1]!;
    scene.dispose();
    await new Promise((done) => setTimeout(done, 30));
    expect(signal.aborted).toBe(true);
    engine.dispose();
  });

  it("puts a layer into its texture on WebGL without touching the program that is drawing", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      bind = vi.fn(),
      { store } = surfaceSystem(scene, "medium", load, true)!,
      gl = { TEXTURE_2D_ARRAY: 7, texSubImage3D: vi.fn() };
    Object.assign(engine, {
      ...{ _gl: gl, _bindTextureDirectly: bind, _unpackFlipY: vi.fn() },
    });
    await new Promise((done) => setTimeout(done));
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(gl.texSubImage3D).toHaveBeenCalledTimes(9);
    expect(bind.mock.calls).toEqual([
      [7, store.relief.getInternalTexture(), true],
      [7, null],
    ]);
    engine.dispose();
  });

  it("spares a phone the large file on every step, and defaults surfaces off on low and phones unless ?surfaces=1", () => {
    expect(surfaceTier("medium", true)).toBe("low");
    expect(surfaceTier("medium", false)).toBe("medium");
    expect(surfaceTier("ultra", false)).toBe("high");
    expect(surfacesWanted("", "high", false)).toBe(true);
    expect(surfacesWanted("", "medium", false)).toBe(true);
    expect(surfacesWanted("", "low", false)).toBe(false);
    expect(surfacesWanted("", "high", true)).toBe(false);
    expect(surfacesWanted("?surfaces=1", "low", false)).toBe(true);
    expect(surfacesWanted("?surfaces=1", "low", true)).toBe(true);
    expect(surfacesWanted("?surfaces=0", "high", false)).toBe(false);
  });

  it("keeps the choice of the first ship when another graphics step is chosen while playing", () => {
    vi.stubGlobal("location", { search: "" });
    const engine = new NullEngine();
    try {
      for (const [first, then, wanted] of [
        ["low", "high", false],
        ["high", "low", true],
      ] as const) {
        const scene = new Scene(engine);
        setSceneQuality(scene, QUALITY[first]);
        expect(sceneSurfaces(scene).wanted).toBe(wanted);
        setSceneQuality(scene, QUALITY[then]);
        expect(sceneSurfaces(scene)).toEqual({ tier: first, wanted });
      }
    } finally {
      engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("drops relief anisotropy to 1 on low tier and keeps 8 on high", () => {
    const engine = capable(),
      lowStore = new SurfaceStore(new Scene(engine), "marks"),
      highStore = new SurfaceStore(new Scene(engine), 512);
    expect(lowStore.relief.anisotropicFilteringLevel).toBe(1);
    expect(highStore.relief.anisotropicFilteringLevel).toBe(8);
    engine.dispose();
  });

  it("fetches the marks of use on the lowest step only when something is worn or hurt", () => {
    const engine = capable(),
      asked = vi.fn(load),
      { store } = surfaceSystem(new Scene(engine), "low", asked, true)!;
    store.set(store.takePart(), {});
    expect(asked).not.toHaveBeenCalled();
    store.set(1, { hit: 0.5 });
    store.set(1, { hit: 0.6 });
    expect(asked).toHaveBeenCalledExactlyOnceWith(
      "marks",
      expect.any(AbortSignal),
    );
    expect(store.relief.getInternalTexture()).toBeTruthy();
    expect(MARKS).toHaveLength(5);
    // Soot of a fire is one of them.
    const other = vi.fn(load),
      fire = surfaceSystem(new Scene(engine), "low", other, true)!.store;
    fire.burn(0, []);
    expect(other).not.toHaveBeenCalled();
    fire.burn(0, [{ x: 0, z: 0, strength: 1, seed: 0, room: [-1, 1, -1, 1] }]);
    expect(other).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it("makes nothing on a machine that cannot hold the pictures, and leaves nothing behind", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const weak = capable();
    weak.getCaps().textureHalfFloat = false;
    expect(surfaceSystem(new Scene(weak), "high", load, true)).toBeUndefined();
    weak.dispose();
    const engine = capable(),
      scene = new Scene(engine);
    vi.spyOn(engine, "createRawTexture2DArray").mockImplementation(() => {
      throw Error("out of memory");
    });
    expect(surfaceSystem(scene, "high", load, true)).toBeUndefined();
    expect(scene.textures).toHaveLength(0);
    engine.dispose();
  });

  it("waits for the studio light before it lets go", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = surfaceSystem(scene, "high", load, true)!,
      gone = vi.spyOn(system.store, "dispose"),
      settled = startStudioPrefilter(scene);
    system.dispose();
    system.dispose();
    await Promise.resolve();
    expect(gone).not.toHaveBeenCalled();
    settled();
    await new Promise((done) => setTimeout(done));
    expect(gone).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it("keeps a closed world until its light tables are there, but not when the engine closes", async () => {
    const engine = capable(),
      open = async () => {
        const scene = new Scene(engine);
        surfaceSystem(scene, "high", load, true);
        let ready = false;
        scene.environmentBRDFTexture = {
          isReady: () => ready,
          dispose() {},
        } as never;
        return { scene, light: () => (ready = true) };
      };
    const { scene, light } = await open();
    scene.dispose();
    await new Promise((done) => setTimeout(done, 30));
    expect(scene.isDisposed).toBe(false);
    light();
    await new Promise((done) => setTimeout(done, 30));
    expect(scene.isDisposed).toBe(true);
    const last = await open();
    last.scene.dispose();
    engine.dispose();
    expect(last.scene.isDisposed).toBe(true);
  });

  it("says when its places are taken instead of failing or painting another ship", () => {
    const engine = capable(),
      store = new SurfaceStore(new Scene(engine), "marks"),
      colours = store as unknown as { colours: Float32Array };
    // Two dark blues that are close together stay two.
    expect(store.colour(0, [0.0021, 0.0021, 0.0102])).toBe(0);
    expect(store.colour(0, [0.0024, 0.0021, 0.0106])).toBe(1);
    for (let i = 2; i < SURFACE_COLOUR_PLACES; i++)
      expect(store.colour(0, [i / 254, 0, 0])).toBe(i);
    expect(store.colour(0, [0.5, 0.5, 0.5])).toBeUndefined();
    // The next ship has a row of its own.
    expect(store.colour(1, [0.5, 0.5, 0.5])).toBe(0);
    const before = colours.colours.slice();
    store.repaint(0, 256, [9, 9, 9]);
    store.repaint(8, 0, [9, 9, 9]);
    expect(colours.colours).toEqual(before);
    // Whoever gets no place of its own shows nothing, instead of what happened to another part.
    for (let i = 1; i < SURFACE_PARTS; i++) expect(store.takePart()).toBe(i);
    expect(store.takePart()).toBe(0);
    const { marks } = store as unknown as { marks: Uint8Array };
    store.set(0, { hit: 1 });
    expect(marks.some(Boolean)).toBe(false);
    store.set(700, { hit: 1 });
    store.freePart(700);
    store.freePart(0);
    expect(marks.some(Boolean)).toBe(false);
    expect(store.takePart()).toBe(700);
    expect(store.takePart()).toBe(0);
    expect(() => store.set(SURFACE_PARTS, { worn: 1 })).not.toThrow();
    engine.dispose();
  });

  it("gives a ship its places back and colours, damages and repairs its parts without another mesh", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = surfaceSystem(scene, "high", load, true)!,
      ship = ShipSurfaces.open(system, {
        of: (object) => (object.startsWith("FLOOR_hall") ? "hall" : "lounge"),
      })!,
      batch = ship.start(),
      add = (object: string, piece: string, paint: string) =>
        batch.add(square(0), still, {
          ...{ object, piece, paint, family: "plastic-dark" },
          colour: [0.1, 0.1, 0.2],
        });
    add("FLOOR_hall_1", "floor.plate", "deck");
    add("FLOOR_lounge_1", "floor.plate", "deck");
    expect(add("mount:gun", "module.gun.sm", "primary")).toBe(12);
    const mesh = batch.mesh("ship"),
      { keys } = surfaceOf(mesh)!,
      marks = (system.store as unknown as { marks: Uint8Array }).marks,
      partOf = (corner: number) =>
        Math.round(mesh.getVerticesData("surfacePart")![corner * 2]! * 65535);
    // Grips in the hall, a smooth floor in the lounge.
    expect(keys[0]).toBe(surfaceRow("deckplate"));
    expect(keys[16]).toBe(surfaceRow("polymer"));
    expect(ship.names).toEqual(["room:hall", "room:lounge", "mount:gun"]);

    ship.damage(new Map([["mount:gun", 0.5]]));
    const gun = partOf(8) * 8;
    expect(marks[gun + 3]).toBeGreaterThan(100);
    expect(marks.slice(partOf(0) * 8, partOf(0) * 8 + 8)).toEqual(
      new Uint8Array(8),
    );
    ship.damage(new Map());
    expect(marks.slice(gun, gun + 8)).toEqual(new Uint8Array(8));

    // The small picture of a part in its card gets the paint, as the material has none.
    const [part] = selectionPose(
      [{ mesh, vertices: mesh.getIndices()! }],
      new TransformNode("root", scene),
      false,
    ).geometry();
    expect([...part!.paint!.data.subarray(32, 36)]).toEqual(
      [0.1, 0.1, 0.2, 1].map((x) => expect.closeTo(x, 5)),
    );

    const before = keys[33];
    expect(
      tintShipPaint(mesh, (name) =>
        name === "primary" ? [0.9, 0, 0] : undefined,
      ),
    ).toBe(true);
    expect(keys[33]).not.toBe(before);
    expect(keys[1]).toBe(keys[17]);
    expect(mesh.isVerticesDataPresent("color")).toBe(false);

    // Eight ships fit; the ninth keeps the materials of today until one leaves.
    const more = Array.from({ length: 7 }, () =>
      ShipSurfaces.open(system, { of: () => "" }),
    );
    expect(more.every(Boolean)).toBe(true);
    expect(ShipSurfaces.open(system, { of: () => "" })).toBeUndefined();
    ship.dispose();
    ship.dispose();
    expect(ShipSurfaces.open(system, { of: () => "" })).toBeDefined();
    engine.dispose();
  });

  it("frees the places of parts that a rebuilt ship no longer has, and only those", () => {
    const engine = capable(),
      system = surfaceSystem(new Scene(engine), "high", load, true)!,
      rooms = { of: () => "hall" },
      ship = ShipSurfaces.open(system, rooms)!,
      built = (...objects: string[]) => {
        const batch = ship.start();
        for (const object of objects)
          batch.add(square(0), still, {
            ...{ object, piece: "floor.plate", paint: "deck" },
            ...{ family: "plastic-dark", colour: [0.1, 0.1, 0.2] },
          });
        return batch.mesh("ship");
      },
      old = built("mount:sold", "mount:both"),
      kept = built("mount:kept"),
      free = vi.spyOn(system.store, "freePart");
    ship.share(rooms);
    const next = built("mount:both", "mount:new"),
      // Still being put together while the old view goes.
      late = ship.start();
    late.add(square(0), still, {
      ...{ object: "mount:late", piece: "floor.plate", paint: "deck" },
      ...{ family: "plastic-dark", colour: [0.1, 0.1, 0.2] },
    });
    old.dispose();
    ship.dispose();
    expect(ship.names).toEqual([
      "mount:both",
      "mount:kept",
      "mount:new",
      "mount:late",
    ]);
    expect(free).toHaveBeenCalledOnce();
    expect([kept, next].every((mesh) => !mesh.isDisposed())).toBe(true);
    // And when nothing comes of that.
    ship.share(rooms);
    late.drop();
    ship.dispose();
    expect(ship.names).not.toContain("mount:late");
    engine.dispose();
  });

  it("lets go of the material of a room that is built again, but not while another batch still needs it", () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = surfaceSystem(scene, "high", load, true)!,
      ship = ShipSurfaces.open(system, { of: () => "hall" })!,
      like = { backFaceCulling: true, twoSidedLighting: false },
      build = (lamps: string) => {
        const material = ship.material(lamps, like),
          batch = ship.start("solid", material);
        return {
          ...{ material, drop: batch.drop },
          mesh: () => {
            batch.add(square(0), still, {
              ...{ object: "FLOOR_hall", piece: "floor.plate", paint: "deck" },
              ...{ family: "plastic-dark", colour: [0.1, 0.1, 0.2] },
            });
            return batch.mesh("ship");
          },
        };
      },
      kept = (m: PBRMaterial) => scene.materials.includes(m),
      count = scene.materials.length;
    const old = build("room 1"),
      mesh = old.mesh(),
      next = build("room 1");
    expect(next.material).toBe(old.material);
    mesh.dispose();
    expect(kept(old.material)).toBe(true);
    next.mesh().dispose();
    // Nothing more to let go of.
    next.drop();
    expect(kept(old.material)).toBe(false);
    build("room 2").drop();
    expect(scene.materials).toHaveLength(count);
    const last = build("room 3").mesh();
    ship.dispose();
    expect(() => last.dispose()).not.toThrow();
    engine.dispose();
  });

  it("asks for no shader while the ship behind the loading screen is dark", () => {
    const engine = capable(),
      scene = new Scene(engine),
      { store } = surfaceSystem(scene, "low", load, true)!,
      plugin = surfaceMaterial(store, "low").pluginManager!.getPlugin(
        "Surface",
      ) as SurfacePlugin,
      budget = shaderBudget(scene),
      ready = () => plugin.isReadyForSubMesh();
    // The pictures of this engine never come.
    vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
    // A page without a loading screen.
    expect(ready()).toBe(true);
    budget.cover(true);
    expect(ready()).toBe(false);
    budget.light(true);
    expect(ready()).toBe(true);
    budget.light(false);
    expect(ready()).toBe(false);
    budget.cover(false);
    expect(ready()).toBe(true);
    engine.dispose();
  });

  it("draws the wear of a place with soft borders and leaves the rest of the look alone", () => {
    const { points } = wearMap(
        {
          look: { worn: 0.2, dirt: 0.4 },
          areas: [
            {
              look: { worn: 1 },
              shape: {
                way: [
                  [0, 32],
                  [64, 32],
                ],
                wideM: 16,
              },
              softM: 8,
            },
          ],
        },
        [0, 0, 64, 64],
      ),
      at = (zM: number, kind: number) =>
        points[(zM * 2 * WEAR_SIZE + WEAR_SIZE / 2) * 4 + kind]! / 255;
    expect(at(4, 0)).toBeCloseTo(0.2, 2);
    expect(at(32, 0)).toBeCloseTo(1, 2);
    expect(at(24, 0)).toBeGreaterThan(0.45);
    expect(at(24, 0)).toBeLessThan(0.75);
    expect(at(32, 3)).toBeCloseTo(0.4, 2);
    expect(at(32, 1)).toBe(0);
  });
});
