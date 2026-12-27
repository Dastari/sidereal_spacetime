/** The light of a station's sections (#490). A section without power goes dark
 * after a short flicker and keeps only its amber emergency lamps; when power is
 * back it comes on again. Nothing is rebuilt: a room and all that stands in it
 * are painted from the section's block of the paint table, and only that block
 * changes. */
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationSections,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import type { StationLighting, StationMaterials } from "./station/materials";

/** `shown` is what the lamps of a room do at this moment, through the flicker;
 * `level` is what they settle on. */
export interface StationRoomLight {
  shown: StationLighting;
  level: StationLighting;
}

const FLICKER_S = 0.9;
/** Lit parts of the flicker, in seconds. */
const FLASHES = [
  [0.1, 0.18],
  [0.3, 0.34],
  [0.52, 0.66],
] as const;
const flash = (t: number) => FLASHES.some(([a, b]) => t >= a && t < b);

export function createStationPowerLights(
  plan: StationPlan,
  materials: Pick<StationMaterials, "light">,
) {
  const sections = stationSections(plan);
  const lamps = new Map(
    [...(sections?.sections.keys() ?? [])].map((id) => [
      id,
      {
        goal: "mains" as StationLighting,
        shown: "mains" as StationLighting,
        left: 0,
      },
    ]),
  );
  let first = true,
    off = new Set<string>();
  let byRoom: ReadonlyMap<string, StationRoomLight> = new Map();
  return {
    /** The light of each room; the same object while nothing changes. */
    rooms: () => byRoom,
    /** Rooms that show emergency lamps only at this moment. */
    dark: (): ReadonlySet<string> =>
      new Set(
        [...(sections?.ofRoom ?? [])].flatMap(([room, id]) =>
          off.has(room) || lamps.get(id)?.shown === "emergency" ? [room] : [],
        ),
      ),
    /** True when something looks different. The first look does not flicker. */
    update(
      states: readonly StationSectionState[],
      dt: number,
      still = false,
    ): boolean {
      const now = new Set(
        states
          .filter((s) => s.sectionId.startsWith("lamp/"))
          .map((s) => s.sectionId.slice(5)),
      );
      let changed =
          now.size !== off.size || [...now].some((id) => !off.has(id)),
        moved = first;
      off = now;
      for (const [id, lamp] of lamps) {
        const level = states.find((s) => s.sectionId === id)?.level ?? "mains",
          goal = level === "off" ? "emergency" : level;
        if (goal !== lamp.goal) {
          const dark = goal === "emergency" || lamp.goal === "emergency";
          lamp.goal = goal;
          moved = true;
          lamp.left =
            first || still || !dark || !Number.isFinite(dt) ? 0 : FLICKER_S;
        } else if (lamp.left) lamp.left = Math.max(0, lamp.left - dt);
        const show = !lamp.left
          ? goal
          : flash(FLICKER_S - lamp.left)
            ? "mains"
            : "emergency";
        if (show === lamp.shown) continue;
        lamp.shown = show;
        materials.light(id, show);
        changed = true;
      }
      first = false;
      if (moved || changed)
        byRoom = new Map(
          [...(sections?.ofRoom ?? [])].map(([room, id]) => {
            if (off.has(room))
              return [room, { shown: "emergency", level: "emergency" }];
            const { shown, goal } = lamps.get(id)!;
            return [room, { shown, level: goal }];
          }),
        );
      return changed;
    },
  };
}
