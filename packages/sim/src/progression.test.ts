import { expect, test } from "vitest";
import {
  ABILITY_RULES,
  EXPERIENCE,
  LEVELS,
  SKILL_IDS,
  SKILLS,
  TALENTS,
  type SkillId,
} from "@sidereal/content/progression";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import { weaponCalibre } from "@sidereal/content/weapon-ammunition";
import {
  CHARACTER_MAX_HEALTH,
  MAX_CHARACTER_ARMOR_MITIGATION,
  mitigateCharacterDamage,
} from "./combat-damage";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  FRESH_PAY,
  MAX_EXPERIENCE,
  MAX_SKILL_EXPERIENCE,
  NO_EFFECTS,
  branchPoints,
  characterEffects,
  deedPays,
  levelProgress,
  levelStart,
  levelStep,
  payDeed,
  type PayState,
  pointsAt,
  pointsSpent,
  rankStart,
  skillProgress,
  talentRefusal,
} from "./progression";

test("levels follow the approved curve and stop at 50", () => {
  expect(levelStep(1)).toBe(380);
  expect(levelStep(49)).toBe(4220);
  expect(levelStart(1)).toBe(0);
  for (let level = 1; level < LEVELS.max; level++) {
    expect(levelStart(level + 1) - levelStart(level)).toBe(levelStep(level));
    expect(levelProgress(levelStart(level)).level).toBe(level);
    expect(levelProgress(levelStart(level + 1) - 1).level).toBe(level);
  }
  // About 113 hours at 1,000 an hour.
  expect(MAX_EXPERIENCE).toBe(112_700);
  expect(levelProgress(1e12)).toEqual({ level: 50, into: 0, step: 0 });
  for (const bad of [-5, NaN, Infinity])
    expect(levelProgress(bad).level).toBe(1);
});

test("skill ranks stop at 10", () => {
  expect(rankStart(1)).toBe(1000);
  expect(rankStart(5)).toBe(15_000);
  expect(MAX_SKILL_EXPERIENCE).toBe(55_000);
  expect(skillProgress(999)).toEqual({ rank: 0, into: 999, step: 1000 });
  expect(skillProgress(3000)).toEqual({ rank: 2, into: 0, step: 3000 });
  expect(skillProgress(1e9).rank).toBe(10);
});

const HOUR = 3_600_000,
  NOON = 20_000 * 24 * HOUR + 12 * HOUR;
test("one hour pays at most the limit, and the first 1,000 a day counts double", () => {
  let state = { ...FRESH_PAY },
    earned = 0,
    bonus = 0;
  for (let i = 0; i < 400; i++) {
    const paid = payDeed(state, EXPERIENCE.mapArea, NOON + i * 1000);
    state = paid.state;
    earned += paid.earned;
    bonus += paid.bonus;
  }
  expect(earned).toBe(EXPERIENCE.hourlyLimit);
  expect(bonus).toBe(EXPERIENCE.dailyBonus);
  expect(state.experience).toBe(earned + bonus);
  // A first visit is not held back by a busy hour.
  expect(payDeed(state, 100, NOON + 500_000, false).earned).toBe(100);
  // The next hour pays again without the bonus; the next day brings the bonus back.
  expect(payDeed(state, 100, NOON + HOUR)).toMatchObject({
    earned: 100,
    bonus: 0,
  });
  expect(payDeed(state, 100, NOON + 12 * HOUR).bonus).toBe(100);
});

test("earlier hours are remembered for a week and then forgotten", () => {
  let state: PayState = { ...FRESH_PAY };
  for (let h = 0; h < 400; h++)
    state = payDeed(state, 2000, NOON + h * HOUR).state;
  expect(Object.keys(state.past!.hours).length).toBeLessThanOrEqual(168);
  expect(Object.keys(state.past!.days).length).toBeLessThan(7);
  expect(payDeed(state, 10, NOON + 300 * HOUR).earned).toBe(0);
  // Forgotten, so it must not pay again.
  expect(payDeed(state, 10, NOON).earned).toBe(0);
});

test("a bad amount or a full bar pays nothing extra", () => {
  for (const amount of [-1, 0, NaN, Infinity])
    expect(payDeed(FRESH_PAY, amount, NOON)).toMatchObject({
      earned: 0,
      bonus: 0,
      state: { experience: 0 },
    });
  expect(
    payDeed({ ...FRESH_PAY, experience: MAX_EXPERIENCE }, 500, NOON).state
      .experience,
  ).toBe(MAX_EXPERIENCE);
});

test("a deed key pays once, or again after its time", () => {
  expect(deedPays(undefined, 5)).toBe(true);
  expect(deedPays(0, 1e15)).toBe(false);
  expect(deedPays(1000, 1999, 1000)).toBe(false);
  expect(deedPays(1000, 2000, 1000)).toBe(true);
});

test("the tree data is consistent", () => {
  const ids = TALENTS.map((n) => n.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(SKILLS.map((s) => s.id)).toEqual([...SKILL_IDS]);
  for (const node of TALENTS) {
    expect(node.cost).toBeGreaterThan(0);
    expect(SKILL_IDS).toContain(node.branch);
    for (const need of node.needs) expect(ids).toContain(need);
  }
  // Every branch starts with a node for one point.
  for (const { id, rankOnly } of SKILLS) {
    if (rankOnly) {
      expect(TALENTS.some((n) => n.branch === id)).toBe(false);
      continue;
    }
    expect(
      TALENTS.filter((n) => n.branch === id && !n.needs.length && !n.joins),
    ).toMatchObject([{ cost: 1 }]);
  }
  // A skill that says what a rank gives must also be trainable, and the other way round.
  for (const s of SKILLS) expect(!!s.trainedBy).toBe(!!s.perRank);
});

test("points, repeats and needs are refused, and every node can be bought", () => {
  expect(pointsAt(1)).toBe(1);
  expect(pointsAt(50)).toBe(50);
  expect(talentRefusal("patch-up", new Set(), 1)).toBeUndefined();
  expect(talentRefusal("nope", new Set(), 50)).toBe("Unknown skill");
  expect(talentRefusal("patch-up", new Set(["patch-up"]), 50)).toMatch(
    /already/,
  );
  expect(talentRefusal("cool-hands", new Set(["patch-up"]), 1)).toBe(
    "You have no points left. Level 2 brings one",
  );
  // Everything on sale can be bought in some order, and costs what it says.
  const owned = new Set<string>();
  for (const node of TALENTS.filter((n) => !n.final && !n.joins)) {
    expect(talentRefusal(node.id, owned, 50)).toBeUndefined();
    owned.add(node.id);
  }
  expect(pointsSpent(owned)).toBe(49);
});

test("a final skill needs its path mastered, and a branch has only one", () => {
  const path = ["brace", "half-load", "half-load+", "cover-me"];
  expect(talentRefusal("rally-point", new Set(path), 50)).toBe(
    "Master Cover Me first",
  );
  const both = new Set([...path, "cover-me+"]);
  expect(talentRefusal("last-stand", both, 11)).toBe("This costs 5 points");
  expect(talentRefusal("last-stand", both, 12)).toBeUndefined();
  expect(talentRefusal("rally-point", both.add("last-stand"), 50)).toBe(
    "You chose Last Stand. Each branch has one final skill",
  );
  for (const node of TALENTS.filter((n) => n.final))
    expect(node).toMatchObject({
      cost: 5,
      needs: [expect.stringMatching(/\+$/)],
    });
});

test("a link needs two points in both of its branches, and links do not count", () => {
  const first = ["brace", "patch-up", "half-load"];
  expect(talentRefusal("shield-patient", new Set(first), 50)).toBe(
    "Spend 2 points in Medicine first",
  );
  const both = new Set([...first, "slow-dose"]);
  expect(talentRefusal("shield-patient", both, 50)).toBeUndefined();
  // Three points of a link are none for the next one.
  expect(
    talentRefusal("shared-air", new Set([...both, "shield-patient"]), 50),
  ).toBe("Spend 2 points in Exploration first");
  expect(talentRefusal("vent-arc", new Set(), 50)).toBe(
    "Spend 2 points in Gunnery and in Engineering first",
  );
  for (const node of TALENTS.filter((n) => n.joins))
    expect(node).toMatchObject({ cost: 3, needs: [], branch: node.joins![0] });
  expect(TALENTS.filter((n) => n.joins)).toHaveLength(6);
});

/** The seven example characters of the approved tree, as it writes them down. */
test.each([
  [
    "Tolland",
    50,
    "10 9 5 9 4 4",
    "engineering gunnery industry combat medicine exploration",
    "emergency-restart umbrella rally-point vent-arc drone-foreman shield-patient",
  ],
  [
    "Rook",
    50,
    "10 9 9 9 4",
    "engineering piloting gunnery industry exploration",
    "cannibalise break-lock overcharge field-bench parting-shot vent-arc drone-foreman",
  ],
  [
    "Imre",
    50,
    "10 9 9 9 4",
    "medicine combat exploration piloting engineering",
    "triage-field rally-point air-cache convoy shield-patient shared-air scoop",
  ],
  [
    "Sable",
    50,
    "12 10 4 9 4 4 4",
    "piloting exploration gunnery medicine engineering industry combat",
    "break-lock read-wake numb parting-shot",
  ],
  [
    "Wen",
    50,
    "12 10 9 4 9",
    "industry exploration engineering piloting combat",
    "field-bench air-cache cannibalise last-stand drone-foreman scoop",
  ],
  [
    "Mio",
    15,
    "9 2 1",
    "medicine exploration combat",
    "triage-field shared-air",
  ],
  ["Dax", 15, "9 2 1", "piloting gunnery combat", "break-lock parting-shot"],
])(
  "%s of the approved tree can be bought in some order",
  (_, level, sums, branches, ends) => {
    const owned = new Set<string>(),
      buy = (id: string): void => {
        if (owned.has(id)) return;
        for (const need of TALENTS.find((n) => n.id === id)!.needs) buy(need);
        expect([id, talentRefusal(id, owned, level)]).toEqual([id, undefined]);
        owned.add(id);
      };
    const wanted = ends
      .split(" ")
      .map((id) => TALENTS.find((n) => n.id === id)!);
    for (const { id } of wanted.filter((n) => n.final)) buy(id);
    branches.split(" ").forEach((branch, n) => {
      const most = Number(sums.split(" ")[n]);
      // The rest of a branch: skills first, then what masters them.
      for (const node of TALENTS)
        if (
          node.branch === branch &&
          !node.final &&
          !node.joins &&
          branchPoints(owned, node.branch) + node.cost <= most &&
          node.needs.every((need) => owned.has(need))
        )
          buy(node.id);
      expect([branch, branchPoints(owned, branch as SkillId)]).toEqual([
        branch,
        most,
      ]);
    });
    for (const { id } of wanted) buy(id);
    expect(pointsSpent(owned)).toBe(level);
  },
);

test("no tree and no ranks change nothing", () => {
  expect(characterEffects([])).toEqual(NO_EFFECTS);
  expect(characterEffects(["brace", "nope"])).toEqual(NO_EFFECTS);
});

test("effects match their wording and stay inside every limit", () => {
  expect(characterEffects(["patch-up"]).medkitHealth).toBe(0.3);
  expect(characterEffects(["patch-up", "patch-up"]).medkitHealth).toBe(0.3);
  expect(1 / characterEffects(["deep-breath"]).oxygenUse).toBeCloseTo(1.25);
  expect(characterEffects(["deep-breath"])).toMatchObject({
    suitUse: 1,
    breathMs: 5000,
  });
  expect(characterEffects(["light-touch"])).toMatchObject({
    jetUse: 0.75,
    jetPush: 1.1,
  });
  expect(characterEffects(["cool-hands"]).gunHeat).toBeCloseTo(0.85);
  const max = Object.fromEntries(SKILL_IDS.map((s) => [s, 1e9]));
  const all = characterEffects(
    TALENTS.map((n) => n.id),
    max,
  );
  expect(1 / all.suitUse).toBeCloseTo(1.1);
  expect(all.gunHeat).toBeCloseTo(0.75);
  expect(1 / all.craftTime).toBeCloseTo(1.1);
  expect(all.gunHeat).toBeGreaterThanOrEqual(0.65);
  expect(all.jetUse).toBeGreaterThanOrEqual(0.65);
  expect(all.gunRange).toBeLessThanOrEqual(1.1);
  expect(all.jetPush).toBeLessThanOrEqual(1.1);
  expect(all.medkitHealth).toBeLessThanOrEqual(0.5);
  expect(1 / all.oxygenUse).toBeLessThanOrEqual(2);
});

/**
 * The promise: two new players beat a veteran at least half the time. Damage, armour, piercing,
 * magazine, reload and the medkit times are the server's own. The veteran has every node and rank
 * on sale, Last Stand, the most armour anyone can have and four medkits; the new players have light armour,
 * one medkit each and no points spent. Everyone holds a carbine and hits with half their shots.
 */
test("two new players still beat a veteran", () => {
  const gun = LAB_WEAPONS.carbine;
  const piercing = weaponCalibre("carbine")?.characterArmorPenetration ?? 0;
  const medkit = CONSUMABLE_EFFECTS.medkit;
  if (medkit.kind !== "heal_self") throw Error("medkit");
  const best = characterEffects(
    TALENTS.map((n) => n.id),
    Object.fromEntries(SKILL_IDS.map((s) => [s, 1e9])),
  );
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const magazine = Math.floor(gun.capacity / gun.shotCost);
  const fighter = (armour: number, kits: number, extra = 0) => ({
    hp: CHARACTER_MAX_HEALTH,
    armour,
    kits,
    heal: medkit.healAmount * (1 + extra),
    rounds: magazine,
    /** Last Stand is left. */
    stands: extra > 0,
    /** Until then no hit harms, after Last Stand. */
    safe: 0,
    /** Moments, in ms, when the next shot, the running heal and the next medkit are due. */
    shot: random() * 300,
    healing: 0,
    ready: 0,
  });
  type Fighter = ReturnType<typeof fighter>;
  const act = (me: Fighter, foe: Fighter, now: number) => {
    if (me.healing) {
      if (now < me.healing) return;
      me.hp = Math.min(CHARACTER_MAX_HEALTH, me.hp + me.heal);
      me.healing = 0;
      me.kits--;
      me.ready = now + medkit.waitMs;
    }
    if (me.kits && me.hp <= CHARACTER_MAX_HEALTH - me.heal && now >= me.ready)
      return void (me.healing = now + medkit.useMs);
    if (now < me.shot) return;
    if (random() < 0.5 && now >= foe.safe)
      foe.hp -= mitigateCharacterDamage(gun.damage, foe.armour, piercing);
    if (foe.hp <= 0 && foe.stands) {
      foe.stands = false;
      foe.hp = ABILITY_RULES.lastStandHealth;
      foe.shot = Math.max(foe.shot, now + ABILITY_RULES.lastStandMs);
      foe.safe = now + ABILITY_RULES.lastStandSafeMs;
    }
    me.shot = now + gun.cooldownMs;
    if (!--me.rounds) {
      me.rounds = magazine;
      me.shot = now + (gun.reloadMs ?? 0);
    }
  };
  let wins = 0;
  const fights = 2000;
  for (let n = 0; n < fights; n++) {
    const veteran = fighter(
      MAX_CHARACTER_ARMOR_MITIGATION,
      4,
      best.medkitHealth,
    );
    const team = [fighter(0.3, 1), fighter(0.3, 1)];
    for (let now = 0; now < 120_000 && veteran.hp > 0; now += 50) {
      const alive = team.filter((p) => p.hp > 0);
      if (!alive.length) break;
      act(
        veteran,
        alive.reduce((a, b) => (a.hp <= b.hp ? a : b)),
        now,
      );
      for (const p of alive) if (p.hp > 0) act(p, veteran, now);
    }
    if (veteran.hp <= 0) wins++;
  }
  expect(wins / fights).toBeGreaterThanOrEqual(0.5);
});

test("separate level, rank and pay inputs work in the same calculation without changing the defaults", () => {
  const levels = { ...LEVELS, base: 10, perLevel: 5 };
  expect(levelProgress(15, levels).level).toBe(2);
  expect(levelProgress(15).level).toBe(1);
  expect(skillProgress(200, { max: 10, perRank: 200 }).rank).toBe(1);
  expect(
    payDeed(
      FRESH_PAY,
      50,
      NOON,
      true,
      { dailyBonus: 3, hourlyLimit: 7 },
      levels,
    ),
  ).toMatchObject({ earned: 7, bonus: 3, state: { experience: 10 } });
});
