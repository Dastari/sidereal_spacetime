import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Pt } from "@sidereal/content/construction-grammar";
import { planHit } from "./spatial-edit";
import { extendRoute, type ServicePoint } from "./orbital-service-edit";

export function bindServiceInput(
  {
    canvas,
    scene,
    camera,
  }: { canvas: HTMLCanvasElement; scene: Scene; camera: ArcRotateCamera },
  origin: Pt,
  elevation: number,
  slots: ReadonlySet<string>,
  mode: "draw" | "erase",
  commit: (stroke: ReadonlySet<string>) => void,
  hint: (message: string) => void,
) {
  const height = elevation + 0.165;
  let drag:
    { pointer: number; last: ServicePoint; stroke: Set<string> } | undefined;
  let ghost: LinesMesh | undefined,
    previous = "";
  const point = (e: PointerEvent): ServicePoint | undefined => {
    const b = canvas.getBoundingClientRect();
    const x = e.clientX - b.left,
      y = e.clientY - b.top;
    if (x < 0 || y < 0 || x >= b.width || y >= b.height) return;
    const p = planHit(
      origin,
      height,
      scene.createPickingRay(x, y, Matrix.Identity(), camera),
    );
    if (p) return [Math.floor(p[0]), Math.floor(p[1])];
  };
  const clear = () => {
    ghost?.dispose();
    ghost = undefined;
    previous = "";
    hint("");
  };
  const cancel = () => {
    const id = drag?.pointer;
    drag = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
    clear();
  };
  const move = (e: PointerEvent) => {
    if (!e.isPrimary || (!drag && e.buttons)) return clear();
    const p = point(e);
    if (!p) return clear();
    if (drag) drag.last = extendRoute(drag.stroke, slots, drag.last, p);
    const cell = p.join();
    const valid = drag ? drag.last.join() === cell : slots.has(cell);
    const stroke = drag?.stroke ?? new Set([cell]);
    const key = cell + ":" + stroke.size + ":" + valid;
    if (previous === key) return;
    clear();
    previous = key;
    hint(
      !valid
        ? "Route blocked · Use a full, level hull cell"
        : (mode === "draw" ? "Lay bundle" : "Erase bundle") +
            " · " +
            cell +
            " m" +
            (drag
              ? " · " + stroke.size + " selected · Esc cancels"
              : " · Click or drag"),
    );
    if (!valid && !drag) return;
    const vertex = (x: number, y: number) =>
      new Vector3(origin[1] - y, height + 0.025, origin[0] - x);
    ghost = CreateLineSystem(
      "Service route",
      {
        lines: [...stroke].map((k) => {
          const [x, y] = k.split(",").map(Number);
          return [
            vertex(x, y),
            vertex(x + 1, y),
            vertex(x + 1, y + 1),
            vertex(x, y + 1),
            vertex(x, y),
          ];
        }),
      },
      scene,
    );
    ghost.color = Color3.FromHexString(mode === "draw" ? "#26ffd3" : "#ff895c");
    ghost.isPickable = false;
    ghost.renderingGroupId = 2;
  };
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.button !== 0) return cancel();
      const p = point(e);
      if (!p || !slots.has(p.join())) return;
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
      drag = { pointer: e.pointerId, last: p, stroke: new Set() };
      move(e);
    },
    options,
  );
  canvas.addEventListener("pointermove", move, options);
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!drag || drag.pointer !== e.pointerId || e.button !== 0) return;
      const p = point(e);
      if (p) {
        extendRoute(drag.stroke, slots, drag.last, p);
        commit(drag.stroke);
      }
      cancel();
    },
    options,
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      if (!drag) clear();
    },
    options,
  );
  canvas.addEventListener("pointercancel", cancel, options);
  canvas.addEventListener("lostpointercapture", cancel, options);
  window.addEventListener("blur", cancel, options);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && drag) {
        e.stopPropagation();
        cancel();
      }
    },
    { ...options, capture: true },
  );
  return () => {
    events.abort();
    cancel();
  };
}
