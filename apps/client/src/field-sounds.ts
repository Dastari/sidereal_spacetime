import type { AreaMoment } from "@sidereal/render";
import {
  hasCue,
  type SoundCue,
  type SoundFrom,
} from "@sidereal/render/game-sound";
import type { HazardWarning } from "./star-radiation";

type Gain = readonly [least: number, most: number];
const between = ([least, most]: Gain, share: number) =>
  least + (most - least) * Math.min(1, Math.max(0, share));
/** The loop of each kind of field, and how loud it is at the edge and in its midst. */
export const FIELD_BEDS: Readonly<
  Record<string, readonly [loop: string, gain: Gain]>
> = {
  "plasma-storm": ["plasma-surge", [0.17, 0.43]],
  "grey-fog": ["grey-fog", [0.18, 0.254]],
  // Not recorded yet.
  "ice-haze": ["ice-haze", [0.18, 0.25]],
  "ember-dust": ["ember-dust", [0.18, 0.3]],
  "black-field": ["black-field", [0.15, 0.2]],
};
/** Single sounds now and then: which, and the least and the most seconds between two. */
const NOW_AND_THEN: Readonly<
  Record<
    string,
    readonly [cue: string, least: number, most: number, gain: Gain]
  >
> = {
  "plasma-storm": ["plasma-thread", 2.2, 6, [0.32, 0.42]],
  "grey-fog": ["fog-creak", 11, 26, [0.18, 0.224]],
};
/** What a strike sounds like that has hit. */
const HITS: Readonly<Record<string, readonly [cue: string, gain: number]>> = {
  shield: ["strike-shield", 0.614],
  hull: ["strike-hull", 0.658],
  rock: ["strike-rock", 0.412],
};
const LEADER = 0.438,
  FRAY = 0.55,
  OUT = 0.517,
  BACK = 0.47,
  SIMMER: Gain = [0.22, 0.39],
  STRAIN: Gain = [0.25, 0.485],
  /** What a storm takes against what the generators give: from the first the strain is heard, at the second
   * it is all there. */
  STRAINED = [0.7, 2] as const;
/** The part that was hit stops this long after the bang, and runs again when the server lets it. */
const TRIP_AFTER_S = 0.6,
  /** One warning when the shield has less than this left. */
  FRAY_S = 15,
  /** And no second one before it had more than this again. */
  MENDED_S = 25,
  LEADER_S = 1.5;
/** Fields with lightning at ships, or that wear the shield. */
const HARSH = new Set(["dark-field", "plasma-storm", "ember-dust"]);
const WARM = [
  ...["strike-leader", "strike-shield", "strike-hull", "strike-rock"],
  ...["trip-out", "trip-back", "shield-fray"],
];
/** How loud each loop is, 0 to 1. What is not named is silent. */
export type FieldBeds = Readonly<Record<string, number>>;
type Play = (
  cue: SoundCue,
  level?: number,
  pan?: number,
  delay?: number,
  rate?: number,
  from?: SoundFrom,
) => void;

/** Fields and the lightning that goes for ships (#1713). Names that the bank of sounds does not have yet are
 * silent, so a new one is heard as soon as it is there. */
export function createFieldSounds(
  send: Play,
  stop: (cue: SoundCue) => void,
  beds: (now?: FieldBeds) => void,
  /** Cues to load before they are needed: a cold one is dropped. */
  prepare: (...cues: SoundCue[]) => void = () => {},
  has: (name: string) => name is SoundCue = hasCue,
  random = Math.random,
) {
  const play = (
    name: string,
    ...rest: Parameters<Play> extends [unknown, ...infer R] ? R : never
  ) => {
    if (has(name)) send(name, ...rest);
  };
  const hush = (name: string = "strike-leader") => {
    if (has(name)) stop(name);
  };
  let active = false,
    leader: number | undefined,
    struck: number | undefined,
    frayed = false,
    warmAt = 0,
    trip: { outAt: number; backAt: number; out: boolean } | undefined;
  const next = new Map<string, number>();
  function clear() {
    if (leader !== undefined) hush();
    if (active) beds();
    active = frayed = false;
    leader = trip = undefined;
    next.clear();
  }
  return {
    clear,
    moment(
      area: AreaMoment,
      hazard: HazardWarning | undefined,
      now = performance.now() / 1000,
    ) {
      const levels: Record<string, number> = {};
      for (const { look, weight } of area.fields) {
        const bed = FIELD_BEDS[look];
        // It fades to nothing at the edge itself.
        if (bed && weight > 0.02)
          levels[bed[0]] =
            between(bed[1], weight) *
            Math.min(1, weight * 5) *
            Math.max(1, weight);
        const single = NOW_AND_THEN[look];
        if (!single) continue;
        const [cue, least, most, gain] = single,
          wait = () => now + least + random() * (most - least);
        if (weight < 0.3) next.delete(cue);
        else if (!next.has(cue)) next.set(cue, wait());
        else if (now >= next.get(cue)!) {
          next.set(cue, wait());
          play(
            cue,
            between(gain, weight) * Math.max(1, weight),
            random() * 1.6 - 0.8,
          );
        }
      }
      if (
        now >= warmAt &&
        (area.shipStrike || area.fields.some(({ look }) => HARSH.has(look)))
      ) {
        warmAt = now + 2;
        prepare(...WARM.filter(has));
      }
      // The shield under a load that never stops. Stars have their own sound.
      const load = hazard && !hazard.star && hazard.harm && hazard.inside,
        stage = hazard?.notice.stage,
        failsInS = hazard?.notice.failsInS;
      if (load && (stage === "holds" || stage === "fails")) {
        levels["shield-simmer"] = between(SIMMER, hazard.dose);
        const strain =
          (hazard.strain - STRAINED[0]) / (STRAINED[1] - STRAINED[0]);
        if (strain > 0)
          levels["shield-strain"] =
            between(STRAIN, strain) * Math.min(1, strain * 5);
      }
      const lasts = stage === "fails" ? (failsInS ?? 0) : Infinity;
      if (load && lasts < FRAY_S && !frayed) {
        frayed = true;
        play("shield-fray", FRAY);
      } else if (!load || (lasts > MENDED_S && stage !== "parts"))
        frayed = false;
      // Steps that nobody hears, or the sounds of the whole ship would be set anew in each picture.
      for (const name in levels)
        levels[name] = Math.round(levels[name]! * 50) / 50;
      if (active || Object.keys(levels).length) beds(levels);
      active = Object.keys(levels).length > 0;

      const s = area.shipStrike;
      if (s) {
        const side = s.x - area.x,
          far = Math.hypot(side, s.y - area.y),
          level = s.own ? 1 : 1 / (1 + far / 85),
          pan = Math.max(-0.85, Math.min(0.85, side / 60));
        if (s.inS > 0.05 && leader !== s.seed) {
          leader = s.seed;
          // Who comes later hears only the rest: it ends as the strike hits.
          play("strike-leader", LEADER * level, pan, 0, 1, {
            motion: {
              elapsed: Math.max(0, LEADER_S - s.inS),
              duration: LEADER_S,
            },
          });
        }
        const hit = HITS[s.result];
        if (hit && struck !== s.seed) {
          struck = s.seed;
          play(hit[0], hit[1] * level, pan);
          if (s.own && s.result === "hull")
            trip = {
              ...{ outAt: now + TRIP_AFTER_S, out: false },
              backAt: now + s.tripS,
            };
        }
        if (s.inS <= 0) leader = undefined;
      } else if (leader !== undefined) {
        hush();
        leader = undefined;
      }
      if (trip && !trip.out && now >= trip.outAt) {
        trip.out = true;
        play("trip-out", OUT);
      }
      if (trip && now >= trip.backAt) {
        trip = undefined;
        play("trip-back", BACK);
      }
    },
  };
}
