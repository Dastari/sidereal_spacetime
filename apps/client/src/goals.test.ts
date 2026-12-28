import { expect, it } from "vitest";
import type { QuestView } from "@sidereal/canvas-ui/talk";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabShipSystems } from "@sidereal/sim/prefab-ship-systems";
import { plannedControls } from "./ship-builder/controls";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { miningParts, nextGoal, withGoal, type Means } from "./goals";

const catalog = defaultPrefabComponentCatalog(),
  shipOf = (id: string) => ({ doc: prefabById(id)!, catalog }),
  WREN = shipOf("fed.s.wren-plan");
const poor: Means = {
  stations: [{ planId: "keystone" }],
  credits: 500,
  chits: { balance: 20, earned: 20 },
  betterGun: false,
  ship: WREN,
};
const armed = { ...poor, betterGun: true };

it("never advertises a counter without its station in the player's view", () => {
  for (const stations of [[], [{ planId: "tumbe" }]]) {
    expect(nextGoal({ ...poor, stations })).toBeUndefined();
    expect(nextGoal({ ...armed, stations, credits: 9000 })).toBeUndefined();
  }
});

it("names one goal at a time, says when it can be paid, and drops what the player has", () => {
  expect(nextGoal(poor)).toMatch(
    /^Next goal: a better gun, 20 of \d+ Chits from Orion Crest jobs/,
  );
  const rich = { balance: 90, earned: 90 };
  expect(nextGoal({ ...poor, chits: rich })).toMatch(
    /can pay for a better gun/,
  );
  // Read on another station too, so it says where this person is.
  expect(
    nextGoal({ ...poor, stations: [{ planId: "keystone", name: "Keystone" }] }),
  ).toMatch(/ on KEYSTONE\.$/i);
  // Bought and put away: the money that is gone tells it.
  const laser =
    /^Next goal: a small computer core for the mining laser, 500 of [\d,]+ cr/;
  expect(nextGoal({ ...poor, chits: { balance: 5, earned: 90 } })).toMatch(
    laser,
  );
  expect(nextGoal(armed)).toMatch(laser);
  // One core is left, so the counter asks more, and the goal says the same.
  const cost = (at: Means) =>
      Number(
        nextGoal(at)!
          .match(/of ([\d,]+) cr/)![1]!
          .replace(",", ""),
      ),
    row = {
      shopId: "power",
      definitionId: "part.computer-core.sm",
      ...{ quality: "common", quantity: 1, sinceMicros: 0n },
    };
  expect(cost({ ...armed, shelves: [row] })).toBeGreaterThan(cost(armed));
  // A counter that does not serve them is no goal.
  expect(nextGoal({ ...poor, chits: undefined })).toMatch(laser);
  expect(nextGoal({ ...armed, credits: 9_000 })).toMatch(
    /^You can pay for a small computer core for the mining laser\. The SHIP HALL/,
  );
  expect(nextGoal({ ...armed, ship: undefined })).toBeUndefined();
  const miner = { ...armed, ship: shipOf("cry.m.shard-plan") };
  expect(nextGoal(miner)).toBeUndefined();
  const next = { xpHave: 2300, xpNeed: 10_000, canClaim: false },
    plans = (highestPlan: "S" | "M") =>
      ({ highestPlan, next }) as unknown as Means["plans"];
  expect(nextGoal({ ...miner, plans: plans("S") })).toBe(
    "Next goal: the plan for medium ships, 2,300 of 10,000 experience.",
  );
  expect(nextGoal({ ...miner, plans: plans("M") })).toBeUndefined();
});
it("names all that a small ship needs: with these parts the yard takes the order", () => {
  for (const id of ["fed.s.wren-plan", "au.s.lumen", "rj.s.jackal"]) {
    const ship = shipOf(id);
    let doc = ship.doc;
    const parts = [...miningParts(ship)];
    if (id === "fed.s.wren-plan")
      expect(parts).toEqual([
        "mining-laser.sm",
        "radiator.sm",
        "computer-core.sm",
      ]);
    for (const what of parts.reverse()) {
      const spots = Array.from({ length: 18 * 12 }, (_, i) => [
        i % 18,
        Math.floor(i / 18) - 6,
      ]);
      const placed = spots
        .map((at) =>
          editVessel(
            doc,
            [{ do: "place", id: what, what, at } as VesselCommand],
            { catalog, profile: PLAYER_PROFILE },
          ),
        )
        .find((e) => e.ok && !newBuildProblem(ship.doc, e.document, catalog));
      expect(placed, `${what} on ${id}`).toBeTruthy();
      if (placed?.ok) doc = placed.document;
      expect(plannedControls(doc, catalog.revision).add).toBe(0);
      if (id === "fed.s.wren-plan" && what !== "mining-laser.sm")
        expect(miningParts({ doc, catalog }).at(-1)).toBe(
          what === "computer-core.sm" ? "radiator.sm" : "mining-laser.sm",
        );
    }
  }
});
it("warns about the same ninth control as the systems page", () => {
  const { doc } = WREN;
  const proposed = {
    ...doc,
    mounts: [
      ...doc.mounts,
      ...["radiator.sm", "mining-laser.sm"].map((component, i) => ({
        ...doc.mounts[0]!,
        id: "test-" + i,
        component,
      })),
    ],
  };
  const plan = plannedControls(proposed, catalog.revision);
  expect(plan).toMatchObject({
    text: "9 of 8",
    advice: "Add a Computer core SM",
  });
  const { report } = compilePrefabShipSystems(proposed, catalog.revision);
  expect(
    report.issues.find((i) => i.code === "control-slots-exceeded")?.severity,
  ).toBe("warning");
});
it("keeps goals beside work, ideas and unhurried freight", () => {
  const quest = (id: string, idea?: true) => ({ id, idea }) as QuestView,
    ids = (quests: QuestView[], goal?: string) =>
      withGoal(quests, goal).map((q) => q.id);
  expect(ids([quest("haul:1")], "Save")).toEqual(["haul:1", "goal"]);
  expect(ids([{ ...quest("haul:1"), leftS: 120 }], "Save")).toEqual(["haul:1"]);
  expect(ids([{ ...quest("haul:1"), ready: true }], "Save")).toEqual([
    "haul:1",
  ]);
  expect(ids([], "Save")).toEqual(["goal"]);
  expect(ids([quest("idea", true)], "Save")).toEqual(["idea", "goal"]);
  expect(ids([quest("work:somebody")], "Save")).toHaveLength(2);
  expect(ids([quest("first-job")], "Save")).toEqual(["first-job"]);
  expect(ids([])).toEqual([]);
});
