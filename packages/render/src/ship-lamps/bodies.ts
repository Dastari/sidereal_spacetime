/** The lamps people carry: the one on a helmet and the one on a gun. Indoors walls and shut doors stop
 * their light, by the same lines that stop loose pieces. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { BODY_LAMPS, type BodyLampKind } from "@sidereal/content/body-lamps";
import { LAMP_COLOUR } from "@sidereal/content/ship-lamps";
import type { WallQuery } from "../hit-surface";
import { WALL_RAYS } from "./choose";
import type { Lamp, Point3 } from "./types";

interface Room {
  /** Frame of the walls, and how far it is to the next one there. */
  readonly root: TransformNode;
  readonly wall: WallQuery;
  /** At a place in that frame: 0 lit as usual, 1 without power. */
  readonly dark: (x: number, y: number) => number;
}
export interface LampBearer {
  readonly id: string;
  readonly own?: boolean;
  readonly lamps: readonly BodyLampKind[];
  /** Looks along its own -Z. */
  readonly root: TransformNode;
  readonly head?: TransformNode;
  /** The lamp of the gun, while that is in the hand. */
  readonly gun?: { readonly position: Vector3; readonly direction: Vector3 };
}
/** The lamp sits on the brow, which all space helmets have at the same place over the head joint. */
const FORE_M = 0.34,
  UP_M = 0.38,
  /** Without a skeleton, as on the simple bodies far away. */
  HEAD_M = 1.6;
/** Looks this much down, so that the floor before the feet is lit. */
const DIP = 0.3;

/** Radius of the glass, metres. The glow round it is a thin ring where there is light, or the gun would not
 * be seen behind it, and wider in the dark. */
const GLASS_M = { helmet: 0.02, gun: 0.0185 },
  GLOW = 2.1,
  GLOW_DARK = 3.6,
  /** From far away a point of light is left. */
  LEAST = 0.003;
/** Of its strength in a lit room: a pale floor there is bright already and would turn white. */
const LIT_ROOM = 0.18;

const ahead = new Vector3(0, 0, -1),
  local = new Vector3(),
  turned = new Vector3(),
  inverse = new Matrix();

export function bodyLampsOf(
  bearers: Iterable<LampBearer>,
  /** Not in open space. */
  room?: Room,
  /** In open space: 0 the usual light, 1 none. */
  darkOutside = 0,
): Lamp[] {
  const lamps: Lamp[] = [];
  for (const { id, own, lamps: kinds, root, head, gun } of bearers)
    for (const kind of kinds) {
      const world = root.computeWorldMatrix(true);
      let at: Vector3, way: Vector3;
      if (kind === "gun") {
        // Put away it shines nowhere.
        if (!gun) continue;
        ({ position: at, direction: way } = gun);
      } else {
        way = Vector3.TransformNormal(ahead, world).normalize();
        at = head
          ? head.getAbsolutePosition().clone()
          : root.getAbsolutePosition().add(new Vector3(0, HEAD_M, 0));
        at.addInPlace(way.scale(FORE_M)).addInPlaceFromFloats(0, UP_M, 0);
        way.y -= DIP;
        way.normalize();
      }
      const spec = BODY_LAMPS[kind];
      let dark = darkOutside,
        share = 1;
      if (room) {
        const [x, y] = inRoom(room.root, at);
        dark = room.dark(x, y);
        share = LIT_ROOM + (1 - LIT_ROOM) * dark;
      }
      lamps.push({
        id: `${id}/${kind}`,
        at: [at.x, at.y, at.z] as Point3,
        way: [way.x, way.y, way.z] as Point3,
        ...{ inner: spec.inner, outer: spec.outer, reach: spec.reach },
        ...{ colour: LAMP_COLOUR, strength: spec.strength * share, own },
        halo: {
          metres: GLASS_M[kind] * (GLOW + (GLOW_DARK - GLOW) * dark),
          least: LEAST * (1 + 0.5 * dark),
        },
        ...(room && { walls: () => wallsBefore(room, at, way, spec) }),
      });
    }
  return lamps;
}

/** Ship metres: x as in the picture, y ahead where the picture has -z. */
function inRoom(root: TransformNode, at: Vector3): [x: number, y: number] {
  root.computeWorldMatrix(true).invertToRef(inverse);
  Vector3.TransformCoordinatesToRef(at, inverse, local);
  return [local.x, -local.z];
}

/** Metres to the wall for each of WALL_RAYS directions across the cone, from its one edge to the other. */
function wallsBefore(
  { root, wall }: Room,
  at: Vector3,
  way: Vector3,
  { outer, reach }: { outer: number; reach: number },
): number[] {
  // Also makes `inverse`.
  const from = inRoom(root, at),
    half = (outer * Math.PI) / 180,
    flat = Math.hypot(way.x, way.z) || 1,
    x = way.x / flat,
    z = way.z / flat;
  return Array.from({ length: WALL_RAYS }, (_, i) => {
    const turn = half * ((2 * i) / (WALL_RAYS - 1) - 1),
      [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    turned.set(x * cos - z * sin, 0, x * sin + z * cos);
    Vector3.TransformNormalToRef(turned, inverse, turned);
    return wall(from, [turned.x, -turned.z], reach);
  });
}
