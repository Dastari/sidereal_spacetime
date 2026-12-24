/** Which rooms of a deck a camera that belongs to nobody shows (#876). */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { CompiledStation } from "@sidereal/sim/station-structure";

const outside = (low: number, value: number, high: number) =>
  Math.max(low - value, 0, value - high);

/** Every room of the deck within reach, closed doors or not, and the halls below its open floors.
 * The nearest come first. The set stays the same object while its rooms do. */
export function createStationOverview(station: CompiledStation) {
  let last: ReadonlySet<string> = new Set(),
    key = "";
  return (deck: number, [x, y]: StationPoint, reachM: number) => {
    const near = (station.decks.get(deck)?.rooms ?? [])
      .map(({ id, polygon, below }) => {
        const xs = polygon.map((p) => p[0]),
          ys = polygon.map((p) => p[1]);
        return {
          ids: [id, ...below],
          away: Math.hypot(
            outside(Math.min(...xs), x, Math.max(...xs)),
            outside(Math.min(...ys), y, Math.max(...ys)),
          ),
        };
      })
      .filter(({ away }) => away <= reachM)
      .sort((a, b) => a.away - b.away)
      .flatMap(({ ids }) => ids);
    const now = [...near].sort().join();
    if (now !== key) {
      key = now;
      last = new Set(near);
    }
    return last;
  };
}
