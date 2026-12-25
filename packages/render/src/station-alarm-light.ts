/**
 * The light of an alarm (#879): in the part of the station where it is heard the light lines turn red
 * and swell slowly, like breath. No lamp is added and nothing blinks: far below the three flashes a
 * second that can harm somebody, and it never starts or ends with a jump.
 */
import { stationAlarmReach } from "@sidereal/sim/station-alarm-rooms";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { STATION_ALARM_LAMP, type StationMaterials } from "./station/materials";

export interface StationAlarmNow {
  deck: number;
  x: number;
  y: number;
  sinceMs: number;
}
/** One swell. The horn calls every 8 s, brightest in the middle of its call; two quiet swells follow. */
export const ALARM_SWELL_S = 8 / 3;
const CALL_S = 1.5,
  IN_S = 0.9,
  OUT_S = 1.8,
  /** Between two swells the lines still burn, so the red never goes out. */
  LOW = 0.3,
  /** Steady, for those who asked for less motion or flashing. */
  STEADY = 0.65,
  /** The table is written again only for a step that can be seen. */
  STEPS = 24;
const NONE: ReadonlySet<string> = new Set();
const LINEAR = STATION_ALARM_LAMP.map((v) => (v / 255) ** 2.2);

export function createStationAlarmLight(
  station: CompiledStation,
  materials: Pick<StationMaterials, "alarm">,
  cards: {
    setAlarm(rooms: ReadonlySet<string>): void;
    alarmGlow(color: readonly number[], share: number): void;
  },
) {
  let place = "",
    reach: ReturnType<typeof stationAlarmReach> | undefined,
    share = 0,
    sinceMs = 0,
    drawn = "";
  return {
    /** True when rooms turn red or have turned back, not for each step of a swell: the picture
     * before stays good for smoothing. */
    update(
      alarm: StationAlarmNow | undefined,
      {
        dt,
        nowMs,
        still = false,
      }: { dt: number; nowMs: number; still?: boolean },
    ) {
      const next = alarm
        ? `${alarm.sinceMs}|${alarm.deck}|${alarm.x}|${alarm.y}`
        : "";
      let changed = false;
      if (alarm && next !== place) {
        reach = stationAlarmReach(station, alarm);
        cards.setAlarm(reach.rooms);
        sinceMs = alarm.sinceMs;
        place = next;
        changed = true;
      }
      if (!reach) return false;
      const step = Number.isFinite(dt) ? dt : Infinity;
      share = still
        ? +!!alarm
        : Math.min(
            1,
            Math.max(0, share + (alarm ? step / IN_S : -step / OUT_S)),
          );
      if (!share && !alarm) {
        materials.alarm(NONE, { in: 0, level: 0 });
        cards.setAlarm(NONE);
        reach = undefined;
        place = drawn = "";
        return true;
      }
      const phase = ((nowMs - sinceMs) / 1000 - CALL_S) / ALARM_SWELL_S,
        swell = still
          ? STEADY
          : LOW + ((1 - LOW) * (1 + Math.cos(2 * Math.PI * phase))) / 2,
        level = Math.round(swell * STEPS) / STEPS,
        part = Math.round(share * STEPS) / STEPS,
        look = `${place}|${level}|${part}`;
      if (look !== drawn) {
        drawn = look;
        // Steady light changes once, and the picture is kept from then on.
        changed ||= still;
        materials.alarm(reach.sections, { in: part, level });
        cards.alarmGlow(
          LINEAR.map((v) => v * level),
          part,
        );
      }
      return changed;
    },
    /** Rooms with red lines now. */
    rooms: () => reach?.rooms ?? NONE,
  };
}
