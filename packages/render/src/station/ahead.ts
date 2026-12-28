/** Gets a station ready behind the hatch of a docked ship: the rooms at the berth
 * are built and their shaders made, a little in each frame and out of view. */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { stationSignalMaterial } from "../station-ways-kit";
import { shaderBudget } from "../shader-budget";
import { createStationGeometry } from "./geometry";
import { setMeshRole } from "../mesh-roles";
import { alwaysOpens, staysSolid } from "../see-player";
import { prepareDrawsAhead } from "../webgpu-pipeline-prewarm";
import { renderRootMeshes } from "../mesh-readiness";
import type { StationVessel } from "./vessel";

/** Where the player will come in, station frame. */
export interface StationDoorstep {
  deck: number;
  x: number;
  y: number;
  heading: number;
}
/** Of a frame, for rooms and shaders. */
const SLICE_MS = 4;
/** Frames between two looks once the first rooms stand. */
const REST_FRAMES = 6;
/** Frames after which one part that never gets ready holds up nothing more. */
const PATIENCE_FRAMES = 900;

/** Asks each mesh under a hidden root for its shader, some in each call. True when
 * all have been asked and are ready. */
export function createRootWarmUp(root: TransformNode) {
  const left = renderRootMeshes(root),
    budget = shaderBudget(root.getScene());
  return (sliceMs: number) => {
    if (!left.length) return true;
    if (budget.due()) return false;
    const start = performance.now(),
      until = start + sliceMs,
      late = [];
    while (left.length) {
      const mesh = left.pop()!;
      if (!mesh.isDisposed() && !mesh.isReady(true)) late.push(mesh);
      if (budget.built() || performance.now() > until) break;
    }
    budget.charge(start);
    left.unshift(...late);
    return !left.length;
  };
}

// Door states arrive only after admission. A few hidden triangles use the
// same packed station vertices and cabin lighting as station-ways-kit,
// without asking for any of those states. Keep them with the staged root.
const prepared = new WeakSet<TransformNode>();
function preparePassage(vessel: StationVessel, root: TransformNode) {
  if (prepared.has(root)) return;
  prepared.add(root);
  const scene = root.getScene();
  // Panes of lifts are stamped, windows are not. Leaves stay solid in front of the player: those of
  // the lifts and the wide ways are stamped too, those between two rooms are ordinary copies.
  const kinds = [
    ["signal", "single", false],
    ["clear", "single", true],
    ["clear", "stamped", true],
    ["clear", "stamped", false],
    ["solid", "stamped", false],
    ["solid", "copied", false],
  ] as const;
  const probes = kinds.map(([layer, drawn, opens]) => {
    const geometry = createStationGeometry(0);
    geometry.plate(
      "primary",
      [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      0,
    );
    geometry.light([], 1);
    const mesh = geometry.build("passage-preparation-" + layer, scene)!;
    mesh.setEnabled(false);
    mesh.isVisible = mesh.isPickable = false;
    mesh.parent = root;
    if (layer === "signal") {
      const lamp = stationSignalMaterial(scene, "calm");
      mesh.material = lamp;
      mesh.onDisposeObservable.addOnce(() => lamp.dispose());
    } else mesh.material = vessel.station.materials[layer];
    mesh.layerMask |= 0x10000000;
    mesh._resyncLightSources();
    setMeshRole(mesh, layer === "solid" ? "wall" : "effect");
    if (opens) alwaysOpens(mesh);
    else if (layer !== "signal") staysSolid(mesh);
    if (layer === "solid") mesh.receiveShadows = drawn === "stamped";
    if (drawn === "copied") mesh.createInstance(mesh.name).setEnabled(false);
    if (drawn === "stamped")
      mesh.thinInstanceSetBuffer(
        "matrix",
        Float32Array.from(Matrix.IdentityReadOnly.asArray()),
        16,
      );
    return mesh;
  });
  const current = () => !root.isDisposed() && !scene.isDisposed;
  void prepareDrawsAhead(scene, probes, current);
}

export function createStationAhead(vessel: StationVessel, root: TransformNode) {
  preparePassage(vessel, root);
  let warm: ReturnType<typeof createRootWarmUp> | undefined,
    built = false,
    ready = false,
    frames = 0,
    seconds = 0;
  function look(at: StationDoorstep, camera: ArcRotateCamera, dt: number) {
    const place = { localX: at.x, localY: at.y },
      state = {
        ...place,
        constructionDeckId: stationDeckId(vessel.station.input.id, at.deck),
      },
      displayed = { ...place, heading: at.heading };
    vessel.begin(state, displayed, 0);
    vessel.update(state, displayed, camera, dt, SLICE_MS);
  }
  return {
    vessel,
    /** Once a frame. True in the one in which all is ready to be drawn. */
    step(at: StationDoorstep, camera: ArcRotateCamera, dt: number) {
      seconds += dt;
      if (!built) {
        look(at, camera, Infinity);
        built = vessel.settled();
      } else if (!ready) {
        warm ??= createRootWarmUp(root);
        return (ready = warm(SLICE_MS) || ++frames > PATIENCE_FRAMES);
      } else if (++frames % REST_FRAMES === 0) {
        // The rooms behind these, and those of a station left just now.
        look(at, camera, seconds);
        seconds = 0;
      }
      return false;
    },
  };
}
