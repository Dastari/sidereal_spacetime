import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  PREFAB_OBJECT_PREFIX,
  prefabObjectDetails,
  prefabObjectName,
  prefabShipOf,
} from "./prefab-objects";

const catalog = defaultPrefabComponentCatalog();
const FED_WREN = PREFAB_SHIPS.find((p) => p.id === "fed.s.wren")!;
const stat = (s: ReturnType<typeof prefabObjectDetails>, label: string) =>
  s?.stats.find((row) => row.label === label)?.value;

describe("prefab object details", () => {
  it("reads the trusted prefab binding of a construction document only", () => {
    const json = JSON.stringify(prefabConstructionDocument(FED_WREN, catalog));
    expect(prefabShipOf(json)?.doc.id).toBe("fed.s.wren");
    expect(prefabShipOf(JSON.stringify({ layout: {} }))).toBeUndefined();
    expect(prefabShipOf("{not json")).toBeUndefined();
  });

  it("shows the owner the catalog stats and live state of the reactor and drives", () => {
    const reactor = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
      FED_WREN,
      catalog,
      "owner",
      { shipId: "ship-1", powerFittings: [] },
      { localX: 0, localY: 0 },
    )!;
    expect(reactor.name).toMatch(/reactor/i);
    expect(stat(reactor, "Size class")).toBe("MD");
    expect(stat(reactor, "Power output")).toMatch(/MW|kW/);
    expect(stat(reactor, "Mass")).toMatch(/t$/);
    expect(stat(reactor, "Location")).toBe("ENGINE");
    expect(stat(reactor, "Signature grade")).toBe("Civilian");
    const dish = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:sensor",
      FED_WREN,
      catalog,
      "owner",
      { shipId: "ship-1" },
    );
    expect(stat(dish, "Scan limit")).toBe("3000 m · 90°");
    expect(stat(dish, "Sensitivity")).toBe("100%");
    expect(stat(reactor, "State")).toBe("Installed");
    expect(reactor.distance).toBeGreaterThan(0);
    const driveOf = (powered: boolean) =>
      prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + "mount:main-s",
        FED_WREN,
        catalog,
        "owner",
        {
          shipId: "ship-1",
          powerFittings: [
            { kind: "actuator", sourceDeviceId: "mount-main-s", powered },
          ],
          throttles: [{ actuatorId: "ship-1:mount-main-s", throttle: 0.5 }],
        },
      )!;
    const drive = driveOf(true);
    // The same name as its row in the ship systems window.
    expect(drive.name).toBe("Starboard main drive");
    expect(stat(drive, "Model")).toBe("Thrust block SM");
    expect(stat(driveOf(false), "State")).toBe("Switched off");
    expect(stat(drive, "Thrust")).toMatch(/kN$/);
    expect(stat(drive, "State")).toBe("Switched on");
    expect(stat(drive, "Throttle")).toBe("50%");
    expect(stat(drive, "Location")).toBe("Hull face");
  });

  it("shows the owner a hit component's live hp and damage state", () => {
    const core = (
      damage: {
        hp: number;
        state: string;
        performance: number;
      }[],
    ) =>
      prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + "mount:core",
        FED_WREN,
        catalog,
        "owner",
        {
          shipId: "ship-1",
          damage: damage.map((d) => ({
            ...d,
            objectId: "mount:core",
            maxHp: 80,
          })),
        },
      )!;
    expect(stat(core([]), "Condition")).toBe("Pristine");
    expect(stat(core([]), "Integrity")).toBe("80 / 80 hp · armour 3");
    const hit = core([{ hp: 31.5, state: "damaged", performance: 0.5 }]);
    expect(stat(hit, "Integrity")).toBe("32 / 80 hp · armour 3");
    expect(stat(hit, "Condition")).toBe("Damaged · 50% function");
    const gone = core([{ hp: 0, state: "destroyed", performance: 0 }]);
    expect(stat(gone, "State")).toBe("Destroyed");
    expect(prefabObjectName(FED_WREN, catalog, "mount:core")).toMatch(/core/i);
  });

  it("describes bunks, furniture and doors", () => {
    const bunk = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:bunk",
      FED_WREN,
      catalog,
      "owner",
    )!;
    expect(stat(bunk, "Berths")).toBeDefined();
    const locker = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "socket:bunks:0",
      FED_WREN,
      catalog,
      "owner",
    )!;
    expect(locker.name).toBe("Wall Locker");
    expect(locker.category).toBe("Furniture");
    expect(stat(locker, "Collision")).toBe("Solid");
    const door = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "door:d-bridge",
      FED_WREN,
      catalog,
      "owner",
    )!;
    expect(door.name).toBe("Sliding door");
    expect(stat(door, "State")).toBe("Automatic");
    const hatch = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "door:airlock",
      FED_WREN,
      catalog,
      "owner",
    )!;
    expect(stat(hatch, "State")).toBe("Unknown");
    for (const state of [
      "Locked",
      "Closed · Unlocked",
      "Open · Field active",
      "Cycling",
      "Blocked",
    ]) {
      const detail = prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + "door:airlock",
        FED_WREN,
        catalog,
        "passenger",
        { doorReadings: new Map([["airlock", state]]) },
      );
      expect(stat(detail, "State")).toBe(state);
    }
  });

  it("gives a passenger only what is visibly installed, and nothing without access", () => {
    const reactor = prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
      FED_WREN,
      catalog,
      "passenger",
      // Even if live rows were supplied, a passenger view never reads them.
      {
        shipId: "s",
        powerFittings: [
          { kind: "actuator", sourceDeviceId: "mount-reactor", powered: true },
        ],
      },
    )!;
    expect(reactor.stats.map((s) => s.label)).toEqual([
      "Size class",
      "Location",
    ]);
    expect(reactor.status).toMatch(/owner/);
    expect(
      prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + "mount:reactor",
        FED_WREN,
        catalog,
        undefined,
      ),
    ).toBeUndefined();
    expect(
      prefabObjectDetails("native-part", FED_WREN, catalog, "owner"),
    ).toBeUndefined();
    expect(
      prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + "mount:nope",
        FED_WREN,
        catalog,
        "owner",
      ),
    ).toBeUndefined();
  });
});

it("only offers the current nearby isolator on the owning ship and pins its revision", () => {
  const device = {
    shipId: "A",
    mountId: "reactor",
    deviceId: "D",
    reachable: true,
    enabled: true,
    revision: 1n,
  };
  const actions = (
    switches: (typeof device)[],
    access: "owner" | "passenger" = "owner",
  ) =>
    prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
      FED_WREN,
      catalog,
      access,
      { shipId: "A", switches },
    )!.actions;
  expect(actions([])).toEqual([]);
  expect(actions([device], "passenger")).toEqual([]);
  expect(actions([{ ...device, shipId: "B" }])).toEqual([]);
  expect(actions([{ ...device, mountId: "drive" }])).toEqual([]);
  expect(actions([device])[0].label).toBe("Switch off");
  expect(actions([{ ...device, enabled: false }])[0].label).toBe("Switch on");
  expect(actions([{ ...device, revision: 2n }])[0].id).not.toBe(
    actions([device])[0].id,
  );
});

it("shows a refitted bay, work, supply and revision-bound recall only to its owner", () => {
  const bay = {
    canTransfer: false,
    shipId: "ship",
    deviceId: "dev",
    mountId: "mount:rad-a",
    componentId: "drone-bay.md",
    enabled: true,
    revision: 1n,
    manufacturing: "repair-drone",
    remainingMs: 30100,
    patches: 4,
    dronesJson: '[{"phase":"welding"}]',
  };
  const read = (access: "owner" | "passenger", row = bay) =>
    prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + bay.mountId,
      FED_WREN,
      catalog,
      access,
      { shipId: "ship", repairBays: [row] },
    )!;
  const details = read("owner");
  expect(details.name).toContain("Drone bay");
  expect(stat(details, "Building drone")).toBe("31 s");
  expect(stat(details, "Deployed")).toBe("1");
  expect(stat(details, "Patch kits")).toBe("4");
  expect(details.actions[0].label).toContain("Recall");
  expect(details.actions[1]).toMatchObject({
    id: "repair-stock",
    enabled: false,
  });
  expect(read("owner", { ...bay, canTransfer: true }).actions[1].enabled).toBe(
    true,
  );
  expect(read("owner", { ...bay, revision: 2n }).actions[0].id).not.toBe(
    details.actions[0].id,
  );
  expect(read("passenger").actions).toEqual([]);
  expect(read("owner", { ...bay, shipId: "other" }).actions).toEqual([]);
});

it("keeps both Bastion switches visible with independent permission and casing distance", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.l.bastion")!;
  const device = {
    shipId: "A",
    mountId: "reactor",
    deviceId: "D",
    enabled: true,
    reachable: true,
    revision: 1n,
  };
  const inspect = (id: string) =>
    prefabObjectDetails(
      PREFAB_OBJECT_PREFIX + "mount:" + id,
      doc,
      catalog,
      "owner",
      {
        shipId: "A",
        switches: [
          device,
          {
            ...device,
            mountId: "reactor-2",
            deviceId: "B",
            enabled: false,
            reachable: false,
          },
        ],
      },
      { localX: 0.22, localY: -12.85 },
    )!;
  const lg = inspect("reactor");
  expect(lg.distance).toBeCloseTo(1.53, 2);
  expect(lg.actions[0]).toMatchObject({ label: "Switch off", enabled: true });
  const md = inspect("reactor-2");
  expect(md.distance).toBeCloseTo(2.52, 2);
  expect(md.actions[0]).toMatchObject({ label: "Switch on", enabled: false });
});
