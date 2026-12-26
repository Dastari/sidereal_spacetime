/** Fit the hand-built distant assembly before Blender writes flat normals.
 * Count the same joints as stationGunLevel, including the frame on side guns. */
import { readFileSync } from "node:fs";
import { fit } from "../distant-fittings.mjs";
const [near, far, cap, mode] = process.argv.slice(2);
const result = fit(readFileSync(far), readFileSync(near), Number(cap), mode);
if (
  result.total > Number(cap) ||
  result.difference > 0.03 ||
  result.after > result.before
)
  throw Error(
    near +
      " " +
      result.total +
      "/" +
      cap +
      " silhouette " +
      result.difference +
      " edges " +
      result.before +
      " to " +
      result.after,
  );
process.stdout.write(JSON.stringify(result.faces));
