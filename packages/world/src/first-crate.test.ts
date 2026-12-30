import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabCargoGrids,
  prefabOrigin,
  prefabPilotChair,
  prefabWakePoint,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { receivingDoor } from "@sidereal/sim/salvage-route";
import { floorPlace } from "./salvage-staging";
import { applyShipJumpDriveConfig } from "./jump-drive";
import { jumpDriveFootprints } from "@sidereal/sim/jump-drive-place";
import { firstCrate, starterSmallCrateCount } from "@sidereal/sim/first-crate";
import {
  PREFAB_DECK_ID,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import { walkFrom } from "@sidereal/sim/ship-build-check";
import { shipCargoContainerCollision } from "./construction-doors";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN, CURRENT_SHIP_PINS } from "./prefab-ship-pins";
import { prefabShipSpawner } from "./ship-assign";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import {
  shipPrefabBinding,
  signalShipLogic,
  stepShipLogic,
  logicDeviceState,
} from "./ship-logic";
import { shipMotionOf } from "./ship-motion";

it("a new ship comes with one empty crate, the biggest that its cargo grid takes", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const db = world.harness.db as any,
    { characterId, shipId } = world.enterPlayer(
      world.connectDevPlayer("crates"),
      "Crates",
    ),
    { systemId } = shipMotionOf(db, shipId) as any;
  every(
    CURRENT_SHIP_PINS.map((pin, i) => [pin.prefabId, i] as const),
    (id, i) => {
      const { shipId } = world.harness.withReducerTx(
        world.operatorAuth,
        (ctx: any) =>
          prefabShipSpawner(id)!.spawn(
            ctx,
            ctx.db.character.id.find(characterId),
            {
              name: "",
              boardActor: false,
              pose: {
                kind: "at",
                systemId,
                x: 9_000 + i * 200,
                y: 0,
                heading: 0,
              },
            },
          ),
      );
      const crates = [...db.shipCargoContainer.by_ship.filter(shipId)],
        plan = prefabById(id)!,
        wanted = firstCrate(plan),
        expected = [
          ...(wanted ? [wanted] : []),
          ...Array.from(
            { length: starterSmallCrateCount(plan) },
            () => "cargo-crate-small",
          ),
        ];
      expect(
        crates.map((c) => c.sizeClass),
        id,
      ).toEqual(expected);
      const binding = shipPrefabBinding(db, shipId)!;
      const holds = prefabCargoGrids(binding.doc).filter((grid) =>
        binding.eva.entries.some((e) => !e.airlock && e.room === grid.room),
      );
      if (id === "fed.l.bastion-plan")
        expect(crates[0]).toMatchObject({ x: 12, y: -2 });
      else if (holds.length)
        expect(
          holds.some(
            ({ rect: [a, b, c, d] }) =>
              crates[0].x >= a &&
              crates[0].x < c &&
              crates[0].y >= b &&
              crates[0].y < d,
          ),
          id,
        ).toBe(true);
      if (crates.length) {
        const { x, y } = crates[0];
        const target = receivingDoor(
          binding.doc,
          binding.eva,
          binding.logic,
          [x, y],
          binding.catalog,
        )!;
        if (target.way.length)
          expect(
            world.harness.withReducerTx(world.operatorAuth, (ctx) =>
              floorPlace(ctx, binding, target.chamber),
            ),
            id,
          ).toBeTruthy();
      }
      for (const chamber of binding.logic?.chambers ?? []) {
        for (const enabled of [false, true])
          withEconomyFactors(
            { "setting:salvage-route:enabled": { price: enabled ? 1 : 0 } },
            () => {
              for (const [signal, phase] of [
                ["open_outer", "vacuum"],
                ["open_inner", "pressurised"],
              ] as const) {
                world.harness.withReducerTx(world.operatorAuth, (ctx) =>
                  signalShipLogic(ctx, shipId, chamber.controllerId, signal),
                );
                world.advanceMicros(5000000n);
                world.harness.withReducerTx(world.operatorAuth, stepShipLogic);
                expect(
                  logicDeviceState(db, binding, chamber.controllerId),
                  id + " " + chamber.room + " " + signal + " " + enabled,
                ).toMatchObject({ phase });
              }
            },
          );
      }
      for (const tankSize of ["medium", "large"] as const) {
        const fit = jumpDriveFootprints(binding.doc, binding.catalog, tankSize);
        if (!fit?.tank || fit.hasNativeDrive) continue;
        // Move aside any starter crates whose hold grid doubles as the optional jump-drive bay;
        // players carry or tractor crates out before fitting an optional jump drive there.
        const moved = crates.slice(1).filter((c) => {
          const rect: readonly [number, number, number, number] = [
            c.x,
            c.y,
            c.x + 1,
            c.y + 1,
          ];
          const overlap = (a: readonly [number, number, number, number]) =>
            rect[0] < a[2] &&
            rect[2] > a[0] &&
            rect[1] < a[3] &&
            rect[3] > a[1];
          return overlap(fit.drive) || (fit.tank ? overlap(fit.tank) : false);
        });
        const firstOverlaps =
          crates[0] &&
          (() => {
            const c = crates[0];
            const rect = [c.x, c.y, c.x + 2, c.y + 2];
            return (
              rect[0] < fit.drive[2] &&
              rect[2] > fit.drive[0] &&
              rect[1] < fit.drive[3] &&
              rect[3] > fit.drive[1]
            );
          })();
        if (firstOverlaps) continue;
        world.harness.withReducerTx(world.operatorAuth, (ctx) => {
          for (const c of moved) ctx.db.shipCargoContainer.id.delete(c.id);
          const { after } = applyShipJumpDriveConfig(ctx, {
            shipId,
            installed: true,
            tankSize,
          });
          expect(after?.installed, id + " " + tankSize).toBe(true);
          if (id === "fed.l.bastion-plan") {
            const hold = binding.logic!.chambers.find(
              (c) => c.controllerId === "hold-controller",
            )!;
            expect(floorPlace(ctx, binding, hold), tankSize).toBeTruthy();
          }
          applyShipJumpDriveConfig(ctx, { shipId, installed: false });
          for (const c of moved) ctx.db.shipCargoContainer.insert(c);
        });
      }
      for (const { id } of crates)
        expect([...db.inventoryItem.by_container.filter(id)]).toEqual([]);
    },
  );
}, 120_000);

it("the first crate leaves the way open to every storage of a new ship, the place at the tank too", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const { characterId, shipId: home } = world.enterPlayer(
      world.connectDevPlayer("ways"),
      "Ways",
    ),
    { systemId } = shipMotionOf(world.harness.db as any, home) as any,
    catalog = defaultPrefabComponentCatalog();
  every(
    CURRENT_SHIP_PINS.map((pin, i) => [pin.prefabId, i] as const),
    (id, i) =>
      world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
        const { shipId } = prefabShipSpawner(id)!.spawn(
            ctx,
            ctx.db.character.id.find(characterId),
            {
              name: "",
              boardActor: false,
              pose: {
                ...{ kind: "at", systemId, x: 9_000 + i * 200 },
                ...{ y: 0, heading: 0 },
              },
            } as any,
          ),
          ship = prefabById(id)!,
          deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
            (d: any) => d.sourceDeckId === PREFAB_DECK_ID,
          ),
          // All doors open.
          empty = prefabWalkFrame(ship, catalog),
          frame = shipCargoContainerCollision(
            ctx,
            shipId,
            deck.id,
            prefabOrigin(ship),
            empty,
          ),
          bed =
            prefabWakePoint(ship, catalog) ??
            prefabPilotChair(ship, catalog)!.at,
          [ox, oy] = prefabOrigin(ship),
          reached = walkFrom(frame, [oy - bed[1], bed[0] - ox]);
        const missed = [
          ...ctx.db.instanceInventoryBinding.by_instance.filter(shipId),
        ]
          .map((b: any) => [
            b.placedObjectId.split(":").at(-1),
            ctx.db.inventoryContainerScope.containerId.find(b.containerId),
          ])
          .filter(([key]) => !key.startsWith("ammo"))
          .filter(
            ([, { accessX, accessY }]) =>
              !reached.some(
                ([x, y]) => Math.hypot(x - accessX, y - accessY) < 0.15,
              ),
          )
          .map(([key, { accessX, accessY }]) => `${key} ${accessX},${accessY}`);
        expect(missed).toEqual([]);
        expect(frame.obstacles.length > empty.obstacles.length).toBe(
          !!firstCrate(ship),
        );
      }),
  );
}, 120_000);
