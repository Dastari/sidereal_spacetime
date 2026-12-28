import type { Identity } from "spacetimedb";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import {
  isJobQuest,
  type Condition,
  type Quest,
} from "@sidereal/scripting/rules";
import type world from "../index";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { activeCharacterIdFor } from "../active-character";
import { stationKnownTo, type StationPlace } from "../station-near";

type Db = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

/** A passenger can walk out of another pilot's docked ship. As in
 * visibleStations, that host is in plain sight for this visit only.
 * Never grant tester status, access to a home pad or a second destination. */
function knownHost(db: Db["db"], owner: Identity, host: StationPlace) {
  if (stationKnownTo(db, host, owner)) return true;
  if (
    host.stage !== "testers" ||
    host.planId === HOME_PAD_PLAN.id ||
    !db.stationVisit
  )
    return false;
  const id = activeCharacterIdFor(db, owner);
  if (!id) return false;
  const visit = db.stationVisit.characterId.find(id);
  if (visit?.stationId !== host.stationId || !visit.owner.isEqual(owner))
    return false;
  const actor = db.character.id.find(id);
  return (
    !!actor?.connected &&
    actor.shipId === host.stationId &&
    actor.owner.isEqual(owner)
  );
}

/** A shipment and a patrol concern particular hosts, not just a station design. */
export function knowsStation({ db }: Db, owner: Identity, stationId: string) {
  const host = db.stationPlanHost.stationId.find(stationId);
  return !!host && knownHost(db, owner, host);
}

/** Story links refer to plans. Share this lookup only within one player's read. */
export function workVisibility({ db }: Db, owner: Identity) {
  let plans: Set<string> | undefined;
  function known(id: string) {
    if (!plans) {
      plans = new Set<string>();
      for (const host of db.stationPlanHost.iter())
        if (knownHost(db, owner, host)) plans.add(host.planId);
    }
    return plans.has(id.split(".")[0]!);
  }

  // Also check authored prose. A link label is optional, and an author can
  // mention a different station without putting a marker there.
  function text(value: string) {
    const lower = value.toLowerCase();
    if (
      STATION_PLANS.some(
        (p) => lower.includes(p.name.toLowerCase()) && !known(p.id),
      )
    )
      return false;
    for (const match of value.matchAll(/\{(?:place|person|station):([^|}]+)/g))
      if (!known(match[1]!)) return false;
    return true;
  }
  function condition(c?: Condition): boolean {
    if (!c || "not" in c) return true;
    if ("all" in c) return c.all.every(condition);
    if ("any" in c) return c.any.some(condition);
    return !("station" in c) || known(c.station);
  }
  function quest(q: Quest) {
    if (!known(q.giver) || !text(q.name) || !text(q.summary)) return false;
    if (isJobQuest(q)) return true;
    return (
      condition(q.when) &&
      q.steps.every((step) => {
        const target = /^(?:station|place|person|field):(.+)$/.exec(
          step.leads ?? "",
        )?.[1];
        return (
          (!target || known(target)) &&
          (!("place" in step) || !step.place || known(step.place)) &&
          (step.kind !== "talk" || known(step.person)) &&
          (step.kind !== "until" || condition(step.needs)) &&
          condition(step.when) &&
          text(step.text)
        );
      })
    );
  }
  return { quest, text };
}
