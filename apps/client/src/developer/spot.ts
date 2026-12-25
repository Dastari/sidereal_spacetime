/**
 * What stands at a place of a station (#876): somebody who works there, a piece of furniture, or
 * else the room. The world room outlines it, and the designers open on exactly that.
 */
import { stationPieceName } from "@sidereal/content/station-furnish-pieces";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import type { StationPoint } from "@sidereal/content/station-plan";
import { npcId, npcIn } from "@sidereal/content/npcs";
import { roomRows, stationPieceFootprint } from "@sidereal/sim/station-dress";
import { stationPostPlace, stationPosts } from "@sidereal/sim/station-posts";
import {
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type { StationSelection } from "./vessels-station";

export type StationSpot = {
  readonly name: string;
  readonly deck: number;
  /** Its outline on the station, in metres. */
  readonly outline: readonly StationPoint[];
} & (
  | { readonly post: string; readonly pick?: undefined }
  | {
      readonly pick: StationSelection;
      /** The piece itself: a draft can have it in another place of its list. */
      readonly row?: StationFurnishRow;
      readonly post?: undefined;
    }
);

/** Somebody is easier to hit than they are wide. */
const PERSON_M = 0.6;
const inside = (outline: readonly StationPoint[], [x, y]: StationPoint) => {
  let odd = false;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      odd = !odd;
  });
  return odd;
};
const sizeOf = (outline: readonly StationPoint[]) =>
  Math.abs(
    outline.reduce((sum, [x, y], i) => {
      const [nx, ny] = outline[(i + 1) % outline.length]!;
      return sum + x * ny - nx * y;
    }, 0),
  );

export function stationSpot(
  station: CompiledStation,
  deck: number,
  at: StationPoint,
): StationSpot | undefined {
  const { plan } = station;
  let near = PERSON_M,
    who: StationSpot | undefined;
  for (const post of stationPosts(plan)) {
    const p = stationPostPlace(station, post),
      far = p?.deck === deck ? Math.hypot(p.x - at[0], p.y - at[1]) : Infinity;
    if (!p || far >= near) continue;
    near = far;
    who = {
      ...{ post: post.id, deck },
      name: npcIn(plan, npcId(plan.id, post.id))?.name ?? post.role,
      outline: Array.from({ length: 12 }, (_, i): StationPoint => {
        const a = (i / 12) * Math.PI * 2;
        return [
          p.x + (Math.cos(a) * PERSON_M) / 2,
          p.y + (Math.sin(a) * PERSON_M) / 2,
        ];
      }),
    };
  }
  if (who) return who;
  const room = [...station.rooms.values()].find(
      (r) => r.deck === deck && inside(r.polygon, at),
    ),
    wing = plan.wings.find(({ id }) => id === room?.wing);
  if (!room || !wing) return undefined;
  // A cup on a table is meant, not the table.
  const [piece] = roomRows(plan, room.id)
    .map((row, index) => {
      const outline = stationPieceFootprint(row).corners.map((p) =>
        wingToStation(wing, p),
      );
      return { row, index, outline, size: sizeOf(outline) };
    })
    .filter(({ outline }) => inside(outline, at))
    .sort((a, b) => a.size - b.size);
  return piece
    ? {
        ...{ name: stationPieceName(piece.row[0]), deck },
        pick: { kind: "piece", id: room.id, piece: piece.index },
        ...{ outline: piece.outline, row: piece.row },
      }
    : {
        ...{ name: room.name, deck },
        pick: { kind: "room", id: room.id },
        outline: room.polygon,
      };
}
