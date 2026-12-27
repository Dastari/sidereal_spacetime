import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: () => {},
  canConsume: () => true,
}));
vi.mock("./input-control", () => ({
  consumeInputControl: () => true,
}));
vi.mock("./interactions", () => ({ leaveCouch: () => {} }));
vi.mock("./construction-pilot-authority", () => ({
  recoverConstructionPilotAuthority: () => {},
  canConsumeConstructionPilot: () => false,
}));
vi.mock("./construction-doors", () => ({
  constructionCollision: () => ({ stub: true }),
}));
vi.mock("@sidereal/sim/construction-collision", () => ({
  canOccupyDeck: () => true,
  withoutPenetratedObstacles: (frame: unknown) => frame,
  sweepDeckCircle: (
    _frame: unknown,
    start: { position: [number, number] },
    delta: [number, number],
  ) => ({
    position: [start.position[0] + delta[0], start.position[1] + delta[1]] as [
      number,
      number,
    ],
  }),
}));

import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { localToWorld, prefabEvaModel } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { shipPrefabBinding } from "./ship-logic";
import { tryStepOut } from "./eva";
import { acceptSkillOffer } from "./abilities";
import { economyFactors } from "@sidereal/content/economy-factors";
import { rescueAnswerSeconds } from "@sidereal/content/economy-private";
import {
  attachEvaTether,
  boardTetheredRescue,
  detachEvaTether,
  ownEvaTetherLinks,
  setEvaTetherMode,
  stepEvaTethers,
  visibleEvaTetherLinks,
} from "./eva-tether";

function mockTable(
  primary = "id",
  indexes: Record<string, string | string[]> = {},
) {
  const rows: any[] = [];
  const table: any = {
    rows,
    iter: () => rows.values(),
    count: () => BigInt(rows.length),
    insert: (r: any) => {
      if (rows.some((x) => x[primary] === r[primary]))
        throw Error(`duplicate ${primary}`);
      rows.push(r);
      return r;
    },
  };
  table[primary] = {
    find: (v: any) => rows.find((r) => r[primary] === v),
    update: (r: any) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) throw Error(`missing ${primary}`);
      rows[i] = r;
    },
    delete: (v: any) => {
      const i = rows.findIndex((x) => x[primary] === v);
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, col] of Object.entries(indexes)) {
    const match = (r: any, v: any) => {
      if (Array.isArray(col)) {
        return col.every((c, idx) => String(r[c]) === String(v[idx]));
      }
      return (
        r[col]?.isEqual?.(v) ||
        (typeof r[col]?.toHexString === "function" &&
          r[col].toHexString() === v?.toHexString?.()) ||
        String(r[col]) === String(v)
      );
    };
    table[name] = {
      filter: (v: any) => rows.filter((r) => match(r, v)),
      find: (v: any) => rows.find((r) => match(r, v)),
    };
  }
  return table;
}

function makeFixture() {
  const wren = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const docJson = JSON.stringify(prefabConstructionDocument(wren, catalog));
  const collar = prefabEvaModel(wren, catalog).entries.find((e) => e.airlock)!;

  const alice = Identity.fromString("1".repeat(64));
  const bob = Identity.fromString("2".repeat(64));
  let serial = 0;

  const db: any = {
    character: mockTable("id", { by_owner: "owner" }),
    characterVitals: mockTable("characterId"),
    retiredIdentity: mockTable("source"),
    lifecycleOutbox: mockTable("id"),
    ship: mockTable("id", { by_owner: "owner" }),
    input: mockTable("characterId"),
    constructionInstance: mockTable("id", { by_owner: "owner" }),
    constructionDeck: mockTable("id", { by_instance: "instanceId" }),
    constructionFlightBinding: mockTable("shipId"),
    constructionFlightCompiled: mockTable("shipId"),
    constructionFlightDirty: mockTable("shipId"),
    constructionLocation: mockTable("characterId", {
      by_instance: "instanceId",
    }),
    constructionPassengerGrant: mockTable("id", { by_ship: "shipId" }),
    constructionPassengerVisit: mockTable("characterId", {
      by_ship: "shipId",
    }),
    gameShipAccess: mockTable("shipId", { by_ship: "shipId" }),
    worldAdmission: mockTable("characterId", { by_owner: "owner" }),
    shipWorldMotion: mockTable("shipId", { by_system: "systemId" }),
    shipLogicState: mockTable("key", { by_ship: "shipId" }),
    shipDockingLink: mockTable("id", {
      collarAKey: "collarAKey",
      collarBKey: "collarBKey",
      by_ship_a: "shipAId",
      by_ship_b: "shipBId",
      by_system: "systemId",
    }),
    evaBody: mockTable("characterId", {
      by_owner: "owner",
      by_cell: ["systemId", "cellX", "cellY"],
    }),
    evaSuit: mockTable("characterId"),
    abilityCue: mockTable("key", { by_target: "target" }),
    evaAirlockCycle: mockTable("characterId"),
    evaTetherLink: mockTable("id", {
      by_owner: "sourceOwner",
      by_target: ["targetKind", "targetId"],
      by_system: "systemId",
    }),
    evaTetherReceipt: mockTable("key", { by_actor: "actorId" }),
    objectLifecycle: mockTable("id"),
    lifecycleEvent: mockTable("id"),
    lifecycleCursor: mockTable("id"),
    worldSystem: mockTable("id"),
    authSession: mockTable("id", { by_owner: "owner" }),
  };

  db.worldSystem.insert({ id: "sys-sol" });
  const shipPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
  const doorWorld = localToWorld(shipPose, {
    x: collar.outside[0],
    y: collar.outside[1],
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });

  const installOwnedWren = (
    shipId: string,
    owner: Identity,
    characterId: string,
    pose: typeof shipPose,
  ) => {
    const cell = spatialCell({ x: pose.x, y: pose.y });
    db.ship.insert({ id: shipId, owner, name: `Wren-${shipId}`, revision: 1n });
    db.constructionInstance.insert({
      id: shipId,
      owner,
      workspaceId: "trusted-starter-templates",
      blueprintId: `trusted-prefab:fed.s.wren@${FED_WREN_PIN.catalogRevision}`,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
      documentJson: docJson,
      idMapJson: "{}",
      spawnX: 0,
      spawnY: 0,
      revision: 1n,
    });
    db.constructionDeck.insert({
      id: `${shipId}:deck-0`,
      instanceId: shipId,
      sourceDeckId: "deck-0",
      elevation: 0,
    });
    db.constructionFlightBinding.insert({
      shipId,
      owner,
      instanceId: shipId,
      instanceRevision: 1n,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
      deckId: `${shipId}:deck-0`,
      lifecycle: "active",
      revision: 1n,
    });
    db.gameShipAccess.insert({
      id: `access-${shipId}`,
      shipId,
      instanceId: shipId,
      deckId: `${shipId}:deck-0`,
      characterId,
      owner,
      templateSha256: FED_WREN_PIN.blueprintSha256,
      instanceRevision: 1n,
      lifecycle: "active",
      revoked: false,
    });
    db.shipWorldMotion.insert({
      shipId,
      systemId: "sys-sol",
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      ...pose,
      serverTick: 1n,
    });
    const binding = shipPrefabBinding(db, shipId);
    const doorDev =
      binding?.logic?.doors.find((d) => d.doorId === collar.id)?.deviceId ??
      collar.id;
    db.shipLogicState.insert({
      key: `${shipId}/${doorDev}`,
      shipId,
      deviceId: doorDev,
      instanceRevision: 1n,
      stateJson: JSON.stringify({
        kind: "door",
        open: true,
        locked: false,
        pendingClose: false,
        pendingLock: false,
        retryMicros: 0,
      }),
    });
  };

  installOwnedWren("ship-a", alice, "char-a", shipPose);
  installOwnedWren("ship-b", bob, "char-b", {
    x: 25,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });

  const addEvaActor = (
    id: string,
    owner: Identity,
    x: number,
    y: number,
    shipId: string,
  ) => {
    const cell = spatialCell({ x, y });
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
    db.authSession.insert({
      id: `sess-${id}`,
      owner,
      game: true,
      expiresMicros: 100_000_000n,
    });
    db.worldAdmission.insert({
      characterId: id,
      owner,
      systemId: "sys-sol",
      shipId,
      revision: 1n,
    });
    db.evaBody.insert({
      characterId: id,
      owner,
      systemId: "sys-sol",
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      phase: "free",
      x,
      y,
      vx: 0,
      vy: 0,
      heading: 0,
      anchorShipId: "",
      localX: 0,
      localY: 0,
      localHeading: 0,
      refShipId: "",
      refVx: 0,
      refVy: 0,
      forward: 0,
      strafe: 0,
      turn: 0,
      walking: false,
      exitShipId: shipId,
      visitId: `visit-${id}`,
      deckId: `${shipId}:deck-0`,
      returnEndsMicros: 0n,
      serverTick: 1n,
      revision: 1n,
    });
    db.evaSuit.insert({
      characterId: id,
      owner,
      mode: "hold",
      facing: 0,
      facingActive: false,
      omega: 0,
      massKg: 100,
      revision: 1n,
      oxygenLitres: 10,
      powerJ: 50_000,
      propellantKg: 0,
      helmetSealed: true,
      sealIntegrity: 1,
      maglockRequested: true,
      lastExposureMicros: 0n,
    });
    db.input.insert({
      characterId: id,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      updatedMicros: 1_000_000n,
    });
  };

  // Alice (rescuer, owns ship-a) floats 1.5 m outside open door; Bob (owns separate Wren ship-b, zero propellant) floats 6 m away.
  addEvaActor("char-a", alice, doorWorld.x + 1.5, doorWorld.y, "ship-a");
  addEvaActor("char-b", bob, doorWorld.x + 7.5, doorWorld.y, "ship-b");

  const makeCtx = (sender: Identity, now = 1_000_000n): any => ({
    db,
    sender,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({ toString: () => `uuid-${++serial}` }),
  });

  return { db, alice, bob, collar, doorWorld, makeCtx };
}

describe("eva-tether authority & incapacitated crew rescue", () => {
  it("attaches, reels in a zero-propellant spacewalker, boards them through an open airlock, and clears tethers", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice);
    const ctxB = f.makeCtx(f.bob);

    attachEvaTether(ctxA, {
      targetKind: "eva_body",
      targetId: "char-b",
      maxLengthM: 15,
      mode: "tow",
      operationId: "tether-1",
    });
    // Replay idempotency keeps revision at 1.
    attachEvaTether(ctxA, {
      targetKind: "eva_body",
      targetId: "char-b",
      maxLengthM: 15,
      mode: "tow",
      operationId: "tether-1",
    });
    expect(ownEvaTetherLinks(ctxA)).toHaveLength(1);
    expect(ownEvaTetherLinks(ctxB)).toHaveLength(1);
    expect(visibleEvaTetherLinks(ctxA)).toHaveLength(1);

    // Switch mode to reel_in with CAS revision 1.
    setEvaTetherMode(ctxA, {
      mode: "reel_in",
      expectedRevision: 1n,
      operationId: "tether-mode-1",
    });
    expect(f.db.evaTetherLink.id.find("char-a").mode).toBe("reel_in");

    // Step 40 ticks so Bob is reeled within rescueBoardRangeM (6 m) of the open airlock door.
    const startDist = Math.hypot(
      f.db.evaBody.characterId.find("char-b").x - f.doorWorld.x,
      f.db.evaBody.characterId.find("char-b").y - f.doorWorld.y,
    );
    for (let i = 0; i < 40; i++) {
      stepEvaTethers(ctxA);
    }
    const endDist = Math.hypot(
      f.db.evaBody.characterId.find("char-b").x - f.doorWorld.x,
      f.db.evaBody.characterId.find("char-b").y - f.doorWorld.y,
    );
    expect(endDist).toBeLessThan(startDist);
    expect(endDist).toBeLessThan(6);

    // Without a passenger grant from Alice to Bob, cross-ship rescue onto ship-a is denied
    // and both EVA bodies plus the tether link remain untouched (#268).
    expect(() =>
      boardTetheredRescue(ctxA, {
        targetCharacterId: "char-b",
        shipId: "ship-a",
        operationId: "rescue-denied-no-grant",
      }),
    ).toThrow(/passenger grant|ownership/i);
    expect(f.db.evaTetherLink.rows).toHaveLength(1);
    expect(f.db.evaBody.characterId.find("char-b")).toBeDefined();

    // Grant Bob passenger access to ship-a -> cross-ship freeDeckSpot + standingSupport succeed!
    f.db.constructionPassengerGrant.insert({
      id: "grant-a-bob",
      shipId: "ship-a",
      owner: f.alice,
      granteeId: "char-b",
      granteeOwner: f.bob,
      deckId: "ship-a:deck-0",
      instanceRevision: 1n,
      expiresMicros: 50_000_000n,
      revision: 1n,
    });

    const deleteSpy = vi.spyOn(f.db.evaTetherLink.id, "delete");
    boardTetheredRescue(ctxA, {
      targetCharacterId: "char-b",
      shipId: "ship-a",
      operationId: "rescue-1",
    });
    // Replay idempotency is a safe no-op.
    boardTetheredRescue(ctxA, {
      targetCharacterId: "char-b",
      shipId: "ship-a",
      operationId: "rescue-1",
    });
    // commitAboard already cleared the tether; no duplicate delete should happen (#268).
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(f.db.evaBody.characterId.find("char-b")).toBeUndefined();
    expect(
      f.db.constructionLocation.characterId.find("char-b")?.instanceId,
    ).toBe("ship-a");
    expect(f.db.character.id.find("char-b").shipId).toBe("ship-a");
    expect(f.db.worldAdmission.characterId.find("char-b").shipId).toBe(
      "ship-a",
    );
    const visit = f.db.constructionPassengerVisit.characterId.find("char-b");
    expect(visit).toMatchObject({
      characterId: "char-b",
      shipId: "ship-a",
      deckId: "ship-a:deck-0",
      grantId: "grant-a-bob",
      sourceShipId: "ship-b",
      sourceDeckId: "ship-b:deck-0",
      sourceVisitId: "visit-char-b",
    });
    expect(
      acceptedPassengerAccess(ctxB, "char-b", 1_000_000n).readInterior,
    ).toBe(true);
    expect(acceptedPassengerAccess(ctxB, "char-b", 1_000_000n).walkDeck).toBe(
      true,
    );
    expect(
      f.db.evaSuit.characterId.find("char-b").oxygenLitres,
    ).toBeGreaterThanOrEqual(25);
    expect(f.db.evaTetherLink.rows).toHaveLength(0);

    // Bob can step back out of ship-a into EVA and safely recover his home ship-b identity.
    const bobAboard = f.db.character.id.find("char-b");
    f.db.character.id.update({
      ...bobAboard,
      localX: f.collar.hatch[0] - f.collar.normal[0] * 0.1,
      localY: f.collar.hatch[1] - f.collar.normal[1] * 0.1,
    });
    expect(
      tryStepOut(ctxB, f.db.character.id.find("char-b"), {
        dx: f.collar.normal[0],
        dy: f.collar.normal[1],
      }),
    ).toBe(true);
    expect(
      f.db.constructionPassengerVisit.characterId.find("char-b"),
    ).toBeUndefined();
    expect(f.db.character.id.find("char-b").shipId).toBe("ship-b");
    expect(f.db.worldAdmission.characterId.find("char-b").shipId).toBe(
      "ship-b",
    );
    expect(f.db.evaBody.characterId.find("char-b")?.exitShipId).toBe("ship-b");
  });

  it("asks somebody who can look after themselves and brings them aboard with their yes", () => {
    const f = makeFixture(),
      ctxA = f.makeCtx(f.alice),
      bob = f.db.evaBody.characterId.find("char-b"),
      answer = { characterId: "char-a", ability: "bring-aboard" };
    f.db.evaBody.characterId.update({ ...bob, x: f.doorWorld.x + 3 });
    f.db.evaSuit.characterId.update({
      ...f.db.evaSuit.characterId.find("char-b"),
      propellantKg: 2,
    });
    f.db.constructionPassengerGrant.insert({
      id: "grant-a-bob",
      shipId: "ship-a",
      owner: f.alice,
      granteeId: "char-b",
      granteeOwner: f.bob,
      deckId: "ship-a:deck-0",
      instanceRevision: 1n,
      expiresMicros: 90_000_000n,
      revision: 1n,
    });
    attachEvaTether(ctxA, {
      targetKind: "eva_body",
      targetId: "char-b",
      maxLengthM: 15,
      mode: "tow",
      operationId: "line",
    });
    const ask = (operationId: string, now = 1_000_000n) =>
      boardTetheredRescue(f.makeCtx(f.alice, now), {
        targetCharacterId: "char-b",
        shipId: "ship-a",
        operationId,
      });
    const outside = () => !!f.db.evaBody.characterId.find("char-b");
    ask("ask-1");
    expect(outside()).toBe(true);
    expect(() => ask("ask-2")).toThrow("You asked them already");
    // Nobody else can answer, and a question that ran out is over.
    const late =
      1_000_000n +
      BigInt(rescueAnswerSeconds.read(economyFactors())) * 1_000_000n;
    expect(() => acceptSkillOffer(ctxA, answer)).toThrow();
    expect(() => acceptSkillOffer(f.makeCtx(f.bob, late + 1n), answer)).toThrow(
      "This offer is over",
    );
    expect(outside()).toBe(true);
    ask("ask-3", late + 1n);
    // The way must still be free at the yes.
    const door = f.db.shipLogicState.rows.find(
        (r: any) => r.shipId === "ship-a",
      ),
      open = door.stateJson;
    const yes = () => acceptSkillOffer(f.makeCtx(f.bob, late + 2n), answer);
    const cue = f.db.abilityCue.rows[0];
    f.db.shipLogicState.key.update({
      ...door,
      stateJson: open.replace('"open":true', '"open":false'),
    });
    expect(yes).toThrow(/open/i);
    expect(outside()).toBe(true);
    f.db.shipLogicState.key.update({ ...door, stateJson: open });
    f.db.abilityCue.insert(cue);
    yes();
    expect(outside()).toBe(false);
    expect(f.db.character.id.find("char-b").shipId).toBe("ship-a");
  });

  it("denies cross-ship rescue when safe home return or passenger visit cap is unavailable (#268)", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice);
    // Move Bob within 6 m of ship-a's open airlock and attach tether.
    f.db.evaBody.characterId.update({
      ...f.db.evaBody.characterId.find("char-b"),
      x: f.doorWorld.x + 2,
      y: f.doorWorld.y,
    });
    attachEvaTether(ctxA, {
      targetKind: "eva_body",
      targetId: "char-b",
      maxLengthM: 15,
      mode: "tow",
      operationId: "tether-cap-1",
    });
    f.db.constructionPassengerGrant.insert({
      id: "grant-a-bob",
      shipId: "ship-a",
      owner: f.alice,
      granteeId: "char-b",
      granteeOwner: f.bob,
      deckId: "ship-a:deck-0",
      instanceRevision: 1n,
      expiresMicros: 50_000_000n,
      revision: 1n,
    });

    // 1. Boarding limit (active visits of the world) blocks new passenger visit cleanly.
    const origCount = f.db.constructionPassengerVisit.count;
    f.db.constructionPassengerVisit.count = () => 500n;
    expect(() =>
      boardTetheredRescue(ctxA, {
        targetCharacterId: "char-b",
        shipId: "ship-a",
        operationId: "rescue-denied-cap",
      }),
    ).toThrow(/no room/i);
    f.db.constructionPassengerVisit.count = origCount;

    // 2. Missing owned home ship blocks unsafe passenger rescue cleanly.
    f.db.gameShipAccess.shipId.delete("ship-b");
    expect(() =>
      boardTetheredRescue(ctxA, {
        targetCharacterId: "char-b",
        shipId: "ship-a",
        operationId: "rescue-denied-no-home",
      }),
    ).toThrow(/home ship/i);
    expect(f.db.evaTetherLink.rows).toHaveLength(1);
    expect(f.db.evaBody.characterId.find("char-b")).toBeDefined();
  });

  it("supports ship_anchor tethering and allows either participant to detach with CAS", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice);
    const ctxB = f.makeCtx(f.bob);

    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 12,
      mode: "reel_in",
      operationId: "tether-ship-1",
    });
    stepEvaTethers(ctxA);
    expect(f.db.evaTetherLink.id.find("char-a")).toBeDefined();

    // Non-participant Bob cannot detach Alice's ship-anchor tether.
    expect(() =>
      detachEvaTether(ctxB, {
        linkId: "char-a",
        expectedRevision: 1n,
        operationId: "detach-unauth",
      }),
    ).toThrow(/participants/);

    detachEvaTether(ctxA, {
      linkId: "char-a",
      expectedRevision: 1n,
      operationId: "detach-1",
    });
    expect(f.db.evaTetherLink.rows).toHaveLength(0);
  });

  it("anchors ship_anchor tethers to the closest authoritative hull/entry point inside and outside 12 m and for rotated ships (#264)", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice);

    // 1. Exact #264 reproduction: Wren r10 starboard hatch at local (4.2721, -0.3434).
    const bodyA = f.db.evaBody.characterId.find("char-a");
    f.db.evaBody.characterId.update({
      ...bodyA,
      x: 4.2721,
      y: -0.3434,
    });
    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 12,
      mode: "tow",
      operationId: "tether-wren-near",
    });
    const nearLink = ownEvaTetherLinks(ctxA)[0];
    expect(nearLink.anchorLocalX).toBeCloseTo(3.5, 4);
    expect(nearLink.anchorLocalY).toBeCloseTo(-0.3434, 4);
    // Must not store the floating body coordinate.
    expect(
      Math.hypot(
        nearLink.anchorLocalX - 4.2721,
        nearLink.anchorLocalY - -0.3434,
      ),
    ).toBeCloseTo(0.7721, 3);

    // 2. Outside 12 m from ship origin straight ahead of bow (0, 17.5 -> 11.5 m from bow y=6):
    // rejected at 10 m maxLengthM, accepted at 12 m maxLengthM with anchor on bow hull (0, 6).
    f.db.evaBody.characterId.update({
      ...f.db.evaBody.characterId.find("char-a"),
      x: 0,
      y: 17.5,
    });
    expect(() =>
      attachEvaTether(ctxA, {
        targetKind: "ship_anchor",
        targetId: "ship-a",
        maxLengthM: 10,
        mode: "tow",
        operationId: "tether-wren-too-far",
      }),
    ).toThrow(/11\.5 m away/);
    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 12,
      mode: "reel_in",
      operationId: "tether-wren-outside-12",
    });
    const farLink = ownEvaTetherLinks(ctxA)[0];
    expect(farLink.anchorLocalX).toBeCloseTo(0, 4);
    expect(farLink.anchorLocalY).toBeCloseTo(6, 4);

    // 2b. Outside 12 m from ship origin abeam starboard wing (15, -3):
    // closest real exterior geometry is starboard wing edge at x=5.5 (9.5 m away).
    f.db.evaBody.characterId.update({
      ...f.db.evaBody.characterId.find("char-a"),
      x: 15,
      y: -3,
    });
    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 10,
      mode: "tow",
      operationId: "tether-wren-wing-tip",
    });
    const wingLink = ownEvaTetherLinks(ctxA)[0];
    expect(wingLink.anchorLocalX).toBeCloseTo(5.5, 4);
    expect(wingLink.anchorLocalY).toBeCloseTo(-3, 4);

    // 3. Rotated & translated ship: verify near-hatch attachment at rotated (4.2721, -0.3434)
    // and bow reel-in from rotated (0, 12) (6 m off bow hull y=6).
    const rotatedPose = {
      x: 80,
      y: -30,
      vx: 0,
      vy: 0,
      heading: Math.PI / 2,
      omega: 0,
    };
    const shipMotion = f.db.shipWorldMotion.shipId.find("ship-a");
    f.db.shipWorldMotion.shipId.update({
      ...shipMotion,
      ...rotatedPose,
    });
    const nearRotWorld = localToWorld(rotatedPose, {
      x: 4.2721,
      y: -0.3434,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
    });
    f.db.evaBody.characterId.update({
      ...f.db.evaBody.characterId.find("char-a"),
      x: nearRotWorld.x,
      y: nearRotWorld.y,
      vx: 0,
      vy: 0,
    });
    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 12,
      mode: "tow",
      operationId: "tether-wren-rotated-near",
    });
    const nearRotLink = ownEvaTetherLinks(ctxA)[0];
    expect(nearRotLink.anchorLocalX).toBeCloseTo(3.5, 4);
    expect(nearRotLink.anchorLocalY).toBeCloseTo(-0.3434, 4);

    const startWorld = localToWorld(rotatedPose, {
      x: 0,
      y: 12,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
    });
    f.db.evaBody.characterId.update({
      ...f.db.evaBody.characterId.find("char-a"),
      x: startWorld.x,
      y: startWorld.y,
      vx: 0,
      vy: 0,
    });
    attachEvaTether(ctxA, {
      targetKind: "ship_anchor",
      targetId: "ship-a",
      maxLengthM: 12,
      mode: "reel_in",
      operationId: "tether-wren-rotated",
    });
    const rotLink = ownEvaTetherLinks(ctxA)[0];
    expect(rotLink.anchorLocalX).toBeCloseTo(0, 4);
    expect(rotLink.anchorLocalY).toBeCloseTo(6, 4);

    const anchorWorld = localToWorld(rotatedPose, {
      x: rotLink.anchorLocalX,
      y: rotLink.anchorLocalY,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
    });
    const distBefore = Math.hypot(
      startWorld.x - anchorWorld.x,
      startWorld.y - anchorWorld.y,
    );
    expect(distBefore).toBeCloseTo(6.0, 4);

    for (let i = 0; i < 20; i++) {
      stepEvaTethers(ctxA);
    }
    const afterBody = f.db.evaBody.characterId.find("char-a");
    const distAfter = Math.hypot(
      afterBody.x - anchorWorld.x,
      afterBody.y - anchorWorld.y,
    );
    expect(distAfter).toBeLessThan(distBefore - 1.0);
    expect(distAfter).toBeGreaterThanOrEqual(1.4);
  });
});
