import type { StationPlan, StationPoint } from "./station-plan";
import {
  walkingDistance,
  type SignTile,
  type StationWays,
  type WayPlace,
} from "./station-wayfinding";
import { signTextWidth } from "./station-sign-text";

/**
 * The big boards that list the berths: which ship lies where, what it is
 * doing, and how far it is to walk. What stays the same comes from the plan;
 * the ships come from the docking lane.
 */

/** One berth now, as `berthInfo` of the docking rules gives it. */
export interface BerthNow {
  berthId: string;
  shipName?: string;
  state: "free" | "assigned" | "arriving" | "docked" | "leaving";
  lines?: string[];
  tone?: "ok" | "warn" | "bad";
}
export interface BerthBoardRow {
  berth: string;
  tile: SignTile;
  /** Metres on foot, as people say it. */
  walk: string;
}
export interface BerthBoard {
  id: string;
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
  rotationDeg: number;
  title: string;
  /** Width, depth and height of the whole board. */
  size: [number, number, number];
  columns: number;
  rows: BerthBoardRow[];
}
export const BERTH_BOARD = {
  row: 0.52,
  head: 0.72,
  /** Clear floor under the board. */
  foot: 0.45,
  cap: 0.3,
  pad: 0.18,
  column: 4.7,
} as const;

/** From a place to a berth on foot, through doors, stairs and lifts. */
export function walkToBerth(ways: StationWays, from: WayPlace, id: string) {
  const berth = ways.plan.berths.find((b) => b.id === id);
  const path = berth && ways.walk(from, berth.room);
  if (!berth || !path) return undefined;
  let metres = 0,
    at = from.at;
  for (const [i, node] of path.entries()) {
    const jump = path[i - 1]?.across.find(({ node: to }) => to === node.id);
    metres += jump
      ? jump.cost
      : Math.hypot(node.at[0] - at[0], node.at[1] - at[1]);
    at = node.at;
  }
  return metres + Math.hypot(berth.at[0] - at[0], berth.at[1] - at[1]);
}

/**
 * Fixtures of the kind `berth-board`. `group` names the lanes to list, with
 * commas between; without it the board lists every berth a visitor can reach.
 */
export function stationBerthBoards(
  plan: StationPlan,
  ways: StationWays,
): BerthBoard[] {
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  return plan.fixtures
    .filter((f) => f.kind === "berth-board")
    .map((f) => {
      const lanes = f.group?.split(",");
      const from = { wing: f.wing, deck: f.deck, room: f.room, at: f.at };
      const rows = plan.berths
        .filter((b) => b.kind !== "eva" && (!lanes || lanes.includes(b.lane)))
        .flatMap((b): BerthBoardRow[] => {
          const metres = walkToBerth(ways, from, b.id);
          if (metres === undefined) return [];
          const district = districts.get(ways.rooms.get(b.room)!.district)!;
          return [
            {
              berth: b.id,
              tile: {
                district: district.id,
                letter: district.letter,
                color: district.color,
              },
              walk: walkingDistance(metres),
            },
          ];
        });
      const columns = rows.length > 6 ? 2 : 1,
        lines = Math.ceil(rows.length / columns);
      const { row, head, foot, pad, column } = BERTH_BOARD;
      return {
        id: f.id,
        wing: f.wing,
        deck: f.deck,
        room: f.room,
        at: f.at,
        rotationDeg: f.rotationDeg,
        title: (f.text ?? "Berths").toUpperCase(),
        size: [
          columns * column + pad * 2,
          0.3,
          Math.round((lines * row + head + foot + pad) * 100) / 100,
        ],
        columns,
        rows,
      };
    });
}

/** What a line says about its berth. Word and lamp say the same. */
export function berthLine(now: BerthNow | undefined) {
  if (!now) return { ship: "", word: "", tone: "off" as const };
  return {
    ship: (now.shipName ?? "").toUpperCase(),
    word: (now.lines?.[0] ?? now.state).toUpperCase(),
    tone: now.tone ?? ("on" as const),
  };
}

/** A name cut to a width, with dots when letters are lost. */
export function fitText(text: string, capM: number, width: number) {
  if (signTextWidth(text, capM, "label") <= width) return text;
  let cut = text;
  while (cut && signTextWidth(`${cut}...`, capM, "label") > width)
    cut = cut.slice(0, -1);
  return `${cut.trimEnd()}...`;
}
