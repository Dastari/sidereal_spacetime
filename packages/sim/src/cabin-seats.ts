/**
 * Where people sit and lie on the furniture of a ship (#907). The places come from the drawings
 * (`cabin-furniture.v1.json`); a chair before a table or a wall is got into from the side that is
 * free. Pure and without state: the server derives the same places.
 */
import { CABIN_RESTS, cabinPiece } from "@sidereal/content/cabin-furniture";
import {
  deriveInterior,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "./prefab-construction";
import { prefabShipObjects } from "./prefab-deck-objects";
import type { PrefabSeatDefinition } from "./prefab-seats";

type Pt = [number, number];
const OUT = { fore: [1, 0], aft: [-1, 0], port: [0, 1], starboard: [0, -1] };
/** Half a person, half a wall and the step beside a seat. */
const BODY = 0.3,
  WALL = 0.125,
  STEP = 0.06;
/** Way of looking for a direction in ship metres: 0 is fore, counter-clockwise. */
const facingOf = (x: number, y: number) => Math.atan2(-x, y);

export function prefabCabinSeats(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  edgeSeats: (beds: PrefabSeatDefinition[]) => PrefabSeatDefinition[],
): PrefabSeatDefinition[] {
  const objects = prefabShipObjects(doc, catalog),
    furniture = objects.filter(({ designId }) => CABIN_RESTS[designId ?? ""]);
  if (!furniture.length) return [];
  const solid = objects.filter(({ blocks }) => blocks),
    { sockets, floors } = deriveInterior(doc, 0, catalog),
    // Not under the slanted glass, nor on a floor that a slanted wall cuts.
    whole = new Set(
      floors.filter(({ partial }) => !partial).map(({ cell }) => cell.join()),
    ),
    toShip = prefabToShipMetres(doc);
  const seats: PrefabSeatDefinition[] = [],
    beds: PrefabSeatDefinition[] = [];
  for (const o of furniture) {
    const cx = (o.min[0] + o.max[0]) / 2,
      cy = (o.min[1] + o.max[1]) / 2,
      half = [(o.max[0] - o.min[0]) / 2, (o.max[1] - o.min[1]) / 2] as const,
      socket = sockets.find(
        (s) =>
          s.designId === o.designId &&
          Math.hypot(
            s.at[0] + s.size[0] / 2 - cx,
            s.at[1] + s.size[1] / 2 - cy,
          ) < 1e-6,
      ),
      room = doc.rooms.find(({ id }) => id === socket?.room)?.rect,
      n = OUT[socket?.facing ?? "fore"],
      design = o.designId!,
      piece = cabinPiece(design)!,
      rest = CABIN_RESTS[design]!;
    // Piece +Y is `n`, piece +X a quarter turn to its right.
    const turned = (x: number, y: number): Pt => [
      n[1]! * x + n[0]! * y,
      -n[0]! * x + n[1]! * y,
    ];
    /** Far enough from the four sides of the room, but one may stand in an open side. */
    const inRoom = (at: Pt) =>
      !room ||
      [0, 1, 2, 3].every((side) => {
        const across = side % 2,
          line = room[side]!,
          away = side < 2 ? at[across]! - line : line - at[across]!;
        if (away >= BODY + WALL) return true;
        const along = at[1 - across]!;
        return (
          away > 0 &&
          doc.edges.some(
            ({ type, a, b }) =>
              type === "open" &&
              a[across] === line &&
              b[across] === line &&
              along - BODY >= Math.min(a[1 - across]!, b[1 - across]!) &&
              along + BODY <= Math.max(a[1 - across]!, b[1 - across]!),
          )
        );
      });
    const free = ([x, y]: Pt) =>
      inRoom([x, y]) &&
      [-BODY, BODY].every((dx) =>
        [-BODY, BODY].every((dy) =>
          whole.has([Math.floor(x + dx), Math.floor(y + dy)].join()),
        ),
      ) &&
      solid.every(
        ({ min, max }) =>
          Math.hypot(
            Math.max(min[0] - x, 0, x - max[0]),
            Math.max(min[1] - y, 0, y - max[1]),
          ) >
          BODY + 1e-6,
      );
    const fromMiddle = ([x, y]: Pt) =>
      room
        ? Math.hypot(x - (room[0] + room[2]) / 2, y - (room[1] + room[3]) / 2)
        : 0;
    /** Beside the piece, level with a place on it: the nearest free side, else its front. */
    const beside = ([x, y]: Pt, sides: Pt[], step: number): [Pt, Pt] => {
      // Its front, the flank toward the middle of the room and not a corner, its back.
      const rank = ([at, side]: [Pt, Pt, number]) =>
        sides.length < 4
          ? sides.indexOf(side)
          : [0, 1e3, 1e3, 1e6][sides.indexOf(side)]! + fromMiddle(at);
      const ways = sides
        .map((side): [Pt, Pt, number] => {
          const along = side[0] ? 0 : 1,
            edge = [cx, cy][along]! + side[along]! * half[along]!,
            to: Pt = [x, y];
          to[along] = edge + side[along]! * (BODY + step);
          return [to, side, Math.abs(to[along]! - [x, y][along]!)];
        })
        .sort((a, b) => Math.round((a[2] - b[2]) * 1e3) || rank(a) - rank(b));
      const [to, side] = ways.find(([at]) => free(at)) ?? ways[0]!;
      return [to, side];
    };
    const base = {
      assetId: design,
      name: piece.name,
      kind: "seat" as const,
      obstacleId: `prefab-${o.id}`,
      supportHeight: rest.height,
    };
    const plan = (at: Pt): Pt => {
      const [x, y] = turned(...at);
      return [cx + x, cy + y];
    };
    const looks = (degrees: number) =>
      turned(
        -Math.sin((degrees * Math.PI) / 180),
        Math.cos((degrees * Math.PI) / 180),
      ).map((v) => Math.round(v)) as Pt;
    piece.sit?.forEach(([px, py, degrees], i) => {
      const at = plan([px, py]),
        [lx, ly] = looks(degrees),
        [way] = beside(
          at,
          [
            [lx, ly],
            [ly, -lx],
            [-ly, lx],
            [-lx, -ly],
          ],
          STEP,
        ),
        [x, y] = toShip(at),
        [approachX, approachY] = toShip(way);
      seats.push({
        ...base,
        placementId: `prefab:${o.id}` + (i ? `:${i + 1}` : ""),
        x,
        y,
        seatX: x,
        seatY: y,
        approachX,
        approachY,
        // Plan +X is fore, plan +Y port.
        facing: facingOf(-ly, lx),
        sofa: {
          front: rest.front ?? 0.2,
          back: rest.back ?? 1,
          ...(rest.rest && { rest: rest.rest }),
        },
      });
    });
    const lie = piece.lie?.[0];
    if (!lie) continue;
    const at = plan([lie[0], lie[1]]),
      [fx, fy] = looks(lie[2]),
      [way, side] = beside(
        at,
        [
          [fy, -fx],
          [-fy, fx],
        ],
        0.15,
      ),
      [x, y] = toShip(at),
      [approachX, approachY] = toShip(way),
      [seatX, seatY] = toShip([
        way[0] - side[0] * (BODY - 0.0375),
        way[1] - side[1] * (BODY - 0.0375),
      ]);
    beds.push({
      ...base,
      placementId: `prefab:${o.id}`,
      x,
      y,
      seatX,
      seatY,
      approachX,
      approachY,
      facing: facingOf(-side[1], side[0]),
      lie: { x, y, facing: facingOf(-fy, fx), edge: rest.edge ?? 0.45 },
    });
  }
  const edges = edgeSeats(beds).map((seat) => ({
    ...seat,
    // Nothing hangs above these beds.
    sofa: { ...seat.sofa!, under: false },
  }));
  return [
    ...beds.map((bed) => ({
      ...bed,
      shares: edges
        .filter(({ shares }) => shares?.includes(bed.placementId))
        .map(({ placementId }) => placementId),
    })),
    ...edges,
    ...seats,
  ];
}
