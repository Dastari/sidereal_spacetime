/** The packed models that ships show for their parts, their nose windows, roof
 * boxes and some furniture (packages/render/src/prefab-ship/fleet-components.ts). */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import cabin from "../../packages/render/src/prefab-ship/cabin-kit.json";
import pins from "../../packages/render/src/prefab-ship/orbital-kit.json";

/** Three pictures come before the models. */
const PICTURES = 512 * 512 * 4 * 3;
export const FLEET_FILE = "assets/source/ship-kit/orbital-r001/orbital.kit.gz";
/** The furniture of ship rooms has a file of its own, without pictures. */
const CABIN_FILE = "assets/source/ship-kit/cabin-r001/cabin.kit.gz";
export const fleetPins = new Map(
  [...pins.pieces, ...cabin.pieces].map((p) => [p.id, p]),
);
/** The name of a ship part in this set. */
export const fleetId = (part: string) =>
  ["drive.", "module.", ""]
    .map((kind) => kind + part)
    .find((id) => fleetPins.has(id));
/** Model of each piece, or nothing when the large file is not in this checkout. */
export function fleetModels(root: string) {
  const packed = readFileSync(`${root}/${FLEET_FILE}`);
  if (packed[0] !== 0x1f) return undefined;
  const whole = gunzipSync(packed),
    out = new Map<string, Uint8Array>();
  let at = PICTURES;
  for (const p of pins.pieces) {
    out.set(p.id, whole.subarray(at, at + p.bytes));
    at += p.bytes;
  }
  const rooms = gunzipSync(readFileSync(`${root}/${CABIN_FILE}`));
  at = 0;
  for (const p of cabin.pieces) {
    out.set(p.id, rooms.subarray(at, at + p.bytes));
    at += p.bytes;
  }
  return out;
}
