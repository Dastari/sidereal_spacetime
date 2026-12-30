/** Crates that float in space, let go by hand or on their way in a beam: the same crate that stood in the
 * hold, with its colours and its company. One draw each. */
import {
  Matrix,
  type Quaternion,
  type Vector3,
} from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { CargoContainerSizeClass } from "@sidereal/content/cargo-containers";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { dressFreight } from "../freight-paint";
import { answersPing } from "../sensor-ping/answers";
import { outline, rectangle } from "../ship-lamps/shadow-outlines";
import type { LampBlocker, LampOutline } from "../ship-lamps/types";
import { loadFreight } from "../ship-cargo";

export interface LooseCrate {
  kind: CargoContainerSizeClass;
  /** Of the container: its look follows from this. */
  id: string;
}
interface Drawn {
  root: TransformNode;
  shadow: LampOutline;
  seen: boolean;
  stop(): void;
}
export function createLooseCrates(scene: Scene, changed: () => void) {
  const all = new Map<string, Drawn>();
  function make(find: string, { kind, id }: LooseCrate): Drawn {
    const spec = cargoContainerSpec(kind)!,
      [w, d] = [spec.footprintCellsX / 2, spec.footprintCellsY / 2],
      root = answersPing(
        new TransformNode(`loose-crate:${find}`, scene),
        "goods",
      ),
      abort = new AbortController(),
      corners: number[] = [];
    rectangle(corners, -w, -d, w, d);
    let drop: (() => void) | undefined;
    void loadFreight(scene, kind, abort.signal).then((model) => {
      if (!model) return;
      drop = () => model.asset.dispose();
      if (abort.signal.aborted) return drop();
      model.asset.addAllToScene();
      for (const node of model.asset.rootNodes) node.parent = root;
      // It turns about its middle.
      const fit = model.fit.multiply(
        Matrix.Translation(0, -spec.heightM / 2, 0),
      );
      for (const mesh of model.meshes) {
        mesh.isPickable = false;
        mesh.alwaysSelectAsActiveMesh = true;
        mesh.thinInstanceSetBuffer(
          "matrix",
          new Float32Array(fit.asArray()),
          16,
          true,
        );
        dressFreight(mesh, [id]);
      }
      changed();
    });
    return {
      root,
      shadow: outline(corners),
      seen: true,
      stop() {
        abort.abort();
        drop?.();
        root.dispose();
      },
    };
  }
  return {
    *shadows(): Generator<LampBlocker> {
      for (const { root, shadow } of all.values()) {
        const m = root.computeWorldMatrix().m;
        yield {
          outline: shadow,
          x: m[12],
          z: m[14],
          cos: m[0],
          sin: m[2],
          scale: 1,
        };
      }
    },
    show(find: string, crate: LooseCrate, at: Vector3, turn: Quaternion) {
      let own = all.get(find);
      if (!own) all.set(find, (own = make(find, crate)));
      own.seen = true;
      own.root.position.copyFrom(at);
      own.root.rotationQuaternion = turn.clone();
    },
    /** After all of a picture: the others are gone. */
    sweep() {
      for (const [find, own] of all) {
        if (!own.seen) {
          own.stop();
          all.delete(find);
          changed();
        }
        own.seen = false;
      }
    },
    get size() {
      return all.size;
    },
    dispose() {
      for (const own of all.values()) own.stop();
      all.clear();
    },
  };
}
