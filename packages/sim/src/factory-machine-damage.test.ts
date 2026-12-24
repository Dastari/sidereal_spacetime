import { describe, expect, it } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { emptyLayout } from "./factory-floor-demo";
import {
  applyScheduledMachineRepairs,
  createFloor,
  damagedMachinesInFloorState,
  damageMachineInFloor,
  MACHINE_DESTROY_DROP_SHARE,
  MACHINE_MAX_HP,
  machineRepairPatchKits,
  nextScheduledRepairMicros,
  repairMachineInFloor,
  STATION_MACHINE_REPAIR_MS,
  stepFloor,
} from "./factory-floor";
import {
  factoryMachineBeamId,
  HULL_IMPACT_MACHINE_RADIUS_M,
  hullImpactMachineHits,
  lineBeamObjects,
  parseFactoryMachineBeamId,
} from "./factory-line-designs";

function sampleFloor() {
  const catalog = manufacturingCatalog();
  const layout = {
    ...emptyLayout(6, 6),
    machines: [
      {
        id: "smelter-1",
        facility: "smelter" as const,
        size: "sm" as const,
        x: 2,
        y: 2,
        turns: 0 as const,
      },
    ],
  };
  return createFloor(catalog, layout, { "smelter-1": "iron-ingot" }, {});
}

describe("factory machine shot damage and destruction (#700)", () => {
  it("encodes and parses machine beam object IDs safely even with colons in lineId", () => {
    const id = factoryMachineBeamId("ship-1/built:cargo-0", "m-1");
    expect(parseFactoryMachineBeamId(id)).toEqual({
      lineId: "ship-1/built:cargo-0",
      machineId: "m-1",
    });
    expect(parseFactoryMachineBeamId("factory:line:beam-0")).toBeUndefined();

    const floor = sampleFloor();
    const beams = lineBeamObjects(
      "ship-1/built:cargo-0",
      floor.state.layout,
      [10, 20],
    );
    expect(
      beams.some(
        (b) => b.id === "factory:ship-1/built:cargo-0:machine:smelter-1",
      ),
    ).toBe(true);
  });

  it("pauses work on damage while keeping the in-progress batch, and resumes after repair", () => {
    const floor = sampleFloor();
    const plant = floor.state.plants["smelter-1"]!;
    const recipe = floor.catalog.get("iron-ingot")!.recipe!;
    for (const [id, n] of Object.entries(recipe.inputs))
      plant.input[id] = n * 2;

    // Step 2 seconds (40 ticks) so smelter starts a job.
    for (let i = 0; i < 40; i++) stepFloor(floor);
    expect(plant.job).toBeDefined();
    const remainingBefore = plant.job!.remainingMs;

    const hit = damageMachineInFloor(floor, "smelter-1", 40, {
      "iron-ingot": 10,
    });
    expect(hit).toEqual({
      applied: 40,
      destroyed: false,
      hp: MACHINE_MAX_HP.sm - 40,
      maxHp: MACHINE_MAX_HP.sm,
      dropped: {},
    });
    expect(floor.state.status["smelter-1"]).toBe("damaged");
    expect(floor.state.broken).toContain("smelter-1");

    // Work stays paused while damaged.
    for (let i = 0; i < 40; i++) stepFloor(floor);
    expect(plant.job!.remainingMs).toBe(remainingBefore);

    // Repair resumes right where it stopped.
    const repaired = repairMachineInFloor(floor, "smelter-1");
    expect(repaired).toEqual({ repaired: true, maxHp: MACHINE_MAX_HP.sm });
    expect(floor.state.broken).toBeUndefined();
    expect(floor.state.health).toBeUndefined();
    for (let i = 0; i < 20; i++) stepFloor(floor);
    expect(plant.job!.remainingMs).toBeLessThan(remainingBefore);
  });

  it("destroys the machine at 0 HP, loses the in-progress batch, and drops resting + build materials", () => {
    const floor = sampleFloor();
    const plant = floor.state.plants["smelter-1"]!;
    const recipe = floor.catalog.get("iron-ingot")!.recipe!;
    for (const [id, n] of Object.entries(recipe.inputs))
      plant.input[id] = n * 2;
    plant.output["iron-ingot"] = 2;

    // Start a batch (escrows inputs into plant.job).
    for (let i = 0; i < 40; i++) stepFloor(floor);
    expect(plant.job).toBeDefined();
    const restingInputs = { ...plant.input };

    const buildCost = { "iron-ingot": 12, "copper-ingot": 5 };
    const hit = damageMachineInFloor(
      floor,
      "smelter-1",
      MACHINE_MAX_HP.sm + 10,
      buildCost,
    );
    expect(hit?.destroyed).toBe(true);
    expect(floor.state.plants["smelter-1"]).toBeUndefined();
    expect(floor.state.layout.machines).toHaveLength(0);
    // Resting materials + floor(50% of build cost); job.escrow is NOT dropped.
    expect(hit?.dropped).toEqual({
      ...restingInputs,
      "iron-ingot":
        2 + Math.floor(buildCost["iron-ingot"] * MACHINE_DESTROY_DROP_SHARE),
      "copper-ingot": Math.floor(
        buildCost["copper-ingot"] * MACHINE_DESTROY_DROP_SHARE,
      ),
    });
  });

  it("requires 1 patch kit per started 120 HP missing (sm 1, md 2, lg 4, xl 5)", () => {
    const catalog = manufacturingCatalog();
    for (const [size, expectedFull] of [
      ["sm", 1],
      ["md", 2],
      ["lg", 4],
      ["xl", 5],
    ] as const) {
      const layout = {
        ...emptyLayout(8, 8),
        machines: [
          {
            id: "m",
            facility: "smelter" as const,
            size,
            x: 1,
            y: 1,
            turns: 0 as const,
          },
        ],
      };
      const floor = createFloor(catalog, layout, { m: "iron-ingot" }, {});
      expect(machineRepairPatchKits(floor, "m")).toBe(0);
      floor.state.health = { m: 0 };
      floor.state.broken = ["m"];
      expect(machineRepairPatchKits(floor, "m"), size).toBe(expectedFull);
    }
    // Partial HP boundary: md (240 HP) missing 120 -> 1 kit, missing 121 -> 2 kits.
    const mdLayout = {
      ...emptyLayout(8, 8),
      machines: [
        {
          id: "m",
          facility: "smelter" as const,
          size: "md" as const,
          x: 1,
          y: 1,
          turns: 0 as const,
        },
      ],
    };
    const md = createFloor(catalog, mdLayout, { m: "iron-ingot" }, {});
    md.state.health = { m: 120 };
    expect(machineRepairPatchKits(md, "m")).toBe(1);
    md.state.health = { m: 119 };
    expect(machineRepairPatchKits(md, "m")).toBe(2);
  });

  it("keeps public station machines damaged at 0 HP and restores them automatically after 10 minutes", () => {
    const floor = sampleFloor();
    const startMs = 5_000_000;
    const hit = damageMachineInFloor(
      floor,
      "smelter-1",
      MACHINE_MAX_HP.sm + 50,
      { "iron-ingot": 10 },
      { keepDestroyed: true, nowMs: startMs },
    );
    expect(hit).toEqual({
      applied: MACHINE_MAX_HP.sm,
      destroyed: false,
      hp: 0,
      maxHp: MACHINE_MAX_HP.sm,
      dropped: {},
      repairAtMs: startMs + STATION_MACHINE_REPAIR_MS,
    });
    expect(floor.state.plants["smelter-1"]).toBeDefined();
    expect(floor.state.layout.machines).toHaveLength(1);
    expect(floor.state.status["smelter-1"]).toBe("damaged");
    expect(floor.state.broken).toContain("smelter-1");
    expect(nextScheduledRepairMicros(floor)).toBe(
      BigInt(startMs + STATION_MACHINE_REPAIR_MS) * 1000n,
    );

    // Before 10 minutes: stays damaged.
    expect(
      applyScheduledMachineRepairs(
        floor,
        startMs + STATION_MACHINE_REPAIR_MS - 1,
      ),
    ).toBe(false);
    expect(floor.state.broken).toContain("smelter-1");

    // At 10 minutes: station restores it automatically to full HP.
    expect(
      applyScheduledMachineRepairs(floor, startMs + STATION_MACHINE_REPAIR_MS),
    ).toBe(true);
    expect(floor.state.broken).toBeUndefined();
    expect(floor.state.health).toBeUndefined();
    expect(floor.state.repairAtMs).toBeUndefined();
    expect(nextScheduledRepairMicros(floor)).toBeUndefined();
  });

  it("maps penetrating hull impacts to nearby machines with distance falloff and ignores distant ones (#422)", () => {
    const layout = {
      machines: [
        {
          id: "near",
          facility: "smelter" as const,
          size: "sm" as const,
          x: 1.5,
          y: 2.5,
          turns: 0 as const,
        },
        {
          id: "far",
          facility: "smelter" as const,
          size: "sm" as const,
          x: 12.5,
          y: 2.5,
          turns: 0 as const,
        },
      ],
    };
    const origin: [number, number] = [-10, -10];
    // `smelter` sm at (1.5, 2.5) covers cells x=0..2 (west edge at layout x=0 -> ship x=-10).
    // Impact 1.75 m west of the footprint edge -> 50% falloff at default 3.5 m radius.
    const hits = hullImpactMachineHits(
      layout,
      origin,
      [-10 - HULL_IMPACT_MACHINE_RADIUS_M / 2, -10 + 2.5],
      100,
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.machineId).toBe("near");
    expect(hits[0]!.distanceM).toBeCloseTo(HULL_IMPACT_MACHINE_RADIUS_M / 2, 5);
    expect(hits[0]!.damage).toBe(50);

    // Impact directly on the footprint -> full penetrating damage.
    expect(hullImpactMachineHits(layout, origin, [-8.5, -7.5], 60)).toEqual([
      { machineId: "near", distanceM: 0, damage: 60 },
    ]);

    // Beyond radius -> no hit.
    expect(
      hullImpactMachineHits(
        layout,
        origin,
        [-10 - HULL_IMPACT_MACHINE_RADIUS_M - 0.1, -7.5],
        200,
      ),
    ).toEqual([]);
  });

  it("lists damaged machines with layout centre and scaled patch-kit cost for repair drones (#422)", () => {
    const catalog = manufacturingCatalog();
    const layout = {
      ...emptyLayout(10, 10),
      machines: [
        {
          id: "sm-1",
          facility: "smelter" as const,
          size: "sm" as const,
          x: 2,
          y: 3,
          turns: 0 as const,
        },
        {
          id: "md-1",
          facility: "smelter" as const,
          size: "md" as const,
          x: 6,
          y: 3,
          turns: 0 as const,
        },
      ],
    };
    const floor = createFloor(
      catalog,
      layout,
      { "sm-1": "iron-ingot", "md-1": "iron-ingot" },
      {},
    );
    expect(
      damagedMachinesInFloorState(floor.state.layout, floor.state),
    ).toEqual([]);

    damageMachineInFloor(floor, "sm-1", 40);
    damageMachineInFloor(floor, "md-1", 150);
    expect(
      damagedMachinesInFloorState(floor.state.layout, floor.state),
    ).toEqual([
      {
        machineId: "md-1",
        hp: 90,
        maxHp: 240,
        hpRatio: 90 / 240,
        kits: 2,
        x: 6.5,
        y: 3.5,
      },
      {
        machineId: "sm-1",
        hp: 80,
        maxHp: 120,
        hpRatio: 80 / 120,
        kits: 1,
        x: 2.5,
        y: 3.5,
      },
    ]);
  });
});
