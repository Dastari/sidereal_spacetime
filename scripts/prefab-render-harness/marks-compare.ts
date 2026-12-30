/**
 * The three ways to keep marks on a wall, side by side on the same twelve panels (#3024): (a) Babylon's own decal map, one
 * picture for each mesh; (b) one mesh of flat copies laid on the wall; (c) the marks inside of the materials, as the game does it.
 * What it returns goes into the wiki; the page is only for this comparison.
 */
import { MeshUVSpaceRenderer } from "@babylonjs/core/Meshes/meshUVSpaceRenderer";
import "@babylonjs/core/Materials/material.decalMap";
import type { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SurfaceMark } from "../../packages/render/src/surface-marks";

const PANELS = 12,
  WIDE = 3,
  TALL = 2.6;
type Way = "none" | "map" | "copies" | "inside";
export function compareWays(
  scene: Scene,
  at: readonly [number, number, number],
  give: (marks: SurfaceMark[]) => void,
  tick: () => void,
) {
  const panels: Mesh[] = Array.from({ length: PANELS }, (_, i) => {
    const mesh = CreateBox(
        `panel${i}`,
        { width: WIDE - 0.04, height: TALL, depth: 0.1 },
        scene,
      ),
      paint = new PBRMaterial(`panel${i}`, scene);
    paint.albedoColor = new Color3(0.13, 0.27, 0.4);
    paint.metallic = 0;
    paint.roughness = 0.4;
    mesh.material = paint;
    mesh.position.set(
      at[0] + (i % 6) * WIDE,
      at[2] + TALL / 2 + (i > 5 ? 0 : 0),
      -at[1] - (i > 5 ? 2 : 0),
    );
    mesh.metadata = { role: "wall" };
    return mesh;
  });
  // Only the panels: a whole station around them hides the difference behind its own time.
  for (const mesh of scene.meshes)
    if (!panels.includes(mesh as Mesh)) mesh.isVisible = false;
  const picture = new DynamicTexture("one-mark", 256, scene, true),
    pen = picture.getContext() as CanvasRenderingContext2D;
  pen.clearRect(0, 0, 256, 256);
  pen.fillStyle = "#9a9ca4";
  pen.beginPath();
  pen.arc(128, 128, 90, 0, 7);
  pen.fill();
  pen.fillStyle = "#050506";
  pen.beginPath();
  pen.arc(128, 128, 30, 0, 7);
  pen.fill();
  picture.hasAlpha = true;
  picture.update();
  let maps: MeshUVSpaceRenderer[] = [],
    copies: Mesh | undefined;
  const places = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const panel = panels[i % PANELS]!,
        r = (n: number) => {
          const v = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
          return v - Math.floor(v);
        };
      return new Vector3(
        panel.position.x + (r(1) - 0.5) * (WIDE - 0.5),
        panel.position.y + (r(2) - 0.5) * (TALL - 0.5),
        panel.position.z + 0.05,
      );
    });
  const draws = () =>
    (scene.getEngine() as unknown as { _drawCalls?: { current: number } })
      ._drawCalls?.current;
  const real = () => new Event("tick").timeStamp;
  return async (way: Way, count: number) => {
    for (const m of maps) m.dispose();
    maps = [];
    copies?.dispose(false, true);
    copies = undefined;
    give([]);
    for (const p of panels) {
      p.isVisible = true;
      const decal = (p.material as PBRMaterial).decalMap;
      if (decal) decal.isEnabled = false;
      p.decalMap = null as never;
    }
    const spots = places(count);
    let bytes = 0,
      begin = real();
    if (way === "map") {
      for (const p of panels) {
        const map = new MeshUVSpaceRenderer(p, scene, {
          width: 1024,
          height: 1024,
        });
        p.decalMap = map as never;
        (p.material as PBRMaterial).decalMap!.isEnabled = true;
        maps.push(map);
        bytes += 1024 * 1024 * 4;
      }
      for (let i = 0; i < 400 && !maps.every((m) => m.isReady()); i++)
        await new Promise((done) => setTimeout(done, 10));
      if (!maps.every((m) => m.isReady())) throw Error("No decal maps");
      begin = real();
      spots.forEach((spot, i) =>
        maps[i % PANELS]!.renderTexture(
          picture,
          spot,
          new Vector3(0, 0, 1),
          new Vector3(0.2, 0.2, 0.2),
          i,
        ),
      );
    } else if (way === "copies") {
      copies = CreatePlane("copies", { size: 0.2 }, scene);
      const paint = new PBRMaterial("copies", scene);
      paint.albedoTexture = picture;
      paint.useAlphaFromAlbedoTexture = true;
      paint.metallic = 0;
      paint.roughness = 0.5;
      paint.backFaceCulling = false;
      paint.zOffset = -2;
      copies.material = paint;
      const matrices = new Float32Array(count * 16);
      spots.forEach((s, i) =>
        Matrix.Compose(
          new Vector3(1, 1, 1),
          Quaternion.RotationAxis(new Vector3(0, 0, 1), i),
          new Vector3(s.x, s.y, s.z + 0.004),
        ).copyToArray(matrices, i * 16),
      );
      copies.thinInstanceSetBuffer("matrix", matrices, 16, true);
      copies.alwaysSelectAsActiveMesh = true;
      bytes = matrices.byteLength + 256 * 256 * 4;
    } else if (way === "inside")
      give(
        spots.map((s, i) => ({
          ...{
            id: `c${i}`,
            on: "review",
            material: "enamel" as const,
            hits: 1,
          },
          ...{
            x: s.x,
            y: -s.z,
            z: s.y,
            nx: 0,
            ny: -1,
            nz: 0,
            atMs: i,
            expiresMs: 0,
          },
        })),
      );
    if (way === "inside") bytes = 256 * 48 * 8;
    tick();
    const made = real() - begin;
    for (let i = 0; i < 60 && !scene.isReady(); i++) {
      tick();
      await new Promise((done) => setTimeout(done, 20));
    }
    for (let i = 0; i < 4; i++) tick();
    const engine = scene.getEngine(),
      // Reading one pixel waits for everything before it.
      wait = () => engine.readPixels(0, 0, 1, 1),
      whole: number[] = [],
      own: number[] = [];
    await wait();
    for (let i = 0; i < 12; i++) {
      const from = real();
      tick();
      own.push(real() - from);
      await wait();
      whole.push(real() - from);
    }
    const middle = (list: number[]) =>
      Math.round(list.sort((a, b) => a - b)[2]! * 10) / 10;
    return {
      way,
      count,
      draws: draws(),
      madeMs: Math.round(made),
      frameMs: middle(whole),
      callMs: middle(own),
      bytes,
    };
  };
}
