import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import { gateToWorld } from "@sidereal/sim/jump-gate";
import {
  createGateCommand,
  gatePanel,
  jumpGateScene,
  nearerPanel,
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
  const panel = (at: readonly [number, number]) =>
    gatePanel(world(at), true, idle);
  expect(panel([0, -30_000])).toBeUndefined();
  expect(gatePanel(world(front), false, idle)).toBeUndefined();
  expect(panel([0, -5000])?.gate?.command?.id).toBe("fly");
  expect(panel([30, -62])?.gate).toMatchObject({
    text: "Come to the middle of the way.",
    command: undefined,
  });
  expect(panel(front)?.gate).toMatchObject({
    title: "Ready",
    text: "Leads to Gate B. Free.",
    command: { id: "open" },
  });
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
      return gatePanel(
        db as unknown as Parameters<typeof gatePanel>[0],
        true,
        idle,
      )?.gate;
    };
  expect(gate(HOME_SYSTEM, 500n)?.text).toContain("100 credits");
  expect(gate(HOME_SYSTEM, 40n)).toMatchObject({
    text: "You need 60 more credits.",
    command: undefined,
  });
  expect(gate("far", 40n)?.command?.id).toBe("open");
});

it("opens in front of the gate although a station is near", () => {
  const station = (rangeM: number, phase = "") => ({
      ...gatePanel(world(front), true, idle)!,
      ...{ station: "Outpost", rangeM, phase, gate: undefined },
    }),
    shown = (rangeM: number, phase?: string, jump?: string) =>
      nearerPanel(
        station(rangeM, phase),
        gatePanel(world(front, jump), true, idle),
      );
  expect(shown(1126)?.gate?.command?.id).toBe("open");
  expect(shown(20)?.station).toBe("Outpost");
  expect(shown(1126, "assigned")?.station).toBe("Outpost");
  expect(shown(1126, "assigned", "charging")?.gate?.title).toBe("Charging");
});

it("lets the own ship stop the charging, and others wait", () => {
  const gate = (own: boolean) =>
    gatePanel(world(front, "charging", own), true, idle)?.gate;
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
  const arrivingPanel = gatePanel(
    arrivingDb as unknown as Parameters<typeof gatePanel>[0],
    true,
    idle,
  );
  expect(arrivingPanel?.gate).toMatchObject({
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
  run("open");
  await Promise.resolve();
  expect(calls).toEqual(["let go", "open a"]);
});

it("shows large-ship jump drive status, fuel shortage, hyperspace moment and commands in the gate panel", async () => {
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
      visibleTransitGates: table("gateId"),
      visibleShipJumpDrives: table("shipId", [drive]),
    } as unknown as DbConnection["db"];
  };

  expect(gatePanel(driveWorld({ fuelL: 40 }), true, idle)?.gate).toMatchObject({
    tone: "wait",
    command: undefined,
  });
  expect(gatePanel(driveWorld({ fuelL: 40 }), true, idle)?.gate?.text).toMatch(
    /Needs \d+ l of quantum fuel\. \d+ l missing\./,
  );

  expect(
    gatePanel(driveWorld({ fuelL: 120 }), true, idle)?.gate?.text,
  ).toContain("Enough to go, not to come back.");
  expect(gatePanel(driveWorld(), true, idle)?.gate).toMatchObject({
    title: "Ready",
    command: { id: "open", text: "Start jump drive" },
  });
  // Never "Ready" while the ship itself lacks something (#1208).
  const missing = (over: Record<string, unknown>) =>
    gatePanel(driveWorld(over), true, idle)?.gate;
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
  const run = createGateCommand(
    (task) =>
      void task({
        db: driveWorld(),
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
  const seen = db as unknown as Parameters<typeof gatePanel>[0];
  expect(gatePanel(seen, true, idle)?.gate?.text).toBe(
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
