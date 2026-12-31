/**
 * (#3345) Screens that are part of a model, like that of a cabinet in a ship. They show no page, so they are only paint
 * until somebody shoots at one. Then a clear glass with the cracks lies on it, and once it is broken that is dark.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { paneHoles, type PaneNow, type PaneSeen } from "../surface-marks/panes";
import { createPageGlass, glassPart } from "./glass";
import { isDying } from "./screen-hurt";
import { WHOLE } from "./screen-material";

/** In front of the painted lines, which stand up to 8 mm out of the screen, and behind its frame. */
const LIFT_M = 0.013;

export function createPaintedScreens(scene: Scene) {
  const drawn = new Map<
    string,
    {
      now: PaneNow;
      node: TransformNode;
      glass: ReturnType<typeof createPageGlass>;
    }
  >();
  function glassOn(now: PaneNow, node: TransformNode) {
    const [{ middle, way, half, tall, sin, cos }] = paneHoles(now) as [
        ReturnType<typeof paneHoles>[number],
      ],
      size = { widthM: 2 * half, heightM: 2 * tall, shape: "flat" } as const,
      glass = createPageGlass(
        scene,
        glassPart(scene, `painted-screen:${now.id}`, size, WHOLE, LIFT_M),
      ),
      [x, z] = way;
    glass.mesh.parent = node;
    glass.mesh.position.set(...middle);
    // Its width, up along it, and its front.
    glass.mesh.rotationQuaternion = Quaternion.RotationQuaternionFromAxis(
      new Vector3(x, 0, z),
      new Vector3(z * sin, cos, -x * sin),
      new Vector3(-z * cos, sin, x * cos),
    );
    return glass;
  }
  function remove(id: string) {
    drawn.get(id)!.glass.dispose();
    drawn.delete(id);
  }
  return {
    /** All panes that were hit; of those the painted screens are drawn here. */
    show(
      panes: readonly PaneNow[],
      nodeOf: (id: string) => TransformNode | undefined,
    ) {
      const left = new Set(drawn.keys());
      for (const now of panes) {
        const node = now.painted && nodeOf(now.on),
          id = `${now.on}:${now.id}`;
        if (!node || node.isDisposed()) continue;
        if (drawn.has(id) && drawn.get(id)!.node !== node) remove(id);
        const glass = drawn.get(id)?.glass ?? glassOn(now, node);
        glass.state(now.stage === "broken" ? "broken" : "on", now.painted);
        drawn.set(id, { now, node, glass });
        left.delete(id);
      }
      left.forEach(remove);
    },
    /** Each frame: true while the picture changes. */
    update(ms: number, seen: (pane: PaneNow) => PaneSeen | undefined) {
      let changed = false;
      for (const { now, glass } of drawn.values()) {
        const shown = seen(now)?.shown ?? true;
        if (glass.mesh.isEnabled(false) !== shown) {
          glass.mesh.setEnabled(shown);
          changed = true;
        }
        if (shown && isDying(now.painted, ms)) changed = true;
      }
      return changed;
    },
    dispose: () => [...drawn.keys()].forEach(remove),
  };
}
