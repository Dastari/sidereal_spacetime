import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  canopyUV,
  coatingUV,
  fittingUV,
  liningUV,
  orbitalSurface,
  panelUV,
  satinCoating,
} from "./orbital-surface";

it("keeps coating registration deterministic, inset and varied across a row", () => {
  const placement = (x: number) => [
    [1, 0, 0, x],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const corners = [0, 0, 1, 1];
  const uv = panelUV(corners, placement(0));
  expect(uv).toEqual(panelUV(corners, placement(0)));
  expect(Math.min(...uv)).toBeGreaterThan(0);
  expect(Math.max(...uv)).toBeLessThan(0.25);
  expect(
    new Set(
      Array.from({ length: 32 }, (_, i) =>
        panelUV(corners, placement(i)).join(),
      ),
    ).size,
  ).toBeGreaterThan(8);
  expect(corners).toEqual([0, 0, 1, 1]);
});

it("shares coating maps across batches, preserves unwrapped and signal materials", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const maps = new Uint8Array(512 * 512 * 12);
    const apply = orbitalSurface(scene, maps);
    const a = new PBRMaterial("primary", scene),
      b = new PBRMaterial("deck", scene);
    const mesh = new Mesh("deck", scene);
    apply(mesh, a);
    expect(a.bumpTexture).toBeNull();
    mesh.setVerticesData("uv", [0, 0, 1, 0, 0, 1]);
    apply(mesh, a);
    orbitalSurface(scene, maps)(mesh, b);
    expect(a.bumpTexture).toBeTruthy();
    expect(a.bumpTexture).toBe(b.bumpTexture);
    expect(a.albedoTexture).toBe(b.albedoTexture);
    expect(a.metallicTexture).toBe(b.metallicTexture);
    expect(a.useParallax).toBe(true);
    const signal = new PBRMaterial("emit_a", scene);
    apply(mesh, signal);
    expect(signal.bumpTexture).toBeNull();
    expect(() => orbitalSurface(scene, maps.subarray(1))).toThrow(/atlas/);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("keeps the glass treatment continuous across unequal and reversed pane sockets", () => {
  const vertices = [0.03, 0.43, 0, 0.97, 0.94, 0.16];
  const pane = (x: number, dx: number, dy = 0) =>
    canopyUV(vertices, [
      [dx, 0, 0, x],
      [dy, 0, 0, 1],
    ]);
  const left = pane(-2, 1.5);
  expect(left[2]).toBeCloseTo(pane(-0.5, 1)[0]);
  expect(left[2]).toBeCloseTo(pane(0.5, -1)[2]);
  expect([left[1], left[3]]).toEqual([0, 1]);
  expect(pane(0, 1, -1)[2]).not.toBeCloseTo(pane(0, 1, -1)[0]);
  expect(
    canopyUV(
      [0, 0, 0],
      [
        [1, 0, 0, 0],
        [0, 0, 0, 0],
      ],
    ),
  ).toEqual([0, 0]);
});

it("shares a single glass map per scene and preserves other surfaces", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const mesh = new Mesh("pane", scene);
    mesh.setVerticesData("uv", [0, 0, 1, 0, 0, 1]);
    const apply = orbitalSurface(scene, new Uint8Array(512 * 512 * 12));
    const a = new PBRMaterial("glass_canopy", scene),
      b = new PBRMaterial("glass_canopy", scene);
    apply(mesh, a);
    apply(mesh, b, "flight");
    expect(b.alpha).toBeGreaterThan(a.alpha);
    expect(a.emissiveTexture?.name).toBe("Orbital/laminate");
    expect(b.emissiveTexture).toBe(a.emissiveTexture);
    expect(a.emissiveTexture?.wrapU).not.toBe(a.emissiveTexture?.wrapV);
    expect(a.bumpTexture).toBeNull();
    expect(a.backFaceCulling).toBe(true);
    const screen = new PBRMaterial("emit_a", scene);
    apply(mesh, screen);
    expect(screen.emissiveTexture).toBeNull();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("keeps metre-scale, mirrored and off-centre furniture off neighbouring coating cells", () => {
  expect(fittingUV([0, 0, 1, 1])).toEqual([0.0625, 0.0625, 0.1875, 0.1875]);
  const uv = fittingUV([-1, 1.5, 2.5, -0.5, 1, 0.5]);
  expect(uv.every((v) => v >= 32 / 512 && v <= 96 / 512)).toBe(true);
  expect((uv[2] - uv[0]) / (uv[1] - uv[3])).toBe(1.75);
  expect(fittingUV([])).toEqual([]);
});

it("keeps both cabin finishes isolated from outside faces of one shared material", () => {
  const uv = [0, 0, 1, 1, 0, 0, 1, 1];
  const pos = [0, 0, 0.2, 1, 1, 0.2, 0, 0, -0.2, 1, 1, -0.2];
  const cells = new Set<number>();
  for (let i = -20; i < 20; i++) {
    const m = [
      [1, 0, 0, i],
      [0, 1, 0, 1],
      [0, 0, 1, 0],
    ];
    const outer = panelUV(uv, m),
      mixed = liningUV(uv, pos, m, true);
    const tile = (coords: number[], offset: number) =>
      Math.floor(coords[offset] * 4) + 4 * Math.floor(coords[offset + 1] * 4);
    expect([11, 15]).not.toContain(tile(outer, 0));
    for (const piece of ["hull.straight.a", "belt.navy", "belt.exchanger"]) {
      expect(coatingUV(piece, "primary", uv, pos, m)).toEqual(mixed);
      expect(coatingUV(piece, "accent", uv, pos, m)).toEqual(outer);
    }
    expect(mixed.slice(4)).toEqual(outer.slice(4));
    expect(tile(mixed, 0)).toBe(tile(mixed, 2));
    cells.add(tile(mixed, 0));
    const partition = liningUV(uv, pos, m, false);
    expect(partition.slice(0, 4)).toEqual(partition.slice(4));
  }
  expect(cells).toEqual(new Set([11, 15]));
});

it("keeps exposed bevels on the polished field through mirroring without imprinting the cabin", () => {
  const uv = [-0.24, 0.25, 4, 1, 0.3, 0.4, 0.3, 0.6];
  const pos = [0, 0, -0.2, 0, 1, -0.2, 0, 1, -0.2, 0, 1, 0.2];
  const chamfer = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const normals = [...chamfer, ...chamfer, 0, 0, -1, ...chamfer];
  for (const direction of [-1, 1]) {
    const transform = [
      [direction, 0, 0, 0],
      [0, 1, 0, 1],
      [0, 0, 1, 0],
    ];
    const base = liningUV(uv, pos, transform, true);
    const coated = coatingUV(
      "belt.keel",
      "primary",
      uv,
      pos,
      transform,
      normals,
    );
    expect(coated.slice(4)).toEqual(base.slice(4));
    for (const i of [0, 2]) {
      expect(coated[i] * 512).toBeGreaterThanOrEqual(32);
      expect(coated[i] * 512).toBeLessThanOrEqual(96);
      expect(coated[i + 1] * 512).toBeGreaterThanOrEqual(416);
      expect(coated[i + 1] * 512).toBeLessThanOrEqual(480);
    }
    expect(coated[0]).toBeLessThan(coated[2]);
    expect(coated[1]).toBeLessThan(coated[3]);
    expect(
      coatingUV("module.crew-bunk.sm", "primary", uv, pos, transform, normals),
    ).toEqual(fittingUV(uv));
  }
});

it("preserves the source, occlusion, seals and ceramic while separating paint from edge gloss", () => {
  const offset = (cell: number) =>
    ((cell % 4) * 128 + Math.floor(cell / 4) * 128 * 512) * 4;
  const orm = new Uint8Array(512 * 512 * 4);
  const paint = [255, 125, 46, 255],
    gasket = [0, 200, 112, 255];
  for (const c of [0, 11, 12, 15]) orm.set(paint, offset(c));
  orm.set(gasket, 4);
  const coated = satinCoating(orm);
  const read = (i: number) => Array.from(coated.subarray(i, i + 4));
  expect(Array.from(orm.subarray(0, 4))).toEqual(paint);
  expect(read(4)).toEqual(gasket);
  for (const c of [11, 15]) expect(read(offset(c))).toEqual(paint);
  const flat = read(0),
    edge = read(offset(12));
  expect(flat[1]).toBeLessThan(paint[1]);
  expect(edge[1]).toBeLessThan(flat[1]);
  expect(edge[2]).toBeGreaterThan(flat[2]);
  expect(edge[0]).toBe(paint[0]);
  expect(edge[3]).toBe(paint[3]);
});
