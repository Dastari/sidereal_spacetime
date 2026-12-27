import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** Where a ship is in the scene and which way it points; also for a node inside another one, as the
 * view of the own ship is. */
export interface ShipFrame {
  x: number;
  y: number;
  z: number;
  cos: number;
  sin: number;
}
const frame: ShipFrame = { x: 0, y: 0, z: 0, cos: 1, sin: 0 };
/** Read it before the next call: it is the same object every time. From the places as they are set now,
 * because the matrices are only worked out with the picture. */
export function shipFrame(root: TransformNode): Readonly<ShipFrame> {
  let { x, y, z } = root.position,
    yaw = root.rotation.y;
  for (
    let node = root.parent as TransformNode | null;
    node?.position;
    node = node.parent as TransformNode | null
  ) {
    const cos = Math.cos(node.rotation.y),
      sin = Math.sin(node.rotation.y),
      out = node.position.x + cos * x + sin * z;
    z = node.position.z - sin * x + cos * z;
    x = out;
    y += node.position.y;
    yaw += node.rotation.y;
  }
  frame.cos = Math.cos(yaw);
  frame.sin = Math.sin(yaw);
  frame.x = x;
  frame.y = y;
  frame.z = z;
  return frame;
}
