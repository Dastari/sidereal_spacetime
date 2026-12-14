import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Pt } from "@sidereal/content/construction-grammar";
import { scuCentre } from "./scu-layout";
import { planHit } from "./spatial-edit";
type Point = [number, number];
export interface OutfitTool {
  pipes: boolean;
  snapScu?: boolean;
  points: Point[];
  centre: Point;
  size: readonly [number, number];
  yaw: number;
  pick: (p: Point) => void;
}
export function bindOutfitInput(
  {
    canvas,
    scene,
    camera,
  }: { canvas: HTMLCanvasElement; scene: Scene; camera: ArcRotateCamera },
  origin: Pt,
  height: number,
  tool: OutfitTool,
) {
  let ghost: LinesMesh | undefined;
  const vertex = ([x, y]: Point) =>
    new Vector3(origin[1] - y, height + 0.06, origin[0] - x);
  function show(p?: Point) {
    ghost?.dispose();
    ghost = undefined;
    let path: Point[];
    if (tool.pipes) {
      path = tool.points.slice();
      const last = path.at(-1);
      if (p && last && last[0] !== p[0] && last[1] !== p[1])
        path.push([p[0], last[1]]);
      if (p) path.push(p);
      if (!path.length) return;
      if (path.length === 1) {
        const [x, y] = path[0];
        path = [
          [x - 0.15, y],
          [x + 0.15, y],
          [x, y],
          [x, y - 0.15],
          [x, y + 0.15],
        ];
      }
    } else {
      const [x, y] = p ?? tool.centre,
        [w, d] = tool.size,
        c = Math.cos(tool.yaw),
        s = Math.sin(tool.yaw);
      path = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
        [0, -1],
        [0, -0.45],
      ].map(([u, v]) => [
        x + (w * u * c - d * v * s) / 2,
        y + (w * u * s + d * v * c) / 2,
      ]);
    }
    ghost = CreateLineSystem(
      "Outfit footprint",
      { lines: [path.map(vertex)] },
      scene,
    );
    ghost.color = Color3.FromHexString("#58f9eb");
    ghost.isPickable = false;
    ghost.renderingGroupId = 2;
  }
  function hit(e: PointerEvent) {
    const b = canvas.getBoundingClientRect();
    const p = planHit(
      origin,
      height,
      scene.createPickingRay(
        e.clientX - b.left,
        e.clientY - b.top,
        Matrix.Identity(),
        camera,
      ),
    );
    if (!p) return;
    if (!tool.pipes && tool.snapScu) return scuCentre(p, tool.size, tool.yaw);
    const step = tool.pipes ? 1 : 8;
    return [
      Math.round(p[0] * step) / step,
      Math.round(p[1] * step) / step,
    ] as Point;
  }
  show();
  const events = new AbortController(),
    opts = { signal: events.signal };
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.isPrimary && e.button === 0) {
        const p = hit(e);
        if (p) {
          canvas.focus();
          tool.pick(p);
        }
      }
    },
    opts,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (e.isPrimary && !e.buttons) show(hit(e));
    },
    opts,
  );
  canvas.addEventListener("pointerleave", () => show(), opts);
  return () => {
    events.abort();
    ghost?.dispose();
  };
}
