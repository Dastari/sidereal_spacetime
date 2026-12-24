import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import { gateToWorld } from "@sidereal/sim/jump-gate";
import { createGateCommand, gatePanel, jumpGateScene } from "./jump-gate";

const wren = prefabById("fed.s.wren")!,
  idle = { pending: false, error: "" },
  here = { x: 900, y: -400, heading: 0.6 },
  look = GATE_LOOKS.halves!;
const table = (key: string, rows: Record<string, unknown>[] = []) => ({
  iter: () => rows.values(),
  [key]: { find: (id: unknown) => rows.find((row) => row[key] === id) },
});
function world(at: readonly [number, number], phase = "standby", own = true) {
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
  // The server has the ship in the middle of the gate now.
  const during = jumpGateScene(world([0, 0], "transit"))?.jump;
  expect(during).toMatchObject({ phase: "travel", length: 6 });
  expect(during?.mouth?.ahead).toBeCloseTo(62);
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
