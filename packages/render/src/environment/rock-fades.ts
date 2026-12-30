import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { APPEAR_MS, appearFades } from "../appear-fade";

/** What a piece of a broken rock came off (`../mining/rocks`). */
const parentOf = (id: string) => id.replace(/(~\d+)?\.\d+$/, "");
/** In the key of the last model of a rock that is still in sight. */
const BEFORE = " before ";
interface Rock {
  node: TransformNode;
  x: number;
  y: number;
  radius: number;
}

/** Rocks fade into and out of sight and from one model to the next (`../appear-fade`). A break keeps its own effect. */
export function createRockFades(scene: Scene) {
  /** Out of sight, or the last model of a rock: drawn until nothing of it is left. */
  const going = new Map<string, Rock>();
  const distanceShares = new WeakMap<TransformNode, number>();
  // Mining is updated just before the environment. Keep the outgoing model
  // until its replacement is ready, including a turn back across that boundary.
  const cuts = new Map<string, Rock>();
  const arriving = new Map<string, TransformNode>();
  const returning = new Map<string, () => void>();
  const exchange = (
    from: TransformNode,
    to: TransformNode,
    remove: () => void,
    ready?: () => boolean,
  ) => appearFades(scene)!.swap(from, to, remove, ready, true);
  const handBack = (id: string, to: TransformNode, ready?: () => boolean) => {
    const remove = returning.get(id);
    if (!remove) return false;
    returning.delete(id);
    const cut = cuts.get(id)!;
    going.set(id + BEFORE + "cut", cut);
    exchange(cut.node, to, remove, ready);
    return true;
  };
  let before = new Set<string>(),
    now = new Set<string>();
  const leave = (key: string, rock: Rock, remove: () => void) => {
    going.set(key, rock);
    appearFades(scene)!.leave(rock.node, () => {
      going.delete(key);
      remove();
    });
  };
  /** How much of a rock is there for its shadow. The model that it had before fills up what is missing. */
  const share = (id: string, node: TransformNode) => {
    const fades = appearFades(scene);
    if (!fades) return 1;
    let all = fades.share(node);
    if (all < 1 && cuts.get(id)?.node === node && going.has(id))
      all += fades.share(going.get(id)!.node);
    if (all < 1)
      for (const [key, rock] of going)
        if (rock.node !== node && key.startsWith(id + BEFORE))
          all += fades.share(rock.node);
    return Math.min(1, all);
  };
  const fading = (node: TransformNode) => {
    const fades = appearFades(scene);
    return !!fades && !fades.still && node.isEnabled();
  };
  return {
    share,
    limit(node: TransformNode, visible: number, dt: number) {
      const fades = appearFades(scene);
      if (!fades) return;
      // A corrected observer can cross the whole distance ramp while the
      // same body remains in sight. Bound that step like a normal fade.
      // Keep the unrounded share so even sub-dot steps accumulate.
      const previous = distanceShares.get(node);
      if (previous !== undefined && !fades.still) {
        const step = Math.min(100, Math.max(0, dt * 1000)) / APPEAR_MS;
        visible = Math.max(previous - step, Math.min(previous + step, visible));
      }
      if (visible !== previous) distanceShares.set(node, visible);
      fades.limit(node, visible);
    },
    cutNode: (id: string) => cuts.get(id)?.node,
    /** A split fragment or carved rock is drawn by mining. Use its moving
     * root for both picking and shadows while the whole model is absent. */
    presentedNode(id: string, whole?: TransformNode) {
      if (whole?.isEnabled()) return whole;
      const cut = cuts.get(id)?.node;
      return cut?.isEnabled() ? cut : undefined;
    },
    /** Called only once the worker has made the cut surface. */
    cut(id: string, rock: Rock, broke = false) {
      if (cuts.get(id)?.node === rock.node && !going.has(id + BEFORE + "cut")) {
        cuts.set(id, rock);
        return;
      }
      cuts.set(id, rock);
      const wasLeaving = going.delete(id + BEFORE + "cut");
      // A body in sight may have waited several pictures for the worker.
      // Only a whole model actually handed over below covers its arrival.
      if (wasLeaving || !broke) arriving.set(id, rock.node);
    },
    forgetCut(id: string, node: TransformNode) {
      if (cuts.get(id)?.node === node) {
        cuts.delete(id);
        arriving.delete(id);
        going.delete(id + BEFORE + "cut");
        returning.delete(id);
      }
    },
    retireCut(id: string, whole: boolean, remove: () => void) {
      const rock = cuts.get(id);
      if (!rock || !fading(rock.node)) return remove();
      if (whole) returning.set(id, remove);
      else leave(id + BEFORE + "cut", rock, remove);
    },
    /** Start the fades for which the environment had no model to exchange. */
    finish() {
      for (const node of arriving.values()) appearFades(scene)?.arrive(node);
      arriving.clear();
      for (const [id, remove] of returning)
        leave(id + BEFORE + "cut", cuts.get(id)!, remove);
      returning.clear();
    },
    /** First in a picture. `sight`: every body that the player sees, whoever draws it. */
    begin(sight: Iterable<{ id: string }>, origin: { x: number; y: number }) {
      before = now;
      now = new Set();
      for (const { id } of sight) now.add(id);
      for (const { node, x, y } of going.values()) {
        node.position.x = x - origin.x;
        node.position.z = origin.y - y;
      }
    },
    /** `ready`: its picture is made. */
    arrive(id: string, node: TransformNode, ready?: () => boolean) {
      if (handBack(id, node, ready)) return;
      if (!before.has(id) && !before.has(parentOf(id)))
        appearFades(scene)?.arrive(node, ready);
    },
    leave(id: string, rock: Rock, remove: () => void) {
      const cut = cuts.get(id);
      if (!fading(rock.node)) return remove();
      if (now.has(id) && cut && !returning.has(id)) {
        arriving.delete(id);
        going.set(id, rock);
        exchange(rock.node, cut.node, () => {
          going.delete(id);
          remove();
        });
        return;
      }
      if (now.has(id) && parentOf(id) === id) return remove();
      for (const other of now) if (parentOf(other) === id) return remove();
      leave(id, rock, remove);
    },
    /** Those that are out of sight and still fade, for their shadows. */
    *leaving() {
      for (const [id, { node }] of going)
        if (
          appearFades(scene)!.leaving(node) &&
          !now.has(id.split(BEFORE)[0]!) &&
          (!id.includes(BEFORE) || id.endsWith(BEFORE + "cut"))
        )
          yield { node, share: share(id, node) };
    },
    /** One that was leaving and is back. */
    back<T extends Rock>(id: string): T | undefined {
      const rock = going.get(id);
      if (!rock) return undefined;
      going.delete(id);
      if (!handBack(id, rock.node)) appearFades(scene)!.arrive(rock.node);
      return rock as T;
    },
    /** Another model of the same rock, nearer or farther. */
    swap(
      id: string,
      from: Rock,
      to: TransformNode,
      remove: () => void,
      ready?: () => boolean,
    ) {
      if (!fading(from.node)) return remove();
      const key = id + BEFORE + to.uniqueId;
      going.set(key, from);
      exchange(
        from.node,
        to,
        () => {
          going.delete(key);
          remove();
        },
        ready,
      );
    },
  };
}
