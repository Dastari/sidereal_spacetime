/** Draws the power of a station that nobody maintains: `@sidereal/sim/station-failing-power` says how much
 * light each wire gives now, the paint tables of the station show it. No lamp, no draw, no row. */
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  STEADY_FAILING_LIGHT,
  circuitLight,
  failingPicture,
  stationCircuits,
} from "@sidereal/sim/station-failing-power";
import type { StationMaterials } from "./station/materials";

/** The tables are written again only for a step that can be seen, and not more often than this. */
const STEPS = 32,
  LEAST_MS = 60;

export function createStationFailingLights(
  plan: StationPlan,
  materials: Pick<StationMaterials, "sag">,
) {
  const { circuits, ofRoom } = stationCircuits(plan);
  if (!plan.failingPower && !circuits.length) return undefined;
  let drawnMs = -Infinity;
  const step = (light: number) => Math.round(light * STEPS) / STEPS;
  let now: ReadonlyMap<string, number> = new Map(),
    main = 1,
    picture = 1;
  return {
    /** The light of a room, 0..1. */
    picture: () => picture,
    of: (room: string) => now.get(ofRoom.get(room) ?? "") ?? main,
    /** `still`: no motion or fewer flashes wanted. */
    update(nowMs: number, still = false) {
      if (Math.abs(nowMs - drawnMs) < LEAST_MS) return false;
      drawnMs = nowMs;
      const light = (circuit?: (typeof circuits)[number]) =>
          step(
            still ? STEADY_FAILING_LIGHT : circuitLight(plan, circuit, nowMs),
          ),
        next = new Map(circuits.map((circuit) => [circuit.id, light(circuit)])),
        nextMain = light(),
        nextPicture = step(still ? 1 : failingPicture(plan, nowMs));
      if (
        nextMain === main &&
        nextPicture === picture &&
        circuits.every(({ id }) => (now.get(id) ?? 1) === next.get(id))
      )
        return false;
      now = next;
      main = nextMain;
      picture = nextPicture;
      materials.sag(now, main, picture);
      return true;
    },
  };
}
