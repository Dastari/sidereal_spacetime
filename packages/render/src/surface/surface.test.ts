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
import { LAYERS } from "./relief-layers";
import { reliefLayer, reliefPictures } from "./relief-file";
import { ShipSurfaces } from "./ship-surfaces";
import { surfaceOf } from "./open-surfaces";
import { tintShipPaint } from "../prefab-ship/ship-palette";
import { surfaceSystem, surfacesWanted } from "./surface-system";
import {
  SURFACE_COLOUR_PLACES,
  SURFACE_PARTS,
  SurfaceStore,
  surfaceTable,
} from "./surface-plugin";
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
    for (const size of [512, 256]) {
      const file = readFileSync(
          new URL(
            `../../../../assets/runtime/surface/r001/relief-${size}.bin`,
            import.meta.url,
          ),
        ),
        bytes = new Uint8Array(file).buffer,
        pictures = reliefPictures(bytes, size);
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
        return () => reliefPictures(copy, size);
      };
      expect(wrong(0, 2)).toThrow("layout 2");
      expect(wrong(1, 20)).toThrow("20 layers");
      expect(wrong(2, 128)).toThrow("size 128");
      expect(wrong(3, 5)).toThrow("cut off");
      expect(() => reliefPictures(bytes.slice(0, -1), size)).toThrow("cut off");
      expect(() => reliefPictures(bytes.slice(0, 7), size)).toThrow("cut off");
    }
    // Two by two tiles of one point: r g above b a.
    const out = new Uint8Array(4);
    reliefLayer([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0], 1, out);
    expect([...out]).toEqual([1, 2, 3, 4]);
  });

  it("loads nothing until it is asked for, and leaves the game alone when the file is missing", async () => {
    expect(surfacesWanted("")).toBe(false);
    expect(surfacesWanted("?surfaces=1")).toBe(true);
    const engine = new NullEngine(),
      scene = new Scene(engine),
      load = vi.fn(() => Promise.reject(Error("lost")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await surfaceSystem(scene, "high", load, false)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(await surfaceSystem(scene, "medium", load, true)).toBeUndefined();
    expect(load).toHaveBeenCalledExactlyOnceWith(256, expect.any(AbortSignal));
    engine.dispose();
  });

  it("never keeps a loading screen waiting", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new NullEngine();
    let stop: AbortSignal | undefined;
    const silent = (_: number, signal?: AbortSignal) => {
      stop = signal;
      return new Promise<never>(() => {});
    };
    // A thread that never answers.
    expect(
      await surfaceSystem(new Scene(engine), "high", silent, true, 20),
    ).toBeUndefined();
    expect(stop!.aborted).toBe(true);
    // The world is closed while the file is on its way.
    const scene = new Scene(engine),
      waiting = surfaceSystem(scene, "high", silent, true, 60_000);
    scene.dispose();
    expect(await waiting).toBeUndefined();
    expect(stop!.aborted).toBe(true);
    engine.dispose();
  });

  const size = 2,
    layers = () => new Uint8Array(size * size * 4 * LAYERS.length),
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

  it("makes nothing on a machine that cannot hold the pictures, and leaves nothing behind", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = () => Promise.resolve({ size, layers: layers() });
    const weak = capable();
    weak.getCaps().textureHalfFloat = false;
    expect(
      await surfaceSystem(new Scene(weak), "high", load, true),
    ).toBeUndefined();
    weak.dispose();
    const engine = capable(),
      scene = new Scene(engine);
    vi.spyOn(engine, "createRawTexture2DArray").mockImplementation(() => {
      throw Error("out of memory");
    });
    expect(await surfaceSystem(scene, "high", load, true)).toBeUndefined();
    expect(scene.textures).toHaveLength(0);
    engine.dispose();
  });

  it("waits for the studio light before it lets go", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = (await surfaceSystem(
        scene,
        "high",
        () => Promise.resolve({ size, layers: layers() }),
        true,
      ))!,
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
        await surfaceSystem(
          scene,
          "high",
          () => Promise.resolve({ size, layers: layers() }),
          true,
        );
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
      store = new SurfaceStore(new Scene(engine), layers(), size),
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
    expect(store.takeParts(1000)).toBe(1);
    expect(store.takeParts(24)).toBeUndefined();
    expect(store.takeParts(23)).toBe(1001);
    // Only what was handed out comes back.
    store.set(1001, { hit: 1 });
    store.freeParts(1, SURFACE_PARTS);
    store.freeParts(1001, 1);
    expect(store.takeParts(1)).toBeUndefined();
    store.freeParts(1, 1000);
    expect(store.takeParts(24)).toBe(1);
    expect(() => store.set(SURFACE_PARTS, { worn: 1 })).not.toThrow();
    engine.dispose();
  });

  it("gives a ship its places back and colours, damages and repairs its parts without another mesh", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = (await surfaceSystem(
        scene,
        "high",
        () => Promise.resolve({ size, layers: layers() }),
        true,
      ))!,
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

    const before = keys[33];
    expect(
      tintShipPaint(mesh, (name) =>
        name === "primary" ? [0.9, 0, 0] : undefined,
      ),
    ).toBe(true);
    expect(keys[33]).not.toBe(before);
    expect(keys[1]).toBe(keys[17]);
    expect(mesh.isVerticesDataPresent("color")).toBe(false);

    // Five ships fit; the sixth keeps the materials of today until one leaves.
    const more = Array.from({ length: 4 }, () =>
      ShipSurfaces.open(system, { of: () => "" }),
    );
    expect(more.every(Boolean)).toBe(true);
    expect(ShipSurfaces.open(system, { of: () => "" })).toBeUndefined();
    ship.dispose();
    ship.dispose();
    expect(ShipSurfaces.open(system, { of: () => "" })).toBeDefined();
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
