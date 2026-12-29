/**
 * What a fire does to the room (#2969): floor, walls and machines round it get black while it burns, stay so as long
 * as the server keeps its scorch, and get clean again after that. The surfaces of the ship draw it themselves.
 */
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import type { WallQuery } from "../hit-surface";

/** Ship metres. */
export interface SootPlace {
  x: number;
  y: number;
  /** 0 to 1: how far it reaches and how deep it went. */
  strength: number;
  /** 0 to 1, for an outline of its own. */
  seed: number;
  /** The walls round it: soot does not get into the next room. */
  room: { x0: number; x1: number; y0: number; y1: number };
}
interface Entry extends SootPlace {
  gone: boolean;
}
/** A share of the whole in a second: it blackens, and it is wiped off. */
const BLACKENS = 0.6,
  CLEANS = 0.4,
  /** No fire blackens further than this. */
  REACH_M = 4,
  /** Steps that nobody sees. */
  STEP = 1 / 64;

/** The walls in four directions, each looked for beside three times: a machine or a door frame is no wall. */
function roomRound(x: number, y: number, wall: WallQuery): SootPlace["room"] {
  const far = (dx: number, dy: number) =>
    [-0.35, 0, 0.35]
      .map((aside) => wall([x - dy * aside, y + dx * aside], [dx, dy], REACH_M))
      .sort((a, b) => a - b)[1]!;
  return {
    ...{ x0: x - far(-1, 0), x1: x + far(1, 0) },
    ...{ y0: y - far(0, -1), y1: y + far(0, 1) },
  };
}

export function createSoot(seedOf: (id: string) => number) {
  const known = new Map<string, Entry>();
  let told = "";
  return {
    /** Fires and scorches of the ship. A room out of sight stays as it was seen last. */
    see(
      rows: readonly FireSceneRow[],
      wall: WallQuery,
      step: number,
      shows?: (x: number, y: number) => boolean,
    ) {
      for (const e of known.values()) e.gone = true;
      for (const row of rows) {
        const { id, x, y } = row,
          scorch = row.kind === "scorch";
        if (!scorch && row.kind !== "fire") continue;
        let e = known.get(id);
        if (shows && !shows(x, y)) {
          if (e) e.gone = false;
          continue;
        }
        if (!e || e.x !== x || e.y !== y)
          known.set(
            id,
            (e = {
              ...{ x, y, gone: false, seed: seedOf(id) },
              // Burnt before anybody came: that is no news.
              strength: scorch ? row.strength : 0,
              room: roomRound(x, y, wall),
            }),
          );
        e.gone = false;
        // A fire that gets smaller leaves what it did, and the scorch of a small one stays small.
        if (!scorch)
          e.strength = Math.max(
            e.strength,
            Math.min(row.strength, e.strength + BLACKENS * step),
          );
      }
      for (const [id, e] of known)
        if (e.gone && (e.strength -= CLEANS * step) <= 0) known.delete(id);
    },
    /** Nobody sees the rooms any more. */
    clear: () => known.clear(),
    of: (id: string) => known.get(id)?.strength,
    /** The places, when they look different from the last time. */
    news(): readonly SootPlace[] | undefined {
      const now = [...known].map(
          ([id, e]) => `${id}:${e.x}:${e.y}:${Math.round(e.strength / STEP)}`,
        ),
        text = now.join();
      if (text === told) return undefined;
      told = text;
      return [...known.values()];
    },
    /** Nobody took it, or it is another ship now: say it again. */
    again() {
      if (known.size) told = "?";
    },
  };
}
