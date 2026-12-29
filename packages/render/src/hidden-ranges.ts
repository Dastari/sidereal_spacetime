/**
 * Triangles of single objects left out of a shared batch for a while: a machine that is gone, a locker
 * that stands open. Several may do that in one batch, and each gives back only its own.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

export interface IndexRange {
  readonly indexStart: number;
  readonly indexCount: number;
}
type Indices = Uint16Array | Uint32Array;
interface Hidden {
  all: Indices;
  /** What the mesh has got from here. Another list means that its owner has laid it out anew. */
  given?: unknown;
  by: Map<object, readonly IndexRange[]>;
}
const hidden = new WeakMap<Mesh, Hidden>();
/** The cut of the rooms in a batch (interior-scope/vessel-cull.ts), made again after its list was written whole. */
export const cutAgain = new WeakMap<Mesh, () => void>();
function stateOf(mesh: Mesh) {
  const state = hidden.get(mesh);
  if (!state || state.given === mesh.getIndices()) return state;
  hidden.delete(mesh);
  return undefined;
}

/** `who` leaves out these now, and nothing else that it left out before. */
export function hideRanges(
  mesh: Mesh,
  who: object,
  ranges: readonly IndexRange[],
) {
  if (mesh.isDisposed()) return;
  let state = stateOf(mesh);
  if (!state) {
    if (!ranges.length) return;
    const now = mesh.getIndices() ?? [],
      all =
        now instanceof Uint16Array
          ? Uint16Array.from(now)
          : Uint32Array.from(now);
    if (!all.length) return;
    hidden.set(mesh, (state = { all, by: new Map() }));
  } else if (!ranges.length && !state.by.has(who)) return;
  if (ranges.length) state.by.set(who, ranges);
  else state.by.delete(who);
  const next = state.all.slice();
  for (const list of state.by.values())
    for (const { indexStart, indexCount } of list)
      // Triangles without a surface: the places of the others stay what they were.
      next.fill(state.all[indexStart]!, indexStart, indexStart + indexCount);
  // The owner of a batch goes on writing into the buffer that it made.
  if (mesh.metadata?.nativeBatch) mesh.updateIndices(next, 0, false);
  else mesh.setIndices(next, null, true);
  state.given = mesh.getIndices();
  cutAgain.get(mesh)?.();
  if (!state.by.size) hidden.delete(mesh);
}
/** All its triangles, also those that are left out now. */
export const wholeIndices = (mesh: Mesh) =>
  stateOf(mesh)?.all ?? mesh.getIndices();
