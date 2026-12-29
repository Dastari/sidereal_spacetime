import type {
  StationPoint,
  StationRect,
  StationSide,
} from "@sidereal/content/station-plan";
import { BODY_HEIGHT_M } from "./body";
import type { DeckColliderSegment } from "./construction-collision";
import { OUT, stairSide } from "./station-rails";

/** scripts/art_library/station_kit/ways.py. The kit stretches both axes independently. */
export const STEP = {
  tread: 0.36,
  riser: 5 / 28,
  stringer: 0.42,
  skirt: 0.03,
  overlap: 0.02,
};
export const stairCount = (rise: number) => Math.ceil(rise / 0.18);
/** Height below which an unlinked walker boards a flight at its foot instead of walking underneath. */
export const STAIR_BOARD_RISE_M = 1;
export type StairLoad = "standing" | "crouched" | "loaded";
/** Which clearance envelope a person needs under stairs, shared by server and client. */
export function stairLoadOf(state: {
  carryingCrate?: boolean;
  crouched?: boolean;
  aiming?: boolean;
}): StairLoad {
  if (state.carryingCrate) return "loaded";
  return state.crouched && !state.aiming ? "crouched" : "standing";
}
const clear = {
  standing: BODY_HEIGHT_M.standing + 0.15,
  crouched: BODY_HEIGHT_M.crouched + 0.15,
  loaded: BODY_HEIGHT_M.standing + 0.55,
};

export function stairAxis(rect: StationRect, up: StationSide) {
  const [x, y, X, Y] = rect,
    [dx, dy] = OUT[up];
  const run = dx ? X - x : Y - y,
    width = dx ? Y - y : X - x;
  const point = (s: number, t: number): StationPoint => [
    dx ? (dx > 0 ? x : X) + dx * s : x + t,
    dy ? (dy > 0 ? y : Y) + dy * s : y + t,
  ];
  return { run, width, point };
}

function stairProfile(gantry: boolean, rise: number, run: number) {
  const count = gantry ? Math.round(rise / 0.2) : stairCount(rise),
    riser = rise / count,
    tread = run / count;
  // Gantry cheeks are prisms with a perpendicular depth (station_furnish/gantry.py).
  const drop = gantry
    ? 0.8 * 0.3 * Math.hypot(1, rise / run)
    : (STEP.stringer * riser) / STEP.riser;
  return { count, riser, tread, drop, edge: gantry ? 0.145 : 0.185 };
}

/** The low end seen from the floor. The sides guide a walker onto the first
 * step. Across the back the two cheeks hang lower than the treads. Collision
 * sweeps add the radius of the body, including around those two corners. */
export function stairBarriers(
  id: string,
  rect: StationRect,
  up: StationSide,
  rise: number,
  run: number,
  gantry = false,
  [left, right]: [number, number] = [0, 0],
) {
  const { point, width, run: whole } = stairAxis(rect, up);
  const { riser, tread, drop, edge } = stairProfile(gantry, rise, run);
  const sides: StationSide[] = OUT[up][0] ? ["s", "n"] : ["w", "e"];
  function forHeight(height: number) {
    const sideEnd = Math.min(whole, ((height + drop) * run) / rise);
    // Last tread whose bottom is below the helmet, including its rear overlap.
    const last =
      Math.ceil(
        (height + (gantry ? 0.055 : riser * (1 + STEP.skirt / STEP.riser))) /
          riser,
      ) - 1;
    const middle = Math.min(
      sideEnd,
      gantry
        ? (last - 0.5) * tread + Math.max(tread * 0.86, 0.2) / 2
        : (last + 1 + STEP.overlap / STEP.tread) * tread,
    );
    const segments: DeckColliderSegment[] = [];
    const line = (a: StationPoint, b: StationPoint) => {
      if (a[0] !== b[0] || a[1] !== b[1])
        segments.push({ id: id + ":" + segments.length, a, b, halfWidthM: 0 });
    };
    for (const [i, side] of sides.entries()) {
      const t = i * width,
        inside = i ? width - edge - right : edge + left;
      segments.push({
        id: id + ":" + side,
        ...stairSide(side, point(0, t), point(sideEnd, t)),
      });
      line(point(sideEnd, t), point(sideEnd, inside));
      line(point(sideEnd, inside), point(middle, inside));
    }
    line(point(middle, edge + left), point(middle, width - edge - right));
    // A placement or change of stance has no sweep. Test the filled
    // region too, otherwise someone may start on the wrong side of the line.
    function fits(x: number, y: number, r: number) {
      const [dx, dy] = OUT[up],
        [x0, y0] = point(0, 0);
      const s = (x - x0) * dx + (y - y0) * dy,
        t = dx ? y - y0 : x - x0;
      // Include the rounded ends of the side rails, also when a stance
      // change would move the end of a rail onto someone's shoulder.
      const side = segments[0]!;
      const shift = dx ? side.a[1] - y0 : side.a[0] - x0;
      if (
        Math.hypot(
          Math.max(0, -s, s - sideEnd),
          Math.min(Math.abs(t - shift), Math.abs(width - t - shift)),
        ) <
        r + side.halfWidthM - 1e-6
      )
        return false;
      if (s < 0 || t < -r || t > width + r || s > whole + r) return true;
      const away = Math.max(0, -t, t - width);
      if (Math.hypot(Math.max(0, s - middle), away) < r - 1e-6) return false;
      return (
        Math.hypot(
          Math.max(0, s - sideEnd),
          Math.max(away, Math.min(t - left, width - t - right) - edge),
        ) >=
        r - 1e-6
      );
    }
    return { segments, fits };
  }
  return {
    standing: forHeight(clear.standing),
    crouched: forHeight(clear.crouched),
    loaded: forHeight(clear.loaded),
  };
}

/** The metal of a flight, in the same local coordinates as the walking
 * clearance. Keep the gaps in open gantry treads. Glass is not cover. */
export function stairSolids(
  rect: StationRect,
  up: StationSide,
  rise: number,
  run: number,
  gantry: boolean,
  add: (
    corners: StationPoint[],
    bottom: number,
    top: number,
    incline?: number,
  ) => void,
  [left, right]: [number, number] = [0, 0],
) {
  const { point, width, run: whole } = stairAxis(rect, up);
  const { count, riser, tread, drop, edge } = stairProfile(gantry, rise, run);
  function box(
    a: number,
    b: number,
    l: number,
    r: number,
    lo: number,
    hi: number,
    incline?: number,
  ) {
    add([point(a, l), point(a, r), point(b, r), point(b, l)], lo, hi, incline);
  }
  for (let i = 0; i < count; i++) {
    const s = tread * i,
      z = riser * i;
    if (gantry) {
      const half = Math.max(tread * 0.86, 0.2) / 2;
      if (i < count - 1)
        box(
          s + tread / 2 - half,
          s + tread / 2 + half,
          0.145,
          width - 0.145,
          z + riser - 0.055,
          z + riser,
        );
    } else if (i > 0) {
      box(
        s - (0.015 * tread) / STEP.tread,
        s + tread * (1 + 0.01 / STEP.tread),
        left + 0.1,
        width - right - 0.1,
        z - (0.05 * riser) / STEP.riser,
        z,
      );
      box(
        s + (0.02 * tread) / STEP.tread,
        s + tread * (1 + STEP.overlap / STEP.tread),
        left + 0.1,
        width - right - 0.1,
        z - riser * (1 + STEP.skirt / STEP.riser),
        z - (0.05 * riser) / STEP.riser,
      );
    }
  }
  // One continuous sloping prism on each side, including the spaces
  // between open treads. Do not fill in the glass above a stringer.
  const inset = gantry ? 0.005 : 0.015;
  for (const l of [left + inset, width - right - edge])
    box(
      0,
      run,
      l,
      l + edge - inset,
      -drop,
      gantry ? 0 : (0.1 * riser) / STEP.riser,
      rise / run,
    );
  if (whole > run) box(run, whole, 0, width, rise - 0.3, rise);
}
