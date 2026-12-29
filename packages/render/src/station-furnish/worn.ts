/** Walls and floors of rooms that nobody looks after (`StationRoom.mood`): rock between steel ribs, old
 * plates with some missing, and a floor of whatever was left over. The same numbers always give the same
 * room, so every player sees the same one. No GPU here. */
import type { StationPieceSet } from "../station/pieces";
import type { StationKit } from "../station-kit/kit-file";
import { landingTaken } from "../station-kit/hangar-floor";
import { kitRandom } from "../station-kit/runs";

/** The file with all of it, for rooms that need it (`stationFurnishFiles`). */
export const WORN_GROUP = "worn";
/** Ribs hold the rock, this far apart at most, metres. */
const RIB_M = 5;
const VARIANTS = {
  "worn.rock": { 4: "ab", 2: "ab", 1: "a" },
  "worn.plate": { 4: "abc", 2: "abc", 1: "a" },
} as const;

export function stationWornPieces(
  kit: StationKit,
): NonNullable<StationPieceSet["worn"]> {
  const pick = <T>(random: () => number, from: readonly T[]) =>
    from[Math.floor(random() * from.length)]!;
  return {
    ready: () => kit.has("worn.rib") && kit.has("worn.floor.grate.1"),
    wall(
      sink,
      {
        length,
        metres = Math.max(1, Math.round(length)),
        low,
        rock,
        ribs,
        seed,
        far,
      },
    ) {
      const random = kitRandom(seed),
        name = rock ? "worn.rock" : "worn.plate",
        lod = far ? 1 : 0,
        whole = metres,
        stretch = length / whole;
      for (let at = 0; at < whole;) {
        const left = whole - at,
          n = left >= 4 && random() < 0.7 ? 4 : left >= 2 ? 2 : 1,
          kind = pick(random, [...VARIANTS[name][n]]);
        // Seen from the room the run goes the other way.
        kit.stamp(
          sink,
          `${name}${low ? ".low" : ""}.${n}.${kind}`,
          (at + n / 2) * stretch,
          0,
          0,
          Math.PI,
          { lod, stretch: [stretch, 1, 1] },
        );
        at += n;
      }
      if (!rock || length < 2) return;
      const even = Math.max(1, Math.ceil(length / RIB_M));
      for (const at of ribs ??
        Array.from({ length: even }, (_, i) => ((i + 0.5) * length) / even))
        kit.stamp(sink, low ? "worn.rib.low" : "worn.rib", at, 0, 0, Math.PI, {
          lod,
        });
    },
    floor(sink, { w, d, grate, landing, seed, far }) {
      const random = kitRandom(seed),
        lod = far ? 1 : 0,
        [nx, ny] = [w, d].map((n) => Math.max(1, Math.round(n))) as [
          number,
          number,
        ],
        [sx, sy] = [w / nx, d / ny],
        taken = new Set<number>();
      if (landing) {
        const under = landingTaken(landing);
        for (let y = 0; y < ny; y++)
          for (let x = 0; x < nx; x++) if (under(x, y)) taken.add(y * nx + x);
      }
      const lay = (id: string, x: number, y: number, a: number, b: number) => {
        for (let i = 0; i < a; i++)
          for (let j = 0; j < b; j++) taken.add((y + j) * nx + x + i);
        kit.stamp(
          sink,
          `worn.floor.${id}`,
          (x + a / 2) * sx,
          (y + b / 2) * sy,
          0,
          0,
          { lod, stretch: [sx, sy, 1] },
        );
      };
      const free = (x: number, y: number, a: number, b: number) => {
        for (let i = 0; i < a; i++)
          for (let j = 0; j < b; j++)
            if (x + i >= nx || y + j >= ny || taken.has((y + j) * nx + x + i))
              return false;
        return true;
      };
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          if (taken.has(y * nx + x)) continue;
          const luck = random(),
            edge = !x || !y || x > nx - 2 || y > ny - 2;
          if (grate) lay(luck < 0.08 ? "lit.1" : "open.1", x, y, 1, 1);
          else if (free(x, y, 2, 2) && luck < 0.52)
            lay(
              luck < 0.06
                ? "rubber.2"
                : luck < 0.13
                  ? "weld.2"
                  : `tread.2.${pick(random, [..."aaabbcde"])}`,
              x,
              y,
              2,
              2,
            );
          else if (free(x, y, 2, 1) && luck < 0.62) lay("long.a", x, y, 2, 1);
          else if (luck > 0.955 && !edge) lay("hole.1", x, y, 1, 1);
          else if (luck > 0.9) lay("lit.1", x, y, 1, 1);
          else if (luck > 0.82) lay("grate.1", x, y, 1, 1);
          else lay(`tread.1.${pick(random, [..."aabbcdee"])}`, x, y, 1, 1);
        }
    },
  };
}
