/**
 * Triangles of single objects left out of a shared batch for a while: a machine that is gone, a locker
 * that stands open. Several may do that in one batch, and each gives back only its own.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

export interface IndexRange {
  readonly indexStart: number;
  readonly indexCount: number;
}
const hidden = new WeakMap<
  Mesh,
  { all: Uint32Array; by: Map<object, readonly IndexRange[]> }
>();

/** `who` leaves out these now, and nothing else that it left out before. */
export function hideRanges(
  mesh: Mesh,
  who: object,
  ranges: readonly IndexRange[],
) {
  if (mesh.isDisposed()) return;
  let state = hidden.get(mesh);
  if (!state) {
    if (!ranges.length) return;
    const all = Uint32Array.from(mesh.getIndices() ?? []);
    if (!all.length) return;
    hidden.set(mesh, (state = { all, by: new Map() }));
  } else if (!ranges.length && !state.by.has(who)) return;
  if (ranges.length) state.by.set(who, ranges);
  else state.by.delete(who);
  const next = Uint32Array.from(state.all);
  for (const list of state.by.values())
    for (const { indexStart, indexCount } of list)
      // Triangles without a surface: the places of the others stay what they were.
      next.fill(state.all[indexStart]!, indexStart, indexStart + indexCount);
  mesh.setIndices(next, null, true);
  if (!state.by.size) hidden.delete(mesh);
}
/** All its triangles, also those that are left out now. */
export const wholeIndices = (mesh: Mesh) =>
  hidden.get(mesh)?.all ?? mesh.getIndices();
