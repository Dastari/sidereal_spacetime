import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";

/** What the graphics card holds of each list. */
const held = new WeakMap<Float32Array, Float32Array>();
/** Sends the numbers of the first `count` thin instances of a mesh, unless the
 * card has them already. Returns whether they were sent. */
export function sendThinInstances(
  mesh: Pick<Mesh, "thinInstanceBufferUpdated">,
  kind: string,
  data: Float32Array,
  stride: number,
  count: number,
) {
  const size = stride * count;
  let there = held.get(data);
  if (!there) held.set(data, (there = new Float32Array(data.length).fill(NaN)));
  let i = 0;
  while (i < size && data[i] === there[i]) i++;
  if (i === size) return false;
  there.set(data.subarray(i, size), i);
  mesh.thinInstanceBufferUpdated(kind);
  return true;
}
