/**
 * A station with people on it for world unit tests: Keystone, its patrol and its cameras, on tables
 * in memory. Test support only; the test file sets its own mocks.
 */
import { Identity } from "spacetimedb";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { DEVELOPER_WORKSPACE } from "@sidereal/sim/developer-rights";
import { stationStructure } from "@sidereal/sim/station-structure";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import { beforeStationWalk } from "./station-hooks";

/** Of the index of a real table: a `Range` with its two ends. */
const inRange = ({ from, to }: any, value: any) =>
  (from.tag === "unbounded" ||
    value > from.value ||
    (from.tag === "included" && value === from.value)) &&
  (to.tag === "unbounded" ||
    value < to.value ||
    (to.tag === "included" && value === to.value));
export function table(
  primary: string,
  indexes: Record<string, string | readonly string[]> = {},
) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    writes: 0,
    iter: () => [...rows.values()],
    count: () => BigInt(rows.size),
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], r);
      return r;
    },
    [primary]: {
      find: (id: string) => rows.get(id),
      update: (r: any) => {
        if (!rows.has(r[primary])) throw Error("missing");
        t.writes++;
        rows.set(r[primary], r);
      },
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          typeof column !== "string"
            ? column.every((key, i) => r[key] === v[i])
            : typeof v === "object" && v?.isEqual
              ? v.isEqual(r[column])
              : typeof v === "object" && v?.from
                ? inRange(v, r[column])
                : r[column] === v,
        ),
    };
  return t;
}
export const STATION = "keystone-test";
export const HALL: [number, number] = [134, 114];
export const MEDICAL: [number, number] = [94, 52];
/** What characters know and read (#1783), and the bases that some of it is about. */
export const knowledgeTables = () => ({
  lastingSecretRow: table("id"),
  characterFact: table("id", { by_character: "characterId" }),
  characterLead: table("id", { by_character: "characterId" }),
  activeReading: table("characterId", { by_station: "stationId" }),
  activeHearing: table("characterId", { by_station: "stationId" }),
  pirateBase: table("id"),
  pirateShip: table("id"),
});
/** This account may look at the world as a developer. */
export function developerIn(db: any, owner: Identity) {
  db.constructionGrant ??= table("id", { by_principal: "principal" });
  db.constructionGrant.insert({
    ...{ id: "grant-1", principal: owner, workspaceId: DEVELOPER_WORKSPACE },
    ...{ capability: "developer.inspect", revoked: false },
    expiresMicros: 1n << 62n,
  });
}
/** The base in the ice sends ships now. */
export function piratesIn(db: any, on = true) {
  db.stationPatrol ??= table("stationId");
  if (!db.stationPatrol.stationId.find("keystone")) {
    db.stationPatrol.insert({ stationId: "keystone", on: true });
    db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: "keystone", planRevision: 3 },
      ...{ stage: "public", systemId: HOME_SYSTEM, x: 0, y: 0 },
    });
  }
  if (db.pirateBase.id.find("keystone-ice"))
    db.pirateBase.id.delete("keystone-ice");
  db.pirateBase.insert({ id: "keystone-ice", on, ships: 3, restMicros: 0n });
}
export function stationWorld() {
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    characterVitals: table("characterId"),
    characterProgress: table("characterId"),
    stationPlanHost: table("stationId"),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationShopStock: table("id", { by_station: "stationId" }),
    stationDelivery: table("id", { by_station: "stationId" }),
    droneArena: table("arenaId"),
    droneGroup: table("id", { by_arena: "arenaId" }),
    stationDrone: table("id", {
      ...{ by_arena: "arenaId", by_group: "groupId" },
      by_room: ["arenaId", "room"],
    }),
    droneScore: table("id", { by_arena: "arenaId" }),
    droneBoard: table("arenaId"),
    arenaFighter: table("characterId", { by_owner: "owner" }),
    witnessReport: table("id", {
      by_station: "stationId",
      by_character: "characterId",
    }),
    stationNotice: table("id", { by_group: "groupId", by_owner: "owner" }),
    stationAlarm: table("stationId"),
    characterStationMap: table("key", { by_character: "characterId" }),
    stationState: table("stationId"),
    stationCameraFault: table("id", { by_station: "stationId" }),
    stationCameraWatch: table("id", { by_station: "stationId" }),
    stationScreenPick: table("id", { by_station: "stationId" }),
    stationScreenWatch: table("characterId"),
    stationScreenRoom: table("id", { by_station: "stationId" }),
    factoryLine: table("id", { by_instance: "instanceId" }),
    watchPerson: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    inventoryItem: table("id", { by_character: "characterId" }),
    evaBody: table("characterId"),
    evaAirlockCycle: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    combatImpact: table("characterId"),
    characterAppearance: table("characterId"),
    couchSeat: table("characterId"),
    crewStance: table("characterId", { by_ship: "shipId" }),
    crewWork: table("characterId", { by_ship: "shipId" }),
    crewCarry: table("characterId", { by_ship: "shipId" }),
    station: table("shipId"),
    constructionPilotSeat: table("characterId"),
    constructionInstance: table("id"),
    tractorBeam: table("characterId"),
    activeCharacterSession: table("owner"),
  };
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: "keystone",
    planRevision: 3,
    stage: "testers",
  });
  let uuid = 0;
  const ctx: any = {
    db,
    databaseIdentity: Identity.fromString("d".repeat(64)),
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
    newUuidV4: () => ({
      toString: () =>
        (Math.imul(++uuid, 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") +
        "-0000-4000-8000-000000000000",
    }),
  };
  return {
    db,
    ctx,
    structure: () => stationStructure("keystone", 3)!,
    add(n: number, [x, y]: [number, number]) {
      const id = `c${n}`,
        owner = Identity.fromString(String(n).repeat(64));
      db.character.insert({
        id,
        name: `Tester ${n}`,
        owner,
        connected: true,
        shipId: STATION,
        localX: x,
        localY: y,
      });
      db.stationVisit.insert({
        characterId: id,
        owner,
        stationId: STATION,
        deck: 2,
        z: 0,
      });
    },
    as(n: number) {
      ctx.sender = Identity.fromString(String(n).repeat(64));
      return ctx;
    },
    run(ms: number, each?: () => void) {
      for (let t = 0; t < ms; t += 50) {
        ctx.timestamp = {
          microsSinceUnixEpoch: ctx.timestamp.microsSinceUnixEpoch + 50_000n,
        };
        beforeStationWalk(ctx, STATION);
        each?.();
      }
    },
  };
}
