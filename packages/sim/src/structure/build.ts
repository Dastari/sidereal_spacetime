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
import { toPlan, type StructureLayer } from "./layers";
import { walls, lining } from "./walls";
import { wallEquipment } from "./wall-equipment";
import { hullSides } from "./hull";
import { floors } from "./floors";
import { tallHold } from "./tall-hall";
import { roof } from "./roof";
import { roomsOnRoof } from "./roof-cargo";
import { hood } from "./hood";
import { crystals } from "./crystals";
import { jaws } from "./jaws";
import { fort, keel } from "./fort";
import { stairsHousing, strutHousing } from "./landing";
import { underside } from "./underside";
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
  const out: BuiltStructure = {
    ...empty(),
    equipment,
    ...(input.hood && { hood: input.hood }),
  };
  for (const volume of input.volumes) {
    hullSides(out, input, volume);
    if (input.patched) jaws(out, input, volume);
    if (inside && volume.rooms) lining(out, input, volume);
    else if (volume.tub) hood(out, input);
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
  if (input.tallHold && !inside) tallHold(out);
  if (input.fort && !inside) fort(out, input);
  if (input.struts || input.station) underside(out, input);
  if (input.station) {
    const hull = input.volumes.find(({ rooms }) => rooms);
    if (hull) keel(out, hull.outline, hull.z[0] - (input.belly ?? 0));
  }
  for (const strut of input.struts ?? []) strutHousing(out, strut);
  for (const stairs of input.stairs ?? []) stairsHousing(out, stairs);
  if (inside) {
    floors(out, input);
    walls(out, input);
  }
  if (input.patched) return { ...out, layers: out.layers.map(patches(input)) };
  if (input.checks)
    return { ...out, layers: out.layers.map(whiter(input.small)) };
  return out;
}
/** The sides of the hull alone: a small part of the work, for what lies or floats beside them. */
export function buildHullSides(plain: StructureInput) {
  const input = withCockpit(plain),
    out = empty();
  for (const volume of input.volumes) hullSides(out, input, volume);
  return out.layers;
}
/** What the hull is made of as it is seen from outside. Of the rooms only a few show
 * there, so a ship can keep its outside when other rooms become known. */
export function outsideOfStructure(input: StructureInput): StructureInput {
  const shown = new Set([
    ...roomsOnRoof(input.rooms),
    ...(input.tub ? input.rooms.filter(({ use }) => use === "cockpit") : []),
  ]);
  return {
    ...input,
    rooms: input.rooms
      .filter((room) => shown.has(room))
      .map((room, i) => ({ ...room, id: `${i}`, finish: undefined })),
    floors: [],
    edges: [],
    doors: [],
    stands: [],
    buttons: [],
    grids: [],
  };
}
/** A ship of the Watch is dark: white posts show where its corners are. Hardly a white
 * block of the larger ones fits on a small roof: there the plates between the parts and
 * the brow of the cockpit wear the bright colour too. */
const whiter =
  (small = false) =>
  (layer: StructureLayer): StructureLayer =>
    layer.slot === "primary" &&
    layer.zone === "outside" &&
    (layer.part === "hull.corner" ||
      (small && /^(roof\.(plate|brow)|hull\.pod)$/.test(layer.part)))
      ? { ...layer, slot: "accent" }
      : layer;
/** Every sixth plate outside is yellow, as if it came from another ship, and on each
 * side one hole was closed with nothing but such plates. Many others are mended. The
 * boards for a name stay plain. */
function patches(input: StructureInput) {
  const xs = (
      input.baseOutline ??
      input.volumes.find(({ rooms }) => rooms)?.outline ??
      []
    ).map((p) => p[0]),
    [stern, bow] = [Math.min(...xs), Math.max(...xs)],
    scars = ["starboard", "port"].map(
      (side) =>
        stern + (bow - stern) * (0.45 + 0.25 * hash01("scar", input.id, side)),
    );
  return (layer: StructureLayer): StructureLayer => {
    const { part, slot, points, frame, skin, axis, mitre } = layer;
    if (slot !== "primary" || skin === "plain") return layer;
    if (!/^(hull\.(plate|pod|post|flank)|roof\.(plate|rim))$/.test(part))
      return layer;
    const [us, vs] = [points.map((p) => p[0]), points.map((p) => p[1])],
      wide = Math.max(...us) - Math.min(...us),
      deep = Math.max(...vs) - Math.min(...vs);
    if (part === "roof.plate" && wide * deep > 1100) return layer;
    // In an inner corner a block of the rim ends in a point: in another colour than its
    // neighbour that would be a loose triangle on the roof.
    if (mitre && (mitre[0] < -0.2 || mitre[1] > 0.2)) return layer;
    const dice = hash01("patch", part, frame.x, frame.y, us[0]!, vs[0]!),
      side = part.startsWith("hull"),
      [x] = toPlan(
        frame,
        axis === "along"
          ? (layer.from + layer.to) / 2
          : (Math.min(...us) + Math.max(...us)) / 2,
        0,
      ),
      // Starboard looks to bow, port to stern.
      scar = scars[Math.cos(frame.turn) > 0 ? 0 : 1]!;
    if (dice < (side && Math.abs(x - scar) < 2.6 ? 0.8 : 0.17))
      return { ...layer, slot: "trim" };
    // Some of the grey blocks along the edge of the roof are black.
    if (part === "roof.rim" && dice > 0.74)
      return { ...layer, slot: "secondary" };
    return side && skin === "panel" && dice > 0.6
      ? { ...layer, skin: "patched" }
      : layer;
  };
}
/** Only the leaves of its doors, closed: they move, so they are drawn alone. With the
 * lamps of the walls and doors, which light them. */
export function structureLeaves(plain: StructureInput) {
  const out = empty(),
    input = withCockpit(plain),
    closed = { ...input, doorsOpen: 0 };
  for (const volume of input.volumes) hullSides(out, closed, volume);
  if (input.cut !== undefined) walls(out, closed);
  return {
    layers: out.layers.filter(({ role }) => role === "leaf"),
    lamps: out.lamps,
  };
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
