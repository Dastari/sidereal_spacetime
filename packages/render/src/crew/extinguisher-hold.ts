/**
 * A fire extinguisher in the hands (#3000). Carried it hangs from the right one. To spray the bottle is
 * tipped up before the body, the horn swings out ahead and the left hand holds it. The gauge, the window
 * in the bottle, the lever and the dents follow what the server says of it.
 */
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CrewArmedClass } from "@sidereal/content/crew-items";

/** The clips a body aims it with: held low, with both hands. */
export const SPRAY_CLASS: CrewArmedClass = "heavy";
const RAISE_S = 0.28;
const X = new Vector3(1, 0, 0);
const deg = Math.PI / 180;
/** The bottle hangs this far out of the way of the barrel of a gun, and the horn looks a little down. */
export const TIPPED = { bottle: -62 * deg, horn: 52 * deg, lever: -11 * deg };
/** The needle either side of half, from its red to its green end. */
const NEEDLE = 100 * deg;

export const isExtinguisher = (id: string) =>
  id.startsWith("fire-extinguisher");

/** Its moving parts, in a model that stands in the scene. */
export function extinguisherParts(root: TransformNode) {
  const nodes = root.getChildTransformNodes(false);
  const part = (name: string) => {
    const node = nodes.find((n) => n.name === `part.${name}`);
    if (node) node.rotationQuaternion = Quaternion.Identity();
    return node;
  };
  const horn = part("horn"),
    lever = part("lever"),
    needle = part("needle"),
    level = part("level"),
    damage = part("damage");
  const turn = (node: TransformNode | undefined, axis: Vector3, by: number) => {
    if (node) Quaternion.RotationAxisToRef(axis, by, node.rotationQuaternion!);
  };
  // The dial stands across the bottle and leans up, so its needle turns round its own axis.
  const dial = new Vector3(Math.cos(0.5), Math.sin(0.5), 0);
  damage?.setEnabled(false);
  return {
    /** `raised` 0 hanging, 1 ready to spray. */
    pose(raised: number, squeezed: number) {
      turn(horn, X, TIPPED.horn * raised);
      turn(lever, X, TIPPED.lever * squeezed);
    },
    /** 0 empty, 1 full. */
    fill(amount: number, broken = false) {
      const left = Math.min(1, Math.max(0, broken ? 0 : amount));
      turn(needle, dial, -(left - 0.5) * NEEDLE * 2);
      // It shrinks towards the foot, which is where its node stands.
      if (level) {
        level.setEnabled(left > 0.01);
        level.scaling.set(1, 1, Math.max(0.01, left));
      }
      if (damage && damage.isEnabled(false) !== broken)
        damage.setEnabled(broken);
    },
  };
}

export function createExtinguisherHold(root: TransformNode) {
  const parts = extinguisherParts(root),
    tilt = new Quaternion();
  let raised = 0,
    squeezed = 0;
  parts.pose(0, 0);
  parts.fill(1);
  return {
    get raised() {
      return raised;
    },
    fill: parts.fill,
    /** Turns the item in the hand. `rest` is how it lies there otherwise. */
    step(spraying: boolean, dt: number, rest: Quaternion) {
      const by = dt / RAISE_S;
      raised = Math.min(1, Math.max(0, raised + (spraying ? by : -by)));
      squeezed = Math.min(
        1,
        Math.max(0, squeezed + (spraying && raised > 0.7 ? by * 2 : -by * 2)),
      );
      const eased = raised * raised * (3 - 2 * raised);
      parts.pose(eased, squeezed);
      Quaternion.RotationAxisToRef(X, TIPPED.bottle * eased, tilt);
      rest.multiplyToRef(tilt, (root.rotationQuaternion ??= new Quaternion()));
    },
  };
}
