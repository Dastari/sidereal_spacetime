import { distribution } from "./capacity-metrics";
import { spatialCell } from "../packages/sim/src/spatial-cells";

// Linux /proc/<pid>/stat fields 14 and 15. The command in parentheses may
// include whitespace and closing parentheses. Do not count client CPU time.
export function serverProcess(stat: string, status: string, hz: number) {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ticks = Number(fields[11]) + Number(fields[12]);
  const rss = Number(/^VmRSS:\s+(\d+) kB/m.exec(status)?.[1]);
  if (!(hz > 0 && ticks >= 0 && rss > 0))
    throw Error("Missing server process metrics");
  return { cpuMs: (1000 * ticks) / hz, rssMiB: rss / 1024 };
}

type Point = { x: number; y: number };
/** Own ship area boundaries, not the much larger map cells. */
const area = (p: Point) => spatialCell(p, 200);
export function movementGaps() {
  const walks: number[] = [],
    flights: number[] = [],
    borders: number[] = [];
  return {
    lost: 0,
    player() {
      let last: number | undefined;
      return {
        walk(now: number) {
          if (last !== undefined) walks.push(now - last);
          last = now;
        },
        flight(now: number, from: Point, to: Point) {
          if (last !== undefined) {
            flights.push(now - last);
            const a = area(from),
              b = area(to);
            if (a.cellX !== b.cellX || a.cellY !== b.cellY)
              borders.push(now - last);
          }
          last = now;
        },
      };
    },
    summary() {
      const crossing = distribution(borders);
      return {
        walkGapP95Ms: distribution(walks).p95,
        flightGapP95Ms: distribution(flights).p95,
        borderSamples: crossing.samples,
        borderGapP95Ms: crossing.p95,
        borderGapMaxMs: crossing.max,
        lostShips: this.lost,
      };
    },
  };
}
