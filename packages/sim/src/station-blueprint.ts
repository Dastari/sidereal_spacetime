/**
 * A station plan as it is written down when somebody publishes it in developer mode (#876). The game
 * reads these too, so nothing here needs the tools.
 */
import {
  recordStationBaseRevision,
  type StationPlan,
} from "@sidereal/content/station-plan";

export const DEVELOPER_STATION_WORKSPACE = "developer:station";
export const STATION_BLUEPRINT_SCHEMA = "sidereal.station-plan-blueprint.v1";
/**
 * Revision namespace boundary separating shipped authored station plans
 * (`1 .. 999_999`) from developer-published revisions (`1_000_001+`, still well
 * inside `u32`). This makes a collision impossible when the game later ships a
 * higher authored revision number.
 */
export const DEVELOPER_STATION_REVISION_BASE = 1_000_000;

export const isDeveloperStationRevision = (revision: number): boolean =>
  revision >= DEVELOPER_STATION_REVISION_BASE;

const SAVED_OPENING_FLOOR = "bay";
export const STATION_ID = /^[a-z0-9][a-z0-9._:-]{0,79}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function parseStationPlanJson(json: string): StationPlan {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed) || parsed.schema !== "sidereal.station-plan.v1")
    throw new Error("Expected a sidereal.station-plan.v1 station plan");
  if (typeof parsed.id !== "string" || !STATION_ID.test(parsed.id))
    throw new Error("Station plan id is missing or invalid");
  if (typeof parsed.name !== "string" || !parsed.name.trim())
    throw new Error("Station plan name is missing");
  for (const key of [
    "districts",
    "wings",
    "joints",
    "rooms",
    "doors",
    "links",
    "berths",
    "lanes",
    "routes",
    "fixtures",
  ] as const) {
    if (!Array.isArray(parsed[key]))
      throw new Error(`Station plan is missing ${key}`);
  }
  if (!["undefined", "boolean"].includes(typeof parsed.dockingControl))
    throw new Error("Docking control is on or off");
  return withoutOpeningFloors(parsed as unknown as StationPlan);
}
/** Plans that were saved before 2026-12-26 may have berths whose floor opened round a ship. The game has
 * no such thing any more (owner): the hall stays, shut, and no ship docks in it. */
function withoutOpeningFloors(plan: StationPlan): StationPlan {
  const kept = plan.berths.filter(
    ({ kind }) => (kind as string) !== SAVED_OPENING_FLOOR,
  );
  if (kept.length === plan.berths.length) return plan;
  const gone = plan.berths.filter((berth) => !kept.includes(berth)),
    halls = new Set(gone.map(({ room }) => room)),
    ids = new Set(gone.map(({ id }) => id));
  return {
    ...plan,
    berths: kept,
    rooms: plan.rooms.map((room) =>
      halls.has(room.id) ? { ...room, kind: "room" } : room,
    ),
    ...(plan.outside && {
      outside: plan.outside.map((item) =>
        item.holdFire?.berths
          ? {
              ...item,
              holdFire: {
                ...item.holdFire,
                berths: item.holdFire.berths.filter((id) => !ids.has(id)),
              },
            }
          : item,
      ),
    }),
  };
}

/** Present only on a partial station in the browser. A room is installed once per revision. */
const received = new WeakMap<StationPlan, Set<string>>();
export const visitorRooms = (plan: StationPlan) => received.get(plan);
export const roomAvailable = (plan: StationPlan, id: string) =>
  !received.has(plan) || id.startsWith("joint:") || received.get(plan)!.has(id);
export function parseStationPlanBlueprint(canonical: string): StationPlan {
  const parsed = JSON.parse(canonical) as {
    visitor?: boolean;
    schema?: unknown;
    baseRevision?: unknown;
    plan?: unknown;
  } | null;
  if (!parsed || parsed.schema !== STATION_BLUEPRINT_SCHEMA || !parsed.plan) {
    throw new Error("This published blueprint does not contain a station plan");
  }
  const plan = parseStationPlanJson(JSON.stringify(parsed.plan));
  const rawBase =
    typeof parsed.baseRevision === "number" &&
    Number.isInteger(parsed.baseRevision) &&
    parsed.baseRevision > 0
      ? parsed.baseRevision
      : typeof plan.baseRevision === "number" &&
          Number.isInteger(plan.baseRevision) &&
          plan.baseRevision > 0
        ? plan.baseRevision
        : 1;
  const withBase: StationPlan =
    plan.revision >= DEVELOPER_STATION_REVISION_BASE
      ? { ...plan, baseRevision: rawBase }
      : plan;
  if (withBase.baseRevision !== undefined) {
    recordStationBaseRevision(
      withBase.id,
      withBase.revision,
      withBase.baseRevision,
    );
  }
  if (parsed.visitor) received.set(withBase, new Set());
  return withBase;
}
