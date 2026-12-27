import type {
  StationPlan,
  StationPoint,
  StationRock,
} from "@sidereal/content/station-plan";
import type { P2 } from "./eva";

/** The solid part of the rock that a station was built into (`StationRock`), station frame, metres. */
const edges = new WeakMap<
  StationRock,
  (readonly [x: number, y: number, nx: number, ny: number])[][]
>();
const edgesOf = (rock: StationRock) => {
  let found = edges.get(rock);
  if (!found)
    edges.set(
      rock,
      (found = rock.masses.map(({ outline }) =>
        outline.map(([x, y], i) => {
          const [bx, by] = outline[(i + 1) % outline.length]!,
            long = Math.hypot(bx - x, by - y);
          return [x, y, -(by - y) / long, (bx - x) / long] as const;
        }),
      )),
    );
  return found;
};
/** Metres from a place to the edge of each mass, more than 0 inside. */
export const rockDepths = (
  rock: StationRock,
  [x, y]: readonly [number, number],
): number[] =>
  edgesOf(rock).map((mass) =>
    mass.reduce(
      (least, [ex, ey, nx, ny]) =>
        Math.min(least, (x - ex) * nx + (y - ey) * ny),
      Infinity,
    ),
  );
/** Metres to the nearest solid stone, 0 in it. */
export function rockDistanceM(
  { rock }: Pick<StationPlan, "rock">,
  at: StationPoint,
) {
  if (!rock) return Infinity;
  if (rockDepths(rock, at).some((deep) => deep >= 0)) return 0;
  let least = Infinity;
  for (const { outline } of rock.masses)
    outline.forEach(([x, y], i) => {
      const [bx, by] = outline[(i + 1) % outline.length]!,
        [dx, dy] = [bx - x, by - y],
        t = Math.min(
          1,
          Math.max(
            0,
            ((at[0] - x) * dx + (at[1] - y) * dy) / (dx * dx + dy * dy),
          ),
        );
      least = Math.min(
        least,
        Math.hypot(at[0] - x - dx * t, at[1] - y - dy * t),
      );
    });
  return least;
}
/** Convex parts for the contact step and for spacewalkers. */
export const rockOutlines = ({ rock }: Pick<StationPlan, "rock">) =>
  (rock?.masses ?? []).map(({ id, outline }) => ({
    id: `rock/${id}`,
    outer: outline.map(([x, y]): P2 => [x, y]),
  }));
