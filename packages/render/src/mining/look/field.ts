import "@babylonjs/core/Meshes/instancedMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { appearFades } from "../../appear-fade";
import { renderRootReady } from "../../mesh-readiness";
import { setRockRim } from "../../ship-lamps/shadow-outlines";
import { rockLookOf, rockMesh } from "./material";
import { madeFor, fieldRockKey, stepFor, type SeenRock } from "./models";
import { rockBuilderOf } from "./rock-builder";

/** Pictures that no rock shows any more are kept for the next one, up to so much. */
const KEPT_BYTES = 25e6;

/** One picture, which many rocks of the same form, size and ore share. */
interface Kind {
  key: string;
  mesh?: Mesh;
  solid?: Uint8Array;
  bytes: number;
  /** Rocks that show it, and those that wait for it. */
  shownBy: number;
  waiting: Set<Rock>;
  stop?: () => void;
  /** When it was last let go. */
  left: number;
}
interface Shown {
  kind: Kind;
  mesh: AbstractMesh;
}
interface Rock {
  node: TransformNode;
  body: SeenRock;
  px: number;
  step?: number;
  shown?: Shown;
  /** The pictures before it, for as long as they fade. */
  before: Set<Shown>;
  wanted?: Kind;
}
export interface FieldRock {
  /** Its scale is the radius. Empty until the picture is made. */
  readonly node: TransformNode;
  /** `px`: its radius in the picture, by which it is made finer or coarser. */
  detail(px: number): void;
  /** Its picture is there and can be drawn. */
  ready(): boolean;
}

/** The rocks of space that nobody has cut. They are built in a worker and drawn as instances. */
export function createRockField(root: TransformNode, useInstances = true) {
  const scene = root.getScene(),
    builder = rockBuilderOf(scene),
    fades = appearFades(scene),
    kinds = new Map<string, Kind>();
  let count = 0;
  function drop(kind: Kind) {
    kind.stop?.();
    kind.mesh?.dispose();
    kinds.delete(kind.key);
  }
  /** Lets go of the oldest of those that nobody shows. */
  function tidy() {
    let bytes = 0;
    const free: Kind[] = [];
    for (const kind of kinds.values()) {
      bytes += kind.bytes;
      if (!kind.shownBy && !kind.waiting.size) free.push(kind);
    }
    free.sort((a, b) => a.left - b.left);
    for (const kind of free) {
      if (bytes <= KEPT_BYTES) return;
      bytes -= kind.bytes;
      drop(kind);
    }
  }
  function release(kind: Kind) {
    kind.shownBy--;
    kind.left = ++count;
  }
  function forget(rock: Rock) {
    const { wanted } = rock;
    rock.wanted = undefined;
    if (!wanted) return;
    wanted.waiting.delete(rock);
    // Nobody waits for it: not worth making.
    if (!wanted.mesh && !wanted.waiting.size) drop(wanted);
  }
  function show(rock: Rock, kind: Kind) {
    rock.wanted = undefined;
    // The worker can finish after this model has started to go away.
    // Keep its current detail until then, or ask again if it comes back.
    if (rock.shown && fades?.fades(rock.node)) {
      rock.step = undefined;
      return;
    }
    const old = rock.shown,
      source = kind.mesh!,
      mesh = useInstances
        ? source.createInstance("rock")
        : source.clone("rock", rock.node);
    mesh.setEnabled(true);
    mesh.isVisible = true;
    mesh.metadata = { ...source.metadata };
    mesh.parent = rock.node;
    mesh.scaling.setAll(1 / madeFor(rock.body.radius));
    rock.shown = { kind, mesh };
    kind.shownBy++;
    if (!old) {
      // The rim is independent of detail. Each instance has its own radius.
      setRockRim(rock.node, kind.solid!, rock.body.radius);
      return;
    }
    rock.before.add(old);
    const gone = () => {
      if (!rock.before.delete(old)) return;
      old.mesh.dispose();
      release(old.kind);
      tidy();
    };
    if (!fades || fades.still) gone();
    else fades.swap(old.mesh, mesh, gone);
  }
  function order(kind: Kind, body: SeenRock, step: number) {
    kind.stop = builder.build(
      { kind: "whole", body, step },
      // What is not to be seen yet goes first, then the largest in the picture.
      () => {
        let rank = Infinity;
        for (const { px, shown } of kind.waiting)
          rank = Math.min(rank, (shown ? 1e5 : 0) - px);
        return rank;
      },
      ([made]) => {
        kind.stop = undefined;
        if (!made?.solid || root.isDisposed()) {
          for (const rock of kind.waiting) rock.wanted = undefined;
          drop(kind);
          return;
        }
        const mesh = rockMesh(made, rockLookOf(scene).stone);
        mesh.parent = root;
        // The owner of instances is on, though it is not drawn itself.
        mesh.isVisible = false;
        kind.mesh = mesh;
        kind.solid = made.solid;
        kind.bytes =
          made.corners.byteLength +
          made.indices.byteLength +
          made.solid.byteLength;
        const waiting = [...kind.waiting];
        kind.waiting.clear();
        for (const rock of waiting) show(rock, kind);
        if (!kind.shownBy) tidy();
      },
    );
  }
  return (body: SeenRock & { id: string }): FieldRock => {
    // Only the public model inputs travel to the worker, never the scene node
    // or other properties of a live body.
    const { seed, radius, appearance, minerals, skin } = body;
    const node = new TransformNode("physical-asteroid-" + body.id, scene),
      rock: Rock = {
        node,
        body: { seed, radius, appearance, minerals, skin },
        px: 0,
        before: new Set(),
      },
      made = madeFor(body.radius);
    node.parent = root;
    node.scaling.setAll(body.radius);
    node.onDisposeObservable.addOnce(() => {
      forget(rock);
      for (const { kind } of rock.before) release(kind);
      rock.before.clear();
      if (rock.shown) release(rock.shown.kind);
      rock.shown = undefined;
      if (!root.isDisposed()) tidy();
    });
    return {
      node,
      ready: () => !!rock.shown && renderRootReady(node),
      detail(px) {
        rock.px = px;
        const step = stepFor(made, px, rock.step);
        if (step === rock.step) return;
        if (
          rock.shown &&
          (fades?.fades(rock.node) || fades?.fades(rock.shown.mesh))
        )
          return;
        rock.step = step;
        const key = fieldRockKey(rock.body, step);
        forget(rock);
        if (rock.shown?.kind.key === key) return;
        let kind = kinds.get(key);
        if (kind?.mesh) {
          show(rock, kind);
          return;
        }
        const fresh = !kind;
        if (!kind)
          kinds.set(
            key,
            (kind = {
              ...{ key, bytes: 0, shownBy: 0 },
              ...{ waiting: new Set(), left: 0 },
            }),
          );
        kind.waiting.add(rock);
        rock.wanted = kind;
        if (fresh) order(kind, rock.body, step);
      },
    };
  };
}
export type RockField = ReturnType<typeof createRockField>;
