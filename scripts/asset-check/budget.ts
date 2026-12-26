/**
 * What a model may cost, by the art bible (rules D1 to D11), and the cheap half of
 * the asset check: triangles, materials, pictures and pivot. Holes, colours and the
 * look itself need `sides.ts` and somebody who looks at `sheets.ts`.
 */
import type { Model } from "./models";

/** The aims of the art bible. */
const BY_KIND: Record<Model["kind"], number> = {
  furniture: 1500,
  machine: 6000,
  goods: 1200,
  "ship part": 4000,
  item: 4000,
  pack: 1900,
  worn: 3000,
  drone: 6000,
  structure: 1200,
};
/** The first that fits counts, before the kind. */
const SPECIAL: readonly [RegExp, number][] = [
  [/^item\.(legend|unique)_/, 6000],
  // Large landmarks of a station: one of each, never a row.
  [/^(roof\.(equip|landmark|dome)|platform|tree|machine-kit:)/, 6000],
  [/^belt\./, 2500],
];
/** A little over the aim is a matter of taste; half as much again is not. */
const SLACK = 1.5;
/** The aim for a factory machine counts for each of its lanes (rule D7). */
const lanesOf = (id: string) =>
  /-md$/.test(id) ? 2 : /-lg$/.test(id) ? 3 : /-xl$/.test(id) ? 4 : 1;
export const budgetOf = ({ id, kind }: Pick<Model, "id" | "kind">) =>
  (SPECIAL.find(([pattern]) => pattern.test(id))?.[1] ?? BY_KIND[kind]) *
  (kind === "machine" ? lanesOf(id) : 1);
/** Most materials in one file, or it cannot be drawn in few calls. */
export const MOST_MATERIALS = 8;
/** Metres a pivot may be off before anybody sees it. */
const OFF = 0.03;

/** Faults of one model, as short words that also stand in `known-budget.json`. */
export function budgetFaults(model: Model) {
  const t = model.triangles(),
    faults: Record<string, number> = {},
    triangles = model.drawn?.() ?? t.length / 9;
  if (triangles > budgetOf(model) * SLACK) faults.triangles = triangles;
  if (model.stands === true) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i++) {
      const k = i % 3;
      if (t[i]! < min[k]!) min[k] = t[i]!;
      if (t[i]! > max[k]!) max[k] = t[i]!;
    }
    if (Math.abs(min[2]!) > OFF) faults.floor = +min[2]!.toFixed(2);
    // What the origin is not even inside of was exported at a wrong place.
    if (min[0]! > 0 || max[0]! < 0 || min[1]! > 0 || max[1]! < 0)
      faults.pivot = 1;
  }
  return faults;
}
/** Materials and pictures of a model file, from its header alone. */
export function fileFaults(bytes: Uint8Array) {
  const at = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    doc = JSON.parse(at.toString("utf8", 20, 20 + at.readUInt32LE(12))) as {
      materials?: unknown[];
      images?: unknown[];
    },
    faults: Record<string, number> = {};
  if ((doc.materials?.length ?? 0) > MOST_MATERIALS)
    faults.materials = doc.materials!.length;
  if (doc.images?.length) faults.pictures = doc.images.length;
  return faults;
}
