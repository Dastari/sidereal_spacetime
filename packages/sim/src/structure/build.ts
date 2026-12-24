/**
 * The calm look of ship structure as rules (issue #509): large quiet plates, a
 * stripe in the faction's colour, one line of light. The input is plain rooms,
 * edges and doors, so a station plan can feed it as well as a ship. All of it
 * is layers on the 1/16 m lattice, see `layers.ts`.
 */
import {
  type StructureInput,
  type BuiltStructure,
  type WallKind,
} from "./input";
import { hash01 } from "@sidereal/content/construction-grammar";
import { type StructureLayer } from "./layers";
import { walls, lining } from "./walls";
import { wallEquipment } from "./wall-equipment";
import { hullSides } from "./hull";
import { floors } from "./floors";
import { roof } from "./roof";
import { crystals } from "./crystals";
import { house, noseInside, noseMate, withCockpit } from "./cockpit";
export type * from "./input";
export { fillTiles } from "./outline";
export { hullBlocks } from "./hull";
export { wallLengths } from "./walls";

export function buildStructure(plain: StructureInput): BuiltStructure {
  const input = withCockpit(plain);
  const inside = input.cut !== undefined;
  let equipment = new Map<string, WallKind>();
  if (inside) {
    // A first round finds the plates that are free.
    const plan = empty();
    for (const volume of input.volumes)
      if (volume.rooms) lining(plan, input, volume);
    walls(plan, input);
    equipment = wallEquipment(plan.walls, input);
  }
  const out: BuiltStructure = { ...empty(), equipment };
  for (const volume of input.volumes) {
    hullSides(out, input, volume);
    if (inside && volume.rooms) lining(out, input, volume);
    else {
      roof(out, input, volume);
      if (input.crystals && !volume.rooms && volume.z[1] - volume.z[0] < 28)
        crystals(out, input, volume);
      for (const run of volume.nose?.runs ?? [])
        noseInside(out, input, volume, run);
      noseMate(out, input, volume);
      if (volume.rooms) house(out, input, volume.z[1]);
    }
  }
  if (inside) {
    floors(out, input);
    walls(out, input);
  }
  return input.patched ? { ...out, layers: out.layers.map(patch) } : out;
}
/** Every sixth plate outside is yellow, as if it came from another ship. The boards
 * for a name stay plain. */
function patch(layer: StructureLayer): StructureLayer {
  const { part, slot, points, frame, skin } = layer;
  if (slot !== "primary" || skin === "plain") return layer;
  if (!/^(hull\.(plate|pod|post|flank)|roof\.(plate|rim))$/.test(part))
    return layer;
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])],
    wide = Math.max(...xs) - Math.min(...xs),
    deep = Math.max(...ys) - Math.min(...ys);
  if (part === "roof.plate" && wide * deep > 1100) return layer;
  return hash01("patch", part, frame.x, frame.y, xs[0]!, ys[0]!) < 0.17
    ? { ...layer, slot: "trim" }
    : layer;
}
/** Only the leaves of its doors, closed: they move, so they are drawn alone. */
export function structureLeaves(plain: StructureInput) {
  const out = empty(),
    input = withCockpit(plain),
    closed = { ...input, doorsOpen: 0 };
  for (const volume of input.volumes) hullSides(out, closed, volume);
  if (input.cut !== undefined) walls(out, closed);
  return out.layers.filter(({ role }) => role === "leaf");
}
const empty = (): BuiltStructure => ({
  layers: [],
  lamps: [],
  runs: new Map(),
  walls: [],
  equipment: new Map(),
  signs: [],
  names: [],
});
