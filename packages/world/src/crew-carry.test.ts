import { floatFree, commitAboard } from "./eva";
import { carriedContraband } from "./law-case";
import { collectPile } from "./salvage";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { STATION_CARGO } from "@sidereal/sim/station-cargo";
import * as ways from "./crate-ways";
import { cratesAboard } from "./ship-build-queue";
import { matchStorage, settleStorage } from "./ship-build";
import { bindBought } from "./item-binding";
import { expect, test, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import {
  liftLoad,
  moveCargoContainer,
  putLoadDown,
  setCombatAim,
  setIntent,
} from "./index";
import { addGridCrate } from "./grid-storage-test-fixture";
import { emptyAction } from "./combat";
import { floorPastCrates, keepsWays } from "./crate-ways";
import { letGo } from "./crew-carry";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { saveCharacter } from "./character-place";
import { shipPrefabBinding } from "./ship-logic";
import { skilledWorld } from "./skilled-world-test-support";

/** The hold of this ship: metres of the plan to metres of the deck. */
const deck = (x: number, y: number) => [6 - y, x - 18] as const;

function hold() {
  const p = skilledWorld();
  p.operator((ctx) => {
    for (const row of [...ctx.db.shipCargoContainer.by_ship.filter(p.shipId)]) {
      ctx.db.shipCargoContainer.id.delete(row.id);
      ctx.db.inventoryContainerScope.containerId.delete(row.id);
      ctx.db.inventoryContainer.id.delete(row.id);
    }
  });
  const crate = addGridCrate(p.db, p.shipId, "crate");
  p.stand(...deck(8.5, -2));
  const at = () => {
    const rows = [...p.db.shipCargoContainer.by_ship.filter(p.shipId)];
    expect(rows.map((r) => r.id)).toEqual([crate]);
    return [rows[0].x, rows[0].y];
  };
  return {
    ...p,
    crate,
    at,
    lift: (id = crate, kind = "crate") =>
      p.call((ctx) => liftLoad(ctx, { kind, id })),
    put: (x: number, y: number, containerId = "") =>
      p.call((ctx) => putLoadDown(ctx, { x, y, quarterTurns: 0, containerId })),
    carried: () => p.db.crewCarry.characterId.find(p.me),
  };
}

test("a small crate goes into both arms and down again where it fits, and nobody else can use it meanwhile", () => {
  const p = hold();
  const shown = () => p.see("ownShipCargoContainers").map((c: any) => c.id);
  expect(shown()).toEqual(["crate"]);
  expect(p.lift()).toBe("");
  expect(p.carried()).toMatchObject({ arms: 2, look: "cargo-crate-small" });
  expect(shown()).toEqual([]);
  expect(p.lift()).toBe("Put down what you carry first");
  expect(
    p.call((ctx) =>
      moveCargoContainer(ctx, {
        ...{ containerId: "crate", x: 9, y: -3.5, quarterTurns: 0 },
        deckId: ctx.db.shipCargoContainer.id.find("crate").deckId,
        expectedRevision: 1n,
        operationId: "drag",
      }),
    ),
  ).toMatch(/^Somebody/);
  expect(p.call((ctx) => setCombatAim(ctx, { active: true, angle: 0 }))).toBe(
    "Your arms are full. Put the load down first",
  );
  // Out of reach: it stays in the arms.
  expect(p.put(15, -3.5)).toMatch(/reach/);
  expect(p.carried()).toBeTruthy();
  expect(p.put(9.5, -3.5)).toBe("");
  expect(p.carried()).toBeFalsy();
  expect(p.at()).toEqual([9.5, -3.5]);
  expect(shown()).toEqual(["crate"]);
});

test("a crate falls where its carrier is hit, stunned, runs, sits down, leaves or dies", () => {
  const p = hold();
  const set = (patch: object) =>
    p.operator((ctx) =>
      saveCharacter(ctx, { ...ctx.db.character.id.find(p.me), ...patch }),
    );
  let sequence = 0n;
  const walk = (dy: number) =>
    expect(
      p.call((ctx) =>
        setIntent(ctx, {
          ...{ sequence: ++sequence, throttle: 0, turn: 0, dx: 0, dy },
          sprint: !!dy,
        }),
      ),
    ).toBe("");
  const ways: Record<string, [() => void, (() => void)?]> = {
    hit: [() => p.hit(5)],
    stun: [
      () =>
        p.operator((ctx) => {
          const old = ctx.db.combatAction.characterId.find(p.me);
          if (old) ctx.db.combatAction.characterId.delete(p.me);
          ctx.db.combatAction.insert({
            ...(old ?? emptyAction(p.me)),
            stunSequence: (old?.stunSequence ?? 0n) + 1n,
          });
        }),
    ],
    run: [() => walk(1), () => walk(0)],
    leave: [() => set({ connected: false }), () => set({ connected: true })],
    die: [() => p.hit(1_000)],
  };
  // A graze is no reason, and walking on is none.
  expect(p.lift()).toBe("");
  p.hit(1);
  p.stand(...deck(12, -2));
  p.seconds(0.1);
  expect(p.carried()).toBeTruthy();
  expect(p.at()).toEqual([7, -3.5]);
  every(Object.entries(ways), (_, [fall, after]) => {
    if (!p.carried()) expect(p.lift()).toBe("");
    const from = p.db.character.id.find(p.me),
      to = from.localY > -8 ? deck(8.5, -2) : deck(12, -2);
    p.stand(...to);
    p.seconds(0.1);
    expect(p.carried()).toBeTruthy();
    fall();
    p.seconds(0.1);
    after?.();
    p.seconds(0.1);
    expect(p.carried()).toBeFalsy();
    expect([...p.db.crewCarryStep.iter()]).toEqual([]);
    const [x, y] = p.at(),
      [cx, cy] = deck(x! + 0.5, y! + 0.5);
    expect(Math.hypot(cx - to[0], cy - to[1])).toBeLessThan(1.6);
  });
});

test("a crate of a friend falls where the guest stands who may use the cargo", () => {
  const p = hold(),
    host = p.friend("Host", 1);
  p.operator((ctx) => {
    const { owner } = ctx.db.character.id.find(host),
      guest = ctx.db.character.id.find(p.me);
    ctx.db.ship.id.update({ ...ctx.db.ship.id.find(p.shipId), owner });
    ctx.db.shipInventoryGrant.insert({
      ...{ id: "grant", shipId: p.shipId, owner, granteeId: p.me },
      ...{ granteeOwner: guest.owner, capability: "inventory.transfer" },
      ...{ expiresMicros: 1n << 62n, revoked: false, revision: 1n },
    });
  });
  expect(p.lift()).toBe("");
  const to = deck(12, -2);
  p.stand(...to);
  p.seconds(0.1);
  p.hit(5);
  p.seconds(0.1);
  expect(p.carried()).toBeFalsy();
  const [x, y] = p.at(),
    [cx, cy] = deck(x! + 0.5, y! + 0.5);
  expect(Math.hypot(cx - to[0], cy - to[1])).toBeLessThan(1.6);
});

test("a crate left in an outer door leaves room to step in again", () => {
  const p = hold(),
    { entries } = shipPrefabBinding(p.db, p.shipId)!.eva;
  expect(entries.length).toBeGreaterThan(0);
  every(entries, ({ inside: [x, y] }) => {
    const [cx, cy] = deck(p.at()[0]! + 0.5, p.at()[1]! + 0.5);
    p.stand(cx - 1.2, cy);
    if (p.lift()) p.stand(cx + 1.2, cy);
    if (!p.carried()) expect(p.lift()).toBe("");
    p.stand(x, y);
    p.seconds(0.1);
    // Gone from the deck, as somebody is who walked out of the door.
    const place = p.db.constructionLocation.characterId.find(p.me);
    p.operator((ctx) => {
      ctx.db.constructionLocation.characterId.delete(p.me);
      letGo(ctx, p.me);
      ctx.db.constructionLocation.insert(place);
    });
    expect(p.carried()).toBeFalsy();
    const [bx, by] = deck(p.at()[0]! + 0.5, p.at()[1]! + 0.5);
    // The crate is a metre wide, a body 0.6 m.
    expect(Math.max(Math.abs(bx - x), Math.abs(by - y))).toBeGreaterThan(0.8);
    expect(Math.hypot(bx - x, by - y)).toBeLessThan(3);
  });
});

/** A room of 4 by 4 m, a passage 1.4 m wide and a second room with a door to a third. */
const floorPlan = () => {
  const wall = (id: string, ...[ax, ay, bx, by]: number[]) => ({
    ...{ id, halfWidthM: 0, kind: "partition" as const },
    ...{ a: [ax, ay] as [number, number], b: [bx, by] as [number, number] },
  });
  const outline = [
    ...[wall("1", 0, 0, 4, 0), wall("2", 0, 4, 4, 4), wall("3", 0, 0, 0, 4)],
    ...[wall("4", 4, 0, 4, 1.3), wall("5", 4, 2.7, 4, 4)],
    ...[wall("6", 4, 1.3, 8, 1.3), wall("7", 4, 2.7, 8, 2.7)],
    ...[wall("8", 8, 0, 8, 1.3), wall("9", 8, 2.7, 8, 4)],
    ...[wall("10", 8, 0, 16, 0), wall("11", 8, 4, 16, 4)],
    ...[wall("12", 16, 0, 16, 4)],
    ...[wall("13", 12, 0, 12, 1.5), wall("14", 12, 2.5, 12, 4)],
  ];
  const door = wall("opening:door", 12, 1.5, 12, 2.5);
  return keepsWays(
    {
      ...{ shipId: "s", deckId: "d", obstacles: [] },
      segments: [...outline, door],
      floors: [
        [
          [0, 0],
          [16, 0],
          [16, 4],
          [0, 4],
        ],
      ],
    } as never,
    [door],
    [[14.5, 2.5]],
  );
};

test("a crate that falls closes no passage and no door, also when the door is shut", () => {
  const keeps = floorPlan();
  every(
    [
      ["a corner of a room", 0, 0, true],
      ["the middle of a room", 1.5, 1.5, true],
      ["the passage", 5.5, 1.5, false],
      ["the mouth of the passage", 3, 1.5, false],
      ["before the shut door", 11, 1.5, false],
      ["behind it", 12, 1.5, false],
      ["beside it", 11, 0, true],
      ["where one gets up from a seat", 14, 2, false],
    ] as [string, number, number, boolean][],
    (_, x, y, open) =>
      expect(
        keeps([
          [x, y],
          [x + 1, y],
          [x + 1, y + 1],
          [x, y + 1],
        ]),
      ).toBe(open),
  );
});

test("without a free place near, a crate stays in the arms, and goes back where it stood when nobody holds it", () => {
  const p = hold();
  expect(p.lift()).toBe("");
  p.stand(...deck(12, -2));
  p.seconds(0.1);
  p.operator((ctx) => {
    const { db } = ctx,
      crate = db.shipCargoContainer.id.find("crate");
    // Everything around is full. Its old place is not.
    for (let x = 8; x < 17; x++)
      for (let y = -8; y < 4; y++)
        if (
          Math.hypot(x + 0.5 - 12, y + 0.5 + 2) > 0.9 &&
          Math.hypot(x + 0.5 - 12, y + 0.5 + 2) < 4
        )
          db.shipCargoContainer.insert({
            ...{ ...crate, id: `full ${x} ${y}` },
            ...{ x, y },
          });
  });
  p.hit(5);
  p.seconds(0.1);
  expect(p.carried()).toBeTruthy();
  p.hit(1_000);
  p.seconds(0.1);
  expect(p.carried()).toBeFalsy();
  expect(p.db.shipCargoContainer.id.find("crate")).toMatchObject({
    x: 7,
    y: -3.5,
  });
});

test("a failed forced drop searches once until the deck changes", () => {
  const p = hold(),
    { me } = p,
    blocker = p.friend("Crewmate", 2);
  p.seconds(0.1);
  expect(p.lift()).toBe("");
  p.operator((ctx) =>
    saveCharacter(ctx, { ...ctx.db.character.id.find(me), connected: false }),
  );
  const search = vi.spyOn(ways, "waysAround").mockReturnValue(() => false);
  try {
    p.seconds(0.4);
    expect(search).toHaveBeenCalledTimes(1);
    expect(p.carried()?.subjectId).toBe(p.crate);
    p.operator((ctx) =>
      ctx.db.shipCargoContainer.insert({
        ...ctx.db.shipCargoContainer.id.find(p.crate),
        id: "next",
        x: 10,
      }),
    );
    p.seconds(0.3);
    expect(search).toHaveBeenCalledTimes(2);
    p.stand(...deck(12, -2));
    p.seconds(0.3);
    expect(search).toHaveBeenCalledTimes(3);
  } finally {
    search.mockRestore();
  }
  // Crossing the retry interval alone does not justify another search.
  p.w.advanceMicros(10_000_000n);
  p.seconds(0.1);
  expect(p.carried()?.subjectId).toBe(p.crate);
  // A crewmate steps off the only available spot. No crate or fitting moved.
  p.operator((ctx) => {
    const person = ctx.db.character.id.find(blocker);
    saveCharacter(ctx, { ...person, localY: person.localY + 1 });
  });
  p.seconds(0.1);
  expect(p.carried()).toBeTruthy();
  p.w.advanceMicros(10_000_000n);
  p.seconds(0.1);
  expect(p.carried()).toBeFalsy();
});

test("a load in the arms leaves floor free for builders, and needs a slot to land", () => {
  const p = hold(),
    { db, me, shipId, crate } = p;
  expect(p.lift()).toBe("");
  const deckId = db.constructionLocation.characterId.find(me).deckId;
  p.operator((ctx) => {
    const held = ctx.db.shipCargoContainer.id.find(crate);
    ctx.db.shipCargoContainer.id.update({ ...held, x: 0, y: 0 });
    expect(cratesAboard(ctx.db, shipId)).toEqual([]);
    const { doc: design, catalog } = shipPrefabBinding(ctx.db, shipId)!;
    const instance = ctx.db.constructionInstance.id.find(shipId);
    const berth = {
      instance,
      catalogPin: JSON.parse(instance.documentJson).prefab.catalog,
      ship: ctx.db.ship.id.find(shipId),
      deck: ctx.db.constructionDeck.id.find(deckId),
      design,
      catalog,
    };
    settleStorage(ctx, berth, matchStorage(ctx, berth, design));
    for (let i = 0; i < 64; i++)
      ctx.db.shipCargoContainer.insert({ ...held, id: "extra" + i, x: 40 + i });
  });
  expect(p.put(9.5, -3.5)).toMatch(/capacity/);
  expect(p.carried()?.subjectId).toBe(crate);
  p.operator((ctx) => ctx.db.shipCargoContainer.id.delete("extra0"));
  expect(p.put(9.5, -3.5)).toBe("");
  expect([...db.shipCargoContainer.by_ship.filter(shipId)]).toHaveLength(64);
});

test("whoever sits down at the helm with a crate can get up again", () => {
  const p = hold(),
    { doc, catalog } = shipPrefabBinding(p.db, p.shipId)!,
    pose = prefabPilotPose(prefabFlightModel(doc, catalog).station!);
  expect(p.lift()).toBe("");
  p.stand(...pose.position);
  p.operator((ctx) => letGo(ctx, p.me));
  const [cx, cy] = deck(p.at()[0]! + 0.5, p.at()[1]! + 0.5),
    [x, y] = pose.approach;
  expect(Math.max(Math.abs(cx - x), Math.abs(cy - y))).toBeGreaterThan(0.8);
});

test("a crate that already stands behind an outer door is passed by whoever comes in", () => {
  const p = hold(),
    { entries } = shipPrefabBinding(p.db, p.shipId)!.eva,
    instance = p.db.constructionInstance.id.find(p.shipId),
    { deckId } = p.db.shipCargoContainer.id.find("crate"),
    past = (at: readonly [number, number]) =>
      floorPastCrates({ db: p.db }, instance, deckId, at);
  every(entries, ({ inside, normal }) => {
    expect(past(inside)).toBeUndefined();
    p.operator((ctx) => {
      const crate = ctx.db.shipCargoContainer.id.find("crate"),
        [x, y] = [inside[1] + 18, 6 - inside[0]];
      ctx.db.shipCargoContainer.id.update({
        ...crate,
        ...{ x: x - 0.5, y: y - 0.5 },
      });
    });
    const at = past(inside)!;
    expect(at).toBeTruthy();
    expect(Math.hypot(at[0] - inside[0], at[1] - inside[1])).toBeLessThan(2.5);
    // Not into the gap between the crate and the hull: further in than the crate.
    const inward = (q: readonly [number, number]) =>
      (inside[0] - q[0]) * normal[0] + (inside[1] - q[1]) * normal[1];
    expect(inward(at)).toBeGreaterThan(0.3);
    p.operator((ctx) =>
      ctx.db.shipCargoContainer.id.update({
        ...ctx.db.shipCargoContainer.id.find("crate"),
        ...{ x: 7, y: -3.5 },
      }),
    );
  });
});

test("a missile goes from the magazine to the floor, over to a friend and back, and is never lost or doubled", () => {
  const p = hold(),
    magazine = [...p.db.inventoryContainer.by_ship.filter(p.shipId)].find(
      (c) => c.name === "Missile magazine LG",
    )!.id,
    missiles = () =>
      [...p.db.inventoryItem.iter()].filter(
        (i) => i.definitionId === "ship-ammo-missile-std",
      ),
    { length } = missiles(),
    { id } = missiles().find((i) => i.containerId === magazine)!;
  const where = () => {
    expect(missiles()).toHaveLength(length);
    return p.db.inventoryItem.id.find(id);
  };
  p.stand(...deck(12, -2));
  expect(p.lift(id, "item")).toMatch(/reach/);
  p.stand(...deck(8.5, 3.5));
  expect(p.lift(id, "item")).toBe("");
  expect(p.carried()).toMatchObject({ arms: 1, massKg: 12, pace: 1 });
  const wrapper = where().containerId;
  expect(p.carried().subjectId).toBe(wrapper);

  // A bulky stack uses the same ground wrapper through both handovers.
  const home = p.db.shipWorldMotion.shipId.find(p.shipId),
    deckId = p.db.constructionLocation.characterId.find(p.me).deckId;
  p.operator((ctx) =>
    floatFree(ctx, ctx.db.character.id.find(p.me), {
      x: home.x + 45,
      y: home.y,
      systemId: home.systemId,
      vx: 0,
      vy: 0,
      heading: 0,
      shipId: p.shipId,
      deckId,
    }),
  );
  expect(p.db.inventoryContainer.id.find(wrapper).shipId).toBe("");
  expect(p.put(0, 0)).toBe("");
  const [freight] = p.see("visibleSalvageContainers");
  expect(p.lift(freight.id, "item")).toBe("");
  p.operator((ctx) =>
    commitAboard(
      ctx,
      ctx.db.character.id.find(p.me),
      ctx.db.evaBody.characterId.find(p.me),
      p.shipId,
      deckId,
      deck(8.5, 3.5),
    ),
  );
  expect(where().containerId).toBe(wrapper);
  expect(p.db.inventoryContainer.id.find(wrapper).shipId).toBe(p.shipId);

  // Whoever may not look inside knows of no load. Whoever may does not learn what it weighs.
  const bob = p.friend("Bob", 1);
  expect(p.seenBy(bob, "visibleCrewCarry")).toEqual([]);
  p.operator((ctx) =>
    ctx.db.crewCarry.insert({
      ...ctx.db.crewCarry.characterId.find(p.me),
      ...{ characterId: bob, subjectId: "his" },
    }),
  );
  const seen = p
    .see("visibleCrewCarry")
    .sort((a: any, b: any) => b.massKg - a.massKg);
  expect(seen).toMatchObject([
    { characterId: p.me, subjectId: wrapper, massKg: 12 },
    { characterId: bob, subjectId: "", massKg: 0, pace: 0 },
  ]);
  p.operator((ctx) => ctx.db.crewCarry.characterId.delete(bob));
  expect(p.see("visibleGroundItems")).toEqual([]);
  expect(p.put(...deck(8.5, 4.3))).toBe("");
  expect(p.see("visibleGroundItems")).toMatchObject([{ id, reachable: true }]);

  // As if the friend had laid it there: whoever lifts it has it.
  p.operator((ctx) => {
    const { db } = ctx,
      binding = db.storageBinding.containerId.find(wrapper);
    for (const [rows, key] of [
      [db.inventoryItem.id, id],
      [db.inventoryContainer.id, wrapper],
    ])
      rows.update({ ...rows.find(key), characterId: bob });
    db.inventoryItemMembership.itemId.update({
      ...db.inventoryItemMembership.itemId.find(id),
      rootCharacterId: bob,
    });
    db.inventoryContainerScope.containerId.update({
      ...db.inventoryContainerScope.containerId.find(wrapper),
      rootCharacterId: bob,
    });
    db.storageBinding.id.delete(binding.id);
    db.storageBinding.insert({
      ...binding,
      id: `${bob}:ground:${wrapper}`,
      characterId: bob,
    });
  });
  expect(p.lift(id, "item")).toBe("");
  expect(where()).toMatchObject({ containerId: wrapper, characterId: p.me });

  // Into a crate that has been moved about, and out of it.
  const row = p.db.shipCargoContainer.id.find(p.crate);
  p.db.shipCargoContainer.id.update({ ...row, revision: row.revision + 7n });
  p.stand(...deck(8.5, -2));
  // Everybody who sees the body sees at which crate, on its near side.
  const hands = () => p.db.crewWork.characterId.find(p.me),
    [x0, y1] = deck(row.x, row.y);
  expect(p.put(0, 0, p.crate)).toBe("");
  expect(where()).toMatchObject({ containerId: p.crate, characterId: "" });
  expect(hands()).toMatchObject({ kind: "stow", heightM: 0.5 });
  expect(hands().x).toBeLessThan(x0);
  expect(hands().x).toBeGreaterThan(x0 - 1);
  expect(hands().y).toBeGreaterThan(y1);
  expect(hands().y).toBeLessThan(y1 + 1);
  expect(p.lift(id, "item")).toBe("");
  expect(hands()).toMatchObject({ kind: "fetch" });
  expect(p.carried()).toMatchObject({ massKg: 12 });
  p.stand(...deck(8.5, 3.5));
  expect(p.put(0, 0, magazine)).toBe("");
  expect(where()).toMatchObject({ containerId: magazine, characterId: "" });
  expect(p.carried()).toBeFalsy();
  for (const rows of [
    p.db.inventoryContainer.id,
    p.db.storageBinding.containerId,
    p.db.inventoryContainerScope.containerId,
  ])
    expect(rows.find(wrapper)).toBeFalsy();
});

test("one crate follows the suit, survives a departing ship and a disconnect, and can be caught only once", () => {
  const p = hold(),
    { db, me, shipId, crate } = p,
    deckId = db.constructionLocation.characterId.find(me).deckId;
  const check = (aboard: string, held: boolean) => {
    expect([...db.shipCargoContainer.iter()]).toMatchObject([
      { id: crate, shipId: aboard },
    ]);
    expect(db.inventoryContainer.id.find(crate).shipId).toBe(aboard);
    expect(db.inventoryContainerScope.containerId.find(crate).instanceId).toBe(
      aboard,
    );
    expect(!!p.carried()).toBe(held);
    expect(
      [...db.salvageContainer.iter()].filter((r) => r.containerId === crate),
    ).toHaveLength(held || aboard ? 0 : 1);
  };
  expect(p.lift()).toBe("");
  const load = p.carried();
  const ship = db.shipWorldMotion.shipId.find(shipId);
  const out = () =>
    p.operator((ctx) =>
      floatFree(ctx, ctx.db.character.id.find(me), {
        x: ship.x + 50,
        y: ship.y,
        systemId: ship.systemId,
        vx: 0,
        vy: 0,
        heading: 0,
        shipId,
        deckId,
      }),
    );
  out();
  check("", true);
  expect(p.carried().startedMicros).toBe(load.startedMicros);
  const loaded = db.evaSuit.characterId.find(me).massKg;
  p.place(shipId, ship.x + 3000, ship.y);
  expect(p.put(1000, -999)).toBe("");
  check("", false);
  expect(db.evaSuit.characterId.find(me).massKg).toBeCloseTo(
    loaded - load.massKg,
  );
  const [pile] = p.see("visibleSalvageContainers");
  expect(Math.hypot(pile.x - ship.x - 50, pile.y - ship.y)).toBeLessThanOrEqual(
    1.8,
  );
  expect(p.lift(pile.id)).toBe("");
  expect(db.salvageExpirySchedule.salvageId.find(pile.id)).toBeFalsy();
  check("", true);
  const connected = (connected: boolean) =>
    p.operator((ctx) =>
      saveCharacter(ctx, { ...ctx.db.character.id.find(me), connected }),
    );
  connected(false);
  p.seconds(0.1);
  check("", false);
  connected(true);
  expect(p.lift(pile.id)).not.toBe("");
  const [again] = p.see("visibleSalvageContainers");
  expect(p.lift(again.id)).toBe("");
  p.place(shipId, ship.x, ship.y);
  p.operator((ctx) =>
    commitAboard(
      ctx,
      ctx.db.character.id.find(me),
      ctx.db.evaBody.characterId.find(me),
      shipId,
      deckId,
      deck(8.5, -2),
    ),
  );
  check(shipId, true);
  expect(p.put(9.5, -3.5)).toBe("");
  check(shipId, false);
  expect(p.lift()).toBe("");
  out();
  p.hit(1000);
  check("", false);
  const [loose] = [...db.salvageContainer.iter()].filter(
    (r) => r.containerId === crate,
  );
  p.operator((ctx) =>
    expect(
      collectPile(
        ctx,
        loose.id,
        shipId,
        { actorId: me, causationId: "beam" },
        1,
      ).moved,
    ).toBe(1),
  );
  check(shipId, false);
});

test("only the owner can recover a floating crate containing bound goods", () => {
  const p = hold(),
    { db, me, shipId, crate } = p;
  const other = p.wingman("Visitor", 42),
    home = db.shipWorldMotion.shipId.find(shipId);
  p.operator((ctx) => {
    ctx.db.inventoryItem.insert({
      id: "bound",
      characterId: "",
      containerId: crate,
      definitionId: "contraband-bilgefire",
      x: 0,
      y: 0,
      quantity: 1,
      equipmentSlot: "",
      rotated: false,
    });
    bindBought(ctx, me, "bound");
  });
  expect(p.lift()).toBe("");
  for (const id of [me, other.id])
    p.operator((ctx) =>
      floatFree(ctx, ctx.db.character.id.find(id), {
        x: home.x + 50,
        y: home.y,
        systemId: home.systemId,
        vx: 0,
        vy: 0,
        heading: 0,
        shipId: ctx.db.character.id.find(id).shipId,
        deckId: ctx.db.constructionLocation.characterId.find(id).deckId,
      }),
    );
  expect(p.put(0, 0)).toBe("");
  const [pile] = p.see("visibleSalvageContainers");
  expect(
    p.callAs(other.id, (ctx) => liftLoad(ctx, { kind: "crate", id: pile.id })),
  ).toMatch(/bound/);
  p.operator((ctx) =>
    expect(
      collectPile(
        ctx,
        pile.id,
        other.shipId,
        { actorId: other.id, causationId: "drone" },
        1,
      ).moved,
    ).toBe(0),
  );
  expect(db.salvageContainer.id.find(pile.id)?.containerId).toBe(crate);
  expect(p.lift(pile.id)).toBe("");
  expect(p.carried()?.subjectId).toBe(crate);
  expect(db.inventoryItem.id.find("bound").containerId).toBe(crate);
});

test("a station passage keeps freight private on a hit, a cargo grid accepts it and the same crate comes back", () => {
  const p = hold(),
    { db, me, shipId, crate } = p,
    stationId = "cargo-stop",
    plan = KEYSTONE_PLAN;
  p.operator((ctx) =>
    ctx.db.stationPlanHost.insert({
      stationId,
      planId: plan.id,
      name: plan.name,
      planRevision: plan.revision,
      systemId: ctx.db.shipWorldMotion.shipId.find(shipId).systemId,
      factionId: "",
      x: 5000,
      y: 5000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    }),
  );
  const bottle = "bonded-bottle";
  p.operator((ctx) =>
    ctx.db.inventoryItem.insert({
      id: bottle,
      characterId: "",
      containerId: crate,
      definitionId: "contraband-bilgefire",
      x: 0,
      y: 0,
      quantity: 1,
      equipmentSlot: "",
      rotated: false,
    }),
  );
  expect(p.lift()).toBe("");
  const step = (deck: number, x: number, y: number) =>
    p.operator((ctx) =>
      expect(placeOnStation(ctx, me, stationId, { deck, x, y })).toBe(true),
    );
  step(2, 110, 47);
  expect(db.shipCargoContainer.id.find(crate).shipId).toBe("");
  expect(carriedContraband(db, me).map((g) => g.id)).toEqual([bottle]);
  expect(p.put(0, 0)).toMatch(/cargo grid/i);
  p.hit(5);
  p.seconds(0.1);
  expect(p.carried()?.subjectId).toBe(crate);
  const [a, b, c, d] = plan.cargoBays![0]!.landing;
  step(stationDockDeck(plan), (a + c) / 2, (b + d) / 2);
  const full = (on: boolean) =>
    p.operator((ctx) => {
      for (let i = 0; i < STATION_CARGO.storeLimit; i++) {
        const containerId = "stored-" + i;
        if (on)
          ctx.db.stationCrate.insert({
            containerId,
            stationId,
            bayId: plan.cargoBays![0]!.id,
            owner: ctx.db.character.id.find(me).owner,
            place: "store",
            liftId: "",
            down: false,
            readyMicros: 0n,
            revision: 1n,
          });
        else ctx.db.stationCrate.containerId.delete(containerId);
      }
    });
  full(true);
  expect(p.put(0, 0)).toMatch(/store.*full/);
  expect(p.carried()?.subjectId).toBe(crate);
  expect(db.stationCrate.containerId.find(crate)).toBeFalsy();
  full(false);
  expect(p.put(0, 0)).toBe("");
  expect(db.stationCrate.containerId.find(crate)?.stationId).toBe(stationId);
  expect(carriedContraband(db, me)).toHaveLength(0);
  expect(db.inventoryItem.id.find(bottle).containerId).toBe(crate);
  expect(p.lift()).toBe("");
  expect([...db.stationCrate.iter()]).toHaveLength(0);
  p.operator((ctx) => expect(returnToShip(ctx, me)).toBe(true));
  expect(p.carried()?.shipId).toBe(shipId);
  expect([...db.shipCargoContainer.iter()]).toMatchObject([
    { id: crate, shipId },
  ]);
});

test("a guest brings the load aboard but cannot set it down without cargo rights", () => {
  const p = hold(),
    { me, shipId, db, crate } = p;
  const guest = p.wingman("Witness", 42);
  const home = db.shipWorldMotion.shipId.find(shipId);
  expect(p.lift()).toBe("");
  p.operator((ctx) =>
    floatFree(ctx, ctx.db.character.id.find(me), {
      x: home.x + 45,
      y: home.y,
      systemId: home.systemId,
      vx: 0,
      vy: 0,
      heading: 0,
      shipId,
      deckId: ctx.db.constructionLocation.characterId.find(me).deckId,
    }),
  );
  expect(p.seenBy(guest.id, "visibleCrewCarry")).toMatchObject([
    { characterId: me, subjectId: "", massKg: 0 },
  ]);
  p.operator((ctx) =>
    commitAboard(
      ctx,
      ctx.db.character.id.find(me),
      ctx.db.evaBody.characterId.find(me),
      guest.shipId,
      ctx.db.gameShipAccess.shipId.find(guest.shipId).deckId,
      deck(8.5, -2),
    ),
  );
  expect(p.put(9.5, -3.5)).toMatch(/permission/);
  expect(p.carried()).toMatchObject({ subjectId: crate, shipId: guest.shipId });
  expect(db.shipCargoContainer.id.find(crate).shipId).toBe(guest.shipId);
  expect([...db.shipCargoContainer.by_ship.filter(shipId)]).toHaveLength(0);
});
