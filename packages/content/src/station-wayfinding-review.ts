import type { StationPlan, StationPoint } from "./station-plan";
import {
  middle,
  stationDoorSigns,
  stationFloorLines,
  stationLinkSigns,
  stationSigns,
  stationWays,
  type WayPlace,
} from "./station-wayfinding";

export interface LostVisitor {
  from: string;
  to: string;
  /** The room where nothing they can read helps any more. */
  at: string;
  why: "nothing says where" | "goes round in circles";
}
export interface StrangerReport {
  walks: number;
  found: number;
  lost: LostVisitor[];
}
/**
 * Sends a stranger from every berth to every public room. They know the room's
 * name and area from the map, and otherwise only what is written in the room
 * they stand in: overhead signs, door plates, floor lines, stair and lift signs.
 */
export function strangerWalks(plan: StationPlan): StrangerReport {
  const ways = stationWays(plan);
  const signs = stationSigns(plan, ways);
  const plates = stationDoorSigns(plan).filter((d) => d.access === "public");
  const links = stationLinkSigns(plan);
  const { lines } = stationFloorLines(plan);
  const lineRooms = lines.map((line) => {
    const rooms: string[] = [];
    for (const [x, y] of dense(line.points)) {
      const room = plan.rooms.find(
        ({ wing, deck, kind, rect: [x0, y0, x1, y1] }) =>
          wing === line.wing &&
          deck === line.deck &&
          kind !== "void" &&
          x > x0 &&
          x < x1 &&
          y > y0 &&
          y < y1,
      );
      if (room && rooms.at(-1) !== room.id) rooms.push(room.id);
    }
    return { line, rooms };
  });
  const report: StrangerReport = { walks: 0, found: 0, lost: [] };
  for (const berth of plan.berths) {
    if (!ways.rooms.has(berth.room)) continue;
    for (const target of ways.rooms.values()) {
      if (target.id === berth.room) continue;
      report.walks++;
      let place: WayPlace = {
        wing: berth.wing,
        deck: ways.rooms.get(berth.room)!.deck,
        room: berth.room,
        at: berth.at,
      };
      const seen = new Set<string>();
      for (;;) {
        if (place.room === target.id) {
          report.found++;
          break;
        }
        const lose = (why: LostVisitor["why"]) =>
          report.lost.push({
            from: berth.id,
            to: target.id,
            at: place.room,
            why,
          });
        if (seen.has(place.room)) {
          lose("goes round in circles");
          break;
        }
        seen.add(place.room);
        const next = read(place);
        if (!next) {
          lose("nothing says where");
          break;
        }
        const room = ways.rooms.get(next)!;
        const door = ways.nodesOf
          .get(place.room)!
          .find((n) => n.rooms.includes(next));
        place = {
          wing: room.wing,
          deck: room.deck,
          room: next,
          at: door?.at ?? middle(room.rect),
        };
      }
      /** The next room, going by what can be read here. */
      function read(at: WayPlace): string | undefined {
        const here = plates.filter((d) => d.from === at.room);
        if (here.some((d) => d.to === target.id)) return target.id;
        const step = (from: WayPlace, to: string) => {
          const node = ways.next(from, to)?.node;
          if (!node) return;
          const path = ways.walk(from, to)!;
          return (
            node.rooms.find((id) => id !== from.room) ??
            path[1]?.rooms.find((id) => id !== from.room)
          );
        };
        const boards = signs.filter((s) => s.room === at.room);
        for (const sign of boards)
          for (const { to } of sign.faces[0].rows)
            if (!to.district && !to.berths && to.room === target.id)
              return step({ ...sign }, target.id);
        for (const sign of boards)
          for (const row of sign.faces[0].rows) {
            const area =
              row.to.district === target.district
                ? row.to.room
                : row.more?.find((m) => m.district === target.district)?.room;
            if (area) return step({ ...sign }, area);
          }
        for (const link of links)
          if (link.room === at.room)
            for (const stop of link.stops)
              if (
                stop.deck === target.deck &&
                stop.tiles.some((t) => t.district === target.district)
              )
                return plan.links
                  .find((l) => l.id === link.link)!
                  .stops.find((s) => s.deck === stop.deck)!.room;
        for (const { line, rooms } of lineRooms) {
          const i = rooms.lastIndexOf(at.room);
          if (line.tile.district === target.district && i >= 0 && rooms[i + 1])
            return rooms[i + 1];
        }
        const area = here.find(
          (d) => d.tile.district === target.district && !seen.has(d.to),
        );
        if (area) return area.to;
        // One way on: take it.
        const onward = ways.nodesOf
          .get(at.room)!
          .flatMap((n) => n.rooms)
          .filter((id) => id !== at.room && !seen.has(id));
        return onward.length === 1 ? onward[0] : undefined;
      }
    }
  }
  return report;
}
function dense(points: readonly StationPoint[]) {
  return points.slice(1).flatMap((b, i) => {
    const a = points[i],
      n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    return Array.from({ length: n + 1 }, (_, k): StationPoint => [
      a[0] + ((b[0] - a[0]) * k) / n,
      a[1] + ((b[1] - a[1]) * k) / n,
    ]);
  });
}
