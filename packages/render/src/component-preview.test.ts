import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  createComponentPreview,
  prepareComponentPreview,
  selectionPose,
} from "./component-preview";
import { componentRaster, drawComponent } from "./component-preview-raster";
import { orbitalSurface } from "./prefab-ship/orbital-surface";
import { tintShipPaint } from "./prefab-ship/ship-palette";

test("a coated ship batch keeps the navy casing and red cap in the portrait", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("deck", scene),
      mesh = new Mesh("reactor", scene),
      material = new PBRMaterial("accent", scene);
    mesh.material = material;
    mesh.setVerticesData(
      "position",
      [-1, 1, 0, 1, 1, 0, 1, -1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0],
    );
    mesh.setVerticesData("uv", new Float32Array(12));
    mesh.setIndices([0, 1, 2, 3, 4, 5]);
    mesh.metadata = {
      paintSpans: [
        { start: 0, name: "secondary", colour: [0.034, 0.037, 0.085] },
        { start: 3, name: "accent", colour: [0.3, 0.017, 0.045] },
      ],
    };
    orbitalSurface(scene, new Uint8Array(512 * 512 * 12).fill(255))(
      mesh,
      material,
    );
    tintShipPaint(mesh, () => undefined);
    const select = () =>
      selectionPose([{ mesh, vertices: mesh.getIndices()! }], root, false);
    const pose = select();
    expect(material.albedoTexture).toBeTruthy();
    expect(pose.prints).toHaveLength(0);
    const pixels = componentRaster([...pose.geometry()])({
      turns: 0,
      frame: pose.frame(),
      prints: pose.prints,
    });
    let navy = 0,
      red = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 2] > pixels[i] + 12 && pixels[i] < 100) navy++;
      if (pixels[i] > pixels[i + 2] * 1.5) red++;
    }
    expect(navy).toBeGreaterThan(1000);
    expect(red).toBeGreaterThan(1000);

    // A raw texture can also carry real artwork, such as the slats of a shutter.
    material.albedoTexture = RawTexture.CreateRGBATexture(
      new Uint8Array(4),
      1,
      1,
      scene,
    );
    expect(select().prints).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});

test("a picture shows the front of a piece, and what stands behind its glass", () => {
  const wall = (z: number, half: number) => [
    ...[-half, 0, z, half, 0, z, half, 1, z],
    ...[-half, 0, z, half, 1, z, -half, 1, z],
  ];
  // A red back towards the stern, a blue thing in the middle, clear glass at the bow side.
  const positions = new Float32Array([
      ...wall(0.1, 1),
      ...wall(0, 0.8),
      ...wall(-0.1, 1),
    ]),
    colors = new Float32Array(18),
    cover = new Float32Array([1, 1, 1, 1, 0.2, 0.2]);
  for (const at of [0, 3]) colors[at] = 1;
  for (const at of [6, 9]) colors[at + 2] = 1;
  const middle = (turns: number, more: number[] = []) => {
    const shape = new Float32Array([...positions, ...more]);
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    drawComponent(
      shape,
      new Float32Array([...colors, ...more.map(() => 0)]),
      new Float32Array(shape.length),
      pixels,
      new Float32Array(544 * 288),
      turns,
      cover,
    );
    const at = (144 * 544 + 272) * 4;
    return [...pixels.subarray(at, at + 4)];
  };
  const [frontRed, , frontBlue, solid] = middle(0);
  expect(frontBlue).toBeGreaterThan(frontRed + 60);
  expect(solid).toBe(255);
  // A board of a door that is not there in this view is one point at the middle of the ship.
  expect(middle(0, Array(9).fill(40))).toEqual([
    frontRed,
    expect.any(Number),
    frontBlue,
    solid,
  ]);
  const [backRed, , backBlue] = middle(2);
  expect(backRed).toBeGreaterThan(backBlue + 60);
});

test("a poster shows its print, and nothing where the print is clear", () => {
  // One flat board towards the bow; the left half of its picture is red, the right half clear.
  const at = [-1, 1, 0, 1, 1, 0, 1, -1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0],
    data = [255, 0, 0, 255, 0, 0, 255, 0];
  const look = (cutOut: boolean) => {
    const pixels = new Uint8ClampedArray(544 * 288 * 4);
    drawComponent(
      new Float32Array(at),
      new Float32Array(6).fill(1),
      new Float32Array(18),
      pixels,
      new Float32Array(544 * 288),
      0,
      undefined,
      [
        {
          first: 0,
          count: 2,
          shine: [1, 1, 1, 0.7, 0.7, 0.7],
          print: {
            uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]),
            paint: { width: 2, height: 1, data },
            glow: { width: 2, height: 1, data },
            cutOut,
          },
        },
      ],
    );
    const seen = { red: 0, blue: 0, white: 0 };
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      const [red, green, blue] = pixels.subarray(i, i + 3);
      if (green! > 128) seen.white++;
      else if (red! > blue!) seen.red++;
      else seen.blue++;
    }
    return seen;
  };
  const whole = look(false);
  expect(whole.white).toBe(0);
  expect(whole.red).toBeGreaterThan(1000);
  expect(whole.blue).toBeGreaterThan(1000);
  expect(look(true)).toEqual({ ...whole, blue: 0 });
});

test("the worker keeps the geometry while a part moves, changes tint and gets a print", () => {
  const points = new Float32Array([-1, 1, 0, 1, 1, 0, 1, -1, 0]);
  const part = {
    points,
    indices: new Uint32Array([0, 1, 2]),
    paint: {
      data: new Uint8Array(12).fill(255),
      format: [4, 5121, 0, 4, true, 3] as const,
    },
  };
  const render = componentRaster([part, part]);
  const pose = (x: number, red: number) => ({
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
    tint: [red, 0, 0, 0, 0, 0, 1],
  });
  const first = render({ turns: 0, frame: [pose(0, 1), pose(0, 1)] });
  const red = (pixels: Uint8ClampedArray) =>
    pixels.filter((v, i) => i % 4 === 0 && v > 100).length;
  const before = red(first);
  expect(before).toBeGreaterThan(0);
  const moved = render({
    turns: 0,
    frame: [pose(0, 0), pose(3, 1)],
    pixels: first,
  });
  expect(moved).toBe(first);
  expect(red(moved)).toBeLessThan(before);
  expect(red(moved)).toBeGreaterThan(0);
  const clear = render({
    turns: 0,
    frame: [pose(0, 0), pose(3, 1)],
    prints: [
      {
        part: 1,
        print: {
          cutOut: true,
          paint: { width: 1, height: 1, data: [255, 255, 255, 0] },
        },
      },
    ],
  });
  expect(red(clear)).toBe(0);
});

test("a warm portrait worker discards the last selection and ignores a late reply", () => {
  const postMessage = vi.fn(),
    terminate = vi.fn(),
    putImageData = vi.fn();
  const start = vi.fn();
  let finish!: () => void;
  class WorkerStub {
    constructor() {
      start();
    }
    postMessage = postMessage;
    terminate = terminate;
    onmessage?: (e: unknown) => void;
  }
  const scene = {
    onDisposeObservable: { addOnce: (f: () => void) => (finish = f) },
  } as unknown as Scene;
  vi.stubGlobal("Worker", WorkerStub);
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ putImageData }) }),
  });
  vi.stubGlobal("ImageData", class {});
  try {
    prepareComponentPreview(scene);
    expect(start).toHaveBeenCalledTimes(1);
    const make = () =>
      createComponentPreview(scene, {
        positions: new Float32Array(9),
        colors: new Float32Array(9),
        revision: 0,
      });
    const first = make();
    first.read(vi.fn());
    first.dispose();
    expect(postMessage).toHaveBeenNthCalledWith(2, null);
    const next = make();
    const refresh = vi.fn();
    expect(next.read(refresh)).toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
    const reply = (i: number) =>
      (postMessage.mock.contexts[i] as WorkerStub).onmessage!({
        data: {
          selection: postMessage.mock.calls[i]![0].selection,
          pixels: new Uint8ClampedArray(4),
        },
      });
    reply(0);
    expect(putImageData).not.toHaveBeenCalled();
    expect(next.read(refresh)).toBeUndefined();
    reply(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(next.read(refresh)).toBeDefined();
    expect(putImageData).toHaveBeenCalledOnce();
    next.dispose();
    finish();
    expect(terminate).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
