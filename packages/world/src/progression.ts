/**
 * Server adapter for character progress (#471). Experience comes only from deeds the server itself
 * accepted, never from a client number; each deed names a key so a repeat pays nothing. Rules and
 * numbers: sim `progression`, content `progression`.
 */
import { GUN_PLATFORM_NAME } from "@sidereal/content/display-names";
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { questDeed } from "./rules/quests";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import {
  LEVELS,
  EXPERIENCE,
  SKILL_RANKS,
  type SkillId,
} from "@sidereal/content/progression";
import { inventoryMass } from "@sidereal/sim/inventory";
import {
  PLAN_WORK,
  WAY_OF_SKILL,
  type HullPlanWay,
} from "@sidereal/content/hull-plans";
import {
  FRESH_PAY,
  rankStart,
  deedPays,
  levelProgress,
  payDeed,
  PAST_PAY_DAYS,
  talentRefusal,
  type PastPay,
  type PayState,
} from "@sidereal/sim/progression";
import { effectsOf } from "./ability-state";
import { workVisibility } from "./rules/work-visibility";
import { activeCharacterFor } from "./active-character";
import { creditHullPlanXp } from "./hull-plans";
import { access } from "./inventory";
import { serviceStation } from "./ship-service-station";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = ReadContext["db"];
type ProgressRow = NonNullable<
  ReturnType<Context["db"]["characterProgress"]["characterId"]["find"]>
>;

function fail(message: string): never {
  throw new SenderError(message);
}
const keyOf = (characterId: string, name: string) =>
  JSON.stringify([characterId, name]);
export const freshProgress = (characterId: string): ProgressRow => ({
  characterId,
  experience: 0n,
  treeRevision: 0n,
  lastOperationId: "",
  day: 0,
  dayBonus: 0,
  hourStartMicros: 0n,
  hourPaid: 0,
  gainSequence: 0n,
  gainDeed: "",
  gainSkill: "",
  gainAmount: 0,
  gainMicros: 0n,
});
function writeProgress(ctx: Context, row: ProgressRow) {
  if (ctx.db.characterProgress.characterId.find(row.characterId))
    ctx.db.characterProgress.characterId.update(row);
  else ctx.db.characterProgress.insert(row);
}

export interface Deed {
  /** Shown to the player, e.g. "Nore destroyed". */
  name: string;
  skill: SkillId;
  amount: number;
  /** What makes this deed itself. Without one, the caller already pays it only once. */
  key?: string;
  /** The same key pays again after this long; without it, never again. */
  everyMs?: number;
  /** How the Plans page counts it, when that is not the usual way of the skill. */
  way?: HullPlanWay;
}
/** Pay one accepted deed. Returns the experience earned, 0 when it was already paid or capped. */
export function payExperience(ctx: Context, characterId: string, deed: Deed) {
  // Older fixtures and tools run without the progress tables.
  if (!ctx.db.characterProgress) return 0;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    nowMs = Number(now / 1000n);
  const receiptKey = deed.key && keyOf(characterId, deed.key);
  const receipt = receiptKey
    ? ctx.db.progressReceipt.key.find(receiptKey)
    : undefined;
  if (
    receipt &&
    !deedPays(Number(receipt.paidMicros / 1000n), nowMs, deed.everyMs)
  )
    return 0;
  const { row, state } = payStateOf(ctx, characterId);
  const paid = payDeed(
    state,
    deed.amount,
    nowMs,
    // A first visit cannot be repeated, so it needs no hourly limit.
    !deed.key || deed.everyMs !== undefined,
    EXPERIENCE,
    LEVELS,
  );
  if (!paid.earned) return 0;
  if (receiptKey) {
    const next = {
      key: receiptKey,
      characterId,
      deed: deed.name,
      paidMicros: now,
    };
    if (receipt) ctx.db.progressReceipt.key.update(next);
    else ctx.db.progressReceipt.insert(next);
  }
  writePay(ctx, row, state, paid.state, deed, paid.earned, paid.bonus);
  return paid.earned;
}

function payStateOf(ctx: Context, characterId: string) {
  const row =
    ctx.db.characterProgress.characterId.find(characterId) ??
    freshProgress(characterId);
  const past = ctx.db.characterPastPay?.characterId.find(characterId);
  const state: PayState =
    row.gainSequence === 0n
      ? { ...FRESH_PAY, experience: Number(row.experience) }
      : {
          experience: Number(row.experience),
          day: row.day,
          dayBonus: row.dayBonus,
          hourStartMs: Number(row.hourStartMicros / 1000n),
          hourPaid: row.hourPaid,
          past: past ? (JSON.parse(past.pastJson) as PastPay) : undefined,
        };
  return { row, state };
}
/** Everything a payment writes: progress with its message, the skill, and earlier hours if changed. */
function writePay(
  ctx: Context,
  row: ProgressRow,
  before: PayState,
  after: PayState,
  deed: Pick<Deed, "name" | "skill" | "way">,
  earned: number,
  bonus: number,
  /** The part of it that counts towards a hull plan. */
  forPlan = earned,
) {
  const { characterId } = row;
  writeProgress(ctx, {
    ...row,
    experience: BigInt(after.experience),
    day: after.day,
    dayBonus: after.dayBonus,
    hourStartMicros: BigInt(after.hourStartMs) * 1000n,
    hourPaid: after.hourPaid,
    gainSequence: row.gainSequence + 1n,
    gainDeed: deed.name,
    gainSkill: deed.skill,
    gainAmount: earned + bonus,
    gainMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  if (after.past && after.past !== before.past && ctx.db.characterPastPay) {
    const next = { characterId, pastJson: JSON.stringify(after.past) };
    if (ctx.db.characterPastPay.characterId.find(characterId))
      ctx.db.characterPastPay.characterId.update(next);
    else ctx.db.characterPastPay.insert(next);
  }
  const key = keyOf(characterId, deed.skill);
  const skill = ctx.db.characterSkill.key.find(key);
  const experience = BigInt(
    Math.max(
      Number(skill?.experience ?? 0n),
      Math.min(
        rankStart(SKILL_RANKS.max, SKILL_RANKS),
        Number(skill?.experience ?? 0n) + earned,
      ),
    ),
  );
  if (skill) ctx.db.characterSkill.key.update({ ...skill, experience });
  else
    ctx.db.characterSkill.insert({
      key,
      characterId,
      skill: deed.skill,
      experience,
    });
  creditHullPlanXp(
    ctx,
    characterId,
    forPlan,
    deed.way ?? WAY_OF_SKILL[deed.skill],
  );
}

const ACTIVITY_STEP_MICROS = 30_000_000n;
/** The player changed their steering or walking. Repeats of the same command do not count. */
export function noteActivity(
  ctx: Context,
  characterId: string,
  before: { dx: number; dy: number; turn: number; throttle: number },
  after: { dx: number; dy: number; turn: number; throttle: number },
) {
  if (
    before.dx === after.dx &&
    before.dy === after.dy &&
    before.turn === after.turn &&
    before.throttle === after.throttle
  )
    return;
  const changedMicros = ctx.timestamp.microsSinceUnixEpoch;
  const row = ctx.db.characterActivity.characterId.find(characterId);
  if (!row) ctx.db.characterActivity.insert({ characterId, changedMicros });
  else if (changedMicros - row.changedMicros >= ACTIVITY_STEP_MICROS)
    ctx.db.characterActivity.characterId.update({ characterId, changedMicros });
}

/** New parts of the map. The stored map row is the receipt: an area can be new only once. A player
 * who left the ship flying on its own still maps, but earns nothing. */
export function payMapAreas(ctx: Context, characterId: string, areas: number) {
  if (!ctx.db.characterProgress) return;
  const active = ctx.db.characterActivity.characterId.find(characterId);
  if (
    areas > 0 &&
    active &&
    ctx.timestamp.microsSinceUnixEpoch - active.changedMicros <
      BigInt(EXPERIENCE.mapActiveMs) * 1000n
  )
    payExperience(ctx, characterId, {
      name: areas === 1 ? "New map area" : `${areas} new map areas`,
      skill: "exploration",
      amount: areas * EXPERIENCE.mapArea,
    });
}

/** The first stop at each station. The free berths where ships start are not a discovery. */
export function payStationVisit(
  ctx: Context,
  actor: { id: string; shipId: string },
) {
  if (!ctx.db.characterProgress || !actor.shipId) return;
  const station = serviceStation(ctx.db, actor.shipId);
  if (!station || station.stationId.startsWith("service:")) return;
  payExperience(ctx, actor.id, {
    name: `First visit to ${station.stationName}`,
    skill: "exploration",
    amount: EXPERIENCE.station,
    key: "station:" + station.stationId,
  });
}

/**
 * Batches that machines finished, now or in the past: one entry per hour is enough. The caller
 * names who loaded the parts and reports each batch once. That character may be off the ship or
 * logged out by now. Every entry counts towards the hourly limit and the daily bonus of its own
 * time; one older than `PAST_PAY_DAYS` pays nothing. However many batches, each row is written once.
 * `seenMicros` is when that character last visited or commanded the machine: what it finished more
 * than `EXPERIENCE.awayMs` later pays nothing. The goods are not limited.
 */
export function payBatches(
  ctx: Context,
  characterId: string,
  recipe: string,
  name: string,
  finished: readonly { atMicros: bigint; count: number }[],
  seenMicros: bigint,
) {
  if (!ctx.db.characterProgress || !ctx.db.character.id.find(characterId))
    return;
  const all = finished.reduce((n, { count }) => n + Math.floor(count), 0);
  if (all) questDeed(ctx, characterId, "batch", all, recipe);
  const now = ctx.timestamp.microsSinceUnixEpoch,
    dayOf = (ms: number) => Math.floor(ms / 86_400_000),
    today = dayOf(Number(now / 1000n)),
    lastMs = Number(seenMicros / 1000n) + EXPERIENCE.awayMs,
    receiptKey = keyOf(characterId, "recipe:" + recipe),
    title = name[0]!.toUpperCase() + name.slice(1);
  const { row, state: before } = payStateOf(ctx, characterId);
  let state = before,
    known = !!ctx.db.progressReceipt.key.find(receiptKey),
    first = false,
    earned = 0,
    bonus = 0,
    forPlan = 0,
    batches = 0;
  const pay = (amount: number, atMs: number) => {
    const paid = payDeed(state, amount, atMs, true, EXPERIENCE, LEVELS);
    state = paid.state;
    earned += paid.earned;
    bonus += paid.bonus;
    return paid.earned;
  };
  for (const { atMicros, count } of [...finished].sort((a, b) =>
    a.atMicros < b.atMicros ? -1 : a.atMicros > b.atMicros ? 1 : 0,
  )) {
    const atMs = Number((atMicros < now ? atMicros : now) / 1000n);
    if (!(count >= 1) || atMs > lastMs || dayOf(atMs) <= today - PAST_PAY_DAYS)
      continue;
    let rest = Math.floor(count),
      paid = 0;
    if (!known && (paid = pay(EXPERIENCE.firstBatch, atMs))) {
      known = first = true;
      rest--;
    }
    paid += pay(rest * EXPERIENCE.batch, atMs);
    if (paid) batches += Math.floor(count);
    if (atMs <= Number(seenMicros / 1000n) + PLAN_WORK.minutes * 60_000)
      forPlan += paid;
  }
  if (!earned) return;
  if (first)
    ctx.db.progressReceipt.insert({
      key: receiptKey,
      characterId,
      deed: "First " + name,
      paidMicros: now,
    });
  writePay(
    ctx,
    row,
    before,
    state,
    {
      name:
        batches > 1 ? `${title} × ${batches}` : first ? "First " + name : title,
      skill: "industry",
    },
    earned,
    bonus,
    forPlan,
  );
}
/** One batch, finished now. */
export const payBatch = (
  ctx: Context,
  characterId: string,
  recipe: string,
  name: string,
  seenMicros: bigint,
) =>
  payBatches(
    ctx,
    characterId,
    recipe,
    name,
    [{ atMicros: ctx.timestamp.microsSinceUnixEpoch, count: 1 }],
    seenMicros,
  );

/** A patrol that its counter pays for. */
export const payPatrol = (ctx: Context, characterId: string, name: string) =>
  payExperience(ctx, characterId, {
    name,
    skill: "piloting",
    amount: EXPERIENCE.patrol,
  });

/** Something sold to a shop. The caller leaves out what was bought in one. */
export const paySale = (
  ctx: Context,
  characterId: string,
  name: string,
  credits: bigint,
) =>
  payExperience(ctx, characterId, {
    name: `Sold: ${name}`,
    skill: "industry",
    way: "trading",
    amount: Number(credits) / EXPERIENCE.saleCredits,
  });

/** A sealed crate that arrived at another station, for the fee (#1438). */
export const payHaul = (
  ctx: Context,
  characterId: string,
  name: string,
  credits: bigint,
) =>
  payExperience(ctx, characterId, {
    name,
    skill: "industry",
    way: "trading",
    amount: Number(credits) / EXPERIENCE.saleCredits,
  });

/** A vein that a ship's laser has cut to the end, for whoever steers and aims. */
export const payMined = (
  ctx: Context,
  characterId: string,
  name: string,
  kg: number,
) =>
  payExperience(ctx, characterId, {
    name: `Mined: ${name}`,
    skill: "industry",
    way: "mining",
    amount: kg / EXPERIENCE.minedKg,
  });

/** Parts, hull tiles and rooms that drones have just fitted, by what they are. */
export function payFitted(
  ctx: Context,
  characterId: string,
  fitted: readonly { what: string; name: string }[],
) {
  for (const { what, name } of fitted)
    payExperience(ctx, characterId, {
      name: `Fitted: ${name}`,
      skill: "engineering",
      amount: EXPERIENCE.fitPart,
      key: "fitted:" + what,
      everyMs: EXPERIENCE.fitPartRepeatMs,
    });
}

/**
 * A ship lost its last reactor to an attacker. Everyone alive and connected aboard the attacker's
 * ship is paid. Not paid: the attacker's own ship or the ship they stand on, any ship of someone
 * who would be paid, and the same owner's ships again within the repeat time.
 */
export function payShipDestroyed(
  ctx: Context,
  shipId: string,
  attackerId: string | undefined,
  sizeClass: string | undefined,
) {
  if (!ctx.db.characterProgress || !attackerId) return;
  const attacker = ctx.db.character.id.find(attackerId),
    target = ctx.db.ship.id.find(shipId);
  if (!attacker || !target || attacker.shipId === shipId) return;
  const sentinel = !!ctx.db.defensePlatform?.shipId.find(shipId),
    pirate = !!ctx.db.pirateShip?.shipId.find(shipId);
  const crew = [
    attacker,
    ...[...ctx.db.character.by_ship.filter(attacker.shipId)]
      .filter((c) => c.id !== attacker.id)
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  ].filter(
    (c) =>
      c.connected &&
      (ctx.db.characterVitals.characterId.find(c.id)?.health ?? 1) > 0,
  );
  // Two characters of one account, or the victim's owner aboard the attacker: nothing to win.
  if (!sentinel && crew.some((c) => c.owner.isEqual(target.owner))) return;
  if (crew[0]?.id !== attacker.id) return;
  for (const member of crew.slice(0, EXPERIENCE.crewLimit)) {
    if (sentinel) questDeed(ctx, member.id, "gun-platform");
    if (pirate) {
      questDeed(ctx, member.id, "pirate");
      questDeed(ctx, member.id, "gunnery");
    }
    payExperience(
      ctx,
      member.id,
      sentinel
        ? {
            name: `${GUN_PLATFORM_NAME} destroyed`,
            skill: "gunnery",
            amount: EXPERIENCE.sentinel,
            key: "sentinel:" + shipId,
            everyMs: EXPERIENCE.sentinelRepeatMs,
          }
        : {
            name: pirate ? "Pirate beaten" : "Ship destroyed",
            skill: "gunnery",
            amount: EXPERIENCE.ship[sizeClass ?? ""] ?? EXPERIENCE.ship.S,
            key: "ship-of:" + target.owner.toHexString(),
            everyMs: EXPERIENCE.shipRepeatMs,
          },
    );
  }
}

const ownedNodes = (db: Db, characterId: string) =>
  new Set(
    [...db.characterTalent.by_character.filter(characterId)].map((r) => r.node),
  );
/** Kilograms worn and in the bags. */
function carriedKg({ data, defs, pockets }: Bags) {
  const mass = inventoryMass(data, defs.grid, LIQUID_DENSITY_KG_PER_LITRE);
  return (
    mass.containerMass(pockets!.id) +
    data.items
      .filter((i) => i.equipmentSlot)
      .reduce((sum, item) => sum + mass.itemMass(item.id), 0)
  );
}
type Bags = NonNullable<ReturnType<typeof access>>;

const OPERATION = /^[\w-]{8,80}$/;
/** The tree row a request may change, or undefined when this exact request was already done. */
function treeChange(
  ctx: Context,
  args: { expectedRevision: bigint; operationId: string },
) {
  if (!OPERATION.test(args.operationId)) fail("Invalid operation id");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const row =
    ctx.db.characterProgress.characterId.find(actor.id) ??
    freshProgress(actor.id);
  if (row.lastOperationId === args.operationId) return undefined;
  if (row.treeRevision !== args.expectedRevision)
    fail("Your skills changed. Look again and retry");
  return row;
}

export function learnTalent(
  ctx: Context,
  args: { node: string; expectedRevision: bigint; operationId: string },
) {
  const row = treeChange(ctx, args);
  if (!row) return;
  const refusal = talentRefusal(
    args.node,
    ownedNodes(ctx.db, row.characterId),
    levelProgress(Number(row.experience), LEVELS).level,
  );
  if (refusal) fail(refusal);
  ctx.db.characterTalent.insert({
    key: keyOf(row.characterId, args.node),
    characterId: row.characterId,
    node: args.node,
    learnedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeProgress(ctx, {
    ...row,
    treeRevision: row.treeRevision + 1n,
    lastOperationId: args.operationId,
  });
}

/** Seconds without damage before the tree may be reset. */
export const RESET_AFTER_FIGHT_S = 60;
export function resetTalents(
  ctx: Context,
  args: { expectedRevision: bigint; operationId: string },
) {
  const row = treeChange(ctx, args);
  if (!row) return;
  const hit =
    ctx.db.characterVitals.characterId.find(row.characterId)
      ?.lastDamageMicros ?? 0n;
  const left =
    hit +
    BigInt(RESET_AFTER_FIGHT_S) * 1_000_000n -
    ctx.timestamp.microsSinceUnixEpoch;
  if (hit > 0n && left > 0n)
    fail(
      `You were just hit. Take points back in ${(left + 999_999n) / 1_000_000n} s`,
    );
  const nodes = [
    ...ctx.db.characterTalent.by_character.filter(row.characterId),
  ];
  if (!nodes.length) fail("You have no spent points");
  // Someone over the ordinary limit could not even put a thing down any more.
  const bags =
    effectsOf(ctx.db, row.characterId).carryKg > 0 ? access(ctx) : undefined;
  if (bags?.pockets && carriedKg(bags) > CHARACTER_CARRY_LIMIT_KG + 1e-8)
    fail(`Carry less than ${CHARACTER_CARRY_LIMIT_KG} kg first`);
  for (const node of nodes) ctx.db.characterTalent.key.delete(node.key);
  writeProgress(ctx, {
    ...row,
    treeRevision: row.treeRevision + 1n,
    lastOperationId: args.operationId,
  });
}

export const progressProjection = t.row("OwnProgressRow", {
  characterId: t.string().primaryKey(),
  experience: t.u64(),
  treeRevision: t.u64(),
  /** Bonus experience already paid on `day` (UTC days since 1970). */
  day: t.u32(),
  dayBonus: t.u32(),
  hourStartMicros: t.u64(),
  hourPaid: t.u32(),
  gainSequence: t.u64(),
  gainDeed: t.string(),
  gainSkill: t.string(),
  gainAmount: t.u32(),
});
/** The player's own progress. A character without a row reads as level 1. */
export function ownProgressView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const row =
    ctx.db.characterProgress.characterId.find(actor.id) ??
    freshProgress(actor.id);
  return [
    {
      characterId: actor.id,
      experience: row.experience,
      treeRevision: row.treeRevision,
      day: row.day,
      dayBonus: row.dayBonus,
      hourStartMicros: row.hourStartMicros,
      hourPaid: row.hourPaid,
      gainSequence: row.gainSequence,
      gainDeed: workVisibility(ctx, actor.owner).text(row.gainDeed)
        ? row.gainDeed
        : "Work completed",
      gainSkill: row.gainSkill,
      gainAmount: row.gainAmount,
    },
  ];
}
export const skillProjection = t.row("OwnSkillRow", {
  skill: t.string().primaryKey(),
  experience: t.u64(),
});
export function ownSkillsView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor
    ? [...ctx.db.characterSkill.by_character.filter(actor.id)].map(
        ({ skill, experience }) => ({ skill, experience }),
      )
    : [];
}
export const talentProjection = t.row("OwnTalentRow", {
  node: t.string().primaryKey(),
});
export function ownTalentsView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor
    ? [...ctx.db.characterTalent.by_character.filter(actor.id)].map(
        ({ node }) => ({ node }),
      )
    : [];
}
