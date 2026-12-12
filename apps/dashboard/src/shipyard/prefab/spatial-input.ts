import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import "@babylonjs/core/Culling/ray";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import type { Pt } from "@sidereal/content/construction-grammar";
import { geometriesOf } from "./derive";
import { hitTest, type PrefabLayers } from "./hit-test";
import { planHit, spatialEdit, workingHeight } from "./spatial-edit";
import type { CommandResult, PrefabSelection } from "./commands";
import type { ToolState } from "./keymap";

export interface SpatialTools {
  tools: ToolState;
  layers: PrefabLayers;
  select: (s: PrefabSelection | null) => void;
  apply: (label: string, result: CommandResult) => void;
}

/** Only intersect the work plane. The art can contain millions of non-pickable triangles. */
export function bindSpatialInput(
  canvas: HTMLCanvasElement,
  scene: Scene,
  camera: ArcRotateCamera,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  mode: "deck" | "flight",
  { tools, layers, select, apply }: SpatialTools,
  hint: (s: string) => void,
  elevation = 0,
) {
  const origin = prefabOrigin(doc),
    height = elevation + workingHeight(doc, tools, mode);
  let drag: { id: number; start: Pt; x: number; y: number } | undefined;
  let ghost: LinesMesh | undefined,
    previous = "",
    sample: PointerEvent | undefined,
    frame = 0;
  const point = (e: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    const x = e.clientX - bounds.left,
      y = e.clientY - bounds.top;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return null;
    return planHit(
      origin,
      height,
      scene.createPickingRay(x, y, Matrix.Identity(), camera),
    );
  };
  const clear = () => {
    ghost?.dispose();
    ghost = undefined;
    previous = "";
    hint("");
  };
  const update = () => {
    frame = 0;
    if (!sample || tools.tool === "select") return;
    const p = point(sample);
    if (!p) return clear();
    const edit = spatialEdit(doc, catalog, tools, drag?.start ?? p, p);
    if (!edit) return;
    const { result, paths, label } = edit;
    const key = JSON.stringify([paths, result.error]);
    if (key === previous) return;
    clear();
    previous = key;
    const anchor = paths[0]?.[0];
    hint(
      result.error ??
        (anchor
          ? `${label}  ·  ${anchor[0].toFixed(2)}, ${anchor[1].toFixed(2)} m`
          : label),
    );
    if (!paths.length) return;
    ghost = CreateLineSystem(
      "Draft footprint",
      {
        lines: paths.map((path) =>
          path.map(
            ([x, y]) =>
              new Vector3(origin[1] - y, height + 0.025, origin[0] - x),
          ),
        ),
      },
      scene,
    );
    ghost.color = Color3.FromHexString(
      result.error ? "#ff495e" : tools.tool === "erase" ? "#ffb74a" : "#1affd1",
    );
    ghost.renderingGroupId = 2;
    ghost.isPickable = false;
  };
  const move = (e: PointerEvent) => {
    if (e.buttons && !drag) return clear();
    sample = e;
    if (!frame) frame = requestAnimationFrame(update);
  };
  const cancel = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    sample = undefined;
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
    clear();
  };
  const down = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return cancel();
    const start = point(e);
    if (!start) return;
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, start, x: e.clientX, y: e.clientY };
    move(e);
  };
  const up = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id || e.button !== 0) return;
    const { start, x, y } = drag;
    const end = point(e);
    cancel();
    if (!end) return;
    if (tools.tool === "select") {
      if (Math.hypot(e.clientX - x, e.clientY - y) < 5)
        select(
          hitTest(
            doc,
            catalog,
            geometriesOf(doc),
            end,
            layers,
            0.15,
            mode === "flight" ? tools.volume : undefined,
          ),
        );
      return;
    }
    const edit = spatialEdit(doc, catalog, tools, start, end);
    if (edit) apply(edit.label, edit.result);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") cancel();
  };
  const leave = () => {
    if (!drag) cancel();
  };
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  canvas.addEventListener("pointerdown", down, options);
  canvas.addEventListener("pointermove", move, options);
  canvas.addEventListener("pointerleave", leave, options);
  canvas.addEventListener("pointerup", up, options);
  canvas.addEventListener("pointercancel", cancel, options);
  canvas.addEventListener("lostpointercapture", cancel, options);
  canvas.addEventListener("wheel", cancel, options);
  window.addEventListener("keydown", key, options);
  window.addEventListener("blur", cancel, options);
  return () => {
    listeners.abort();
    cancel();
  };
}
