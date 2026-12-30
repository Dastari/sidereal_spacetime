import { describe, expect, test } from "vitest";
import {
  attackTargetSpaceKey,
  buildAttackQueueHud,
  eligibleAttackCandidates,
  hitTestAttackBox,
} from "./attack-queue";

function mockTable<T extends Record<string, any>>(key: string, rows: T[]) {
  const map = new Map(rows.map((r) => [r[key], r]));
  return {
    iter: () => map.values(),
    [key]: { find: (id: string) => map.get(id) },
  };
}

describe("client attack-queue hit-test and HUD projection", () => {
  const observer = {
    shipId: "own-ship",
    systemId: "sys-1",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    pose: "helm" as const,
  };

  test("filters to visible hostile/attacking contacts and excludes own, friendly, beaten, towed, and dark contacts", () => {
    const db: any = {
      visibleShipMotion: mockTable("shipId", [
        { shipId: "own-ship", systemId: "sys-1", x: 0, y: 0, vx: 0, vy: 0 },
        { shipId: "pirate-1", systemId: "sys-1", x: 100, y: 0, vx: 0, vy: 0 },
        {
          shipId: "pirate-beaten",
          systemId: "sys-1",
          x: 120,
          y: 0,
          vx: 0,
          vy: 0,
        },
        { shipId: "friendly-1", systemId: "sys-1", x: 90, y: 10, vx: 0, vy: 0 },
        {
          shipId: "dark-hostile",
          systemId: "sys-1",
          x: 150,
          y: 0,
          vx: 0,
          vy: 0,
        },
        {
          shipId: "towed-pirate",
          systemId: "sys-1",
          x: 130,
          y: 0,
          vx: 0,
          vy: 0,
        },
        {
          shipId: "attacker-indie",
          systemId: "sys-1",
          x: 200,
          y: 0,
          vx: 0,
          vy: 0,
        },
      ]),
      visibleOwnStations: mockTable("shipId", []),
      ownPirateNotices: mockTable("shipId", [
        { shipId: "pirate-beaten", stage: "beaten" },
        { shipId: "attacker-indie", stage: "attack" },
      ]),
      visibleShipTows: mockTable("shipId", [{ shipId: "towed-pirate" }]),
      ownScannerContacts: mockTable("shipId", [
        {
          shipId: "pirate-1",
          sourceId: "own-ship",
          hostile: true,
          atWar: false,
        },
        {
          shipId: "pirate-beaten",
          sourceId: "own-ship",
          hostile: true,
          atWar: false,
        },
        {
          shipId: "friendly-1",
          sourceId: "own-ship",
          hostile: false,
          atWar: false,
        },
        {
          shipId: "dark-hostile",
          sourceId: "own-ship",
          hostile: true,
          atWar: false,
        },
        {
          shipId: "towed-pirate",
          sourceId: "own-ship",
          hostile: true,
          atWar: false,
        },
      ]),
      visibleShipsRunningDark: mockTable("shipId", [
        { shipId: "dark-hostile", dark: true },
      ]),
      visibleShipMountTraces: mockTable("key", []),
      ownIncomingMissiles: mockTable("shipId", []),
      visibleMissiles: mockTable("id", []),
      ownFactions: mockTable("id", []),
      visibleStations: mockTable("stationId", []),
    };

    const candidates = eligibleAttackCandidates(db, observer, 10_000);
    expect(candidates.map((c) => c.targetId)).toEqual([
      "pirate-1",
      "attacker-indie",
    ]);
  });

  test("hit-tests genuinely visible screen frames inside Ctrl-drag box and ignores off-screen/gone contacts", () => {
    const candidates = [
      {
        targetId: "far-pirate",
        key: "space:ship:far-pirate",
        x: 600,
        y: 0,
        distanceM: 600,
      },
      {
        targetId: "near-pirate",
        key: "space:ship:near-pirate",
        x: 250,
        y: 0,
        distanceM: 250,
      },
      {
        targetId: "hidden-pirate",
        key: "space:ship:hidden-pirate",
        x: 100,
        y: 0,
        distanceM: 100,
      },
      {
        targetId: "outside-box",
        key: "space:ship:outside-box",
        x: 180,
        y: 0,
        distanceM: 180,
      },
    ];

    const hits = hitTestAttackBox(
      { x: 100, y: 100, w: 300, h: 200 },
      { width: 1000, height: 600 },
      candidates,
      () => [
        { x: 0.25, y: 0.3, size: 0.04 }, // (250, 180) inside box
        { x: 0.2, y: 0.25, size: 0.04 }, // (200, 150) inside box
        "gone", // not genuinely visible
        { x: 0.85, y: 0.25, size: 0.03 }, // (850, 150) outside box
      ],
    );

    expect(hits).toEqual(["near-pirate", "far-pirate"]);
    expect(attackTargetSpaceKey("near-pirate")).toBe("space:ship:near-pirate");
    expect(attackTargetSpaceKey("station:st-1")).toBe("space:station:st-1");
  });

  test("builds HUD model with active target, next target, remaining count, and assigned guns", () => {
    const db: any = {
      ownShipAttackQueue: mockTable("shipId", [
        {
          shipId: "own-ship",
          activeTargetId: "pirate-1",
          targetIds: ["pirate-1", "pirate-2", "pirate-3"],
          assignedMounts: ["guns-a", "guns-b"],
          status: "Engaging",
          lastNote: "Added 3 targets",
          updatedMicros: 1_000_000n,
        },
      ]),
      visibleShipDescriptions: mockTable("shipId", [
        { shipId: "pirate-1", displayName: "Jackal Alpha" },
        { shipId: "pirate-2", displayName: "Jackal Beta" },
      ]),
      visibleShipMotion: mockTable("shipId", [
        { shipId: "pirate-1", systemId: "sys-1", x: 300, y: 400 },
        { shipId: "pirate-2", systemId: "sys-1", x: 800, y: 0 },
      ]),
      visibleStations: mockTable("stationId", []),
    };

    const hud = buildAttackQueueHud(db, "own-ship", "sys-1", { x: 0, y: 0 });
    expect(hud).toEqual({
      active: { id: "pirate-1", name: "Jackal Alpha", distance: "500 m" },
      next: { id: "pirate-2", name: "Jackal Beta", distance: "800 m" },
      remainingCount: 2,
      total: 3,
      status: "Engaging",
      assignedCount: 2,
      note: "Added 3 targets",
    });
  });
});
