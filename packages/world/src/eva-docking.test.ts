import { describe, expect, it, onTestFinished, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
/** The ships somebody has in sight. Unless a test says otherwise, all of them. */
const sight = vi.hoisted(() => ({ ships: undefined as string[] | undefined }));
vi.mock("./shared-world-views", async (original) => ({
  ...(await original<typeof import("./shared-world-views")>()),
  visibleShipIds: (ctx: any) =>
    sight.ships ?? [...ctx.db.shipWorldMotion.iter()].map((m: any) => m.shipId),
}));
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
import { prefabEvaModel } from "@sidereal/sim/eva";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { shipPrefabBinding } from "./ship-logic";
import {
  acceptDockedBoardingRequest,
  acceptShipDock,
  cancelDockedBoardingRequest,
  ownDockedBoardingRequests,
  ownShipDockingLinks,
  requestDockedBoarding,
  requestShipDock,
  stepDockedShips,
  undockShip,
  visibleShipDockingLinks,
} from "./eva-docking";
import { applyEvaRecoil, evaReturnAboard, tryStepOut } from "./eva";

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
  const evaModel = prefabEvaModel(wren, catalog);
  const collar = evaModel.entries.find((e) => e.airlock)!;

  const alice = Identity.fromString("1".repeat(64));
  const bob = Identity.fromString("2".repeat(64));
  const charlie = Identity.fromString("3".repeat(64));
  let serial = 0;

  const db: any = {
    character: mockTable("id", { by_owner: "owner" }),
    station: mockTable("shipId"),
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
    constructionFlightReview: mockTable("characterId"),
    constructionLocation: mockTable("characterId", {
      by_instance: "instanceId",
    }),
    constructionPassengerGrant: mockTable("id", { by_ship: "shipId" }),
    constructionPassengerVisit: mockTable("characterId", {
      by_ship: "shipId",
    }),
    constructionPassengerReceipt: mockTable("id", { by_owner: "owner" }),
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
    shipDockingReceipt: mockTable("key", { by_actor: "actorId" }),
    shipDockingBoardingRequest: mockTable("id", {
      by_link: "linkId",
      by_requester: "requesterOwner",
      by_target_owner: "targetOwner",
      by_target_ship: "targetShipId",
    }),
    evaBody: mockTable("characterId", {
      by_owner: "owner",
      by_cell: ["systemId", "cellX", "cellY"],
    }),
    evaSuit: mockTable("characterId"),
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
    systemBody: mockTable("id", { by_system: "systemId" }),
    worldSystem: mockTable("id"),
    bodyWorldMotion: mockTable("bodyId"),
    authSession: mockTable("id", { by_owner: "owner" }),
  };

  const shipAPose = {
    x: 0,
    y: 0,
    vx: 1,
    vy: 0,
    heading: 0,
    omega: 0,
  };
  const matedB = computeDockedPoseB(shipAPose, collar, collar, 1.0);

  const installShip = (
    shipId: string,
    owner: Identity,
    charId: string,
    pose: typeof shipAPose,
  ) => {
    const cell = spatialCell({ x: pose.x, y: pose.y });
    db.ship.insert({ id: shipId, owner, name: shipId, revision: 1n });
    db.character.insert({
      id: charId,
      owner,
      name: charId,
      shipId,
      localX: collar.inside[0],
      localY: collar.inside[1],
      connected: true,
      sprinting: false,
    });
    db.constructionInstance.insert({
      id: shipId,
      owner,
      workspaceId: "trusted-starter-templates",
      blueprintId: `trusted-prefab:fed.s.wren@${FED_WREN_PIN.catalogRevision}`,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
      documentJson: docJson,
      idMapJson: "{}",
      spawnDeckId: `${shipId}:deck-0`,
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
    db.constructionLocation.insert({
      characterId: charId,
      visitId: `visit-${charId}`,
      instanceId: shipId,
      deckId: `${shipId}:deck-0`,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      revision: 1n,
    });
    db.gameShipAccess.insert({
      id: `access-${shipId}`,
      shipId,
      instanceId: shipId,
      deckId: `${shipId}:deck-0`,
      characterId: charId,
      owner,
      templateSha256: FED_WREN_PIN.blueprintSha256,
      instanceRevision: 1n,
      lifecycle: "active",
      revoked: false,
    });
    db.worldAdmission.insert({
      characterId: charId,
      owner,
      systemId: "sys-sol",
      shipId,
      revision: 1n,
    });
    db.shipWorldMotion.insert({
      shipId,
      systemId: "sys-sol",
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      x: pose.x,
      y: pose.y,
      vx: pose.vx,
      vy: pose.vy,
      heading: pose.heading,
      omega: pose.omega,
      serverTick: 1n,
    });
    db.input.insert({
      characterId: charId,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      updatedMicros: 1_000_000n,
    });
  };

  db.worldSystem.insert({ id: "sys-sol" });
  installShip("ship-a", alice, "char-a", shipAPose);
  installShip("ship-b", bob, "char-b", matedB);
  installShip("ship-c", charlie, "char-c", {
    x: 40,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });
  for (const [id, owner] of [
    ["sess-a", alice],
    ["sess-b", bob],
    ["sess-c", charlie],
  ] as const) {
    db.authSession.insert({
      id,
      owner,
      game: true,
      expiresMicros: 100_000_000n,
    });
  }

  const makeCtx = (sender: Identity, now = 1_000_000n): any => ({
    db,
    sender,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({ toString: () => `uuid-${++serial}` }),
  });

  return { db, alice, bob, charlie, collar, makeCtx };
}

describe("eva-docking authority, collar transit, station fallback & recoil revision", () => {
  it("enforces request/accept/undock authority, CAS, idempotency, rigid coupling, views & direct collar walk-through", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice);
    const ctxB = f.makeCtx(f.bob);
    const ctxC = f.makeCtx(f.charlie);

    // Unauthorized bystander cannot request docking on ship-a.
    expect(() =>
      requestShipDock(ctxC, {
        shipId: "ship-a",
        entryId: f.collar.id,
        targetShipId: "ship-b",
        targetEntryId: f.collar.id,
        operationId: "dock-unauth",
      }),
    ).toThrow(/authority|ownership/i);

    // A ship out of sight gets the same answer as one that does not exist (#1786).
    const ask = (targetShipId: string) => () =>
      requestShipDock(ctxA, {
        shipId: "ship-a",
        entryId: f.collar.id,
        targetShipId,
        targetEntryId: f.collar.id,
        operationId: `dock-${targetShipId}`,
      });
    sight.ships = ["ship-a"];
    onTestFinished(() => void (sight.ships = undefined));
    expect(ask("ship-b")).toThrow("Ship ship-b is not available for docking");
    expect(ask("nope")).toThrow("Ship nope is not available for docking");
    sight.ships = undefined;

    // Alice requests docking from ship-a -> ship-b (stays "requested" until Bob accepts).
    requestShipDock(ctxA, {
      shipId: "ship-a",
      entryId: f.collar.id,
      targetShipId: "ship-b",
      targetEntryId: f.collar.id,
      operationId: "dock-req-1",
    });
    // Replay idempotency is a safe no-op.
    requestShipDock(ctxA, {
      shipId: "ship-a",
      entryId: f.collar.id,
      targetShipId: "ship-b",
      targetEntryId: f.collar.id,
      operationId: "dock-req-1",
    });
    expect(f.db.shipDockingLink.rows).toHaveLength(1);
    const link = f.db.shipDockingLink.rows[0];
    expect(link.state).toBe("requested");
    expect(ownShipDockingLinks(ctxA)).toHaveLength(1);
    expect(ownShipDockingLinks(ctxB)).toHaveLength(1);
    // Visible view hides uncoupled "requested" links from observers.
    expect(visibleShipDockingLinks(ctxC)).toHaveLength(0);

    // Alice cannot self-accept Bob's ship.
    expect(() =>
      acceptShipDock(ctxA, {
        linkId: link.id,
        expectedRevision: 1n,
        operationId: "dock-bad-accept",
      }),
    ).toThrow(/Target ship ownership/);

    // Bob accepts with CAS revision 1 -> rigidly couples ship-b to ship-a.
    acceptShipDock(ctxB, {
      linkId: link.id,
      expectedRevision: 1n,
      operationId: "dock-accept-1",
    });
    expect(f.db.shipDockingLink.id.find(link.id).state).toBe("docked");
    expect(visibleShipDockingLinks(ctxC)).toHaveLength(1);

    // Advance ship-a position and verify stepDockedShips keeps ship-b rigidly locked.
    const mA = f.db.shipWorldMotion.shipId.find("ship-a");
    f.db.shipWorldMotion.shipId.update({ ...mA, x: 50, y: 20, heading: 0.5 });
    stepDockedShips(ctxA);
    const mB = f.db.shipWorldMotion.shipId.find("ship-b");
    expect(Math.hypot(mB.x - 50, mB.y - 20)).toBeLessThan(20);

    // Open both paired collar exterior doors.
    const openCollar = (shipId: string) => {
      const binding = shipPrefabBinding(f.db, shipId);
      const doorDev =
        binding?.logic?.doors.find((d) => d.doorId === f.collar.id)?.deviceId ??
        f.collar.id;
      f.db.shipLogicState.insert({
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
    openCollar("ship-a");
    openCollar("ship-b");
    const aliceRow = f.db.character.id.find("char-a");
    f.db.character.id.update({
      ...aliceRow,
      localX: f.collar.hatch[0] - f.collar.normal[0] * 0.1,
      localY: f.collar.hatch[1] - f.collar.normal[1] * 0.1,
    });

    // Without a passenger grant from Bob, mated-door transit onto ship-b is denied
    // and Alice stays safely aboard ship-a (never ejected into vacuum) (#268).
    const deniedCross = tryStepOut(ctxA, f.db.character.id.find("char-a"), {
      dx: f.collar.normal[0],
      dy: f.collar.normal[1],
    });
    expect(deniedCross).toBe(false);
    expect(f.db.evaBody.characterId.find("char-a")).toBeUndefined();
    expect(f.db.character.id.find("char-a").shipId).toBe("ship-a");

    // Grant Alice passenger access to ship-b -> direct collar walk-through succeeds with real
    // standingSupport, zero evaBody, and valid constructionPassengerVisit!
    f.db.constructionPassengerGrant.insert({
      id: "grant-b-alice",
      shipId: "ship-b",
      owner: f.bob,
      granteeId: "char-a",
      granteeOwner: f.alice,
      deckId: "ship-b:deck-0",
      instanceRevision: 1n,
      expiresMicros: 50_000_000n,
      revision: 1n,
    });
    const crossed = tryStepOut(ctxA, f.db.character.id.find("char-a"), {
      dx: f.collar.normal[0],
      dy: f.collar.normal[1],
    });
    expect(crossed).toBe(true);
    expect(f.db.evaBody.characterId.find("char-a")).toBeUndefined();
    expect(f.db.character.id.find("char-a").shipId).toBe("ship-b");
    expect(f.db.worldAdmission.characterId.find("char-a").shipId).toBe(
      "ship-b",
    );
    expect(
      f.db.constructionPassengerVisit.characterId.find("char-a"),
    ).toMatchObject({
      characterId: "char-a",
      shipId: "ship-b",
      deckId: "ship-b:deck-0",
      grantId: "grant-b-alice",
      sourceShipId: "ship-a",
      sourceDeckId: "ship-a:deck-0",
      sourceVisitId: "visit-char-a",
    });
    expect(
      acceptedPassengerAccess(ctxA, "char-a", 1_000_000n).readInterior,
    ).toBe(true);
    expect(acceptedPassengerAccess(ctxA, "char-a", 1_000_000n).walkDeck).toBe(
      true,
    );

    // Walking back through the mated collar returns Alice home to ship-a and clears the visit (#268).
    const aliceOnB = f.db.character.id.find("char-a");
    f.db.character.id.update({
      ...aliceOnB,
      localX: f.collar.hatch[0] - f.collar.normal[0] * 0.1,
      localY: f.collar.hatch[1] - f.collar.normal[1] * 0.1,
    });
    const returnedHome = tryStepOut(ctxA, f.db.character.id.find("char-a"), {
      dx: f.collar.normal[0],
      dy: f.collar.normal[1],
    });
    expect(returnedHome).toBe(true);
    expect(f.db.evaBody.characterId.find("char-a")).toBeUndefined();
    expect(f.db.character.id.find("char-a").shipId).toBe("ship-a");
    expect(f.db.worldAdmission.characterId.find("char-a").shipId).toBe(
      "ship-a",
    );
    expect(
      f.db.constructionPassengerVisit.characterId.find("char-a"),
    ).toBeUndefined();
    expect(f.db.constructionLocation.characterId.find("char-a")?.visitId).toBe(
      "visit-char-a",
    );

    // Undocking with stale revision fails; valid revision separates ships cleanly.
    expect(() =>
      undockShip(ctxB, {
        linkId: link.id,
        expectedRevision: 1n,
        operationId: "undock-stale",
      }),
    ).toThrow(/revision mismatch/);

    undockShip(ctxB, {
      linkId: link.id,
      expectedRevision: 2n,
      operationId: "undock-1",
    });
    expect(f.db.shipDockingLink.rows).toHaveLength(0);
    const sepA = f.db.shipWorldMotion.shipId.find("ship-a");
    const sepB = f.db.shipWorldMotion.shipId.find("ship-b");
    expect(Math.hypot(sepB.vx - sepA.vx, sepB.vy - sepA.vy)).toBeGreaterThan(
      0.5,
    );
  });

  it("a docking request without an answer ends, and does not stop the docked ships", () => {
    const f = makeFixture(),
      ask = (operationId: string) =>
        requestShipDock(f.makeCtx(f.alice), {
          ...{ shipId: "ship-a", entryId: f.collar.id },
          ...{ targetShipId: "ship-b", targetEntryId: f.collar.id },
          operationId,
        });
    ask("ask-first");
    const [asked] = f.db.shipDockingLink.rows;
    stepDockedShips(f.makeCtx(f.alice, asked.createdMicros + 119_000_000n));
    expect(() => ask("ask-again")).toThrow("already has a docking link");
    for (let i = 0; i < 64; i++)
      f.db.shipDockingLink.insert({
        ...asked,
        id: `0-${i}`,
        collarAKey: `a${i}`,
        collarBKey: `b${i}`,
        createdMicros: asked.createdMicros + 60_000_000n,
      });
    stepDockedShips(f.makeCtx(f.alice, asked.createdMicros + 120_000_000n));
    expect(f.db.shipDockingLink.rows).toHaveLength(64);

    ask("ask-later");
    const link = f.db.shipDockingLink.rows.at(-1);
    acceptShipDock(f.makeCtx(f.bob), {
      linkId: link.id,
      expectedRevision: 1n,
      operationId: "accept-later",
    });
    const drifted = f.db.shipWorldMotion.shipId.find("ship-b"),
      at = drifted.x;
    f.db.shipWorldMotion.shipId.update({ ...drifted, x: at + 5 });
    stepDockedShips(f.makeCtx(f.alice));
    expect(f.db.shipWorldMotion.shipId.find("ship-b").x).toBeCloseTo(at);
  });

  it("relocates stranded EVA character to safe harbor when own ship is missing and bumps revision on applyEvaRecoil", () => {
    const f = makeFixture();
    f.db.ship.id.delete("ship-c");
    f.db.constructionInstance.id.delete("ship-c");
    f.db.gameShipAccess.shipId.delete("ship-c");
    const ctx = f.makeCtx(f.charlie, 2_000_000n);
    // Place an obstacle planet right at origin so safe-harbor steps clear of it.
    f.db.systemBody.insert({
      id: "body-star",
      systemId: "sys-sol",
      kind: "star",
      radius: 300,
    });
    f.db.bodyWorldMotion.insert({ bodyId: "body-star", x: 0, y: 0 });
    f.db.evaBody.insert({
      characterId: "char-c",
      owner: f.charlie,
      systemId: "sys-sol",
      cellX: 5n,
      cellY: 5n,
      phase: "free",
      x: 5000,
      y: 5000,
      vx: 10,
      vy: -5,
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
      exitShipId: "",
      visitId: "",
      deckId: "",
      returnEndsMicros: 2_000_000n,
      serverTick: 10n,
      revision: 3n,
    });
    f.db.evaSuit.insert({
      characterId: "char-c",
      owner: f.charlie,
      mode: "hold",
      facing: 0,
      facingActive: false,
      omega: 0,
      massKg: 100,
      revision: 1n,
      oxygenLitres: 5,
      powerJ: 1000,
      propellantKg: 0,
      helmetSealed: false,
      sealIntegrity: 0.1,
      maglockRequested: true,
      lastExposureMicros: 0n,
    });

    // Recoil bumps evaBody.revision immediately.
    applyEvaRecoil(ctx, f.db.evaBody.characterId.find("char-c"), 0, 50);
    expect(f.db.evaBody.characterId.find("char-c").revision).toBe(4n);

    // Emergency return with no owned ship succeeds via station safe-harbor fallback!
    const rescued = evaReturnAboard(ctx, "char-c");
    expect(rescued).toBe(true);
    const after = f.db.evaBody.characterId.find("char-c");
    expect(after.vx).toBe(0);
    expect(after.vy).toBe(0);
    expect(after.returnEndsMicros).toBe(0n);
    expect(Math.hypot(after.x, after.y)).toBeGreaterThanOrEqual(400);
    const suit = f.db.evaSuit.characterId.find("char-c");
    expect(suit.oxygenLitres).toBeGreaterThanOrEqual(50);
    expect(suit.propellantKg).toBeGreaterThanOrEqual(5);
    expect(suit.helmetSealed).toBe(true);
  });

  it("supports consent-based docked boarding requests scoped privately to requester and docked target owner (#270)", () => {
    const f = makeFixture();
    const ctxA = f.makeCtx(f.alice, 1_000_000n);
    const ctxB = f.makeCtx(f.bob, 1_000_000n);
    const ctxC = f.makeCtx(f.charlie, 1_000_000n);

    // 1. Request dock (not yet coupled): boarding request refused before active dock.
    requestShipDock(ctxA, {
      shipId: "ship-a",
      entryId: f.collar.id,
      targetShipId: "ship-b",
      targetEntryId: f.collar.id,
      operationId: "dock-req-270",
    });
    const link = f.db.shipDockingLink.rows[0];
    expect(() =>
      requestDockedBoarding(ctxA, {
        linkId: link.id,
        targetShipId: "ship-b",
        operationId: "board-req-early",
      }),
    ).toThrow(/Active docked collar link required/);

    acceptShipDock(ctxB, {
      linkId: link.id,
      expectedRevision: 1n,
      operationId: "dock-acc-270",
    });

    // 2. Before consent, no private character IDs appear in ownDockedBoardingRequests or public views.
    expect(ownDockedBoardingRequests(ctxA)).toEqual([]);
    expect(ownDockedBoardingRequests(ctxB)).toEqual([]);
    expect(ownDockedBoardingRequests(ctxC)).toEqual([]);
    expect(visibleShipDockingLinks(ctxC)[0]).not.toHaveProperty(
      "requestedByCharacterId",
    );

    // Refusals: own ship, wrong ship (Charlie aboard ship-c).
    expect(() =>
      requestDockedBoarding(ctxA, {
        linkId: link.id,
        targetShipId: "ship-a",
        operationId: "board-req-own",
      }),
    ).toThrow(/own ship|aboard/i);
    expect(() =>
      requestDockedBoarding(ctxC, {
        linkId: link.id,
        targetShipId: "ship-b",
        operationId: "board-req-bystander",
      }),
    ).toThrow(/aboard the actively docked partner ship/i);

    // 3. Explicit consent: Alice aboard ship-a requests boarding onto docked ship-b.
    requestDockedBoarding(ctxA, {
      linkId: link.id,
      targetShipId: "ship-b",
      operationId: "board-req-1",
    });
    // Replay idempotency keeps revision at 1.
    requestDockedBoarding(ctxA, {
      linkId: link.id,
      targetShipId: "ship-b",
      operationId: "board-req-1",
    });

    const aliceView = ownDockedBoardingRequests(ctxA);
    const bobView = ownDockedBoardingRequests(ctxB);
    expect(aliceView).toHaveLength(1);
    expect(aliceView[0]).toMatchObject({
      linkId: link.id,
      sourceShipId: "ship-a",
      targetShipId: "ship-b",
      requesterCharacterId: "char-a",
      requesterName: "char-a",
      isIncoming: false,
      revision: 1n,
    });
    expect(bobView).toHaveLength(1);
    expect(bobView[0]).toMatchObject({
      linkId: link.id,
      sourceShipId: "ship-a",
      targetShipId: "ship-b",
      requesterCharacterId: "char-a",
      requesterName: "char-a",
      isIncoming: true,
      revision: 1n,
    });
    // Unrelated third party Charlie never sees private boarding requests.
    expect(ownDockedBoardingRequests(ctxC)).toEqual([]);

    // 4. Cancel authorization & CAS: Charlie denied, stale revision denied, Bob (target owner) can dismiss.
    const reqId = bobView[0].id;
    expect(() =>
      cancelDockedBoardingRequest(ctxC, {
        requestId: reqId,
        expectedRevision: 1n,
        operationId: "cancel-unauth",
      }),
    ).toThrow(/requester or target ship owner/i);
    expect(() =>
      cancelDockedBoardingRequest(ctxB, {
        requestId: reqId,
        expectedRevision: 99n,
        operationId: "cancel-stale",
      }),
    ).toThrow(/revision mismatch/i);
    cancelDockedBoardingRequest(ctxB, {
      requestId: reqId,
      expectedRevision: 1n,
      operationId: "cancel-bob",
    });
    expect(ownDockedBoardingRequests(ctxA)).toEqual([]);
    expect(ownDockedBoardingRequests(ctxB)).toEqual([]);

    // 5. Re-request after cancel produces a fresh UUID so stale controls from the prior
    // cancelled request cannot accept or decline the new request (ABA protection, #270).
    requestDockedBoarding(ctxA, {
      linkId: link.id,
      targetShipId: "ship-b",
      operationId: "board-req-2",
    });
    const req2 = ownDockedBoardingRequests(ctxB)[0];
    expect(req2).toBeDefined();
    expect(req2.id).not.toBe(reqId);
    expect(() =>
      acceptDockedBoardingRequest(ctxB, {
        requestId: reqId,
        expectedRevision: 1n,
        expectedInstanceRevision: 1n,
        expectedFlightRevision: 1n,
        durationSeconds: 600,
        operationId: "accept-stale-prior-id",
      }),
    ).toThrow(/not found/i);
    expect(() =>
      cancelDockedBoardingRequest(ctxB, {
        requestId: reqId,
        expectedRevision: 1n,
        operationId: "cancel-stale-prior-id",
      }),
    ).toThrow(/not found/i);
    expect(f.db.constructionPassengerGrant.rows).toHaveLength(0);
    // Bystander Charlie cannot accept Bob's incoming request.
    expect(() =>
      acceptDockedBoardingRequest(ctxC, {
        requestId: req2.id,
        expectedRevision: 1n,
        expectedInstanceRevision: 1n,
        expectedFlightRevision: 1n,
        durationSeconds: 600,
        operationId: "accept-unauth",
      }),
    ).toThrow(/ownership required/i);

    acceptDockedBoardingRequest(ctxB, {
      requestId: req2.id,
      expectedRevision: 1n,
      expectedInstanceRevision: 1n,
      expectedFlightRevision: 1n,
      durationSeconds: 600,
      operationId: "accept-bob-1",
    });
    // Replay idempotency is a safe no-op.
    acceptDockedBoardingRequest(ctxB, {
      requestId: req2.id,
      expectedRevision: 1n,
      expectedInstanceRevision: 1n,
      expectedFlightRevision: 1n,
      durationSeconds: 600,
      operationId: "accept-bob-1",
    });
    expect(f.db.shipDockingBoardingRequest.rows).toHaveLength(0);
    expect(ownDockedBoardingRequests(ctxB)).toEqual([]);
    expect(f.db.constructionPassengerGrant.rows).toHaveLength(1);
    expect(f.db.constructionPassengerGrant.rows[0]).toMatchObject({
      shipId: "ship-b",
      granteeId: "char-a",
      deckId: "ship-b:deck-0",
    });

    // 6. Race protection: if requester cancels or ships undock before acceptance, acceptance fails
    // without issuing any grant.
    f.db.constructionPassengerGrant.rows.length = 0;
    requestDockedBoarding(ctxA, {
      linkId: link.id,
      targetShipId: "ship-b",
      operationId: "board-req-3",
    });
    const req3 = ownDockedBoardingRequests(ctxB)[0];
    undockShip(ctxB, {
      linkId: link.id,
      expectedRevision: 2n,
      operationId: "undock-270",
    });
    expect(f.db.shipDockingBoardingRequest.rows).toHaveLength(0);
    expect(ownDockedBoardingRequests(ctxB)).toEqual([]);
    expect(() =>
      acceptDockedBoardingRequest(ctxB, {
        requestId: req3.id,
        expectedRevision: 1n,
        expectedInstanceRevision: 1n,
        expectedFlightRevision: 1n,
        durationSeconds: 600,
        operationId: "accept-after-undock",
      }),
    ).toThrow(/not found/i);
    expect(f.db.constructionPassengerGrant.rows).toHaveLength(0);

    // 7. Expiry cleanup in stepDockedShips removes expired requests and blocks late acceptance.
    const mA = f.db.shipWorldMotion.shipId.find("ship-a");
    f.db.shipWorldMotion.shipId.update({ ...mA, vx: 0, vy: 0, omega: 0 });
    const mB = f.db.shipWorldMotion.shipId.find("ship-b");
    f.db.shipWorldMotion.shipId.update({ ...mB, vx: 0, vy: 0, omega: 0 });
    requestShipDock(ctxA, {
      shipId: "ship-a",
      entryId: f.collar.id,
      targetShipId: "ship-b",
      targetEntryId: f.collar.id,
      operationId: "dock-req-270-b",
    });
    const link2 = f.db.shipDockingLink.rows[0];
    acceptShipDock(ctxB, {
      linkId: link2.id,
      expectedRevision: 1n,
      operationId: "dock-acc-270-b",
    });
    requestDockedBoarding(ctxA, {
      linkId: link2.id,
      targetShipId: "ship-b",
      operationId: "board-req-exp",
    });
    const expReq = f.db.shipDockingBoardingRequest.rows[0];
    expect(() =>
      acceptDockedBoardingRequest(f.makeCtx(f.bob, 400_000_000n), {
        requestId: expReq.id,
        expectedRevision: 1n,
        expectedInstanceRevision: 1n,
        expectedFlightRevision: 1n,
        durationSeconds: 600,
        operationId: "accept-expired",
      }),
    ).toThrow(/no longer active/i);
    expect(f.db.constructionPassengerGrant.rows).toHaveLength(0);
    stepDockedShips(f.makeCtx(f.alice, 400_000_000n));
    expect(f.db.shipDockingBoardingRequest.rows).toHaveLength(0);
  });
});
