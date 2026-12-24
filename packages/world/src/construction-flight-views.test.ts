import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => ({
  t: {
    row: (name: string, fields: unknown) => ({ name, fields }),
    string: () => ({ primaryKey: () => ({ primaryKey: true }) }),
    u64: () => ({}),
    f64: () => ({}),
    bool: () => ({}),
  },
}));
import {
  ownAuthoredFlights,
  ownAuthoredFlightPhysics,
  ownAuthoredFlightActuators,
  ownAuthoredFlightFittings,
  ownAuthoredFlightPowerFittings,
  hasAcceptedAuthoredFlight,
  authoredFlightProjection,
  authoredFlightFittingProjection,
  authoredFlightPowerFittingProjection,
  type FlightViewContext,
} from "./construction-flight-views";
function fixture() {
  const owner = Identity.fromString("1".repeat(64)),
    foreign = Identity.fromString("2".repeat(64));
  const a = { id: "actor", owner, connected: true, shipId: "ship" };
  const binding = {
    shipId: "ship",
    instanceId: "ship",
    owner,
    deckId: "deck",
    stationId: "station",
    instanceRevision: 1n,
    revision: 2n,
    blueprintSha256: "source",
    definitionId: "definition",
    definitionSha256: "hash",
    lifecycle: "active",
  };
  const bindings = [binding];
  let review: any = {
    owner,
    visitId: "visit",
    instanceId: "ship",
    deckId: "deck",
    reviewAdmissionRevision: 8n,
  };
  let seat: any;
  const visit = {
      characterId: "actor",
      visitId: "visit",
      revision: 2n,
      instanceId: "ship",
      deckId: "deck",
    },
    admission = {
      owner,
      characterId: "actor",
      systemId: "system",
      shipId: "ship",
      revision: 8n,
    },
    instance = {
      id: "ship",
      owner,
      revision: 1n,
      workspaceId: "review",
      blueprintSha256: "source",
    };
  const rows = Array.from({ length: 10 }, (_, i) => ({
    id: `device${i}`,
    shipId: "ship",
    placedObjectId: `part${i}`,
    sourceDeviceId: `source${i}`,
    kind: i ? "actuator" : "computer",
    installed: true,
    powered: true,
    availability: 1,
    definitionRevision: 1,
    revision: 1n,
    definitionId: "definition",
  }));
  const actors = [a];
  const switches: { deviceId: string; enabled: boolean }[] = [];
  const ctx: FlightViewContext = {
    sender: owner,
    db: {
      gameShipAccess: { shipId: { find: () => undefined } },
      constructionDeck: {
        id: { find: () => ({ id: "deck", instanceId: "ship" }) },
      },
      ship: { id: { find: () => ({ id: "ship", owner, name: "Ship" }) } },
      shipWorldMotion: {
        shipId: { find: () => ({ shipId: "ship", systemId: "system" }) },
      },
      authSession: {
        by_owner: {
          filter: () => [{ game: true, expiresMicros: 999999999999n }],
        },
      },
      retiredIdentity: { source: { find: () => undefined } },
      character: { by_owner: { filter: () => actors } },
      constructionFlightBinding: {
        shipId: { find: (id) => bindings.find((b) => b.shipId === id) },
        by_owner: { filter: () => bindings },
      },
      constructionFlightFitting: { by_ship: { filter: () => rows } },
      shipDeviceSwitch: { by_ship: { filter: () => switches } },
      shipPowerDevice: { id: { find: (id) => ({ mountId: "mount:" + id }) } },
      constructionLocation: { characterId: { find: () => visit } },
      constructionFlightReview: { characterId: { find: () => review } },
      worldAdmission: { characterId: { find: () => admission } },
      constructionInstance: { id: { find: () => instance } },
      station: {
        id: {
          find: () => ({
            id: "station",
            shipId: "ship",
            operational: true,
            occupantId: seat ? "actor" : "foreign-private",
          }),
        },
      },
      constructionPilotSeat: { characterId: { find: () => seat } },
    },
  };
  return {
    ctx,
    a,
    actors,
    binding,
    bindings,
    rows,
    switches,
    visit,
    admission,
    instance,
    foreign,
    setReview: (v: any) => (review = v),
    setSeat: (v: any) => (seat = v),
  };
}
test("keyed minimal status distinguishes active installation from explicit accepted flight", () => {
  const f = fixture();
  expect((authoredFlightProjection as any).fields.shipId.primaryKey).toBe(true);
  expect((authoredFlightFittingProjection as any).fields.id.primaryKey).toBe(
    true,
  );
  const row = ownAuthoredFlights(f.ctx)[0];
  expect(row).toMatchObject({
    active: true,
    flightAdmitted: true,
    stationRevision: 2n,
    visitId: "visit",
    visitRevision: 2n,
    admissionRevision: 8n,
    seatState: "none",
  });
  expect(Object.keys(row).sort()).toEqual(
    [
      "shipId",
      "stationId",
      "stationRevision",
      "deckId",
      "lifecycle",
      "revision",
      "active",
      "flightAdmitted",
      "visitId",
      "visitRevision",
      "admissionRevision",
      "seatState",
      "seatRevision",
    ].sort(),
  );
  f.setReview(undefined);
  expect(ownAuthoredFlights(f.ctx)[0]).toMatchObject({
    active: true,
    flightAdmitted: false,
  });
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
});
test("accepted membership requires current own visit, deck, instance and admission; ambiguous/disconnected account denies", () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => (f.visit.visitId = "stale"),
    (f: ReturnType<typeof fixture>) => (f.visit.deckId = "other"),
    (f: ReturnType<typeof fixture>) => f.admission.revision++,
    (f: ReturnType<typeof fixture>) => f.instance.revision++,
    (f: ReturnType<typeof fixture>) => (f.instance.owner = f.foreign),
    (f: ReturnType<typeof fixture>) => (f.admission.owner = f.foreign),
  ]) {
    const f = fixture();
    change(f);
    expect(hasAcceptedAuthoredFlight(f.ctx, f.a)).toBe(false);
    expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
    expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
  }
  const f = fixture();
  f.a.connected = false;
  expect(ownAuthoredFlights(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
  f.a.connected = true;
  f.actors.push({ ...f.a, id: "second" });
  expect(ownAuthoredFlights(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
});
test("only own safe seat recovery scalar is exposed; pending survives loss of operational state", () => {
  const f = fixture();
  f.setSeat({
    owner: f.ctx.sender,
    stationId: "station",
    shipId: "ship",
    deckId: "deck",
    revision: 4n,
    recoveryRequested: true,
    recoveryReason: "private-debug-payload",
  });
  f.binding.lifecycle = "installed-dormant";
  expect(ownAuthoredFlights(f.ctx)[0]).toMatchObject({
    active: false,
    flightAdmitted: true,
    seatState: "recovery-pending",
    seatRevision: 4n,
  });
  expect(Object.values(ownAuthoredFlights(f.ctx)[0])).not.toContain(
    "private-debug-payload",
  );
  f.setSeat({
    owner: f.foreign,
    stationId: "station",
    shipId: "ship",
    revision: 5n,
  });
  expect(ownAuthoredFlights(f.ctx)[0].seatState).toBe("none");
});
test("existing fitting view retains its original five-field wire schema while the additive view exposes power", () => {
  const f = fixture();
  const rows = ownAuthoredFlightFittings(f.ctx);
  const originalFields = [
    "id",
    "shipId",
    "placedObjectId",
    "sourceDeviceId",
    "kind",
  ];
  expect(Object.keys((authoredFlightFittingProjection as any).fields)).toEqual(
    originalFields,
  );
  expect(
    Object.keys((authoredFlightPowerFittingProjection as any).fields),
  ).toEqual([...originalFields, "powered"]);
  expect(rows).toHaveLength(10);
  expect(rows[1]).toEqual({
    id: "device1",
    shipId: "ship",
    placedObjectId: "part1",
    sourceDeviceId: "source1",
    kind: "actuator",
  });
  expect(Object.keys(rows[1])).toEqual(originalFields);
  expect(ownAuthoredFlightPowerFittings(f.ctx)[1]).toEqual({
    ...rows[1],
    powered: true,
  });
  f.rows[1].powered = false;
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual(rows);
  expect(ownAuthoredFlightPowerFittings(f.ctx)[1]).toEqual({
    ...rows[1],
    powered: false,
  });
  // A switch covers every nozzle of its engine and nothing else.
  f.rows[1].powered = true;
  f.rows[2].sourceDeviceId = "mount-main#reverser";
  f.rows[3].sourceDeviceId = "mount-main";
  f.switches.push(
    { deviceId: "main", enabled: false },
    { deviceId: "other", enabled: true },
  );
  expect(
    ownAuthoredFlightPowerFittings(f.ctx)
      .filter((r) => !r.powered)
      .map((r) => r.id),
  ).toEqual(["device2", "device3"]);
  f.rows[0].sourceDeviceId = f.rows[1].sourceDeviceId;
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
  f.rows[0].sourceDeviceId = "source0";
  f.rows.push({ ...f.rows[0], id: "extra" });
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
});
test("both fitting views reject foreign rows and expose no private operational or definition fields", () => {
  const f = fixture();
  const row = ownAuthoredFlightPowerFittings(f.ctx)[0];
  expect(Object.keys(row)).toEqual([
    "id",
    "shipId",
    "placedObjectId",
    "sourceDeviceId",
    "kind",
    "powered",
  ]);
  f.rows[0].shipId = "foreignship";
  expect(ownAuthoredFlightFittings(f.ctx)).toEqual([]);
  expect(ownAuthoredFlightPowerFittings(f.ctx)).toEqual([]);
});
test("owner index results are checked and bounded; no foreign flight or unbounded mappings", () => {
  const f = fixture();
  f.bindings.push({ ...f.binding, shipId: "foreignship", owner: f.foreign });
  expect(ownAuthoredFlights(f.ctx)).toHaveLength(1);
  for (let i = 0; i < 64; i++)
    f.bindings.push({ ...f.binding, shipId: `ship${i}` });
  expect(ownAuthoredFlights(f.ctx)).toEqual([]);
});

test("compiled physics rejection is owner-visible before admission; actuator mounts stay owner-admitted only", () => {
  const f = fixture();
  let pending = false;
  const compiled: any = {
    shipId: "ship",
    revision: 2n,
    status: "ready",
    reason: "",
    massKg: 1234,
    centerX: 1,
    centerY: 2,
    inertiaKgM2: 4567,
    envelopeJson: "{}",
    definitionHash: "physical-v1",
    actuatorsJson: JSON.stringify([
      {
        id: "device1",
        definitionId: "prefab-component:ion-drive.xl",
        rotation: 0,
        availability: 1,
        maxThrustN: 142_500,
        placedObjectId: "part1",
        x: 3,
        y: 4,
        nozzleX: 3,
        nozzleY: 3.5,
        height: 1,
        exhaustX: 0,
        exhaustY: -1,
      },
    ]),
  };
  const ctx = {
    ...f.ctx,
    db: {
      ...f.ctx.db,
      constructionFlightCompiled: { shipId: { find: () => compiled } },
      constructionFlightDirty: {
        shipId: { find: () => (pending ? { shipId: "ship" } : undefined) },
      },
      shipEnginesShown: { shipId: { find: () => ({ percent: [50] }) } },
      shipRunningOrder: { shipId: { find: () => ({ engines: ["device1"] }) } },
    },
  };
  expect(ownAuthoredFlightPhysics(ctx)[0]).toMatchObject({
    massKg: 1234,
    centerX: 1,
    centerY: 2,
    status: "ready",
  });
  // Legacy compiled envelopes gain the same limit without exposing fittings
  // or mutating the saved row.
  expect(JSON.parse(ownAuthoredFlightPhysics(ctx)[0].envelopeJson)).toEqual({
    cruiseSpeed: 200,
  });
  expect(compiled.envelopeJson).toBe("{}");
  expect(ownAuthoredFlightActuators(ctx)).toEqual([
    {
      id: "device1",
      shipId: "ship",
      placedObjectId: "part1",
      x: 3,
      y: 4,
      nozzleX: 3,
      nozzleY: 3.5,
      height: 1,
      exhaustX: 0,
      exhaustY: -1,
      throttle: 0.5,
    },
  ]);
  pending = true;
  expect(ownAuthoredFlightPhysics(ctx)[0].reason).toBe(
    "flight-compilation-pending",
  );
  expect(ownAuthoredFlightActuators(ctx)).toEqual([]);
  pending = false;
  compiled.status = "rejected";
  compiled.reason = "missing-physical-definition";
  f.setReview(undefined);
  expect(ownAuthoredFlightPhysics(ctx)[0].reason).toBe(
    "missing-physical-definition",
  );
  expect(ownAuthoredFlightActuators(ctx)).toEqual([]);
  f.a.owner = f.foreign;
  expect(ownAuthoredFlightPhysics({ ...ctx, sender: f.foreign })).toEqual([]);
  expect(ownAuthoredFlightActuators({ ...ctx, sender: f.foreign })).toEqual([]);
});
