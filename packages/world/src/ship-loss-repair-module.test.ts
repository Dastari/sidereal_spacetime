/** Broken ships and how one person alone gets them going again (#422), on the real module. */
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { ARMOUR_HP } from "@sidereal/sim/structure-strike";
import { applyShipStrike } from "./ship-strike";
import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { PATCHED_PART_SHARE } from "@sidereal/sim/hand-repair";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import * as worldModule from "./index";
import { damageCharacter, damageComponent } from "./combat-damage";
import { isHelmBroken } from "./helm-damage";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { isShipLost } from "./ship-lost";
import { placeInStationRoom, returnToShip } from "./station-plan-host";
import { stepRescueSuits } from "./rescue-suit";
import { shipMotionOf } from "./ship-motion";
import { saveFuel, tanksOf } from "./ship-running";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { TOW_MICROS } from "./ship-tow";
import { repairMount } from "./ship-mount-repair";
import { applyShipVoxelDamage } from "./ship-voxel-damage";

function wren() {
  const w = createWorldTestContext({ rngSeed: 422 });
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("loss-owner"),
    { characterId, shipId } = w.enterPlayer(session, "Alone"),
    { db } = w.harness;
  w.stepWorldTicks(2);
  const binding = shipPrefabBinding(db as never, shipId)!;
  const act = (run: (ctx: any) => void) =>
    w.harness.withReducerTx(session.auth, run);
  const server = (run: (ctx: any) => void) =>
    w.harness.withReducerTx(w.operatorAuth, run);
  return {
    ...w,
    db,
    session,
    characterId,
    shipId,
    act,
    server,
    parts: (kind: string) =>
      binding.doc.mounts
        .filter((m) => m.component.startsWith(kind))
        .map((m) => `mount:${m.id}`),
    destroy: (ids: readonly string[]) =>
      server((ctx) => {
        for (const id of ids) damageComponent(ctx, shipId, id, 1e6, false);
      }),
    hp: (id: string) =>
      db.shipComponentDamage.id.find(`${shipId}|${id}`) ?? undefined,
    standAt: (x: number, y: number) =>
      server((ctx) => {
        const row = ctx.db.character.id.find(characterId);
        ctx.db.character.id.update({ ...row, localX: x, localY: y });
      }),
    /** The middle of a part, in the frame of the ship. */
    middle(id: string) {
      const { min, max } = prefabShipObjects(binding.doc, binding.catalog).find(
        (o) => o.id === id,
      )!;
      const [a, , b] = planRectToShip(binding.doc, [
        min[0],
        min[1],
        max[0],
        max[1],
      ]) as [number, number][];
      return [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2] as const;
    },
    start: (targetId: string, withKits = false) =>
      act((ctx) =>
        worldModule.startHandRepair(ctx, { targetId, withKits } as never),
      ),
    ended: () => db.handRepairEnd.characterId.find(characterId)?.outcome,
  };
}

test("a ship without its reactor is lost only when nobody aboard can patch it", () => {
  const s = wren(),
    [reactor] = s.parts("reactor.");
  s.destroy(s.parts("reactor."));
  expect(isShipLost({ db: s.db } as never, s.shipId)).toBe(false);
  expect([...s.db.salvageContainer.iter()]).toHaveLength(0);

  // Too far away, then near; the work is lost when they walk off, and nothing was paid.
  const [x, y] = s.middle(reactor!);
  s.standAt(x + 40, y);
  expect(() => s.start(reactor!)).toThrow(/Move within/);
  s.standAt(x, y);
  s.start(reactor!);
  s.standAt(x + 1, y);
  s.stepWorldTicks(1);
  expect(s.ended()).toBe("moved");
  expect(s.hp(reactor!)!.hp).toBe(0);

  s.standAt(x, y);
  s.start(reactor!);
  s.stepWorldTicks(11, 1_000_000n);
  expect(s.hp(reactor!)!.hp).toBe(0);
  s.stepWorldTicks(2, 1_000_000n);
  expect(s.ended()).toBe("done");
  const { hp, maxHp, performance } = s.hp(reactor!)!;
  expect(hp).toBeCloseTo(maxHp * PATCHED_PART_SHARE);
  expect(performance).toBe(0.5);
  // A full repair needs material, and they have none.
  expect(() => s.start(reactor!)).toThrow(/patch kits/);
  expect(() => s.start(reactor!, true)).toThrow(/patch kit/);
});

test("the death of the last one aboard loses the ship, and its wreck is there for others", () => {
  const s = wren();
  s.destroy(s.parts("reactor."));
  s.server((ctx) => void damageCharacter(ctx, s.characterId, 1e6));
  expect(
    [...s.db.salvageContainer.iter()].filter(
      (c) => c.kind === "ship_wreck" && c.sourceId === s.shipId,
    ),
  ).toHaveLength(1);
});

test("a destroyed helm answers again once it is patched", () => {
  const s = wren(),
    [helm] = s.parts("console.navigation.");
  expect(isHelmBroken(s.db as never, s.shipId)).toBe(false);
  s.destroy([helm!]);
  expect(isHelmBroken(s.db as never, s.shipId)).toBe(true);
  s.standAt(...s.middle(helm!));
  s.start(helm!);
  s.stepWorldTicks(13, 1_000_000n);
  expect(isHelmBroken(s.db as never, s.shipId)).toBe(false);
});

test("a patch closes a hole in the hull, without material and only just", () => {
  const s = wren();
  s.server((ctx) =>
    applyShipVoxelDamage(ctx, s.shipId, {
      deckIndex: 0,
      x: 1,
      y: 1,
      z: 1.2,
      radiusM: 0.1,
      damage: 1,
      maxCells: 4,
    }),
  );
  const open = [...s.db.shipVoxelDamage.by_ship.filter(s.shipId)]
    .filter((c) => c.integrity === 0)
    .map((c) => c.id);
  const cell = (id: string) => s.db.shipVoxelDamage.id.find(id)!;
  expect(open.length).toBeGreaterThan(0);
  s.standAt(1, 1);
  for (const id of open) {
    if (cell(id).integrity > 0) continue;
    s.start(id);
    s.stepWorldTicks(6, 1_000_000n);
  }
  expect(
    open.every((id) => cell(id).integrity > 0 && cell(id).integrity < 0.1),
  ).toBe(true);
});

test("everybody near sees the holes and the lost outside parts, and nothing of the inside", () => {
  const s = wren(),
    [reactor] = s.parts("reactor."),
    seen = () =>
      worldModule.visibleShipWounds(
        s.harness.viewContext(s.session.auth) as never,
      ) as unknown as { shipId: string; wounds: string }[];
  s.destroy([reactor!]);
  expect(seen()).toEqual([]);
  const part = shipPrefabBinding(s.db as never, s.shipId)!.doc.mounts.find(
    (m) => m.attach === "top",
  )!;
  s.destroy([`mount:${part.id}`]);
  s.stepWorldTicks(1);
  expect(seen()).toEqual([{ shipId: s.shipId, wounds: `|${part.id}` }]);
  s.server((ctx) =>
    applyShipVoxelDamage(ctx, s.shipId, {
      deckIndex: 0,
      x: 3.4,
      y: 1,
      z: 1.2,
      radiusM: 0.1,
      damage: 1,
      maxCells: 1,
    }),
  );
  s.stepWorldTicks(1);
  expect(seen()[0]!.wounds).toMatch(/^54,1[56]\|/);
  const [hole] = [...s.db.shipVoxelDamage.by_ship.filter(s.shipId)];
  s.standAt(3, 1);
  s.start(hole!.id);
  s.stepWorldTicks(6, 1_000_000n);
  expect(seen()[0]!.wounds).toBe(`|${part.id}`);
});

test("a tow brings a ship without power to a berth, also in the home system", () => {
  const s = wren();
  expect(() =>
    s.act((ctx) => worldModule.callShipTow(ctx, { call: true } as never)),
  ).toThrow(/can fly|Wait a moment/);
  s.server((ctx) => {
    const row = ctx.db.shipWorldMotion.shipId.find(s.shipId);
    ctx.db.shipWorldMotion.shipId.update({ ...row, x: 9000, y: 9000 });
  });
  s.destroy(s.parts("reactor."));
  s.act((ctx) => worldModule.callShipTow(ctx, { call: true } as never));
  s.server((ctx) => {
    const row = ctx.db.shipTow.shipId.find(s.shipId);
    ctx.db.shipTow.shipId.update({
      ...row,
      endsMicros: row.endsMicros - TOW_MICROS,
    });
  });
  s.stepWorldTicks(2);
  const at = shipMotionOf(s.db as never, s.shipId) as unknown as {
    systemId: string;
    x: number;
    y: number;
  };
  expect(at.systemId).toBe(HOME_SYSTEM);
  expect(Math.hypot(at.x, at.y)).toBeLessThan(5000);
});

test("who wakes up in a ship without air lives there until a tow moors it at a station (#1563)", () => {
  const s = wren(),
    call = () =>
      s.act((ctx) => worldModule.callShipTow(ctx, { call: true } as never)),
    state = () => s.db.characterVitals.characterId.find(s.characterId)?.state;
  s.server((ctx) => {
    ctx.db.stationPlanHost.insert({
      stationId: "station-near",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
      factionId: "",
      updatedMicros: 0n,
      name: "Near",
      systemId: HOME_SYSTEM,
      x: 9000,
      y: 9000,
      heading: 0.4,
      stage: "public",
      revision: 1n,
    } as never);
    const row = ctx.db.shipWorldMotion.shipId.find(s.shipId);
    ctx.db.shipWorldMotion.shipId.update({ ...row, x: 9300, y: 9000 });
    for (let k = 0; k < 16; k++)
      applyShipVoxelDamage(ctx, s.shipId, {
        ...{ deckIndex: 0, x: 3.4, y: 1 + k / 16, z: 1.2 },
        ...{ radiusM: 0.03, damage: 1, maxCells: 1 },
      });
  });
  s.standAt(1, 1);
  for (let i = 0; i < 90 && state() !== "dead"; i++)
    s.stepWorldTicks(1, 1_000_000n);
  expect(state()).toBe("dead");
  // The death screen may call the tow.
  call();
  s.stepWorldTicks(10, 1_000_000n);
  expect(state()).toBe("active");
  expect(s.db.rescueSuit.characterId.find(s.characterId)!.shipId).toBe(
    s.shipId,
  );
  s.stepWorldTicks(60, 1_000_000n);
  expect(state()).toBe("active");

  s.stepWorldTicks(125, 1_000_000n);
  expect(s.db.shipTow.shipId.find(s.shipId)).toBeFalsy();
  expect(s.db.stationBerthClaim.shipId.find(s.shipId)).toMatchObject({
    stationId: "station-near",
    phase: "docked",
  });
  expect(() => call()).toThrow("Undock first");
  // It is a state of this ship and nothing to take along. It waits for whoever comes back.
  const medical = KEYSTONE_PLAN.rooms.find((r) => r.district === "medical")!.id;
  const suits = () => [...s.db.rescueSuit.iter()].length;
  s.server((ctx) => {
    expect(
      placeInStationRoom(ctx, s.characterId, "station-near", medical),
    ).toBe(true);
    stepRescueSuits(ctx);
  });
  expect(suits()).toBe(0);
  s.server((ctx) => void returnToShip(ctx, s.characterId));
  expect(suits()).toBe(1);
  s.server((ctx) => {
    for (const row of [
      ...ctx.db.prefabCompartmentAtmosphere.by_ship.filter(s.shipId),
    ])
      ctx.db.prefabCompartmentAtmosphere.id.update({
        ...row,
        pressureKpa: 101,
      });
    stepRescueSuits(ctx);
  });
  expect(suits()).toBe(0);
});

test.each([
  ["public", "empty"],
  ["public", "wreck"],
  ["off", "reactor"],
])("a rescue rechecks the port after the wait (%s, %s)", (stage, cause) => {
  const s = wren();
  s.server((ctx) => {
    ctx.db.characterBackground.insert({
      characterId: s.characterId,
      pirateStart: true,
      watchCleared: false,
      lastPort: "",
      story: "raider",
      faction: "riftjack",
      operationId: "rescue-test",
      perk: "",
      offer: "",
    });
    for (const [id, x, revision] of [
      ["nelcynda", 7000, 1],
      ["keystone", 2000, KEYSTONE_PLAN.revision],
    ]) {
      ctx.db.stationPlanHost.insert({
        stationId: id,
        planId: id,
        planRevision: revision,
        factionId: "",
        updatedMicros: 0n,
        name: id,
        systemId: HOME_SYSTEM,
        x,
        y: 3000,
        heading: 0,
        stage: "public",
        revision: 1n,
      });
    }
  });
  if (cause === "empty") {
    s.server((ctx) => {
      saveFuel(
        ctx.db,
        s.shipId,
        tanksOf(ctx.db, s.shipId).map((t) => ({ ...t, remainingL: 0 })),
      );
      markShipFlightDirty(ctx, s.shipId);
    });
    s.stepWorldTicks(5);
  } else {
    s.destroy(s.parts("reactor."));
    if (cause === "wreck")
      s.server((ctx) => void damageCharacter(ctx, s.characterId, 1e6));
  }
  s.act((ctx) => worldModule.callShipTow(ctx, { call: true } as never));
  s.server((ctx) => {
    const host = ctx.db.stationPlanHost.stationId.find("nelcynda");
    ctx.db.stationPlanHost.stationId.update({ ...host, stage });
    const row = ctx.db.shipTow.shipId.find(s.shipId);
    ctx.db.shipTow.shipId.update({
      ...row,
      endsMicros: row.endsMicros - TOW_MICROS,
    });
  });
  s.stepWorldTicks(2);
  const stationId = stage === "off" ? "keystone" : "nelcynda";
  expect(s.db.stationBerthClaim.shipId.find(s.shipId)).toMatchObject({
    stationId,
    phase: "docked",
  });
  expect(
    s.db.characterBackground.characterId.find(s.characterId),
  ).toMatchObject({ lastPort: stationId, watchCleared: stage === "off" });
  expect(s.db.character.id.find(s.characterId)?.shipId).toBe(s.shipId);
  if (cause === "empty") {
    // A fight in the public hall must not leave the pilot waking beside the attacker.
    s.server((ctx) => {
      expect(placeInStationRoom(ctx, s.characterId, stationId, "hall")).toBe(
        true,
      );
      damageCharacter(ctx, s.characterId, 1e6);
    });
    expect(s.db.characterVitals.characterId.find(s.characterId)?.state).toBe(
      "dead",
    );
    s.stepWorldTicks(10, 1_000_000n);
    expect(s.db.characterVitals.characterId.find(s.characterId)?.state).toBe(
      "active",
    );
    expect(s.db.stationVisit.characterId.find(s.characterId)).toBeFalsy();
    expect(s.db.character.id.find(s.characterId)?.shipId).toBe(s.shipId);
  }
});

test("a new empty socket refuses a patch and accepts a replacement, but old destroyed mounts remain repairable", () => {
  const s = wren();
  const gun = shipPrefabBinding(s.db as never, s.shipId)!.doc.mounts.find(
    (m) => m.attach === "top",
  )!;
  const id = "mount:" + gun.id;
  s.destroy([id]);
  const row = s.hp(id)!;
  expect(row).toMatchObject({ state: "detached", hp: 0 });
  s.standAt(...s.middle(id));
  expect(() => s.start(id)).toThrow();
  s.server((ctx) => repairMount(ctx, row));
  expect(s.hp(id)?.hp).toBe(0);
  s.server((ctx) => repairMount(ctx, row, Infinity, true));
  expect(s.hp(id)).toBeUndefined();
  s.server((ctx) =>
    ctx.db.shipComponentDamage.insert({ ...row, state: "destroyed" }),
  );
  s.server((ctx) => repairMount(ctx, row, 1));
  expect(s.hp(id)?.hp).toBe(1);
});

test("repeated aimed fire into the hold opens the hull to space but the closed engine room keeps its air", () => {
  const s = wren();
  const { doc } = shipPrefabBinding(s.db as never, s.shipId)!;
  const [ox, oy] = prefabOrigin(doc);
  const point: [number, number] = [oy - 0.1, 6.5 - ox];
  s.server((ctx) => {
    for (let i = 0; i < 4; i++)
      applyShipStrike(
        ctx,
        "attacker",
        s.shipId,
        point,
        ARMOUR_HP.hull,
        "kinetic",
        "hold-shot-" + i,
        [1, 0],
        point,
      );
  });
  const holes = [...s.db.shipVoxelDamage.by_ship.filter(s.shipId)].filter(
    (cell) => cell.integrity === 0,
  );
  expect(holes).toHaveLength(4);
  s.stepWorldTicks(20, 1_000_000n);
  const air = (
    worldModule.ownShipAtmosphere as unknown as (
      ctx: object,
    ) => { compartmentId: string; pressureKpa: number }[]
  )(s.harness.viewContext(s.session.auth));
  const pressure = (id: string) =>
    air.find((r) => r.compartmentId === id)!.pressureKpa;
  expect(pressure("hold")).toBeLessThan(60);
  expect(pressure("engine")).toBeGreaterThan(95);
});
