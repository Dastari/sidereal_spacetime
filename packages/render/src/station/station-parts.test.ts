import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createStationGeometry, STATION_PART_M } from "./geometry";
import { createStationView } from "./station-view";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";

const folder = new URL(
  "../../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
/** The stand-in shapes are single boxes as long as a wall; the kit's are not. */
const kitPieces = () =>
  stationKitPieces(
    createStationKit(
      ["structure", "ways", "services", "hull", "roof", "docks"].flatMap(
        (group) => {
          const { buffer, byteOffset, byteLength } = readFileSync(
            new URL(`${group}.glb`, folder),
          );
          return readStationKitFile(
            buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer,
          );
        },
      ),
    ),
  );

const setup = () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return { engine, scene };
};
/** Every corner of every triangle with all that is drawn of it, sorted. */
const corners = (meshes: readonly Mesh[]) =>
  meshes
    .flatMap((mesh) => {
      const data = (
        [
          ["position", 3],
          ["normal", 3],
          ["uv", 2],
          ["uv2", 2],
          ["color", 4],
        ] as const
      ).map(
        ([kind, size]) =>
          [Array.from(mesh.getVerticesData(kind)!), size] as const,
      );
      const index = Array.from(mesh.getIndices()!),
        out: string[] = [];
      for (let i = 0; i < index.length; i += 3)
        out.push(
          index
            .slice(i, i + 3)
            .map((v) =>
              data
                .map(([d, n]) => d.slice(v * n, (v + 1) * n).join())
                .join("|"),
            )
            .join("/"),
        );
      return out;
    })
    .sort();
/** Longest side of the bounds in a frame turned by `turn`, metres. */
const reach = (mesh: Mesh, turn: number) => {
  const p = mesh.getVerticesData("position")!,
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    us: number[] = [];
  for (let i = 0; i < p.length; i += 3) us.push(p[i]! * c - p[i + 2]! * s);
  return Math.max(...us) - Math.min(...us);
};

it.each([0, 0.6])(
  "cuts a long wall into short meshes and keeps every triangle, turned by %d",
  (turn) => {
    const { engine, scene } = setup(),
      wall = createStationGeometry(3),
      sink = wall.at(5, 7, 0, turn);
    for (let x = 0; x < 156; x += 4)
      sink.box("primary", [x, 0, 0], [x + 4, 0.3, 4]);
    const parts = wall.buildParts("wall", scene, turn);
    expect(parts).toHaveLength(7);
    expect(parts.map(({ name }) => name).slice(0, 2)).toEqual([
      "wall",
      "wall#1",
    ]);
    expect(corners(parts)).toEqual(corners([wall.build("whole", scene)!]));
    // A piece on a cut stays whole, on one side of it.
    for (const part of parts)
      expect(reach(part, turn)).toBeLessThan(STATION_PART_M * 1.5);
    engine.dispose();
  },
);

it("leaves out the lengths of a wall that the picture does not show", () => {
  const { engine, scene } = setup(),
    wall = createStationGeometry(0),
    camera = new FreeCamera("deck", new Vector3(2, 27, 20), scene);
  for (let x = 0; x < 240; x += 4)
    wall.box("primary", [x, 0, 0], [x + 4, 0.3, 4]);
  const parts = wall.buildParts("wall", scene);
  // The game's deck camera, close to the first length.
  camera.fov = 0.5;
  camera.setTarget(new Vector3(2, 0, 0));
  scene.render();
  expect(parts).toHaveLength(10);
  expect(parts.filter((mesh) => mesh.isInFrustum(scene.frustumPlanes))).toEqual(
    [parts[0]],
  );
  engine.dispose();
});

it("leaves a short wall in one mesh and draws nothing for no wall", () => {
  const { engine, scene } = setup(),
    wall = createStationGeometry(0);
  expect(wall.buildParts("none", scene)).toEqual([]);
  wall.box("primary", [0, 0, 0], [30, 0.3, 4]);
  expect(wall.buildParts("wall", scene)).toHaveLength(1);
  engine.dispose();
});

it("cuts the Wharf, and lowers all lengths of a wall together", () => {
  const { engine, scene } = setup(),
    root = new TransformNode("ship", scene),
    view = createStationView(
      scene,
      root,
      { id: "k", planId: "keystone", planRevision: 1 },
      { pieces: kitPieces() },
    ),
    walls = () =>
      scene.meshes.filter(({ name }) =>
        /^station:wharf:(full|low):-?\d+:[^:]+$/.test(name),
      ) as Mesh[];
  const stand = (toCamera: [number, number]) => {
    view.update({
      deck: 2,
      player: [142, 133],
      toCamera,
      people: [],
      dt: Infinity,
    });
    const shown = new Map<string, Set<boolean>>();
    for (const mesh of walls()) {
      const wall = mesh.name.replace(/#\d+$/, "");
      shown.set(wall, (shown.get(wall) ?? new Set()).add(mesh.isEnabled()));
    }
    return shown;
  };
  for (const toCamera of [
    [0, -1],
    [0, 1],
  ] as [number, number][]) {
    const shown = stand(toCamera);
    expect(shown.size).toBeGreaterThan(4);
    for (const states of shown.values()) expect(states.size).toBe(1);
  }
  const longest = Math.max(...walls().map((mesh) => reach(mesh, 0)));
  expect(walls().some(({ name }) => name.endsWith("#5"))).toBe(true);
  expect(longest).toBeLessThan(STATION_PART_M * 1.5);
  // Every mesh of every room in view, also those behind the camera.
  expect(view.stats().draws).toBeLessThan(300);
  engine.dispose();
});

it("draws a small thing off the hull with the part beside it", () => {
  const { engine, scene } = setup(),
    hull = createStationGeometry(0);
  for (let x = 0; x < 72; x += 4)
    hull.box("primary", [x, 0, 0], [x + 4, 0.3, 4]);
  const alone = hull.buildParts("alone", scene);
  hull.aside();
  hull.box("primary", [34, -40, 0], [36, -38, 4]);
  hull.box("primary", [-14, 0, 0], [-12, 2, 4]);
  const parts = hull.buildParts("hull", scene);
  expect(parts).toHaveLength(alone.length);
  expect(corners(parts)).toEqual(corners([hull.build("whole", scene)!]));
  engine.dispose();
});
