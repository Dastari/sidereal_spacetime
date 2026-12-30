import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { BODY_SIZE } from "@sidereal/content/body-size";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import { gateToWorld, gateWait } from "@sidereal/sim/jump-gate";
import {
  createGateCommand,
  gateState,
  jumpDriveHud,
  jumpGateScene,
  jumpInProgress,
  leavesSystem,
} from "./jump-gate";

const wren = prefabById("fed.s.wren")!,
  idle = { pending: false, error: "" },
  here = { x: 900, y: -400, heading: 0.6 },
  look = GATE_LOOKS.halves!;
const table = (key: string, rows: Record<string, unknown>[] = []) => ({
  iter: () => rows.values(),
  [key]: { find: (id: unknown) => rows.find((row) => row[key] === id) },
});
function world(
  at: readonly [number, number],
  phase = "standby",
  own = true,
  serverTick = 0n,
) {
  const gate = {
    systemId: "s",
    factionPaletteId: "security",
    look: "halves",
    phase: "standby",
    phaseStartedAtMicros: 0n,
    phaseDurationMicros: 6_000_000n,
    sequenceId: 1n,
    activeShipId: "",
    energyChargedMj: 40,
    energyRequiredMj: 100,
  };
  const db = {
    ownCharacterWallet: table("characterId"),
    ownCharacters: table("id", [{ id: "me", connected: true, shipId: "wren" }]),
    visibleShipMotion: table("shipId", [
      {
        shipId: "wren",
        systemId: "s",
        ...gateToWorld(here, at),
        heading: here.heading,
        vx: 0,
        vy: 0,
        serverTick,
      },
    ]),
    visibleShipDescriptions: table("shipId", [
      {
        shipId: "wren",
        publishedExteriorAssetId: prefabExteriorAssetId(wren.id),
        appearanceRevision: BigInt(wren.revision),
      },
    ]),
    visibleTransitGates: table("gateId", [
      {
        ...gate,
        ...here,
        gateId: "a",
        name: "Gate A",
        destinationGateId: "b",
        phase,
        activeShipId: phase === "standby" ? "" : own ? "wren" : "other",
      },
      {
        ...gate,
        gateId: "b",
        name: "Gate B",
        destinationGateId: "a",
        x: 5e7,
        y: 0,
        heading: 0,
      },
    ]),
  };
  return db as unknown as DbConnection["db"];
}
const front = [0, -look.waitM] as const;

it("offers the way there, then the gate, and says what is missing", () => {
  const gate = (at: readonly [number, number]) => gateState(world(at), "a");
  // A gate that is selected is told about at any distance; the nearest one only when it is near.
  expect(gate([0, -30_000])?.command?.id).toBe("fly");
  expect(gateState(world([0, -30_000]))).toBeUndefined();
  expect(gate([30, -62])).toMatchObject({
    text: "Come to the middle of the way.",
    command: undefined,
  });
  expect(gate(front)).toMatchObject({
    title: "Ready",
    leadsTo: "Gate B",
    fare: 0,
    command: { id: "open" },
  });
  const db = world([14, -look.waitM - 40]),
    wait = gateWait(here, look);
  expect(gateState(db, "a")?.command?.id).toBe("open");
  Object.assign(db, {
    ownShipAutopilot: table("shipId", [
      {
        shipId: "wren",
        active: true,
        goalX: wait.x,
        goalY: wait.y,
        stage: "Queueing",
        reason: "Waiting for a turn",
      },
    ]),
  });
  expect(gateState(db, "a")).toMatchObject({
    title: "Waiting",
    command: undefined,
    text: "Waiting for a turn.",
  });
});

it("pauses destination suggestions for this ship from alignment through arrival", () => {
  for (const phase of ["alignment", "charging", "opening", "transit", "exit"])
    expect(jumpInProgress(world(front, phase), "wren")).toBe(true);
  expect(jumpInProgress(world(front, "charging", false), "wren")).toBe(false);
  expect(jumpInProgress(world(front, "cooldown"), "wren")).toBe(false);
  const db = world(front);
  Object.assign(db, {
    visibleShipJumpDrives: table("shipId", [
      { shipId: "wren", phase: "exit", targetSystemId: "s" },
    ]),
  });
  expect(jumpInProgress(db, "wren")).toBe(true);
  expect(leavesSystem(db)).toBe(false);
});

it("knows from the order on that the ship goes to another star system", () => {
  const through = (phase: string, own: boolean, to: string) => {
    const db = world(front, phase, own);
    for (const gate of db.visibleTransitGates.iter())
      gate.destinationSystemId = to;
    return leavesSystem(db);
  };
  expect(through("alignment", true, "far")).toBe(true);
  expect(through("alignment", true, "s")).toBe(false);
  expect(through("alignment", false, "far")).toBe(false);
  expect(through("cooldown", true, "far")).toBe(false);
  const driven = (phase: string, targetSystemId: string) => {
    const db = world(front) as unknown as Record<string, unknown>;
    db.visibleShipJumpDrives = table("shipId", [
      { shipId: "wren", phase, targetSystemId },
    ]);
    return leavesSystem(db as unknown as Parameters<typeof leavesSystem>[0]);
  };
  expect(driven("charging", "far")).toBe(true);
  expect(driven("charging", "s")).toBe(false);
  // The last target stays in the row.
  expect(driven("standby", "far")).toBe(false);
});

it("names the fare, and what is missing at home", () => {
  const medium = PREFAB_SHIPS.find(({ sizeClass }) => sizeClass === "M")!,
    gate = (systemId: string, credits: bigint) => {
      const db = world(front) as unknown as Record<
        string,
        { iter(): Iterable<Record<string, unknown>> }
      >;
      for (const row of db.visibleShipDescriptions!.iter())
        Object.assign(row, {
          publishedExteriorAssetId: prefabExteriorAssetId(medium.id),
          appearanceRevision: BigInt(medium.revision),
        });
      for (const name of ["visibleTransitGates", "visibleShipMotion"])
        for (const row of db[name]!.iter()) row.systemId = systemId;
      db.ownCharacterWallet = table("characterId", [
        { characterId: "me", credits },
      ]);
      return gateState(db as unknown as Parameters<typeof gateState>[0], "a");
    };
  expect(gate(HOME_SYSTEM, 500n)?.fare).toBe(100);
  expect(gate(HOME_SYSTEM, 40n)).toMatchObject({
    text: "You need 60 more credits.",
    command: undefined,
  });
  expect(gate("far", 40n)?.command?.id).toBe("open");
});

it("lets the own ship stop the charging, and others wait", () => {
  const gate = (own: boolean) => gateState(world(front, "charging", own), "a");
  expect(gate(true)).toMatchObject({
    title: "Charging",
    command: { id: "stop" },
  });
  expect(gate(true)?.text).toContain("40 %");
  expect(gate(false)).toMatchObject({ title: "In use", command: undefined });
  // When arriving from the paired gate in exit phase, show Arriving instead of "Another ship is on its way".
  const arrivingDb = world([0, 40], "standby", false) as unknown as {
    visibleTransitGates: {
      gateId: { find(id: string): Record<string, unknown> };
    };
  };
  Object.assign(arrivingDb.visibleTransitGates.gateId.find("b"), {
    systemId: "other",
    phase: "exit",
    activeShipId: "wren",
  });
  const arrivingPanel = gateState(
    arrivingDb as unknown as Parameters<typeof gateState>[0],
    "a",
  );
  expect(arrivingPanel).toMatchObject({
    title: "Arriving",
    text: "Coming out of the gate.",
  });
  expect(arrivingPanel?.approach).toBeUndefined();
});

it("shows the jump only to the people aboard, with the light at its real distance", () => {
  expect(jumpGateScene(world(front, "charging"))?.jump).toBeUndefined();
  expect(jumpGateScene(world(front, "opening", false))?.jump).toBeUndefined();
  const before = jumpGateScene(world(front, "opening"))?.jump;
  expect(before).toMatchObject({ phase: "build-up", mouth: { radius: 32 } });
  expect(before?.mouth?.ahead).toBeCloseTo(62);
  // The gate draws the ship along first, then it is thrown: the server has it in the middle of the gate now.
  const during = jumpGateScene(world([0, 0], "transit", true, 10n))?.jump;
  expect(during).toMatchObject({ phase: "travel", length: 5.6 });
  expect(during?.mouth?.ahead).toBeCloseTo(62);
  // The walls run on without a cut when the way out opens.
  const out = jumpGateScene(world([0, 0], "exit"))?.jump;
  expect(out?.before).toBeCloseTo(during!.before! + during!.length);
});

it("tells the scene which planets stand at the other end, as the server will show them (#1637)", () => {
  const db = world(front);
  for (const gate of db.visibleTransitGates.iter())
    if (gate.gateId === "a") gate.destinationSystemId = ACUBENS.id;
  const beyond = jumpGateScene(db)?.gates.find(({ id }) => id === "a")?.beyond;
  expect(beyond).toMatchObject({ x: 5e7, y: 0 });
  expect(beyond?.bodies?.map(({ id }) => id)).toEqual(
    ACUBENS.bodies.map(({ id }) => id),
  );
  expect(beyond?.bodies).toContainEqual(
    expect.objectContaining({
      appearance: "ice-r026",
      radius: 38 * BODY_SIZE.planet,
      seed: 117,
    }),
  );
});

it("lets go of the autopilot before the gate takes the ship", async () => {
  const calls: string[] = [],
    db = world(front);
  const run = createGateCommand(
    (task) =>
      void task({
        db,
        reducers: {
          requestShipTransit: vi.fn(async (a: { gateId: string }) => {
            calls.push(`open ${a.gateId}`);
          }),
        },
      } as unknown as DbConnection),
    (point) => calls.push(point ? "fly" : "let go"),
  );
  run("open", "a");
  await Promise.resolve();
  expect(calls).toEqual(["let go", "open a"]);
});

it("shows large-ship jump drive status, fuel shortage, hyperspace moment and commands at the helm", async () => {
  const driveWorld = (over: Record<string, unknown> = {}) => {
    const drive = {
      shipId: "wren",
      own: true,
      installed: true,
      tankSize: "large",
      tankCapacityL: 280,
      fuelL: 280,
      phase: "standby",
      phaseStartedAtMicros: 0n,
      phaseDurationMicros: 5_200_000n,
      cooldownUntilMicros: 0n,
      sequenceId: 1n,
      targetSystemId: "",
      targetName: "",
      energyChargedMj: 0,
      energyRequiredMj: 30,
      powerAvailableKw: 2000,
      fuelPlannedL: 0,
      shipMassKg: 163_000,
      reasonCode: "",
      revision: 1n,
      ...over,
    };
    return {
      ownCharacterWallet: table("characterId"),
      ownCharacters: table("id", [
        { id: "me", connected: true, shipId: "wren" },
      ]),
      visibleShipMotion: table("shipId", [
        {
          shipId: "wren",
          systemId: HOME_SYSTEM,
          x: 50_000,
          y: 0,
          heading: 0,
          vx: 0,
          vy: 0,
        },
      ]),
      visibleShipDescriptions: table("shipId", [
        {
          shipId: "wren",
          publishedExteriorAssetId: prefabExteriorAssetId(wren.id),
          appearanceRevision: BigInt(wren.revision),
        },
      ]),
      visibleStations: table("stationId"),
      ownSpaceBodies: table("id"),
      visibleTransitGates: table("gateId", [
        {
          gateId: "here",
          systemId: HOME_SYSTEM,
          destinationSystemId: ACUBENS.id,
          destinationGateId: "there",
          x: 500_000,
          y: 0,
        },
        {
          gateId: "there",
          systemId: ACUBENS.id,
          x: ACUBENS.gate.x,
          y: ACUBENS.gate.y,
        },
      ]),
      visibleShipJumpDrives: table("shipId", [drive]),
    } as unknown as DbConnection["db"];
  };

  const hidden = {
    ...driveWorld(),
    visibleTransitGates: table("gateId"),
  } as unknown as DbConnection["db"];
  const panel = jumpDriveHud(hidden, true, idle);
  expect(panel?.rangeM).toBe(0);
  expect(panel?.gate?.text).toMatch(/waypoint on the map/);
  expect(panel?.gate?.command).toBeUndefined();
  expect(
    jumpDriveHud(hidden, true, idle, { x: 150_000, y: 0 })?.gate?.text,
  ).toMatch(/To Waypoint/);
  expect(
    jumpDriveHud(driveWorld({ fuelL: 40 }), true, idle)?.gate,
  ).toMatchObject({
    tone: "wait",
    command: undefined,
  });
  expect(
    jumpDriveHud(driveWorld({ fuelL: 40 }), true, idle)?.gate?.text,
  ).toMatch(/Needs \d+ l of quantum fuel\. \d+ l missing\./);

  expect(
    jumpDriveHud(driveWorld({ fuelL: 120 }), true, idle)?.gate?.text,
  ).toContain("Enough to go, not to come back.");
  expect(jumpDriveHud(driveWorld(), true, idle)?.gate).toMatchObject({
    title: "Ready",
    command: { id: "open", text: "Start jump drive" },
  });
  // Never "Ready" while the ship itself lacks something (#1208).
  const missing = (over: Record<string, unknown>) =>
    jumpDriveHud(driveWorld(over), true, idle)?.gate;
  expect(missing({ powerAvailableKw: 340 })).toMatchObject({
    title: "Not ready",
    text: expect.stringMatching(/1,500 kW.*340 kW/),
    command: undefined,
  });
  expect(missing({ tankSize: "", tankCapacityL: 0, fuelL: 0 })).toMatchObject({
    title: "Not ready",
    text: "The jump drive has no quantum fuel tank.",
  });

  expect(jumpGateScene(driveWorld({ phase: "transit" }))?.jump).toMatchObject({
    phase: "travel",
    colour: "blue",
  });
  expect(
    jumpGateScene(driveWorld({ phase: "transit" }))?.jump?.mouth,
  ).toBeUndefined();

  // The machine shows what the server says of the part and of the power, not an old refusal.
  const shown = (hp: number, energyJ: number) =>
    jumpGateScene({
      ...driveWorld({ reasonCode: "drive_damaged" }),
      ownShipComponentDamage: table("id", [
        { shipId: "wren", componentId: "warp-drive.xl.r001", hp, maxHp: 100 },
      ]),
      ownShipPower: table("shipId", [
        { shipId: "wren", generationW: 0, energyJ },
      ]),
    } as unknown as DbConnection["db"])?.drive;
  expect(shown(100, 5)).toMatchObject({ damaged: false, dark: false });
  expect(shown(40, 0)).toMatchObject({ damaged: true, dark: true });
  expect(shown(0, 5)).toMatchObject({ destroyed: true });

  const calls: string[] = [];
  let active = hidden;
  const run = createGateCommand(
    (task) =>
      void task({
        db: active,
        reducers: {
          requestShipJumpDrive: vi.fn(async (a: { targetName: string }) => {
            calls.push(`jump ${a.targetName}`);
          }),
        },
      } as unknown as DbConnection),
    (point) => calls.push(point ? "fly" : "let go"),
  );
  run("open");
  await Promise.resolve();
  expect(calls).toEqual([]);
  active = driveWorld();
  run("open");
  await Promise.resolve();
  expect(calls).toEqual(["let go", "jump Acubens"]);
});

// Last: the clock of the page only ever moves on.
it("says at the helm where the ship goes and when it arrives, also after a reload on the way", () => {
  const db = world([0, 0], "transit") as unknown as Record<
      string,
      { iter(): Iterable<Record<string, unknown>> }
    >,
    tick = BigInt(Math.round((performance.now() + 9e8) / 50)),
    began = tick * 50_000n;
  for (const row of db.visibleTransitGates!.iter())
    Object.assign(row, {
      phaseStartedAtMicros: began,
      phaseDurationMicros: 12_000_000n,
      destinationSystemId: ACUBENS.id,
    });
  // The page only knows when it began; the ship says that 5.4 seconds have passed.
  for (const row of db.visibleShipMotion!.iter()) row.serverTick = tick + 108n;
  const seen = db as unknown as Parameters<typeof gateState>[0];
  expect(gateState(seen, "a")?.text).toBe(
    "In hyperspace to Acubens. Arrival in 7 s.",
  );
  expect(jumpGateScene(seen)?.jump?.elapsed).toBeCloseTo(5.4, 0);
});

it("has one pressure wave where a ship leaves and one where it comes out, for those who are near", () => {
  let base = (performance.now() + 2e9) / 1000;
  /** The gate `a` leads to `b`, each in its own star system; the player is in `watch`. */
  const waves = (
    shipId: string,
    phase: string,
    seconds: number,
    watch = "a",
  ) => {
    const db = world([0, 0], phase, shipId === "wren") as unknown as Record<
      string,
      { iter(): Iterable<Record<string, unknown>> }
    >;
    // The clock of the page only moves on.
    const began = Math.round((base += 100) * 20);
    for (const row of db.visibleTransitGates!.iter())
      Object.assign(row, {
        systemId: row.gateId,
        phaseStartedAtMicros: BigInt(began) * 50_000n,
        phaseDurationMicros: phase === "exit" ? 1_500_000n : 12_000_000n,
      });
    for (const row of db.visibleShipMotion!.iter())
      Object.assign(row, {
        systemId: watch,
        serverTick: BigInt(began + Math.round(seconds * 20)),
      });
    const seen = jumpGateScene(
      db as unknown as Parameters<typeof jumpGateScene>[0],
    );
    return seen?.waves?.map((w) => [w.kind, w.own, Math.round(w.at * 10) / 10]);
  };
  // Aboard it is when the other space takes the ship, outside when the ship is gone, 0.4 s later.
  expect(waves("wren", "transit", 0.2)).toEqual([["leave", true, -0.2]]);
  expect(waves("other", "transit", 0.2)).toEqual([["leave", false, -0.6]]);
  expect(waves("other", "transit", 1)).toEqual([["leave", false, 0.2]]);
  expect(waves("other", "transit", 1, "b")).toEqual([]);
  // It is out half a second before it stands, and that is when the wave runs.
  expect(waves("other", "transit", 11.9, "b")).toEqual([
    ["arrive", false, -0.6],
  ]);
  // The word that the ship is out comes a little later than it: the wave does not go away until then.
  expect(waves("wren", "transit", 12.1)).toEqual([["arrive", true, -0.5]]);
  expect(waves("other", "exit", 1, "b")).toEqual([["arrive", false, 0.5]]);
  expect(waves("other", "exit", 1)).toEqual([]);
  expect(waves("wren", "exit", 1)).toEqual([["arrive", true, 0.5]]);
});

it("shows the wave of another ship's own drive, and nothing of that ship on its way", () => {
  const seen = (phase: string) => {
    const db = world([0, 0]) as unknown as Record<string, unknown>;
    const ships = [
      ...(db.visibleShipMotion as { iter(): Iterable<object> }).iter(),
      { shipId: "other", systemId: "s", x: 1000, y: -300, heading: 1 },
    ];
    db.visibleShipMotion = table("shipId", ships as Record<string, unknown>[]);
    db.visibleShipJumpDrives = table("shipId", [
      {
        ...{ shipId: "other", own: false, installed: true, sequenceId: 3n },
        // Later than every time before: the phase begins now.
        phaseStartedAtMicros: BigInt(
          Math.round((performance.now() + 4e9) * 1000),
        ),
        ...{ phase, phaseDurationMicros: 1_500_000n },
      },
    ]);
    return jumpGateScene(db as unknown as DbConnection["db"])!;
  };
  const away = seen("transit");
  expect(away.gone).toEqual(["other"]);
  expect(away.waves).toMatchObject([
    { kind: "leave", drive: true, own: false, x: 1000, y: -300, heading: 1 },
  ]);
  expect(away.jump).toBeUndefined();
  const back = seen("exit");
  expect(back.gone).toEqual([]);
  expect(back.waves).toMatchObject([{ kind: "arrive", shipId: "other" }]);
});

it("keeps the wave of the own drive while the new place of the ship is not known", () => {
  const db = world([0, 0], "standby", true) as unknown as Record<
    string,
    unknown
  >;
  const wave = (elapsed: number) => {
    db.visibleShipJumpDrives = table("shipId", [
      {
        ...{ shipId: "wren", own: true, installed: true, sequenceId: 4n },
        phaseStartedAtMicros: BigInt(
          Math.round((performance.now() + 6e9 + elapsed) * 1000),
        ),
        ...{ phase: "exit", phaseDurationMicros: 1_500_000n },
      },
    ]);
    const waves = jumpGateScene(db as unknown as DbConnection["db"])?.waves;
    return waves?.map(({ kind, own, x, y }) => ({ kind, own, x, y }));
  };
  const before = wave(0);
  expect(before).toMatchObject([{ kind: "arrive", own: true }]);
  db.visibleShipMotion = table("shipId", []);
  db.visibleStations = table("stationId", []);
  expect(wave(100)).toEqual(before);
});

it("commits the destination system bodies while an own gate jump is active", () => {
  const db = world([0, 0], "charging") as unknown as Record<
    string,
    { iter(): Iterable<Record<string, unknown>> }
  >;
  const [origin] = [...db.visibleTransitGates!.iter()];
  const dest = {
    ...origin,
    gateId: "b",
    systemId: ACUBENS.id,
    destinationGateId: "a",
    destinationSystemId: origin!.systemId,
    activeShipId: "",
    phase: "standby",
    x: 500,
    y: -200,
  };
  origin!.destinationGateId = "b";
  origin!.destinationSystemId = ACUBENS.id;
  db.visibleTransitGates = table("gateId", [origin!, dest]) as unknown as {
    iter(): Iterable<Record<string, unknown>>;
  };
  const seen = jumpGateScene(db as unknown as DbConnection["db"]);
  expect(seen?.beyond).toMatchObject({
    committed: true,
    x: 500,
    y: -200,
  });
  expect(seen?.beyond?.bodies?.length).toBeGreaterThan(0);
});
