import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { appearFades } from "../appear-fade";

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

/** Rocks fade into and out of sight and from one model to the next (`../appear-fade`). Not one that mining
 * draws from now on or gives back, and not one that breaks: its pieces lie where it was. */
export function createRockFades(scene: Scene) {
  /** Out of sight, or the last model of a rock: drawn until nothing of it is left. */
  const going = new Map<string, Rock>();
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
    if (all < 1)
      for (const [key, rock] of going)
        if (key.startsWith(id + BEFORE)) all += fades.share(rock.node);
    return Math.min(1, all);
  };
  const fading = (node: TransformNode) => {
    const fades = appearFades(scene);
    return !!fades && !fades.still && node.isEnabled();
  };
  return {
    share,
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
      if (!before.has(id) && !before.has(parentOf(id)))
        appearFades(scene)?.arrive(node, ready);
    },
    leave(id: string, rock: Rock, remove: () => void) {
      if (!fading(rock.node) || now.has(id)) return remove();
      for (const other of now) if (parentOf(other) === id) return remove();
      leave(id, rock, remove);
    },
    /** Those that are out of sight and still fade, for their shadows. */
    *leaving() {
      for (const [id, { node, x, y, radius }] of going)
        if (appearFades(scene)!.leaving(node) && !id.includes(BEFORE))
          yield {
            ...{ x, y, height: node.position.y },
            radius: radius * share(id, node),
          };
    },
    /** One that was leaving and is back. */
    back<T extends Rock>(id: string): T | undefined {
      const rock = going.get(id);
      if (!rock) return undefined;
      going.delete(id);
      appearFades(scene)!.arrive(rock.node);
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
      appearFades(scene)!.swap(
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
