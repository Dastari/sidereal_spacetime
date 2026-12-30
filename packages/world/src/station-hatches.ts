/**
 * The hatches of a station as airlocks (issue #772), on the server. `station_hatch` says how far a
 * hatch is; the rules and times are in `@sidereal/sim/station-airlock`. Nobody is moved through a
 * door: people walk into the chamber, float out of it at the same point of the world, and come
 * back the same way.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type {
  StationBerth,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import { evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { headingOf, rotate } from "@sidereal/sim/eva";
import {
  STATION_AIRLOCK as LOCK,
  chamberDrift,
  chamberHold,
  chamberPull,
  chamberSpot,
  hatchFromInside,
  hatchFront,
  hatchMouth,
  hatchPlace,
  hatchUse,
  inChamber,
  outerDoorClear,
  stationHatches,
  type StationAirlockPhase,
} from "@sidereal/sim/station-airlock";
import {
  berthHoldsShip,
  stationToWorld,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { isTestCopy } from "./armoury";
import { isAway } from "./clear-doorway";
import { saveCharacter } from "./character-place";
import { closeVisor, isDead } from "./combat-damage";
import { floatFree, leaveSuit, ownedDeckAccess } from "./eva";
import { isShipLockedInTransit } from "./gate-hold";
import { onStationLeave } from "./station-hooks";
import {
  clearControls,
  placeOnStation,
  stationKnownTo,
} from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { dropHatch, saveHatch } from "./station-sight-changes";
import { stationPeople } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row = NonNullable<
  ReturnType<Context["db"]["stationHatch"]["key"]["find"]>
>;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
type Person =
  ReturnType<typeof stationPeople> extends Generator<infer P> ? P : never;
type Body = NonNullable<
  ReturnType<Context["db"]["evaBody"]["characterId"]["find"]>
>;

const keyOf = (stationId: string, berthId: string) => `${stationId}/${berthId}`;
const now = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;

export const hatchRow = (ctx: Context, stationId: string, berthId: string) =>
  ctx.db.stationHatch.key.find(keyOf(stationId, berthId)) ?? undefined;
const claimAt = (ctx: Context, stationId: string, berthId: string) =>
  ctx.db.stationBerthClaim.berthKey.find(keyOf(stationId, berthId)) ??
  undefined;
/** The claim of a ship comes first: a closed berth may still have one. */
export const hatchState = (ctx: Context, stationId: string, berthId: string) =>
  claimAt(ctx, stationId, berthId)?.phase ??
  (ctx.db.stationBerthState.key.find(keyOf(stationId, berthId))?.closed
    ? "closed"
    : undefined);

/** What they wear keeps them alive outside. Test gear stays on the station, so it does not count. */
export function suitReady(ctx: Context, characterId: string) {
  const worn = [...ctx.db.inventoryItem.by_character.filter(characterId)]
    .filter(({ id, equipmentSlot }) => equipmentSlot && !isTestCopy(ctx, id))
    .map((item) => ({ slot: item.equipmentSlot, id: item.definitionId }));
  const integrity =
    ctx.db.evaSuit.characterId.find(characterId)?.sealIntegrity ?? 1;
  return (
    evaSuitCheck(worn).ready && integrity >= EVA_SUIT_RESOURCES.minSealIntegrity
  );
}
/** The ship they come back to is also where the rescue beacon takes them. */
const homeOf = (
  ctx: Context,
  { body, visit }: Pick<Person, "body" | "visit">,
) =>
  ownedDeckAccess(
    ctx,
    { ...body, shipId: visit.returnShipId },
    visit.returnShipId,
  );
/** Why this person cannot go out now, or undefined. */
export function notOutside(
  ctx: Context,
  person: Pick<Person, "body" | "visit">,
) {
  const { id, connected } = person.body;
  if (!connected || isDead(ctx, id)) return "away" as const;
  if (!suitReady(ctx, id)) return "suit" as const;
  if (isShipLockedInTransit(ctx.db, person.visit.returnShipId))
    return "gate" as const;
  return homeOf(ctx, person) ? undefined : ("ship" as const);
}

/** Everybody at this hatch, by where they stand. */
export function peopleAt(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
) {
  const at = { chamber: [] as Person[], doorway: [] as Person[] };
  for (const person of stationPeople(ctx, host.stationId)) {
    const place = hatchPlace(plan, hatch, person);
    if (place === "chamber" || place === "doorway") at[place].push(person);
  }
  return at;
}

/** Nobody who left the game or is dead stays in this hatch: others could not use it for as long as they
 * are away (#2489). They stand in front of it from now on. */
export function clearHatch(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
) {
  const { chamber, doorway } = peopleAt(ctx, host, plan, hatch),
    [x, y] = hatchFront(plan, hatch);
  for (const { body, deck } of [...chamber, ...doorway])
    if (isAway(ctx, body))
      placeOnStation(ctx, body.id, host.stationId, { deck, x, y });
}
export function startCycle(
  ctx: Context,
  stationId: string,
  berthId: string,
  direction: "out" | "in",
  characterId: string,
) {
  const old = hatchRow(ctx, stationId, berthId);
  write(ctx, old, {
    stationId,
    berthId,
    phase: "venting",
    direction,
    characterId,
  });
}
/** Another person comes in while the outer door is open anyway. */
export const guideIn = (ctx: Context, row: Row, characterId: string) =>
  write(ctx, row, { ...row, direction: "in", characterId });

function write(
  ctx: Context,
  old: Row | undefined,
  to: Pick<Row, "stationId" | "berthId" | "direction" | "characterId"> & {
    phase: StationAirlockPhase | string;
  },
) {
  const row: Row = {
    key: keyOf(to.stationId, to.berthId),
    stationId: to.stationId,
    berthId: to.berthId,
    phase: to.phase,
    direction: to.direction,
    characterId: to.characterId,
    sinceMicros: now(ctx),
    clearMicros: 0n,
    revision: (old?.revision ?? 0n) + 1n,
  };
  saveHatch(ctx.db, row);
}

// -------------------------------------------------------------------- the step

/** Each world step, before people in space move. Costs nothing while no hatch is in use and nobody
 * is on a station. */
export function stepStationHatches(ctx: Context) {
  const { db } = ctx;
  if (!db.stationHatch || !db.stationVisit) return;
  const visitsByStation = new Map<
    string,
    NonNullable<
      ReturnType<Context["db"]["stationVisit"]["characterId"]["find"]>
    >[]
  >();
  for (const visit of db.stationVisit.iter()) {
    let list = visitsByStation.get(visit.stationId);
    if (!list) {
      list = [];
      visitsByStation.set(visit.stationId, list);
    }
    if (!visit.hangarId) list.push(visit);
  }
  for (const { stationId } of db.stationHatch.iter())
    if (!visitsByStation.has(stationId)) visitsByStation.set(stationId, []);
  for (const [stationId, visits] of visitsByStation)
    stepStation(ctx, stationId, visits);
}

function stepStation(
  ctx: Context,
  stationId: string,
  visits: readonly NonNullable<
    ReturnType<Context["db"]["stationVisit"]["characterId"]["find"]>
  >[],
) {
  const { db } = ctx,
    host = db.stationPlanHost.stationId.find(stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  const rows = new Map(
    [...db.stationHatch.by_station.filter(stationId)].map((row) => [
      row.berthId,
      row,
    ]),
  );
  if (!plan) {
    for (const row of rows.values()) dropHatch(db, row);
    return;
  }
  const dockDeck = stationDockDeck(plan);
  const near = new Map<string, Person[]>();
  for (const visit of visits) {
    if (visit.deck !== dockDeck) continue;
    const body = db.character.id.find(visit.characterId);
    if (body?.shipId !== stationId) continue;
    const person: Person = {
      body,
      visit,
      deck: visit.deck,
      x: body.localX,
      y: body.localY,
    };
    const id = hatchFromInside(plan, person)?.hatch.id;
    if (id) {
      let list = near.get(id);
      if (!list) {
        list = [];
        near.set(id, list);
      }
      list.push(person);
    }
  }
  if (!rows.size && !near.size) return;
  for (const hatch of stationHatches(plan)) {
    const row = rows.get(hatch.id),
      people = near.get(hatch.id) ?? [];
    if (row && row.phase !== "open") stepCycle(ctx, host, plan, hatch, row);
    else if (row || people.length)
      stepInnerDoor(ctx, host, plan, hatch, row, people);
    rows.delete(hatch.id);
  }
  // Hatches that a new plan no longer has.
  for (const row of rows.values()) dropHatch(db, row);
}

/** The inner door opens for people in suits, and lets everybody out of the chamber. */
function stepInnerDoor(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
  row: Row | undefined,
  people: Person[],
) {
  const { stationId } = host,
    claim = claimAt(ctx, stationId, hatch.id),
    placed = people.map((person) => ({
      person,
      place: hatchPlace(plan, hatch, person),
    })),
    inside = placed.filter(({ place }) => place !== "front");
  if (claim?.collarOut && claim.phase === "docked") {
    // The way is the ship's now. Its tube may be to one side of where they stand.
    if (!row) return;
    dropHatch(ctx.db, row);
    for (const { person } of inside)
      placeOnStation(ctx, person.body.id, stationId, person);
    return;
  }
  const free = hatchUse(hatchState(ctx, stationId, hatch.id)) === "free";
  const wanted = placed.some(
    ({ person: { body }, place }) =>
      body.connected &&
      !isDead(ctx, body.id) &&
      (place !== "front" || (free && suitReady(ctx, body.id))),
  );
  if (!row) {
    if (wanted)
      write(ctx, undefined, {
        stationId,
        berthId: hatch.id,
        phase: "open",
        direction: "",
        characterId: "",
      });
    return;
  }
  if (wanted) {
    if (row.clearMicros) saveHatch(ctx.db, { ...row, clearMicros: 0n });
  } else if (!row.clearMicros)
    saveHatch(ctx.db, { ...row, clearMicros: now(ctx) });
  else if (now(ctx) - row.clearMicros >= LOCK.holdMicros) {
    if (inside.length) clearHatch(ctx, host, plan, hatch);
    if (!peopleAt(ctx, host, plan, hatch).doorway.length)
      dropHatch(ctx.db, row);
  }
}

function stepCycle(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
  row: Row,
) {
  const { stationId } = host,
    claim = claimAt(ctx, stationId, hatch.id),
    held = !!claim && berthHoldsShip(claim.phase),
    elapsed = now(ctx) - row.sinceMicros;
  switch (row.phase) {
    case "venting": {
      const { chamber } = peopleAt(ctx, host, plan, hatch),
        out = row.direction === "out";
      if (
        held ||
        (out
          ? !chamber.length || chamber.some((p) => notOutside(ctx, p))
          : chamber.length)
      ) {
        write(ctx, row, { ...row, phase: "filling" });
        return;
      }
      if (elapsed >= LOCK.visorMicros)
        for (const { body } of chamber) closeVisor(ctx, body.id);
      if (!out)
        for (const { body, at } of bodiesNear(ctx, host))
          if (body.characterId === row.characterId && waits(ctx, body))
            drift(ctx, host, body, chamberHold(plan, hatch, at, "outside"));
      if (elapsed < LOCK.airMicros) return;
      write(ctx, row, { ...row, phase: "space" });
      for (const person of chamber) floatOut(ctx, host, plan, hatch, person);
      return;
    }
    case "space": {
      let busy = false;
      for (const { body, at } of bodiesNear(ctx, host)) {
        const guest = row.direction === "in" && row.characterId;
        const v =
          guest === body.characterId
            ? chamberPull(plan, hatch, at)
            : guest
              ? undefined
              : chamberDrift(plan, hatch, at);
        if (v && v !== "there") {
          drift(ctx, host, body, v);
          busy = true;
        } else if (v && waits(ctx, body))
          drift(ctx, host, body, chamberHold(plan, hatch, at, "inside"));
        if (!outerDoorClear(plan, hatch, at)) busy = true;
      }
      if (
        !held &&
        elapsed < LOCK.spaceMaxMicros &&
        (busy || elapsed < LOCK.spaceMinMicros)
      )
        return;
      for (const { body, at } of bodiesNear(ctx, host))
        if (inChamber(plan, hatch, at))
          takeIn(ctx, host, plan, hatch, body, at);
      write(ctx, row, { ...row, phase: "filling" });
      return;
    }
    default:
      if (elapsed >= LOCK.airMicros)
        write(ctx, row, { ...row, phase: "open", characterId: "" });
  }
}

/** Does nothing themselves: whoever uses their jets may leave. */
function waits(ctx: Context, { characterId }: Body) {
  const keys = ctx.db.input.characterId.find(characterId);
  return (
    !!ctx.db.character.id.find(characterId)?.connected &&
    !isDead(ctx, characterId) &&
    !keys?.dx &&
    !keys?.dy
  );
}
function drift(ctx: Context, host: Host, body: Body, v?: StationPoint) {
  if (!v) return;
  const [vx, vy] = rotate(v, host.heading);
  ctx.db.evaBody.characterId.update({
    ...body,
    vx,
    vy,
    revision: body.revision + 1n,
  });
}
/** Bodies outside in this system, in the station's frame. Near a ship they ride in its frame (eva.ts),
 * and the next docked ship is near enough for that. */
function bodiesNear(ctx: Context, host: Host) {
  const found: { body: Body; at: [number, number] }[] = [];
  for (const body of ctx.db.evaBody.iter())
    if (
      body.systemId === host.systemId &&
      ctx.db.character.id.find(body.characterId)
    )
      found.push({ body, at: worldToStation(host, [body.x, body.y]) });
  return found;
}

/** They float where they stood. */
function floatOut(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
  person: Person,
) {
  const { body: actor } = person;
  const at = stationToWorld(host, [actor.localX, actor.localY]),
    [vx, vy] = rotate(
      chamberDrift(plan, hatch, [actor.localX, actor.localY]) ?? [0, 0],
      host.heading,
    ),
    out = rotate(hatchMouth(plan, hatch).out, host.heading);
  stepIntoSpace(ctx, host, person, at, [vx, vy], out);
}

/** The same handover at the end of a hatch cycle and through a force curtain. */
export function stepIntoSpace(
  ctx: Context,
  host: Host,
  person: Pick<Person, "body" | "visit">,
  [x, y]: StationPoint,
  [vx, vy]: StationPoint,
  out: StationPoint,
) {
  const { db } = ctx,
    { body: actor, visit } = person,
    access = homeOf(ctx, person);
  if (!access) return;
  closeVisor(ctx, actor.id);
  onStationLeave(ctx, actor.id, host.stationId);
  db.stationVisit.characterId.delete(actor.id);
  saveCharacter(ctx, {
    ...db.character.id.find(actor.id)!,
    shipId: visit.returnShipId,
    localX: visit.returnX,
    localY: visit.returnY,
    sprinting: false,
  });
  clearControls(ctx, actor.id);
  floatFree(ctx, actor, {
    systemId: host.systemId,
    x,
    y,
    vx,
    vy,
    heading: headingOf(out),
    shipId: visit.returnShipId,
    deckId: access.deck.id,
  });
}
/** They stand where they floated, with the outer door shut behind them. */
function takeIn(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  hatch: StationBerth,
  body: Body,
  at: [number, number],
) {
  leaveSuit(ctx, body.characterId);
  if (
    !placeOnStation(
      ctx,
      body.characterId,
      host.stationId,
      chamberSpot(plan, hatch, at),
    )
  )
    ctx.db.evaBody.insert(body);
}

// -------------------------------------------------------------------- the view

/** Hatches in use at the stations of the viewer's system. */
export function visibleStationHatches(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    admission = actor && ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission) return [];
  return [
    ...ctx.db.stationPlanHost.by_system.filter(admission.systemId),
  ].flatMap((host) =>
    stationKnownTo(ctx.db, host, ctx.sender)
      ? [...ctx.db.stationHatch.by_station.filter(host.stationId)].map(
          ({
            key,
            stationId,
            berthId,
            phase,
            direction,
            sinceMicros,
            revision,
          }) => ({
            key,
            stationId,
            berthId,
            phase,
            direction,
            sinceMicros,
            revision,
          }),
        )
      : [],
  );
}
