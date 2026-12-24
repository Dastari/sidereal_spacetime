import { describe, expect, it } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { emptyLayout } from "./factory-floor-demo";
import {
  createFloor,
  damageMachineInFloor,
  MACHINE_DESTROY_DROP_SHARE,
  MACHINE_MAX_HP,
  repairMachineInFloor,
  stepFloor,
} from "./factory-floor";
import {
  factoryMachineBeamId,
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
});
