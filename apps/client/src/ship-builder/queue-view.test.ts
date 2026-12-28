/**
 * Focused client tests for the five Ship Hall build-queue UI states (#986):
 * 1. not enough material (confirm step blocked, sources & shortage shown)
 * 2. running (now, next, time left, drones at work + repair-drone flights)
 * 3. paused (plain-words pause reason, Cancel with refund terms, drones stopped)
 * 4. done (queue completes -> ship panel returns to editable order view, no active drone flights)
 * 5. cancelled (clicking Cancel invokes cancel action and disables the button)
 */
import { describe, expect, it, vi } from "vitest";
import { partMaterials } from "@sidereal/content/ship-materials";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { createShipDesign } from "./design";
import {
  queueChange,
  queueConfirmView,
  queuePanelView,
  type ShipBuildQueueRow,
} from "./queue-view";
import { queueRepairBays } from "./queue-bays";
import { orderView, shelfGroups, swapGroups } from "./view";

const catalog = prefabComponentCatalogFor("ship-components-v1@1");

function designWithSecondBunk() {
  const design = createShipDesign(WREN_PLAN, catalog);
  expect(design.takeOut("locker-a")).toEqual([]);
  expect(design.takeOut("locker-b")).toEqual([]);
  design.lift("table");
  design.point([6.3, 1.45]);
  expect(design.place()).toEqual([]);
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  expect(design.place()).toEqual([]);
  return design;
}

const baseQueue = (
  over: Partial<ShipBuildQueueRow> = {},
): ShipBuildQueueRow => ({
  shipId: "ship-wren-1",
  stationId: "keystone",
  droneTier: "small",
  droneCount: 4,
  currentStep: 1,
  totalSteps: 4,
  currentLabel: "Crew bunk SM",
  nextLabel: "Move Table for two",
  remainingSeconds: 18,
  currentTargetJson: JSON.stringify([1.2, -0.5, 1.85]),
  stepStartedMicros: 1_000_000_000n,
  stepFinishesMicros: 1_030_000_000n,
  workSecondsUsed: 12,
  status: "active",
  statusReason: "",
  revision: 2n,
  ...over,
});

describe("Ship Hall build queue UI states (#986)", () => {
  it("only reports the end of work on the ship that was being watched", () => {
    const job = baseQueue();
    expect(queueChange(job, "other", undefined)).toBeUndefined();
    expect(
      queueChange(job, "other", baseQueue({ shipId: "other", revision: 3n })),
    ).toBeUndefined();
    expect(queueChange(job, job.shipId, baseQueue({ currentStep: 2 }))).toBe(
      "changed",
    );
    expect(queueChange(job, job.shipId, undefined)).toBe("ended");
  });

  it("shows the part needed for an upgrade on the shelf and when swapping (#2089)", () => {
    const design = createShipDesign(
      WREN_PLAN,
      prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION),
    );
    const queue = {
      ownPart: (id: string) => (id === "part.radiator.t2.md" ? 1 : 0),
    };
    const upgrades = ["radiator.t2.md", "radiator.t3.md"];
    const radiator = design.pieces.find((p) => p.what === "radiator.md")!;
    design.startSwap(radiator.id, upgrades);
    for (const groups of [
      swapGroups(design, undefined, queue),
      shelfGroups(design, undefined, queue),
    ]) {
      const parts = groups.flatMap((group) => group.parts);
      expect(
        upgrades.map((id) => parts.find((p) => p.id === id)?.price),
      ).toEqual(["Yours", "Need 1 part"]);
    }
  });

  it("not enough material: shows required/at-hand sources, time, Start building, and blocks with missing item", () => {
    const design = designWithSecondBunk();
    const bunkMats = partMaterials("crew-bunk.sm", 145);
    const [firstMat, firstQty] = Object.entries(bunkMats)[0]!;
    const confirm = queueConfirmView(design, {
      materialSources: {
        [firstMat]: { station: 2, crates: 3, inventory: 0 },
      },
      droneCount: 4,
      droneSource: "station",
    });

    expect(confirm.reviewPatch.acceptLabel).toBe("Queue and wait");
    expect(confirm.reviewPatch.note?.title).toContain("unused material");
    expect(confirm.reviewPatch.totalLabel).toBe("Build time");
    expect(confirm.totalTimeText).toMatch(/\d+\s*(s|min)/);
    expect(confirm.reviewPatch.balanceLabel).toBe("Drones");
    expect(confirm.dronesText).toBe("4 basic (station)");
    expect(confirm.missingReason).toMatch(/Waiting for \d+ .+ — .+/);
    // Shows plain-words where to get the missing material and how many are short, in red.
    const matLine = confirm.lines.find((l) => l.tone === "danger");
    expect(matLine).toBeDefined();
    expect(matLine!.price).toBe(`5 of ${firstQty}`);
    expect(matLine!.detail).toMatch(/buy at|smelt|press|craft|mine/i);

    // In queue mode the parts list shows material, never credits, and COMES OUT names returned material.
    const groups = shelfGroups(design, undefined, { ownPart: () => 0 });
    const allPrices = groups.flatMap((g) => g.parts.map((p) => p.price));
    expect(allPrices.every((p) => !/\bcr\b/.test(p))).toBe(true);
    const changes = orderView(design, () => ({
      credits: 0,
      own: {},
      bought: [],
      back: {},
      missing: [],
    })).changes;
    const removedLocker = changes.find(
      (c) => c.group === "Comes out" && /locker/i.test(c.label),
    );
    expect(removedLocker?.after).toMatch(/\d+\s+[a-z]/);
    expect(removedLocker?.after).not.toBe("Its material");
  });

  it("names the shop that has a missing part ready-made, until the player owns one", () => {
    const design = designWithSecondBunk(),
      offer = () => ({ price: 1030, left: 2, shop: "Ship Hall" });
    const first = (sources = {}) =>
      queueConfirmView(design, { materialSources: sources }, undefined, offer)
        .lines[0]!;
    expect(first()).toEqual({
      label: expect.stringMatching(/bunk/i),
      detail: "Sold ready-made: Ship Hall",
      price: "1,030 cr",
    });
    const owned = { station: 1, crates: 0, inventory: 0 };
    expect(first({ "part.crew-bunk.sm": owned }).price).toBe("1 of 1");
  });

  it("offers a finished part from a different docked ship before recommending the shop", () => {
    const confirm = queueConfirmView(
      designWithSecondBunk(),
      {},
      undefined,
      () => ({ price: 1030, left: 2, shop: "Ship Hall" }),
      [
        {
          shipId: "other",
          name: "Wren",
          materialSources: {
            "part.crew-bunk.sm": { station: 2, crates: 1, inventory: 0 },
          },
        },
      ],
    );
    expect(confirm.lines[0]?.detail).toBe("Aboard WREN");
    expect(confirm.bring).toMatchObject({
      fromShipId: "other",
      quantity: 1,
      definitionId: "part.crew-bunk.sm",
    });
    expect(confirm.reviewPatch.subtitle).toMatch(/WREN to station freight/);
  });
  it("points to an advanced part aboard another ship without a second line telling you to buy it", () => {
    const design = createShipDesign(
      WREN_PLAN,
      prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION),
    );
    const radiator = design.pieces.find((p) => p.what === "radiator.md")!;
    const id = "radiator.t2.md";
    design.startSwap(radiator.id, [id]);
    const offer = swapGroups(design, undefined, {
      ownPart: () => 0,
      aboard: () => "Wren",
    });
    expect(offer[0]?.parts.find((p) => p.id === id)?.price).toBe("Aboard WREN");
    expect(design.swapFor(id)).toEqual([]);
    const confirm = queueConfirmView(design, {}, undefined, undefined, [
      {
        shipId: "other",
        name: "Wren",
        materialSources: {
          "part.radiator.t2.md": { station: 0, crates: 1, inventory: 0 },
        },
      },
    ]);
    expect(confirm.bring?.definitionId).toBe("part.radiator.t2.md");
    const rows = confirm.lines.filter((l) => /radiator/i.test(l.label));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toBe("Aboard WREN");
  });
  it("identifies the local drone bay and its working level on a player station", () => {
    const job = baseQueue({
      stationId: "",
      droneTier: "common",
      droneCount: 2,
      currentTargetJson: JSON.stringify({ target: [1, 2, 3], droneLevel: 3 }),
    });
    const view = queuePanelView(job, 1_010_000_000n, { cancel: vi.fn() });
    expect(view.order.prices).toContainEqual({
      label: "Drones",
      price: "2 Common Lv 3 (drone bay)",
    });
  });

  it("running: shows now, next, time left, drones at work, Cancel, and active repair-drone flights", () => {
    const q = baseQueue();
    const cancel = vi.fn();
    const view = queuePanelView(q, 1_010_000_000n, { cancel });

    expect(view.order.heading).toBe("Building");
    expect(view.order.prices).toEqual([
      { label: "Now", price: "Crew bunk SM" },
      { label: "Next", price: "Move Table for two" },
      { label: "Pieces", price: "2 of 4" },
      { label: "Drones", price: "4 basic (station)" },
    ]);
    expect(view.order.totalLabel).toBe("Time left");
    // 20 s left on current step + 18 s remaining = 38 s
    expect(view.order.total).toBe("38 s");
    expect(view.order.label).toBe("Cancel build");
    expect(view.order.danger).toBe(true);
    expect(view.notice.detail).toContain(
      "Cancel to recover unused material. Finished work stays.",
    );
    expect(view.notice.detail).not.toContain("—");

    const bays = queueRepairBays([q], 12_500, 1_010_000_000n);
    expect(bays).toHaveLength(1);
    expect(bays[0]!.shipId).toBe("ship-wren-1");
    expect(bays[0]!.buildStageJson).toBeTruthy();
    const flights = JSON.parse(bays[0]!.dronesJson) as {
      slot: number;
      phase: string;
      position: [number, number, number];
      workMs: number;
      carryingPiece?: boolean;
    }[];
    expect(flights).toHaveLength(4);
    expect(
      flights.every((f) =>
        ["outbound", "welding", "return", "charging", "docked"].includes(
          f.phase,
        ),
      ),
    ).toBe(true);
  });

  it("paused: shows plain-words pause reason, Cancel with refund note, and stops active drone flights", () => {
    const q = baseQueue({
      stationId: "",
      droneCount: 2,
      status: "paused_no_power",
      statusReason: "Drone bay has no power",
    });
    const view = queuePanelView(q, 1_010_000_000n, { cancel: vi.fn() });

    expect(view.order.heading).toBe("Build paused");
    expect(view.order.total).toBe("Paused");
    expect(view.notice.tone).toBe("warning");
    expect(view.notice.title).toBe("Build paused");
    expect(view.notice.detail).toContain("Drone bay has no power");
    expect(view.notice.detail).toContain(
      "Cancel to recover unused material. Finished work stays.",
    );
    const fresh = queuePanelView(q, 1_010_000_000n, { cancel: vi.fn() }, true);
    expect(fresh.notice.detail).toContain("You get everything back");
    expect(fresh.notice.detail).not.toContain("Finished work stays");
    // Drones stop welding when the queue is paused; the piece stays as far as it is built.
    const [bay] = queueRepairBays([q], 12_500);
    expect(JSON.parse(bay!.dronesJson)).toEqual([]);
    expect(JSON.parse(bay!.buildStageJson!)).toMatchObject({ paused: true });
  });

  it("done: when queue finishes and clears, no active build drones remain and confirm shows ready when stocked", () => {
    expect(queueRepairBays([], 15_000)).toEqual([]);
    const design = designWithSecondBunk();
    const bunkMats = partMaterials("crew-bunk.sm", 145);
    const stocked = Object.fromEntries(
      Object.entries(bunkMats).map(([id, qty]) => [
        id,
        { station: qty, crates: 0, inventory: 0 },
      ]),
    );
    const confirm = queueConfirmView(design, {
      materialSources: stocked,
      droneCount: 4,
      droneSource: "station",
    });
    expect(confirm.missingReason).toBeUndefined();
    expect(confirm.reviewPatch.acceptLabel).toBe("Start building");
  });

  it("cancelled: invoking Cancel build calls the cancel action and disables while request is in flight", () => {
    const q = baseQueue();
    const cancel = vi.fn();
    const active = queuePanelView(q, 1_010_000_000n, { cancel });
    active.order.review?.();
    expect(cancel).toHaveBeenCalledTimes(1);

    const cancelling = queuePanelView(q, 1_010_000_000n, {
      cancel,
      pending: true,
    });
    expect(cancelling.order.label).toBe("Cancelling...");
    expect(cancelling.order.review).toBeUndefined();
  });
});
