import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AirRoom } from "@sidereal/sim/hull-air";
import { noise } from "./torn-noise";
export const CEILING_M = 2.45;
/** Hull between the ceiling and the plate, as far as it shows. */
const HULL_M = 0.25;
/** The line of sight begins this far inside of the walls, metres: a hole in the hull lies beside its room. */
const INWARD_M = 0.9;
/** The room is drawn this much smaller, or a gash of a metre would show a metre of its floor. */
const SMALLER = 1.7;
/** Two holes nearer than this are one opening. */
const JOINED_M = 0.95;

/** Corners of the torn edge of a hole and how far each is from its middle. */
export const HOLE_CORNERS = 22;
export const holeEdge = (corner: number, radius: number) => {
  const k = ((corner % HOLE_CORNERS) + HOLE_CORNERS) % HOLE_CORNERS;
  return radius * (0.62 + 0.42 * noise(k) + (k % 3 === 0 ? 0.14 : 0));
};

/** A hole as it lies on the hull. */
export interface PlacedHole {
  readonly at: Vector3;
  readonly turn: Quaternion;
  readonly radius: number;
}

export interface RoomInput {
  bounds: AirRoom["bounds"];
  holes: { at: number[]; turn: number[]; radius: number }[];
}
export function buildPlate(room: RoomInput) {
  const holes = room.holes.map((h) => ({
    at: Vector3.FromArray(h.at),
    turn: Quaternion.FromArray(h.turn),
    radius: h.radius,
  }));
  const [x0, y0, x1, y1] = room.bounds,
    positions: number[] = [],
    inside: number[] = [],
    indices: number[] = [];
  /** One line of sight for the whole gash: from its place on the hull to one inside of the walls. */
  const axis = (key: "x" | "z", low: number, high: number) => {
    const at = holes.map((hole) => hole.at[key]),
      from = Math.min(...at),
      half = (Math.max(...at) - from) / 2,
      least = Math.min(INWARD_M, (high - low) / 2),
      room = (high - low) / 2 - least,
      by =
        half > 0.01 ? Math.min(SMALLER, Math.max(0.6, room / half)) : SMALLER,
      reach = Math.min(room, half * by),
      middle = Math.max(
        low + least + reach,
        Math.min(high - least - reach, from + half),
      );
    return (n: number) => middle + (n - from - half) * by;
  };
  const alongX = axis("x", x0, x1),
    alongZ = axis("z", -y1, -y0),
    begin = ({ x, y, z }: Vector3) =>
      [alongX(x), Math.min(y, CEILING_M + HULL_M), alongZ(z)] as const;
  const point = (at: Vector3) => {
    positions.push(at.x, at.y, at.z);
    inside.push(...begin(at));
    return positions.length / 3 - 1;
  };
  const opening = Vector3.Zero(),
    out = holes.map(({ turn }) =>
      Vector3.Forward().applyRotationQuaternion(turn),
    );
  holes.forEach((hole, i) => {
    const centre = point(hole.at),
      rim = Array.from({ length: HOLE_CORNERS }, (_, k) => {
        const a = (k / HOLE_CORNERS) * Math.PI * 2,
          r = holeEdge(k, hole.radius) * 0.94;
        return point(
          new Vector3(Math.cos(a) * r, Math.sin(a) * r, 0)
            .applyRotationQuaternion(hole.turn)
            .add(hole.at),
        );
      });
    rim.forEach((corner, k) =>
      indices.push(centre, corner, rim[(k + 1) % HOLE_CORNERS]!),
    );
    opening.addInPlaceFromFloats(...begin(hole.at));
    // What tore between two holes is gone as well.
    holes.slice(i + 1).forEach((other, j) => {
      const along = other.at.subtract(hole.at);
      if (along.length() > JOINED_M || along.length() < 0.05) return;
      // Over the edge of the roof only to its own other half, which comes next.
      if (j > 0 && Vector3.Dot(out[i]!, out[i + 1 + j]!) < 0.85) return;
      const n = out[i]!.add(out[i + 1 + j]!).normalize(),
        side = Vector3.Cross(along, n).normalize(),
        [a, b, c, d] = [-1, 1].flatMap((way) =>
          [hole, other].map((one) =>
            point(one.at.add(side.scale(way * one.radius * 0.6))),
          ),
        ) as [number, number, number, number];
      indices.push(a, b, c, b, d, c);
    });
  });

  return {
    positions: Float32Array.from(positions),
    indices:
      positions.length / 3 > 65535
        ? Uint32Array.from(indices)
        : Uint16Array.from(indices),
    inside: Float32Array.from(inside),
    opening: opening.asArray(),
  };
}
export const roomInput = (
  room: AirRoom,
  holes: readonly PlacedHole[],
): RoomInput => ({
  bounds: room.bounds,
  holes: holes.map((h) => ({
    at: h.at.asArray(),
    turn: h.turn.asArray(),
    radius: h.radius,
  })),
});
