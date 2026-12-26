import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  DARK_FIELD,
  DARK_FIELD_AREA,
  KEYSTONE_DEEP_FIELD,
  KEYSTONE_FIELD,
  KEYSTONE_ICE_FIELD,
  MAPPED_FIELDS,
} from "@sidereal/content/mapped-fields";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import type {
  AsteroidField,
  SystemMapDocument,
} from "@sidereal/content/system-map";
import {
  FIELD_LIMITS,
  fieldRocksInCell,
  fieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import type { ProceduralFieldRock } from "@sidereal/content/asteroid-fields";
import { isMassive } from "@sidereal/sim/rock-carving";
import { miningLasers } from "@sidereal/sim/mining";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import { saveCharacter } from "./character-place";
import * as worldModule from "./index";
import { stepMiningContactCollect } from "./mining";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { changeMoney } from "./wallet";

function rocksOf(field: AsteroidField) {
  const width = FIELD_LIMITS.cellWidthM,
    { minX, maxX, minY, maxY } = fieldWorldBounds(field),
    rocks: ProceduralFieldRock[] = [];
  for (let cx = Math.floor(minX / width); cx <= maxX / width; cx++)
    for (let cy = Math.floor(minY / width); cy <= maxY / width; cy++)
      rocks.push(...fieldRocksInCell(field, undefined, cx, cy));
  return rocks;
}

test("ice rocks hold the crystals of quantum fuel: 0.2 kg to 100 kg of ice at home, 4 kg in Acubens", () => {
  const fields = MAPPED_FIELDS.flatMap(({ key, fields }) =>
    fields
      .filter((f) => f.materials?.some((m) => m.materialId === "phase-quartz"))
      .map((f) => ({ key, f })),
  );
  expect(new Set(fields.map(({ key }) => key))).toEqual(
    new Set(["home", ACUBENS.key]),
  );
  for (const { key, f } of fields) {
    // Where the station is decides which rocks there are.
    const places = key === "home" ? [0, 9_000, 50_000, 77_000] : [0];
    let [ice, crystal] = [0, 0];
    for (const x of places) {
      let here = 0;
      for (const { veins } of rocksOf({ ...f, x: f.x + x }))
        for (const vein of veins)
          if (vein.materialId === "phase-quartz") here += vein.totalUnits;
          else if (vein.materialId === "water-ice") ice += vein.totalUnits;
      // A refinery takes 8 kg at a time.
      expect(here, f.name).toBeGreaterThan(8);
      crystal += here;
    }
    const share = (100 * crystal) / ice;
    expect(share, f.name).toBeGreaterThan(key === "home" ? 0.1 : 3);
    expect(share, f.name).toBeLessThan(key === "home" ? 0.4 : 5);
  }
});

test("the deep field on the kept map is four massive rocks away from every way out of Keystone", () => {
  const map = JSON.parse(
      readFileSync(
        new URL("../../content/src/systems/home.json", import.meta.url),
        "utf8",
      ),
    ) as SystemMapDocument,
    deep = map.fields.find(({ id }) => id === KEYSTONE_DEEP_FIELD.id)!,
    rocks = rocksOf(deep),
    gate = map.gates!.find(({ name }) => name === "Acubens Gate")!,
    keystone = {
      x: deep.x - KEYSTONE_DEEP_FIELD.x,
      y: deep.y - KEYSTONE_DEEP_FIELD.y,
    };
  // The file is what the step of the release puts on the live map.
  expect(deep).toMatchObject({ ...KEYSTONE_DEEP_FIELD, x: deep.x, y: deep.y });
  expect(rocks).toHaveLength(4);
  // A ship sees a rock from 400 m to its middle: whoever flies to the middle of the field finds them all.
  const found: { x: number; y: number; radius: number }[] = [
    { x: deep.x, y: deep.y, radius: 0 },
  ];
  for (const _ of rocks)
    for (const rock of rocks)
      if (
        !found.includes(rock) &&
        found.some(
          (f) => Math.hypot(f.x - rock.x, f.y - rock.y) < 390 + f.radius,
        )
      )
        found.push(rock);
  expect(found).toHaveLength(5);
  for (const rock of rocks) {
    expect(isMassive(rock.radius)).toBe(true);
    expect(rock.veins.map(({ materialId }) => materialId)).toContain(
      "phase-quartz",
    );
    const from = Math.hypot(rock.x - keystone.x, rock.y - keystone.y);
    expect(from - rock.radius).toBeGreaterThan(5_000);
    expect(from + rock.radius).toBeLessThan(15_000);
    // Half a kilometre beside the straight way to the gate and to every planet and moon.
    for (const to of [gate, ...map.bodies]) {
      const [dx, dy] = [to.x - keystone.x, to.y - keystone.y],
        along = Math.max(
          0,
          ((rock.x - keystone.x) * dx + (rock.y - keystone.y) * dy) /
            Math.hypot(dx, dy),
        ),
        off = Math.hypot(
          rock.x - keystone.x - (dx * along) / Math.hypot(dx, dy),
          rock.y - keystone.y - (dy * along) / Math.hypot(dx, dy),
        );
      expect(off - rock.radius, to.name).toBeGreaterThan(500);
    }
  }
});

const GUNS = "guns-and-shields",
  POWER = "power";
test(
  "a new captain finds the field on the chart, buys a laser and brings ore home",
  { timeout: 180_000 },
  () => {
    const world = createWorldTestContext(),
      { harness } = world,
      db = harness.db as any,
      operator = <T>(run: (ctx: any) => T) =>
        harness.withReducerTx(world.operatorAuth, run);
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const session = world.connectDevPlayer("miner"),
      player = <T>(run: (ctx: any) => T) =>
        harness.withReducerTx(session.auth, run),
      { characterId: me, shipId } = world.enterPlayer(session, "Miner");
    if (!db.inventoryState.characterId.find(me))
      player((ctx) => worldModule.claimStarterKit(ctx, {}));
    // The ship comes with a crate for what it brings home.
    const [crate, ...more] = [...db.shipCargoContainer.by_ship.filter(shipId)];
    expect(crate).toMatchObject({ sizeClass: "cargo-crate-large" });
    expect(more).toEqual([]);

    const station = { x: 9_000, y: 5_000 },
      counterOf = (shopId: string) => {
        const { deck, wing, desks } = shopLayout(
            { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
            stationShop(shopId)!,
          )!,
          [x, y] = wingToStation(
            KEYSTONE_PLAN.wings.find((w) => w.id === wing)!,
            desks[0]!.at,
          );
        return { deck, x, y };
      },
      berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
    operator((ctx) => {
      ctx.db.stationPlanHost.insert({
        ...{ stationId: "keystone", planId: "keystone", name: "Keystone" },
        ...{ planRevision: KEYSTONE_PLAN.revision, systemId: HOME_SYSTEM },
        ...{ factionId: "", ...station, heading: 0, stage: "public" },
        ...{ revision: 1n, updatedMicros: 0n },
      });
      ctx.db.stationBerthClaim.insert({
        ...{ shipId, stationId: "keystone", berthKey: `keystone/${berth.id}` },
        ...{ berthId: berth.id, wantedBerthId: "", kind: "collar" },
        entryId: shipPrefabBinding(ctx.db, shipId)!.eva!.entries[0]!.id,
        ...{ characterId: me, phase: "docked", collarM: 0, shiftM: 0 },
        ...{ fromX: 0, fromY: 0, fromVx: 0, fromVy: 0 },
        ...{ fromHeading: 0, fromOmega: 0, toX: 0, toY: 0, toHeading: 0 },
        ...{ moveSeconds: 0, collarOut: true, doorOpened: false },
        ...{ queuedMicros: 0n, expiresMicros: 0n, phaseMicros: 0n },
        revision: 1n,
      });
      expect(placeOnStation(ctx, me, "keystone", counterOf(GUNS))).toBe(true);
      changeMoney(ctx, ctx.db.character.id.find(me), {
        ...{ currency: "credits", delta: 10_000n },
        ...{ reason: "test", operationId: "test-money" },
      });
    });

    // The step of the release: it says first what will be, then does it, and has nothing to do again.
    let n = 0;
    const map = () => db.systemMapDefinition.id.find(HOME_SYSTEM),
      apply = (dryRun: boolean, expectedRevision = 0n, system = "home") => {
        const operationId = `fields-${++n}-test`;
        operator((ctx) =>
          worldModule.operatorApplySystemFields(ctx, {
            ...{ operationId, system, dryRun, expectedRevision },
          }),
        );
        return JSON.parse(
          db.shipOperatorOperation.operationId.find(operationId).summaryJson,
        );
      };
    expect(() =>
      player((ctx) =>
        worldModule.operatorApplySystemFields(ctx, {
          ...{ operationId: "not-allowed", system: "home" },
          ...{ dryRun: true, expectedRevision: 0n },
        }),
      ),
    ).toThrow("operator");
    const rollout = {
      operationId: "test-grade-rollout",
      action: "open",
      expectedRevision: 0n,
      expectedTechnology: 1,
    };
    expect(() =>
      player((ctx) => worldModule.operatorGradeRollout(ctx, rollout)),
    ).toThrow("operator");
    expect(() =>
      operator((ctx) => worldModule.operatorGradeRollout(ctx, rollout)),
    ).toThrow("Verify titanium");
    expect(apply(true)).toMatchObject({
      changed: true,
      differences: [
        KEYSTONE_FIELD,
        KEYSTONE_ICE_FIELD,
        KEYSTONE_DEEP_FIELD,
      ].map(({ name }) => `New asteroid field: ${name}`),
    });
    expect(map()).toBeFalsy();
    expect(() => apply(false, 7n)).toThrow("new dry run");
    expect(() => apply(true, 0n, ACUBENS.key)).toThrow("not in the world");
    expect(apply(false)).toMatchObject({ changed: true, revision: "1" });
    expect(apply(false, 1n)).toMatchObject({ changed: false, revision: "1" });
    expect(map().revision).toBe(1n);

    // The way back takes one field off and leaves the others; the step brings it again.
    const undo = (dryRun: boolean, expectedRevision = 0n) =>
        operator((ctx) =>
          worldModule.operatorRemoveSystemField(ctx, {
            ...{ operationId: `undo-${++n}-test`, system: "home" },
            ...{ fieldId: KEYSTONE_DEEP_FIELD.id, dryRun, expectedRevision },
          }),
        ),
      names = () =>
        (JSON.parse(map().documentJson) as SystemMapDocument).fields.map(
          ({ name }) => name,
        );
    undo(true);
    expect(names()).toHaveLength(3);
    undo(false, 1n);
    expect(names()).toEqual([KEYSTONE_FIELD.name, KEYSTONE_ICE_FIELD.name]);
    undo(false, 2n);
    expect(map().revision).toBe(2n);
    expect(apply(false, 2n)).toMatchObject({ changed: true, revision: "3" });

    // The dark field is placed only by its own word, and one step takes its rocks and its area off.
    const zones = () =>
      (JSON.parse(map().documentJson) as SystemMapDocument).zones ?? [];
    expect(names()).not.toContain(DARK_FIELD.name);
    const before = map().documentJson,
      dark = (dryRun: boolean, expectedRevision = 0n) =>
        operator((ctx) =>
          worldModule.operatorRemoveSystemField(ctx, {
            ...{ operationId: `undo-dark-${++n}`, system: "dark-field" },
            ...{ fieldId: "dark-field", dryRun, expectedRevision },
          }),
        );
    expect(apply(false, 3n, "dark-field")).toMatchObject({ changed: true });
    expect(names()).toContain(DARK_FIELD.name);
    expect(zones().find(({ id }) => id === DARK_FIELD_AREA.id)).toMatchObject({
      ...{ x: station.x + DARK_FIELD_AREA.x, y: station.y + DARK_FIELD_AREA.y },
      ambience: { look: "dark-field" },
    });
    expect(apply(false, 4n)).toMatchObject({ changed: false });
    expect(apply(true, 4n, "plasma-storm")).toMatchObject({ changed: true });
    dark(false, 4n);
    expect(map().documentJson).toBe(before);

    // Everybody has it on the chart, without what is in it, and Keystone is not inside.
    const [scape] = [
        ...worldModule.admittedSystemScapes(harness.viewContext(session.auth)),
      ],
      region = JSON.parse(scape!.regionsJson) as SpaceRegion;
    expect(region.charted!.map(({ name }) => name)).toEqual([
      KEYSTONE_FIELD.name,
      KEYSTONE_ICE_FIELD.name,
      KEYSTONE_DEEP_FIELD.name,
    ]);
    expect(scape!.regionsJson).not.toMatch(/iron-ore|"seed"/);

    // The shelves are what everybody buys from.
    const buy = (id: string, shopId: string) => {
      const price = shopOffers(stationShop(shopId)!).find(
        (o) => o.definitionId === id,
      )!.price;
      const args = {
        ...{ shopId, definitionId: id, quality: "common", quantity: 1 },
        // A shelf that is not full asks for more.
        expectedUnitPrice: BigInt(price * 2),
        expectedRevision: db.inventoryState.characterId.find(me).revision,
        operationId: `buy-${++n}`,
        expectedShipId: shipId,
      };
      player((ctx) => worldModule.buyShopFreight(ctx, args));
    };
    buy("part.mining-laser.sm", GUNS);
    const start = (commands: object[]) => {
      const args = {
        ...{ shipId, commandsJson: JSON.stringify(commands) },
        expectedInstanceRevision:
          db.constructionInstance.id.find(shipId).revision,
        operationId: `order-${++n}`,
      };
      player((ctx) => worldModule.startShipBuildQueue(ctx, args));
    };
    const laser = {
      ...{ do: "place", id: "laser", what: "mining-laser.sm", at: [12, -2] },
    };
    operator((ctx) =>
      placeOnStation(ctx, me, "keystone", counterOf(SHIP_BUILD_SHOP_ID)),
    );
    // It gets hot, and the counter says what is missing.
    expect(() => start([laser])).toThrow(/makes \d+ kW more heat/);
    operator((ctx) => placeOnStation(ctx, me, "keystone", counterOf(POWER)));
    buy("part.radiator.sm", POWER);
    operator((ctx) =>
      placeOnStation(ctx, me, "keystone", counterOf(SHIP_BUILD_SHOP_ID)),
    );
    start([
      { do: "place", id: "cooler", what: "radiator.sm", at: [11, 1] },
      laser,
    ]);
    // The drones take the two parts that were bought, and nothing else is needed.
    for (let i = 0; i < 20 && db.shipBuildQueue.shipId.find(shipId); i++) {
      const row = db.shipBuildQueue.shipId.find(shipId),
        wake = db.shipBuildWake.shipId.find(shipId);
      expect(row.statusReason).toBe("");
      operator((ctx) =>
        world.advanceMicros(
          BigInt(row.stepFinishesMicros) +
            1n -
            BigInt(ctx.timestamp.microsSinceUnixEpoch),
        ),
      );
      operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
    }
    expect(miningLasers(shipPrefabBinding(db, shipId)!.doc)).toHaveLength(1);
    expect([...db.stationFreight.by_character.filter(me)]).toEqual([]);
    expect([...db.shipCargoContainer.by_ship.filter(shipId)]).toHaveLength(1);

    // Out to the first rock that has something in it.
    const doc = JSON.parse(map().documentJson) as SystemMapDocument,
      field = doc.fields[0] as AsteroidField,
      middle = spatialCell(station),
      rock = Array.from({ length: 256 }, (_, i) =>
        fieldRocksInCell(
          field,
          doc.bodies,
          middle.cellX - 8 + (i % 16),
          middle.cellY - 8 + Math.floor(i / 16),
          { systemId: HOME_SYSTEM },
        ),
      )
        .flat()
        .find((r) => r.veins.length)!;
    const away = Math.hypot(rock.x - station.x, rock.y - station.y);
    expect(away).toBeGreaterThan(1_200);
    expect(away).toBeLessThan(2_600);
    const fly = (to: { x: number; y: number }) =>
      operator((ctx) => {
        const cell = spatialCell(to);
        ctx.db.shipWorldMotion.shipId.update({
          ...ctx.db.shipWorldMotion.shipId.find(shipId),
          ...{ x: to.x, y: to.y, vx: 0, vy: 0 },
          ...{ cellX: BigInt(cell.cellX), cellY: BigInt(cell.cellY) },
        });
      });
    operator((ctx) => {
      returnToShip(ctx, me);
      ctx.db.stationBerthClaim.shipId.delete(shipId);
    });
    fly({ x: rock.x - rock.radius - 60, y: rock.y });
    world.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId);
    player((ctx) => {
      worldModule.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(me),
        ...{ localX: seat.localX, localY: seat.localY },
      });
    });
    const flight = [
      ...worldModule.ownAuthoredFlights(harness.viewContext(session.auth)),
    ].find((row) => row.shipId === shipId)!;
    player((ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        ...{ stationId: flight.stationId, operationId: "seat" },
        expectedStationRevision: flight.stationRevision,
      }),
    );
    player((ctx) =>
      worldModule.startMiningRock(ctx, { shipId, rockId: rock.id }),
    );
    let piece: any;
    for (let i = 0; !piece && i < 40; i++) {
      world.advanceMicros(500_000n);
      world.stepWorldTicks(1);
      piece = [...db.salvageContainer.iter()].find(
        (p) => p.kind === "ore_chunk",
      );
    }
    expect(piece).toBeTruthy();
    fly(piece);
    operator(stepMiningContactCollect);
    expect(shipMotionOf(db, shipId)).toBeTruthy();
    const hold = [...db.inventoryItem.by_container.filter(crate.id)];
    expect(hold.map((i) => i.definitionId)).toEqual([
      rock.veins[0]!.materialId,
    ]);
  },
);

test("areas on the map lie clear of the ways from Keystone, and the operator script knows each of them", () => {
  const home = JSON.parse(
      readFileSync("packages/content/src/systems/home.json", "utf8"),
    ) as SystemMapDocument,
    script = readFileSync("scripts/system_fields.py", "utf8"),
    // From the middle of Keystone. The gate stands five kilometres north-east of it.
    gate = { x: 4_000, y: 3_000 },
    bodies = home.bodies.map(({ x, y }) => ({
      ...{ x: x - 599_880, y: y - 554_185 },
    })),
    areas = MAPPED_FIELDS.flatMap(({ zones = [] }) => zones),
    distance = ({ x, y }: { x: number; y: number }) => Math.hypot(x, y);
  for (const { key } of MAPPED_FIELDS) expect(script).toContain(`'${key}': `);
  expect(areas).toHaveLength(6);
  for (const area of areas) {
    const radius = Math.max(area.width, area.length) / 2;
    // The dark field is older and lies behind the depot of the start.
    if (area.id !== DARK_FIELD_AREA.id)
      for (const from of [{ x: 0, y: 0 }, gate])
        for (const to of [gate, ...bodies]) {
          const way = { x: to.x - from.x, y: to.y - from.y },
            length = distance(way) || 1,
            at = { x: area.x - from.x, y: area.y - from.y },
            along = Math.max(0, at.x * way.x + at.y * way.y) / length,
            reached = Math.min(length, along) / length;
          expect(
            distance({
              ...{ x: at.x - way.x * reached, y: at.y - way.y * reached },
            }) - radius,
            area.id,
          ).toBeGreaterThan(2_000);
        }
    for (const other of areas)
      if (other !== area)
        expect(
          distance({ x: area.x - other.x, y: area.y - other.y }) - radius,
        ).toBeGreaterThan(Math.max(other.width, other.length) / 2 + 5_000);
  }
  // The most dangerous one is the farthest.
  expect(areas.sort((a, b) => distance(b) - distance(a))[0]!.id).toBe(
    "plasma-storm",
  );
});
