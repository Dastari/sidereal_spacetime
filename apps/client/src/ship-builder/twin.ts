/**
 * Both sides at once (#876): what is built on one side of a ship is built on the other side too.
 * The line between them runs from stern to bow, along +X of the plan.
 */
import { mirrorTile, sameRect } from "@sidereal/content/prefab-symmetry";
import type {
  FaceNormal,
  QuarterTurn,
  ShapeTileId,
} from "@sidereal/content/construction-grammar";
import type { VesselCommand, VesselPiece } from "@sidereal/sim/vessel-edit";

type Box = VesselPiece["rect"];
const OTHER: Readonly<Record<FaceNormal, FaceNormal>> = {
  fore: "fore",
  aft: "aft",
  port: "starboard",
  starboard: "port",
};
export const OTHER_SIDE = "On the other side: ";

export const mirrorBox = ([x0, y0, x1, y1]: Box, line: number): Box => [
  ...([x0, 2 * line - y1] as const),
  ...([x1, 2 * line - y0] as const),
];
export const mirrorPoint = (
  [x, y]: readonly [number, number],
  line: number,
): [number, number] => [x, 2 * line - y];

/** The same piece on the other side. What hangs on the hull stands at a point, all else at the
 * corner of its box. Undefined for a piece in the middle, which is its own twin. */
export function twinPiece(
  p: VesselPiece,
  line: number,
): VesselPiece | undefined {
  const rect = mirrorBox(p.rect, line);
  if (sameRect(rect, p.rect)) return undefined;
  const [x, y] = p.at;
  return {
    ...p,
    rect,
    at:
      p.kind === "side"
        ? mirrorPoint(p.at, line)
        : [x, 2 * line - y - (p.rect[3] - p.rect[1])],
    ...(p.turn ? { turn: OTHER[p.turn] } : {}),
  };
}
/** The piece that stands there already. */
export function twinIn(
  pieces: readonly VesselPiece[],
  p: VesselPiece,
  line: number,
) {
  const twin = twinPiece(p, line);
  return (
    twin &&
    pieces.find(
      (q) =>
        q.what === p.what &&
        q.kind === p.kind &&
        q.rect.every((v, i) => Math.abs(v - twin.rect[i]!) < 0.01),
    )
  );
}

/** A tile of the hull, or a stretch of wall, on the other side. */
export function twinTile(
  c: VesselCommand,
  line: number,
): VesselCommand | undefined {
  if (c.do === "hull-remove") {
    const y = 2 * line - c.cell[1] - 1;
    return y === c.cell[1] ? undefined : { ...c, cell: [c.cell[0], y] };
  }
  if (c.do === "wall") {
    const [a, b] = [mirrorPoint(c.a, line), mirrorPoint(c.b, line)];
    const same = [a, b].every((p) =>
      [c.a, c.b].some((q) => q[0] === p[0] && q[1] === p[1]),
    );
    return same ? undefined : { ...c, a, b };
  }
  if (c.do !== "hull-add") return undefined;
  const { x, y, shape, rot, reflected } = mirrorTile(
    {
      ...{ x: c.cell[0], y: c.cell[1] },
      shape: c.shape ?? ("square" as ShapeTileId),
      rot: c.rot ?? (0 as QuarterTurn),
      reflected: c.reflected ?? false,
    },
    line,
  );
  if (y === c.cell[1] && x === c.cell[0]) return undefined;
  return {
    ...{ do: "hull-add", cell: [x, y] },
    ...(c.shape ? { shape, rot, reflected } : {}),
  };
}
