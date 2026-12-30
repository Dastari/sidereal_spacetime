import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  ABILITY_RULES,
  EXPERIENCE,
  SKILL_IDS,
  type SkillId,
} from "@sidereal/content/progression";
import { skillPartsOf } from "@sidereal/content/skill-parts";
import type { ProgressState } from "@sidereal/canvas-ui";
import { actionText, nameText } from "@sidereal/canvas-ui/kit";
import { abilityOf } from "@sidereal/sim/abilities";
import { serverMicrosToLocalMs } from "./station-docking";

interface ProgressRow {
  characterId: string;
  experience: bigint;
  day: number;
  dayBonus: number;
  gainSequence: bigint;
  gainDeed: string;
  gainSkill: string;
  gainAmount: number;
}
interface SkillRow {
  skill: string;
  experience: bigint;
}
/** Accepted progress rows as the canvas reads them. Nothing here decides anything. */
export function progressState(
  characterId: string | undefined,
  rows: Iterable<ProgressRow>,
  skills: Iterable<SkillRow>,
  talents: Iterable<{ node: string }>,
  abilities: ProgressState["abilities"] = undefined,
  nowMs = Date.now(),
  prizes: Iterable<{ definitionId: string }> = [],
  shipParts?: ProgressState["shipParts"],
): ProgressState | undefined {
  const row = [...rows].find((r) => r.characterId === characterId);
  if (!row) return undefined;
  const earned: Partial<Record<SkillId, number>> = {};
  for (const { skill, experience } of skills)
    if ((SKILL_IDS as readonly string[]).includes(skill))
      earned[skill as SkillId] = Number(experience);
  const paidToday =
    row.day === Math.floor(nowMs / 86_400_000) ? row.dayBonus : 0;
  return {
    characterId: row.characterId,
    experience: Number(row.experience),
    skills: earned,
    owned: [...talents].map((t) => t.node).sort(),
    abilities,
    shipParts,
    dayBonusLeft: Math.max(0, EXPERIENCE.dailyBonus - paidToday),
    prizes: [...prizes].map((p) => inventoryDefinition(p.definitionId).name),
    gain: row.gainSequence
      ? {
          sequence: Number(row.gainSequence),
          deed: row.gainDeed.replace(
            /^(First visit to )(.+)$/,
            (_, words: string, place: string) => words + nameText(place),
          ),
          skill: row.gainSkill,
          amount: row.gainAmount,
        }
      : undefined,
  };
}

interface AbilityRow {
  ability: string;
  slot: number;
  readyMicros: bigint;
  armed: boolean;
}
/**
 * Turns the accepted moment a skill is ready into one on this device's clock. A wait that begins
 * while the player looks is timed from its arrival, so a device clock that is wrong still shows the
 * true wait. Only a wait that was already there trusts the device clock.
 */
export function createAbilityClock(
  now = () => performance.now(),
  wallMicros?: () => bigint,
) {
  let character: string | undefined;
  const seen = new Map<
    string,
    { micros: bigint; startedAt: number; readyAt: number }
  >();
  return {
    read(characterId: string, rows: Iterable<AbilityRow>) {
      const first = character !== characterId;
      if (first) seen.clear();
      character = characterId;
      return [...rows].map(({ ability, slot, readyMicros, armed }) => {
        let known = seen.get(ability);
        if (known?.micros !== readyMicros) {
          const at = now(),
            most = abilityOf(ability)?.waitMs ?? 0;
          let readyAt = 0;
          if (readyMicros) {
            if (known) readyAt = at + most;
            else if (wallMicros) {
              const left = Number(readyMicros - wallMicros()) / 1000;
              readyAt = at + Math.max(0, Math.min(most, left));
            } else {
              const est = serverMicrosToLocalMs(readyMicros, at);
              readyAt = at + Math.max(0, Math.min(most, est - at));
            }
          }
          known = {
            micros: readyMicros,
            startedAt: readyAt > 0 && most > 0 ? readyAt - most : 0,
            readyAt,
          };
          seen.set(ability, known);
        }
        return {
          id: ability,
          slot,
          armed,
          startedAt: known.startedAt,
          readyAt: known.readyAt,
        };
      });
    },
  };
}

/** What the ship has of the parts that skills need: the plan, with what a player fitted since. */
export function shipSkillParts(
  mounts: readonly { id: string; component: string }[],
  slots: Iterable<{
    mountId: string;
    socketedItemId: string;
    componentDefinitionId: string;
  }>,
) {
  const fitted = new Map([...slots].map((s) => [s.mountId, s]));
  return skillPartsOf(
    mounts.flatMap(({ id, component }) => {
      const slot = fitted.get(id);
      return !slot
        ? component
        : slot.socketedItemId
          ? slot.componentDefinitionId
          : [];
    }),
  );
}

/** The parts of this ship that somebody aboard runs above their limits. */
export const pushedParts = (
  cues: Iterable<{ ability: string; target: string }>,
) =>
  [...cues].flatMap(({ ability, target }) =>
    ability === "push-it" && target ? target.split(",") : [],
  );
/** What the running skill of the player does, in one line above the action bar. Brace and the other
 * short ones show enough on the body. */
export function skillNote(
  cues: Iterable<{ characterId: string; ability: string; target: string }>,
  me: string | undefined,
  learned: (node: string) => boolean,
  personOf: (id: string) => string | undefined,
  partOf: (id: string) => string | undefined,
  /** Health of a part of this ship, from 0 to 1. */
  healthOf: (id: string) => number,
) {
  for (const { characterId, ability, target } of cues) {
    if (characterId !== me) {
      // The other end of a line reads about it too.
      if (!me || target !== me) continue;
      if (ability === "treat") return "Somebody treats you. Stay close";
      if (ability === "air-hose")
        return "Your suits share their air and power. Stay close";
      if (ability === "scoop-ready")
        return "The ship takes you aboard when it passes you slowly";
      continue;
    }
    const targets = target ? target.split(",") : [],
      names = (of: typeof personOf, other: string) => {
        const known = targets.map((id) => of(id)).filter((n) => !!n);
        return known.length === targets.length && known.length < 3
          ? known.map((n) => nameText(n!)).join(" and ")
          : other;
      };
    switch (ability) {
      case "cover-me":
        return `Half of what hits ${names(personOf, `${targets.length} people`)} lands on you`;
      case "map-swap":
        return learned("map-swap+")
          ? "Everybody in this system can take your map now"
          : `People within ${ABILITY_RULES.mapReachM} m can take your map now`;
      case "throw-line":
        return `Your line waits until ${names(personOf, "they")} take${targets.length && personOf(targets[0]!) ? "s" : ""} it`;
      case "convoy":
        return `Pilots within ${ABILITY_RULES.convoyReachM} m can join your next jump`;
      case "overcharge":
        return "Your guns fire twice as fast in a moment";
      case "guns-locked":
        return "Your weapons are locked until they cool down";
      case "break-lock":
        return "Nobody can lock a missile on you for a moment";
      case "line-haul":
        return "Your line brings it in. Keep the door open";
      case "air-refill":
        return "An air cache filled your suit up to half";
      case "push-it":
        return `At ${ABILITY_RULES.pushed * 100}% and wearing out: ${targets
          .map(
            (id) =>
              `${nameText(partOf(id) ?? "part")} ${Math.round(healthOf(id) * 100)}%`,
          )
          .join(", ")}`;
      case "emergency-restart":
        return `Emergency power for ${abilityOf("emergency-restart")!.lastsMs / 1000} seconds. Then the batteries are empty`;
      case "field-bench":
        return `Making ${nameText(inventoryDefinition(target).name)}. Stand still`;
      case "jury-rig":
        return `${names(partOf, "The part")} holds for now. Repair it soon`;
      case "numb":
        return target && target !== "0"
          ? `Numb: ${target} damage waits. It lands afterwards, over ${ABILITY_RULES.numbPaysMs / 1000} s`
          : "Numb: damage waits. You cannot use a weapon";
      case "numb-lands":
        return `${target} damage still lands. Heal it if you can`;
      case "last-stand":
        return `Last Stand: ${ABILITY_RULES.lastStandHealth} health left. No hit harms you for ${ABILITY_RULES.lastStandSafeMs / 1000} s, no shooting for ${ABILITY_RULES.lastStandMs / 1000} s`;
      case "treat":
        return `Treating ${names(personOf, "them")}. Stay close`;
      case "shared-air":
        return `Your hose waits until ${names(personOf, "they")} take${targets.length && personOf(targets[0]!) ? "s" : ""} it`;
      case "air-hose":
        return "Your suits share their air and power. Stay close";
      case "bring-aboard":
      case "scoop":
        return `Waiting for ${names(personOf, "them")} to say yes`;
      case "scoop-ready":
        return `Pass ${names(personOf, "them")} within ${ABILITY_RULES.scoopReachM} m, slower than ${ABILITY_RULES.scoopMps} m/s`;
      case "called-shot":
        return "Your hits near the mark go to that part first";
    }
  }
  return undefined;
}
/** Tanks of the own crew and trails of ships, as marks on the chart. */
export function findsOnChart(
  caches: readonly {
    id: string;
    crew: boolean;
    left: number;
    x: number;
    y: number;
  }[],
  wakes: readonly {
    id: string;
    hull: string;
    own: boolean;
    heading: number;
    jumpedMicros: bigint;
    x: number;
    y: number;
  }[],
  nowMicros: number,
) {
  return [
    ...caches
      .filter(({ crew }) => crew)
      .map(({ id, x, y, left }) => ({
        ...{ id, x, y },
        name: "Air cache",
        note: `For ${left} more`,
      })),
    ...wakes.map(({ id, x, y, heading, hull, own, jumpedMicros }) => {
      const minutes = Math.max(
        0,
        Math.floor((nowMicros - Number(jumpedMicros)) / 60e6),
      );
      return {
        ...{ id, x, y, heading },
        name: own ? "Your wake" : `Wake of a size ${hull} ship`,
        note: minutes ? `${minutes} min ago` : "Just now",
      };
    }),
  ];
}
interface Offer {
  characterId: string;
  ability: string;
  target: string;
  /** Set when the server says this is offered to the player from however far. */
  name: string;
}
/** Rally Point: the beacon that may bring the player back when they die. The one they chose first,
 * then the newest. */
export function beaconToComeBack(
  gear: readonly {
    id: string;
    name: string;
    open: boolean;
    chosen: boolean;
    startedMicros: bigint;
  }[],
) {
  const beacon = gear
    .filter(({ open }) => open)
    .sort(
      (a, b) =>
        Number(b.chosen) - Number(a.chosen) ||
        Number(b.startedMicros - a.startedMicros),
    )[0];
  return beacon && { id: beacon.id, name: beacon.name, chosen: beacon.chosen };
}
/** What the button says for each skill the server offers to the player, the one that may save a
 * life first. */
const OFFERS = [
  ["throw-line", "Take the line of"],
  ["bring-aboard", "Come aboard with"],
  ["scoop", "Come aboard with"],
  ["shared-air", "Join suits with"],
  ["umbrella", "Take the cover of"],
  ["convoy", "Jump with"],
  ["drone-foreman", "Take the repair drones of"],
] as const;
export function skillOffer(cues: Iterable<Offer>) {
  const open = [...cues].filter(({ name }) => name);
  for (const [ability, does] of OFFERS) {
    const cue = open.find((cue) => cue.ability === ability);
    if (cue)
      return {
        characterId: cue.characterId,
        ability,
        name: cue.name,
        label: actionText(does, cue.name),
      };
  }
  return undefined;
}
/** What the pilot reads about the ships that work with theirs. */
export function shipsNote(
  pacts: readonly { kind: string; name: string; note: string; lead: boolean }[],
) {
  const cover = pacts.find(({ kind, name }) => kind === "umbrella" && name);
  return (
    convoyNote(pacts) ??
    (cover &&
      (cover.note
        ? cover.lead
          ? `Turn on your flak guns to cover ${nameText(cover.name)}`
          : `The flak guns of ${nameText(cover.name)} are off now`
        : cover.lead
          ? `Your flak guns also cover ${nameText(cover.name)}`
          : `${nameText(cover.name)} also shoots at missiles that fly at you`))
  );
}
function convoyNote(
  pacts: Iterable<{ kind: string; name: string; note: string; lead: boolean }>,
) {
  const own = [...pacts].filter(({ kind, name }) => kind === "convoy" && name);
  if (!own.length) return undefined;
  const led = own.filter(({ lead }) => lead),
    stays = own.find(({ note }) => note);
  if (stays)
    return stays.lead
      ? `${nameText(stays.name)} cannot come along: ${stays.note}`
      : `Your ship cannot come along: ${stays.note}`;
  return led.length
    ? `${led.length === 1 ? nameText(led[0]!.name) : `${led.length} ships`} will make your next jump with you`
    : `You make the next jump of ${nameText(own[0]!.name)} with them`;
}
/** Whoever stands near enough, or has mastered it, and offers a map of this system. The server
 * checks it again. */
export function mapOffer(
  cues: Iterable<Offer>,
  me: { id: string; x: number; y: number },
  systemId: string | undefined,
  people: Iterable<{ id: string; name: string; x: number; y: number }>,
) {
  const near = new Map<string, string>();
  for (const { id, name, x, y } of people)
    if (
      id !== me.id &&
      Math.hypot(x - me.x, y - me.y) <= ABILITY_RULES.mapReachM
    )
      near.set(id, name);
  for (const { characterId, ability, target, name } of cues) {
    const from = name || near.get(characterId);
    if (ability === "map-swap" && target === systemId && from)
      return {
        ...{ characterId, ability, name: from },
        label: actionText("Take the map of", from),
      };
  }
  return undefined;
}
