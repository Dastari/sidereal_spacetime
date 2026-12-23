import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./auth", () => ({ requireGame: () => {}, canConsume: () => true }));
vi.mock("./input-control", () => ({ consumeInputControl: () => true }));
vi.mock("./interactions", () => ({ leaveCouch: () => {} }));
vi.mock("./construction-pilot-authority", () => ({
  recoverConstructionPilotAuthority: () => {},
  constructionPilotRepository: (ctx: any) => ctx.db.constructionPilotSeat,
}));
vi.mock("./construction-pilot", () => ({
  constructionPilotCanControl: (seats: any, id: string) =>
    !!seats.characterId.find(id),
}));
vi.mock("./ship-operator", () => ({
  archiveJson: (value: unknown) => JSON.stringify(value),
  priorOperation: () => undefined,
  requireShipOperator: (ctx: any) => {
    if (!ctx.operator) throw Error("Ship operator required");
  },
}));
// The ship's own floor is not what is tested here: every point of it is free.
vi.mock("./character-death", () => ({
  freeDeckSpot: (_c: any, _a: any, _i: any, _d: any, _l: any, p: number[]) => ({
    x: p[0],
    y: p[1],
  }),
}));

import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  STATION_DOCKING,
  berthFrame,
  fitBerth,
  shipBerths,
} from "@sidereal/sim/station-docking";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { FEDERATION_FLEET_PINS } from "./faction-fleet-pins";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  logicDoorOpen,
  shipPrefabBinding,
  signalShipLogic,
  stepShipLogic,
} from "./ship-logic";
import { CREW_WARDROBE, EVA_SUIT_SET } from "@sidereal/content/crew-wardrobe";
import { isShipClamped, shipDockingProfile } from "./station-berths";
import {
  cancelStationBerth,
  leaveStationBerth,
  ownStationBerths,
  requestStationBerth,
  setStationBerthClosed,
  stepStationBerths,
  tryBoardFromStation,
  visibleStationBerths,
} from "./station-docking";
import { turnWalk } from "./walk-floor";
import { stepEva, tryStepOut } from "./eva";
import { useStationAirlock } from "./station-airlock";
import { placeCharacter, stepStationActor } from "./station-plan-host";
import { stationPassages } from "./station-passages";
import { isCompartmentSealed } from "./compartment-pressure";
import { mockTable } from "./station-test-tables";

const STATION = "keystone";
/** The station stands turned and away from the origin, so that a mixed-up frame shows. */
const HOST = { x: 5000, y: -3000, heading: 0.7 };
const wren = PREFAB_SHIPS.find((ship) => ship.id === "fed.s.wren")!;
// The server keeps parsed ships by id and revision, so the two kinds differ in it.
const SMALL = {
  revision: 1n,
  pin: FED_WREN_PIN,
  documentJson: JSON.stringify(
    prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
  ),
};
const kestrel = FEDERATION_FLEET_PINS.find(
  ({ prefabId }) => prefabId === "fed.l.kestrel-fleet",
)!;
const LARGE = {
  revision: 2n,
  pin: kestrel,
  documentJson: JSON.stringify(
    prefabConstructionDocument(
      PREFAB_SHIPS.find((ship) => ship.id === kestrel.prefabId)!,
      prefabComponentCatalogFor(kestrel.catalogRevision),
    ),
  ),
};

function fixture() {
  const tables: Record<string, [string, Record<string, string>?]> = {
    character: ["id", { by_owner: "owner" }],
    characterVitals: ["characterId"],
    lifecycleOutbox: ["id"],
    objectLifecycle: ["id"],
    lifecycleEvent: ["id"],
    lifecycleCursor: ["id"],
    ship: ["id", { by_owner: "owner" }],
    input: ["characterId"],
    constructionInstance: ["id", { by_owner: "owner" }],
    constructionDeck: ["id", { by_instance: "instanceId" }],
    constructionFlightBinding: ["shipId"],
    constructionFlightDirty: ["shipId"],
    constructionLocation: ["characterId", { by_instance: "instanceId" }],
    constructionPassengerVisit: ["characterId"],
    constructionPilotSeat: ["characterId"],
    couchSeat: ["characterId"],
    constructionTraversal: ["characterId"],
    constructionStairWalk: ["characterId"],
    constructionFlightReview: ["characterId"],
    station: ["shipId"],
    gameShipAccess: ["shipId"],
    worldAdmission: ["characterId", { by_owner: "owner" }],
    shipWorldMotion: ["shipId", { by_system: "systemId", by_cell: "systemId" }],
    shipLogicState: ["key", { by_ship: "shipId" }],
    shipLogicTimer: ["key", { by_ship: "shipId" }],
    shipDockingLink: ["id", { by_ship_a: "shipAId", by_ship_b: "shipBId" }],
    shipDockingReceipt: ["key", { by_actor: "actorId" }],
    shipOperatorOperation: ["operationId"],
    combatAim: ["characterId"],
    evaBody: ["characterId", { by_anchor: "anchorId" }],
    evaSuit: ["characterId"],
    evaAirlockCycle: ["characterId"],
    inventoryItem: ["id", { by_character: "characterId" }],
    evaTetherLink: [
      "id",
      {
        by_owner: "sourceOwner",
        by_target: "targetId",
        by_system: "systemId",
      },
    ],
    retiredIdentity: ["source"],
    stationPlanHost: ["stationId", { by_system: "systemId" }],
    stationTester: ["owner"],
    stationVisit: ["characterId", { by_station: "stationId" }],
    stationBerthClaim: ["shipId", { by_station: "stationId" }],
    stationBerthState: ["key", { by_station: "stationId" }],
    stationBeamJob: ["containerId", { by_ship: "shipId" }],
  };
  const db: any = {};
  for (const [name, [key, indexes]] of Object.entries(tables))
    db[name] = mockTable(key, indexes);
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: plan.id,
    planRevision: plan.revision,
    systemId: "sol",
    name: "Keystone",
    factionId: "",
    stage: "public",
    revision: 1n,
    updatedMicros: 0n,
    ...HOST,
  });
  let now = 100_000_000n,
    serial = 0;
  const context = (sender: Identity, operator = false): any => ({
    db,
    sender,
    operator,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({ toString: () => `uuid-${++serial}` }),
  });
  const world = (at: readonly [number, number]) => {
    const c = Math.cos(HOST.heading),
      s = Math.sin(HOST.heading);
    return {
      x: HOST.x + at[0] * c - at[1] * s,
      y: HOST.y + at[0] * s + at[1] * c,
    };
  };
  /** A pilot in the seat of their own Wren, at a pose in the station frame. */
  const install = (
    n: number,
    at: { x: number; y: number; heading: number },
    { pin, documentJson, revision } = SMALL,
  ) => {
    const owner = Identity.fromString(String(n).repeat(64)),
      id = `char-${n}`,
      shipId = `ship-${n}`,
      deckId = `${shipId}:deck`;
    db.ship.insert({ id: shipId, owner, name: shipId, revision: 1n });
    db.character.insert({
      id,
      owner,
      name: id,
      shipId,
      localX: 0,
      localY: 0,
      connected: true,
      sprinting: false,
    });
    db.constructionInstance.insert({
      id: shipId,
      owner,
      workspaceId: "trusted-starter-templates",
      blueprintId: `trusted-prefab:${pin.prefabId}@${pin.catalogRevision}`,
      blueprintSha256: pin.blueprintSha256,
      documentJson,
      spawnX: 0,
      spawnY: 0,
      revision,
    });
    db.constructionDeck.insert({
      id: deckId,
      instanceId: shipId,
      sourceDeckId: "deck-0",
      elevation: 0,
    });
    db.constructionFlightBinding.insert({ shipId, lifecycle: "active" });
    db.constructionLocation.insert({
      characterId: id,
      visitId: `visit-${n}`,
      instanceId: shipId,
      deckId,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      revision: 1n,
    });
    db.gameShipAccess.insert({
      id: `access-${n}`,
      shipId,
      instanceId: shipId,
      deckId,
      characterId: id,
      owner,
      templateSha256: pin.blueprintSha256,
      instanceRevision: revision,
      lifecycle: "active",
      revoked: false,
    });
    db.worldAdmission.insert({
      characterId: id,
      owner,
      systemId: "sol",
      shipId,
      revision: 1n,
    });
    db.constructionPilotSeat.insert({ characterId: id, shipId });
    db.shipWorldMotion.insert({
      shipId,
      systemId: "sol",
      cellX: 0n,
      cellY: 0n,
      ...world([at.x, at.y]),
      vx: 0,
      vy: 0,
      heading: at.heading + HOST.heading,
      omega: 0,
      serverTick: 1n,
    });
    db.input.insert({
      characterId: id,
      throttle: 1,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      updatedMicros: 0n,
      walkOwedMicros: 0n,
    });
    return { owner, id, shipId };
  };
  const operation = () => `op-${++serial}`;
  return {
    db,
    context,
    install,
    ask: (who: { owner: Identity }, berthId = "") =>
      requestStationBerth(context(who.owner), {
        stationId: STATION,
        berthId,
        operationId: operation(),
      }),
    leave: (who: { owner: Identity }) =>
      leaveStationBerth(context(who.owner), { operationId: operation() }),
    cancel: (who: { owner: Identity }) =>
      cancelStationBerth(context(who.owner), { operationId: operation() }),
    close: (berthId: string, closed = true) =>
      setStationBerthClosed(
        context(Identity.fromString("9".repeat(64)), true),
        {
          operationId: operation(),
          stationId: STATION,
          berthId,
          closed,
        },
      ),
    claim: (who: { shipId: string }) =>
      db.stationBerthClaim.shipId.find(who.shipId),
    /** Time passes with one step at its end. */
    skip(seconds: number) {
      now += BigInt(seconds) * 1_000_000n;
      stepStationBerths(context(Identity.fromString("9".repeat(64))));
    },
    /** World steps of 50 ms; the physics does nothing here. */
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 20); i++) {
        now += 50_000n;
        const ctx = context(Identity.fromString("9".repeat(64)));
        stepStationBerths(ctx);
        stepShipLogic(ctx);
      }
    },
    at: (who: { shipId: string }) => {
      const { x, y, heading } = db.shipWorldMotion.shipId.find(who.shipId),
        dx = x - HOST.x,
        dy = y - HOST.y,
        c = Math.cos(HOST.heading),
        s = Math.sin(HOST.heading);
      return {
        x: dx * c + dy * s,
        y: dy * c - dx * s,
        heading: heading - HOST.heading,
      };
    },
    /** `floorId`: the floor on which the command was made, as a client of today says it. */
    walk(who: { id: string }, dx: number, dy: number, steps = 1, floorId = "") {
      for (let i = 0; i < steps; i++) {
        const ctx = context(Identity.fromString("9".repeat(64))),
          actor = db.character.id.find(who.id),
          command = turnWalk(db, actor.shipId, {
            dx,
            dy,
            sprint: false,
            walkFloorId: floorId,
          });
        if (tryStepOut(ctx, actor, command)) continue;
        if (tryBoardFromStation(ctx, actor, command)) continue;
        if (stepStationActor(ctx, actor, command, 0.05)) continue;
        actor.localX += command.dx * 0.12;
        actor.localY += command.dy * 0.12;
      }
      return db.character.id.find(who.id);
    },
  };
}
type Fixture = ReturnType<typeof fixture>;

/** The rest pose of a Wren at a berth, moved out by some metres. */
const poseAt = (berthId: string, out: number, kind = SMALL) => {
  const probe = fixture();
  probe.install(1, { x: 0, y: 0, heading: 0 }, kind);
  const ship = shipDockingProfile(shipPrefabBinding(probe.db, "ship-1")!);
  const result = fitBerth(plan, berthId, ship);
  if (!result.ok)
    throw Error(`${berthId}: ${result.code} ${JSON.stringify(ship.airlocks)}`);
  const f = berthFrame(
    plan,
    shipBerths(plan).find(({ id }) => id === berthId)!,
  );
  const { pose } = result.fit;
  return {
    x: pose.x + f.out[0] * out,
    y: pose.y + f.out[1] * out,
    heading: pose.heading,
  };
};
const dock = (f: Fixture, n: number, berthId: string, kind = SMALL) => {
  const who = f.install(n, poseAt(berthId, 5, kind), kind);
  f.ask(who, berthId);
  f.run(20);
  return who;
};

describe("station berths", () => {
  let f: Fixture;
  beforeEach(() => {
    f = fixture();
  });

  it("reserves, takes over gently, holds, and opens both doors", () => {
    const start = poseAt("N2", 6),
      rest = poseAt("N2", 0),
      who = f.install(1, start);
    f.ask(who, "N2");
    expect(f.claim(who)).toMatchObject({ phase: "assigned", berthId: "N2" });
    f.run(0.05);
    expect(f.claim(who).phase).toBe("clamping");
    expect(f.db.input.characterId.find(who.id).throttle).toBe(0);
    let last = f.at(who);
    for (let i = 0; i < 400 && f.claim(who).phase === "clamping"; i++) {
      f.run(0.05);
      const next = f.at(who);
      expect(Math.hypot(next.x - last.x, next.y - last.y)).toBeLessThan(0.2);
      last = next;
    }
    expect(f.claim(who).phase).toBe("docked");
    f.run(STATION_DOCKING.collarSeconds + 1);
    expect(f.claim(who)).toMatchObject({ collarOut: true, doorOpened: true });
    expect(f.at(who).x).toBeCloseTo(rest.x, 6);
    expect(f.at(who).y).toBeCloseTo(rest.y, 6);
    expect(isShipClamped(f.db, who.shipId)).toBe(true);
    const ctx = f.context(who.owner),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      { entryId } = f.claim(who),
      room = binding.eva.entries.find(({ id }) => id === entryId)!.room!;
    expect(logicDoorOpen(f.db, binding, entryId)).toBe(true);
    expect(stationPassages(ctx, STATION).doors.has("N2")).toBe(true);
    // The open door does not let the ship's air out.
    expect(isCompartmentSealed(ctx, who.shipId, room)).toBe(true);
  });

  it("lets the pilot walk onto the Wharf and back at one point of the world", () => {
    const who = dock(f, 1, "N2");
    const claim = f.claim(who),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      entry = binding.eva.entries.find(({ id }) => id === claim.entryId)!,
      actor = f.db.character.id.find(who.id);
    f.db.constructionPilotSeat.characterId.delete(who.id);
    Object.assign(actor, { localX: entry.inside[0], localY: entry.inside[1] });
    const c = Math.cos(claim.toHeading),
      s = Math.sin(claim.toHeading);
    const point = (body: any) =>
      body.shipId === STATION
        ? [body.localX, body.localY]
        : [
            claim.toX + body.localX * c - body.localY * s,
            claim.toY + body.localX * s + body.localY * c,
          ];
    let last = point(actor);
    const follow = (dx: number, dy: number, until: string) => {
      for (let i = 0; i < 80; i++) {
        const body = f.walk(who, dx, dy),
          next = point(body);
        expect(
          Math.hypot(next[0]! - last[0]!, next[1]! - last[1]!),
        ).toBeLessThan(0.3);
        last = next;
        if (body.shipId === until) return true;
      }
      return false;
    };
    const [nx, ny] = entry.normal;
    expect(follow(nx, ny, STATION)).toBe(true);
    expect(f.db.stationVisit.characterId.find(who.id)).toMatchObject({
      stationId: STATION,
      returnShipId: who.shipId,
    });
    // On through the tube and the hatch into the Wharf.
    const berth = berthFrame(
      plan,
      shipBerths(plan).find(({ id }) => id === "N2")!,
    );
    const inward = [-berth.out[0], -berth.out[1]] as const;
    f.walk(who, inward[0], inward[1], 60);
    const inside = f.db.character.id.find(who.id);
    expect(
      (inside.localX - berth.at[0]) * inward[0] +
        (inside.localY - berth.at[1]) * inward[1],
    ).toBeGreaterThan(1);
    last = point(inside);
    expect(follow(berth.out[0], berth.out[1], who.shipId)).toBe(true);
    expect(f.db.stationVisit.characterId.find(who.id)).toBeUndefined();
  });

  // #745: the hatch of a ship that stands in the hangar at every quarter turn, at a slant.
  describe.each([0, 90, 180, 270])("a ship turned by %i degrees", (degrees) => {
    const heading = (degrees * Math.PI) / 180;
    /** In and out again with every command 200 ms late. Returns how often the floor changed each way. */
    const visit = (slant: number, across: number, tells: boolean) => {
      const f = fixture(),
        who = dock(f, 1, "H2"),
        claim = f.claim(who);
      f.db.constructionPilotSeat.characterId.delete(who.id);
      f.db.stationBerthClaim.shipId.update({ ...claim, toHeading: heading });
      f.run(1);
      const entry = shipPrefabBinding(f.db, who.shipId)!.eva.entries.find(
          ({ id }) => id === claim.entryId,
        )!,
        actor = () => f.db.character.id.find(who.id);
      const turned = ([x, y]: readonly number[], by: number) => [
        x! * Math.cos(by) - y! * Math.sin(by),
        x! * Math.sin(by) + y! * Math.cos(by),
      ];
      // `way` is in the directions of the station, whatever floor the walker is on.
      const go = (way: readonly number[], until: string) => {
        const sent: { d: readonly number[]; floorId: string }[] = [];
        let changes = 0,
          there = 0;
        // The key is held a little longer than the walker needs.
        for (let i = 0; i < 50 && there < 8; i++) {
          const { shipId } = actor(),
            aboard = shipId === who.shipId;
          sent.push({
            d: aboard ? turned(way, -heading) : way,
            floorId: shipId,
          });
          const late = sent[i - 4];
          if (late)
            f.walk(who, late.d[0]!, late.d[1]!, 1, tells ? late.floorId : "");
          if (actor().shipId !== shipId) changes++;
          if (actor().shipId === until) there++;
          // The deck of this fixture has no walls. These are the sides of the hatch and the hull.
          const at = actor();
          if (at.shipId === who.shipId) {
            const d = [at.localX - entry.hatch[0], at.localY - entry.hatch[1]],
              dot = (v: readonly number[]) => d[0]! * v[0]! + d[1]! * v[1]!,
              along = Math.max(-0.35, Math.min(0.35, dot(entry.along))),
              out = Math.min(-0.3, dot(entry.normal));
            Object.assign(at, {
              localX:
                entry.hatch[0] + entry.along[0] * along + entry.normal[0] * out,
              localY:
                entry.hatch[1] + entry.along[1] * along + entry.normal[1] * out,
            });
          }
        }
        expect(actor().shipId).toBe(until);
        return changes;
      };
      const out = turned(entry.normal, heading);
      Object.assign(actor(), {
        localX: entry.inside[0] - entry.along[0] * across,
        localY: entry.inside[1] - entry.along[1] * across,
      });
      const ashore = go(turned(out, slant), STATION);
      return [ashore, go(turned(out, Math.PI + slant), who.shipId)];
    };
    const cases = [-60, -45, -20, 0, 20, 45, 60].flatMap((slant) =>
      [-0.3, 0, 0.3].map((across) => [(slant * Math.PI) / 180, across]),
    );

    it("takes nobody back who goes through the hatch", () => {
      for (const [slant, across] of cases)
        expect(visit(slant!, across!, true), `${slant} ${across}`).toEqual([
          1, 1,
        ]);
    });
    if (degrees)
      it("needs to know the floor for that", () => {
        const moves = cases.map(([slant, across]) => {
          try {
            return Math.max(...visit(slant!, across!, false));
          } catch {
            return 9;
          }
        });
        expect(Math.max(...moves)).toBeGreaterThan(1);
      });
  });

  it.each([
    ["L1", LARGE],
    ["H1", LARGE],
    ["H2", SMALL],
    ["REFIT", SMALL],
  ])("lets people out at %s, and the ship away again", (berthId, kind) => {
    const who = dock(f, 1, berthId, kind);
    const claim = f.claim(who);
    expect(claim).toMatchObject({ phase: "docked", doorOpened: true });
    const entry = shipPrefabBinding(f.db, who.shipId)!.eva.entries.find(
      ({ id }) => id === claim.entryId,
    )!;
    const actor = f.db.character.id.find(who.id);
    f.db.constructionPilotSeat.characterId.delete(who.id);
    Object.assign(actor, { localX: entry.inside[0], localY: entry.inside[1] });
    for (let i = 0; i < 60 && actor.shipId !== STATION; i++)
      Object.assign(actor, f.walk(who, entry.normal[0], entry.normal[1]));
    expect(actor.shipId).toBe(STATION);
    // A few steps on from the ship's door, still on a floor of the station.
    const c = Math.cos(claim.toHeading),
      s = Math.sin(claim.toHeading),
      out = [
        entry.normal[0] * c - entry.normal[1] * s,
        entry.normal[0] * s + entry.normal[1] * c,
      ] as const;
    const from = [actor.localX, actor.localY];
    const later = f.walk(who, out[0], out[1], 20);
    expect(
      Math.hypot(later.localX - from[0]!, later.localY - from[1]!),
    ).toBeGreaterThan(1.5);
    // Back aboard, and the ship may go.
    for (let i = 0; i < 80 && later.shipId === STATION; i++)
      Object.assign(later, f.walk(who, -out[0], -out[1]));
    expect(later.shipId).toBe(who.shipId);
    f.db.constructionPilotSeat.insert({
      characterId: who.id,
      shipId: who.shipId,
    });
    Object.assign(f.db.character.id.find(who.id), { localX: 0, localY: 0 });
    f.leave(who);
    f.run(14);
    expect(f.claim(who).phase).toBe("departing");
  });

  it("refuses to undock with somebody in the collar, then shuts, retracts and pushes off", () => {
    const who = dock(f, 1, "N2"),
      claim = f.claim(who),
      berth = berthFrame(
        plan,
        shipBerths(plan).find(({ id }) => id === "N2")!,
      );
    const other = f.install(2, { x: 900, y: 900, heading: 0 });
    f.db.stationVisit.insert({
      characterId: other.id,
      owner: other.owner,
      stationId: STATION,
      visitId: "v",
      deck: plan.rooms.find(
        ({ id }) => id === plan.berths.find((b) => b.id === "N2")!.room,
      )!.deck,
    });
    const at = (out: number) => ({
      shipId: STATION,
      localX: berth.at[0] + berth.out[0] * out + berth.along[0] * claim.shiftM,
      localY: berth.at[1] + berth.out[1] * out + berth.along[1] * claim.shiftM,
    });
    const body = f.db.character.id.find(other.id);
    Object.assign(body, at(claim.collarM - 1));
    expect(() => f.leave(who)).toThrow("Someone is in the collar");
    Object.assign(body, at(-6));
    f.leave(who);
    expect(stationPassages(f.context(who.owner), STATION).doors.has("N2")).toBe(
      false,
    );
    f.run(0.5);
    expect(
      logicDoorOpen(f.db, shipPrefabBinding(f.db, who.shipId)!, claim.entryId),
    ).toBe(false);
    f.run(12);
    expect(f.claim(who).phase).toBe("departing");
    expect(isShipClamped(f.db, who.shipId)).toBe(false);
    const rest = poseAt("N2", 0),
      pose = f.at(who);
    expect(Math.hypot(pose.x - rest.x, pose.y - rest.y)).toBeGreaterThan(12);
    // The berth is free for the next ship once this one is clear.
    const motion = f.db.shipWorldMotion.shipId.find(who.shipId);
    f.db.shipWorldMotion.shipId.update({ ...motion, x: motion.x + 500 });
    f.run(0.05);
    expect(f.claim(who)).toBeUndefined();
  });

  it("gives every ship its own berth, and one small ship never blocks another berth", () => {
    const ids = [];
    for (let n = 1; n <= 5; n++) {
      const who = f.install(n, { x: 700 + 60 * n, y: 700, heading: 0 });
      f.ask(who);
      ids.push(f.claim(who).berthId);
    }
    expect(new Set(ids).size).toBe(5);
    const late = f.install(6, { x: 700, y: 640, heading: 0 });
    f.ask(late, ids[0]);
    expect(f.claim(late)).toMatchObject({ phase: "hold", berthId: "" });
    f.cancel({ owner: f.db.ship.id.find("ship-1").owner });
    f.run(1);
    expect(f.claim(late)).toMatchObject({ phase: "assigned", berthId: ids[0] });
  });

  it("puts a ship back on hold when traffic control closes its berth", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.close("N2");
    f.run(1);
    const next = f.claim(who);
    expect(next.phase).toBe("assigned");
    expect(next.berthId).not.toBe("N2");
    expect(visibleStationBerths(f.context(who.owner))).toContainEqual(
      expect.objectContaining({ berthId: "N2", state: "closed" }),
    );
  });

  it("drops a reservation nobody used", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.skip(299);
    expect(f.claim(who)).toBeDefined();
    f.skip(2);
    expect(f.claim(who)).toBeUndefined();
    // Close by it stays longer, but not for ever.
    const idle = f.install(2, poseAt("N3", 60));
    f.ask(idle, "N3");
    f.skip(500);
    expect(f.claim(idle)).toBeDefined();
    f.skip(110);
    expect(f.claim(idle)).toBeUndefined();
  });

  it("does not keep a berth or a place in the queue for a pilot who is gone", () => {
    const who = f.install(1, poseAt("N2", 60)),
      waiting = f.install(2, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.ask(waiting, "N2");
    expect(f.claim(waiting).phase).toBe("hold");
    const online = (p: { id: string }, connected: boolean) =>
      Object.assign(f.db.character.id.find(p.id), { connected });
    online(who, false);
    f.skip(20);
    // Back in time: the full reservation runs again.
    online(who, true);
    f.skip(40);
    expect(f.claim(who)).toMatchObject({ phase: "assigned", berthId: "N2" });
    online(who, false);
    f.skip(1);
    f.skip(31);
    expect(f.claim(who)).toBeUndefined();
    f.run(1);
    expect(f.claim(waiting)).toMatchObject({
      phase: "assigned",
      berthId: "N2",
    });
  });

  it("asks only the pilot, near a station they may know of", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.db.stationPlanHost.rows[0].stage = "testers";
    expect(() => f.ask(who)).toThrow("No such station");
    f.db.stationTester.insert({ owner: who.owner });
    expect(() => f.ask(who, "nope")).toThrow("That berth does not fit");
    const far = f.install(2, { x: 9000, y: 0, heading: 0 });
    f.db.stationTester.insert({ owner: far.owner });
    expect(() => f.ask(far)).toThrow("Fly closer");
    f.db.constructionPilotSeat.characterId.delete(who.id);
    expect(() => f.ask(who)).toThrow("Take the pilot seat first");
  });

  it("names a ship to others only once it is at the berth", () => {
    const who = f.install(1, poseAt("N2", 40)),
      other = f.install(2, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    const [seen] = visibleStationBerths(f.context(other.owner));
    expect(seen).toMatchObject({
      berthId: "N2",
      state: "assigned",
      shipId: "",
    });
    expect(ownStationBerths(f.context(other.owner))).toEqual([]);
    expect(ownStationBerths(f.context(who.owner))[0]).toMatchObject({
      shipId: who.shipId,
      phase: "assigned",
    });
    dock(f, 3, "N3");
    expect(visibleStationBerths(f.context(other.owner))).toContainEqual(
      expect.objectContaining({ berthId: "N3", shipId: "ship-3" }),
    );
  });

  it("fills an airlock that is out of air before the door opens", () => {
    const who = f.install(1, poseAt("N2", 6)),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      ctx = f.context(who.owner),
      [chamber] = binding.logic!.chambers;
    signalShipLogic(ctx, who.shipId, chamber!.controllerId, "open_outer");
    f.run(10);
    f.ask(who, "N2");
    f.run(40);
    const claim = f.claim(who);
    expect(claim).toMatchObject({ phase: "docked", doorOpened: true });
    expect(logicDoorOpen(f.db, binding, claim.entryId)).toBe(true);
  });
});

describe("the operator puts somebody in a room", () => {
  const operator = Identity.fromString("9".repeat(64));
  let serial = 0;
  const place = (f: Fixture, id: string, roomId = "wharf", allowed = true) =>
    placeCharacter(f.context(operator, allowed), {
      operationId: `op-place-${++serial}`,
      characterId: id,
      stationId: STATION,
      roomId,
    });

  it("brings them there, offline too, and keeps their ship as the way back", () => {
    const f = fixture(),
      who = f.install(1, { x: 95, y: -70, heading: 2.25 });
    expect(() => place(f, who.id)).toThrow("Stand up first");
    f.db.constructionPilotSeat.characterId.delete(who.id);
    f.db.character.id.find(who.id).connected = false;
    expect(() => place(f, who.id, "wharf", false)).toThrow("operator");
    expect(() => place(f, who.id, "nowhere")).toThrow("Unknown room");
    place(f, who.id, "eva");
    expect(f.db.character.id.find(who.id).shipId).toBe(STATION);
    expect(f.db.stationVisit.characterId.find(who.id)).toMatchObject({
      deck: 2,
      returnShipId: who.shipId,
    });
    const [audit] = [...f.db.shipOperatorOperation.iter()];
    expect(audit).toMatchObject({
      kind: "place-character",
    });
    expect(JSON.parse(audit.summaryJson).after.returnShipId).toBe(who.shipId);
    // To another room of the same station, with the same way back.
    place(f, who.id, "guns");
    expect(f.db.stationVisit.characterId.find(who.id).returnShipId).toBe(
      who.shipId,
    );
  });

  it("refuses who is outside, away, or may not see the station", () => {
    const f = fixture(),
      who = f.install(1, { x: 95, y: -70, heading: 0 });
    f.db.constructionPilotSeat.characterId.delete(who.id);
    const host = f.db.stationPlanHost.stationId.find(STATION);
    host.stage = "testers";
    expect(() => place(f, who.id)).toThrow("may not see");
    host.stage = "public";
    f.db.evaBody.insert({ characterId: who.id });
    expect(() => place(f, who.id)).toThrow("Come back inside first");
    f.db.evaBody.characterId.delete(who.id);
    f.db.shipWorldMotion.shipId.find(who.shipId).systemId = "elsewhere";
    f.db.worldAdmission.characterId.find(who.id).systemId = "elsewhere";
    expect(() => place(f, who.id)).toThrow("another system");
    expect([...f.db.stationVisit.iter()]).toEqual([]);
  });
});

describe("an airlock of the station for people in suits", () => {
  const south = plan.berths.find(({ id }) => id === "EVA-S")!;
  /** Their ship is parked south of the hull; they stand in Freight Street. */
  function visitor() {
    const f = fixture(),
      who = f.install(1, { x: 95, y: -70, heading: 2.25 });
    f.db.constructionPilotSeat.characterId.delete(who.id);
    placeCharacter(f.context(Identity.fromString("9".repeat(64)), true), {
      operationId: "op-visitor",
      characterId: who.id,
      stationId: STATION,
      roomId: "street",
    });
    const actor = () => f.db.character.id.find(who.id),
      stand = (x: number, y: number) =>
        Object.assign(actor(), { localX: x, localY: y }),
      use = () =>
        useStationAirlock(f.context(who.owner), { stationId: STATION }),
      body = () => f.db.evaBody.characterId.find(who.id),
      wear = () => {
        for (const { id, slot } of CREW_WARDROBE.filter(
          (item) => item.set === EVA_SUIT_SET,
        ))
          f.db.inventoryItem.insert({
            id,
            characterId: who.id,
            definitionId: `wardrobe-${id}`,
            equipmentSlot: slot,
          });
      };
    return { f, who, actor, stand, use, body, wear };
  }

  it("lets a person in a suit out, who floats free and comes back in", () => {
    const { f, who, actor, stand, use, body, wear } = visitor();
    wear();
    stand(59, 30);
    expect(use).toThrow("Go to the airlock first");
    stand(58, south.at[1] + 1.2);
    use();
    expect(f.db.stationVisit.characterId.find(who.id)).toBeUndefined();
    expect(actor().shipId).toBe(who.shipId);
    expect(body()).toMatchObject({
      phase: "free",
      systemId: "sol",
      exitShipId: who.shipId,
      deckId: `${who.shipId}:deck`,
    });
    const outside = () => {
      const dx = body().x - HOST.x,
        dy = body().y - HOST.y,
        c = Math.cos(HOST.heading),
        s = Math.sin(HOST.heading);
      return [dx * c + dy * s, dy * c - dx * s];
    };
    for (let i = 0; i < 60; i++) {
      f.run(0.05);
      stepEva(f.context(who.owner));
    }
    // Through the hatch, not through the wall beside it, and at rest again.
    expect(outside()[0]).toBeCloseTo(59, 3);
    expect(outside()[1]).toBeLessThan(18.4);
    expect(outside()[1]).toBeGreaterThan(15);
    expect(Math.hypot(body().vx, body().vy)).toBeLessThan(0.1);
    use();
    expect(body()).toBeUndefined();
    expect(actor().shipId).toBe(STATION);
    expect(actor().localY).toBeGreaterThan(20.5);
    // The parked ship is still theirs to return to.
    expect(f.db.stationVisit.characterId.find(who.id)).toMatchObject({
      returnShipId: who.shipId,
      deck: 2,
    });
  });

  it("keeps people in without a suit, and out while they are fast, towed or far", () => {
    const { f, who, stand, use, body, wear } = visitor();
    stand(59, south.at[1] + 1.2);
    expect(use).toThrow("Put on a sealed space suit first");
    wear();
    use();
    const at = { ...body() };
    Object.assign(body(), { vx: 4 });
    expect(use).toThrow("Slow down first");
    Object.assign(body(), { vx: 0 });
    f.db.evaTetherLink.insert({
      id: who.id,
      sourceOwner: who.owner,
      targetId: "x",
      systemId: "sol",
    });
    expect(use).toThrow("tether");
    f.db.evaTetherLink.id.delete(who.id);
    Object.assign(body(), { x: at.x + 9 });
    expect(use).toThrow("Float to the airlock first");
    Object.assign(body(), at);
    f.db.stationPlanHost.stationId.find(STATION).stage = "testers";
    expect(use).toThrow("No such station");
  });
});
