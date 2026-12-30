import { applyShipJumpDriveConfig } from "./jump-drive";
import { evaBodyModel } from "@sidereal/sim/structure/skin";
import { expect, test } from "vitest";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { SHIP_PLANS, WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabCargoGrids, prefabOrigin } from "@sidereal/content/ship-prefab";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import { buildRooms } from "@sidereal/sim/factory-build";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  evaSolids,
  hullSurfaceAt,
  prefabEvaModel,
  shipToWorld,
  worldToShip,
} from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  inChamber,
  inDoorway,
  shipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  blocked,
  pullPosition,
  receivingDoor,
  routeAround,
  type PullPath,
} from "@sidereal/sim/salvage-route";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { saveCharacter } from "./character-place";
import { saveShipMotion } from "./ship-place";
import { shipMotionOf } from "./ship-motion";
import { floatFree } from "./eva";
import { deckFrame, floorPlace, freightPath } from "./salvage-staging";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import {
  canOccupyDeck,
  sweepDeckCircle,
} from "@sidereal/sim/construction-collision";
import { deckRouteGroups } from "@sidereal/sim/ship-furnishings";
import { FLOOR_GOODS_WAITING } from "./cargo-in-beam";
import { bindBought } from "./item-binding";
import { upgradePrefabShip } from "./ship-upgrade";
import { jumpDriveDeckObstacles } from "@sidereal/sim/jump-drive-place";
import { withLines } from "@sidereal/sim/factory-line-designs";
import type { P2 } from "@sidereal/sim/eva";
import {
  FED_BASTION_PIN,
  FED_BASTION_REPAIR_PIN,
  FED_WREN_PLAN_PIN,
  SHIP_PLAN_PINS,
} from "./prefab-ship-pins";
import { addCargoCrate, addGridCrate } from "./grid-storage-test-fixture";
import {
  stageParcel,
  spawnShipWreckSalvage,
  layScrap,
  pileMassKg,
} from "./salvage";
import {
  logicDeviceState,
  logicDoorOpen,
  shipPrefabBinding,
  stepShipLogic,
  signalShipLogic,
} from "./ship-logic";
import {
  deliverFreight,
  releaseIntake,
  stepSalvageDoors,
  intakePosition,
} from "./salvage-intake";
import { stepShipSalvageBeams } from "./ship-salvage-beam";

test(
  "every current grid has an interlocked intake and a tow clears intervening hulls",
  { timeout: 60000 },
  () => {
    const catalog = defaultPrefabComponentCatalog();
    const failures: string[] = [];
    for (const doc of [...SHIP_PLANS, WREN_PLAN]) {
      const eva = prefabEvaModel(doc, catalog),
        logic = shipLogicModel(doc, catalog);
      for (const grid of prefabCargoGrids(doc)) {
        const choice = receivingDoor(
          doc,
          eva,
          logic,
          [
            (grid.rect[0] + grid.rect[2]) / 2,
            (grid.rect[1] + grid.rect[3]) / 2,
          ],
          catalog,
        );
        expect(choice, doc.id).toBeDefined();
        const deck = prefabWalkFrame(doc, catalog);
        const { entry, way, landing, dest } = choice!;
        const check = (floor: P2, frame = deck) => {
          const inbound = freightPath(frame, entry.inside, [], floor);
          const outbound = way.length
            ? freightPath(frame, floor, way, dest)
            : [];
          expect(inbound, doc.id).toBeDefined();
          expect(outbound, doc.id).toBeDefined();
          if (doc.id === "fed.l.bastion-plan" && way.length && frame === deck)
            expect(outbound).toEqual([
              [5, -9],
              [3, -9],
              [3, -9.5],
              [1, -9.5],
              [1, -7],
            ]);
          let position = entry.inside;
          for (const to of [...inbound!, ...outbound!]) {
            const hit = sweepDeckCircle(
              frame,
              { shipId: frame.shipId, deckId: frame.deckId, position },
              [to[0] - position[0], to[1] - position[1]],
              0.25,
            );
            expect(hit.contacts, doc.id).toEqual([]);
            expect(hit.exhausted, doc.id).toBe(false);
            position = to;
          }
        };
        check(landing);
        if (doc.id === "fed.l.bastion-plan" && way.length)
          for (const size of ["medium", "large"] as const) {
            const fitted = withLines(
              deck,
              jumpDriveDeckObstacles(doc, catalog, size),
            );
            for (const u of [5.5, 6.5, 7.5, 8.5])
              check([u, size === "large" ? -10.4375 : -7.5625], fitted);
          }
        const model = evaBodyModel(doc, catalog);
        const walls = [
          { model, pose: { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 } },
        ];
        const { hatch, normal } = choice!.entry;
        for (const radius of [1.5, 1.6]) {
          const end: [number, number] = [
            hatch[0] + (radius + 1) * normal[0],
            hatch[1] + (radius + 1) * normal[1],
          ];
          for (const d of [Math.max(50, model.radiusM + 5), 200])
            for (let a = 0; a < 360; a += 5) {
              const rad = (a * Math.PI) / 180;
              const path = routeAround(
                walls,
                [d * Math.cos(rad), d * Math.sin(rad)],
                end,
                radius,
              );
              if (
                !path ||
                path.slice(1).some((b, i) => blocked(walls, path[i], b, radius))
              )
                failures.push(
                  doc.id + " " + choice!.entry.id + " " + d + "m " + a,
                );
            }
        }
        if (doc.id === "fed.l.bastion-plan")
          expect(choice?.entry.id).toBe("hold-outer");
      }
    }
    expect(failures.slice(0, 10), String(failures.length)).toEqual([]);
    const hull = evaSolids([
      {
        id: "box",
        outer: [
          [-5, -5],
          [5, -5],
          [5, 5],
          [-5, 5],
        ],
      },
    ]);
    const walls = [0, 20, 40].map((x) => ({
      model: hull,
      pose: { x, y: 0, heading: x / 30, vx: 0, vy: 0, omega: 0 },
    }));
    const alone = routeAround(walls.slice(0, 1), [-12, 0], [12, 0], 1.6);
    const crowd = Array.from({ length: 40 }, (_, i) => ({
      model: hull,
      pose: { ...walls[0].pose, x: i - 20, y: 15 },
    }));
    expect(routeAround([walls[0], ...crowd], [-12, 0], [12, 0], 1.6)).toEqual(
      alone,
    );
    const path = routeAround(walls, [-12, 0], [50, 0], 1.6)!;
    expect(path.length).toBeGreaterThan(2);
    for (let i = 1; i < path.length; i++)
      expect(blocked(walls, path[i - 1], path[i], 1.5)).toBe(false);
    expect(routeAround(walls, [-12, 0], [40, 0], 1.6)).toBeUndefined();
  },
);

test.each([
  "hold",
  "control",
  "interrupted batch",
  "drive",
  "helm",
  "jump",
  "docked",
  "pad",
  "destroyed",
  "power",
  "sale",
  "two beams",
])(
  "Collection protects the crew and accounts for a load (%s)",
  { timeout: 60000 },
  (delivery) => {
    const remote =
      delivery === "control" ||
      delivery === "interrupted batch" ||
      delivery === "drive";
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    w.configureStarterPrefab(
      SHIP_PLAN_PINS.find(
        (p) =>
          p.prefabId ===
          (delivery === "two beams"
            ? "fed.l.albatross-plan"
            : "fed.l.bastion-plan"),
      )!,
    );
    const alice = w.connectDevPlayer("tractor-test"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("tractor-guest"),
      guest = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    if (delivery === "hold") {
      const at = db.shipWorldMotion.shipId.find(shipId)!;
      db.shipWorldMotion.shipId.update({
        ...db.shipWorldMotion.shipId.find(guest.shipId)!,
        x: at.x + 30,
        y: at.y + 30,
      });
      harness.withReducerTx(alice.auth, (ctx) =>
        world.grantShipPassenger(ctx, {
          shipId,
          granteeId: guest.characterId,
          expectedInstanceRevision:
            ctx.db.constructionInstance.id.find(shipId)!.revision,
          expectedFlightRevision:
            ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
          durationSeconds: 3600,
          operationId: "tow-invite",
        }),
      );
      const grant = [
        ...db.constructionPassengerGrant.by_grantee.filter(bob.identity),
      ][0]!;
      const place = db.constructionLocation.characterId.find(
        guest.characterId,
      )!;
      harness.withReducerTx(bob.auth, (ctx) =>
        world.boardShipPassenger(ctx, {
          grantId: grant.id,
          expectedGrantRevision: grant.revision,
          expectedVisitId: place.visitId,
          expectedLocationRevision: place.revision,
          expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
            guest.characterId,
          )!.revision,
          operationId: "tow-board",
        }),
      );
    }
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "seat-tractor",
      }),
    );
    for (const { id } of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(id);
      db.inventoryContainerScope.containerId.delete(id);
      db.inventoryContainer.id.delete(id);
    }
    (remote ? addGridCrate : addCargoCrate)(db, shipId, "tractor-crate");
    if (delivery !== "two beams")
      db.shipCargoContainer.id.update({
        ...db.shipCargoContainer.id.find("tractor-crate")!,
        x: remote ? 12 : 10,
        y: remote ? -2 : -9,
        baseZM: remote ? 1 : 0,
      });
    if (delivery === "drive") {
      harness.withReducerTx(w.operatorAuth, (ctx) =>
        applyShipJumpDriveConfig(ctx, { shipId, installed: true }),
      );
      w.stepWorldTicks(2);
    }
    const binding = shipPrefabBinding(db, shipId)!;
    const door = () => logicDoorOpen(db, binding, "hold-outer");
    const lock = () => logicDeviceState(db, binding, "hold-controller");
    const guestAt = (x: number, connected = true) =>
      harness.withReducerTx(bob.auth, (ctx) =>
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(guest.characterId)!,
          shipId,
          localX: x,
          connected,
          localY: -9,
        }),
      );
    const step = (seconds: number) => {
      w.stepShipPowerTicks(1, BigInt(seconds * 1e6));
      harness.withReducerTx(w.operatorAuth, (ctx) => {
        stepSalvageDoors(ctx);
        stepShipLogic(ctx);
        stepShipSalvageBeams(ctx);
      });
    };
    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-47, 17]);
        harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "test-pile",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Scrap",
              theme: "",
              debris: "hull:400",
            },
            { "iron-ingot": 2 },
            24,
          );
        });
        const salvageId = [...db.salvageContainer.iter()].at(-1)!.id;
        if (delivery === "helm") {
          // Refuse the same blocked pickup twice, then allow it as soon as
          // the other hull moves. A refusal must not leave a claim behind.
          const other = db.shipWorldMotion.shipId.find(guest.shipId)!;
          db.shipWorldMotion.shipId.update({
            ...other,
            systemId: pose.systemId,
            x,
            y,
          });
          for (let attempt = 0; attempt < 2; attempt++)
            expect(() =>
              harness.withReducerTx(alice.auth, (ctx) =>
                world.collectSalvage(ctx, { shipId, salvageId }),
              ),
            ).toThrow("No clear path");
          db.shipWorldMotion.shipId.update(other);
        }
        if (delivery === "control") {
          const d = binding.logic!.doors.find((d) => d.doorId === "d-hold")!;
          const command = (value: string) =>
            harness.withReducerTx(alice.auth, (ctx) =>
              signalShipLogic(ctx, shipId, d.deviceId, "command", value),
            );
          command("close");
          expect(() =>
            harness.withReducerTx(alice.auth, (ctx) =>
              world.collectSalvage(ctx, { shipId, salvageId }),
            ),
          ).toThrow("Open the inner door");
          expect(lock()).toMatchObject({ phase: "pressurised" });
          command("open");
        }
        harness.withReducerTx(alice.auth, (ctx) =>
          world.collectSalvage(ctx, { shipId, salvageId }),
        );
        const route = () => db.salvageIntake.salvageId.find(salvageId);
        if (delivery === "two beams") {
          harness.withReducerTx(alice.auth, (ctx) => {
            layScrap(
              ctx,
              {
                sourceId: "other",
                systemId: pose.systemId,
                x: x - 20,
                y,
                sourceName: "Scrap",
                theme: "",
                debris: "hull:400",
              },
              { "iron-ingot": 1 },
              24,
            );
            world.collectSalvage(ctx, {
              shipId,
              salvageId: [...ctx.db.salvageContainer.iter()].find(
                (p) => p.sourceId === "other",
              )!.id,
            });
          });
          expect([...db.shipSalvageBeam.by_ship.filter(shipId)]).toHaveLength(
            2,
          );
          for (let i = 0; i < 16 && [...db.salvageIntake.iter()].length; i++) {
            step(1);
            const inside = [...db.salvageIntake.iter()].filter(
              (r) => JSON.parse(r.path).phase === "inside",
            );
            expect(inside.length).toBeLessThanOrEqual(1);
          }
          expect(
            [...db.inventoryItem.by_container.filter("tractor-crate")].reduce(
              (n, r) => n + r.quantity,
              0,
            ),
          ).toBe(3);
          return;
        }
        expect(route()?.doorId).toBe("hold-outer");
        expect(JSON.parse(route()!.path).points[1].s).toBe(0.8);
        const peek = () =>
          [
            ...world.visibleSalvageContainers(harness.viewContext(alice.auth)),
          ].find((r) => r.id === salvageId);
        expect(peek()?.pullPath).toBe(route()?.path);
        if (delivery !== "hold" && !remote) {
          const st = db.station.shipId.find(shipId)!;
          switch (delivery) {
            case "helm":
              db.station.id.update({ ...st, occupantId: undefined });
              break;
            case "jump": {
              const drive = harness.withReducerTx(
                w.operatorAuth,
                (ctx) =>
                  applyShipJumpDriveConfig(ctx, { shipId, installed: true })
                    .after!,
              );
              db.shipJumpDrive.shipId.update({ ...drive, phase: "transit" });
              break;
            }
            case "docked":
              db.shipDockingLink.insert({
                id: "link",
                collarAKey: "a",
                collarBKey: "b",
                entryAId: "lock-outer",
                entryBId: "lock-outer",
                systemId: pose.systemId,
                requestedBy: alice.identity,
                requestedByCharacterId: characterId,
                sealPressurized: true,
                revision: 1n,
                createdMicros: 0n,
                updatedMicros: 0n,
                shipAId: shipId,
                shipBId: guest.shipId,
                state: "docked",
              });
              break;
            case "pad":
              db.stationBerthClaim.insert({
                shipId,
                stationId: "port",
                berthKey: "port/pad",
                berthId: "pad",
                wantedBerthId: "pad",
                entryId: "",
                characterId,
                collarM: 0,
                shiftM: 0,
                fromX: 0,
                fromY: 0,
                fromVx: 0,
                fromVy: 0,
                fromHeading: 0,
                fromOmega: 0,
                toX: 0,
                toY: 0,
                toHeading: 0,
                moveSeconds: 0,
                collarOut: false,
                doorOpened: false,
                queuedMicros: 0n,
                phaseMicros: 0n,
                expiresMicros: 0n,
                revision: 1n,
                kind: "bay",
                phase: "docked",
              });
              break;
            case "destroyed":
              for (const m of binding.doc.mounts.filter((m) =>
                m.component.startsWith("reactor."),
              ))
                db.shipComponentDamage.insert({
                  id: shipId + "|mount:" + m.id,
                  shipId,
                  objectId: "mount:" + m.id,
                  componentId: m.component,
                  catalog: "test",
                  vitalMicros: 0n,
                  maxHp: 100,
                  performance: 0,
                  revision: 1n,
                  updatedMicros: 0n,
                  state: "destroyed",
                  hp: 0,
                });
              expect(
                [...db.shipComponentDamage.by_ship.filter(shipId)].length,
              ).toBeGreaterThan(0);
              break;
            case "power":
              db.shipPowerState.shipId.delete(shipId);
              break;
            case "sale":
              db.ship.id.update({
                ...db.ship.id.find(shipId)!,
                owner: bob.identity,
              });
              break;
          }
          harness.withReducerTx(w.operatorAuth, stepShipSalvageBeams);
          expect(route()).toBeNull();
          expect(peek()?.pulledBy).toBe("");
          expect(door()).toBe(false);
          expect([
            ...db.inventoryItem.by_container.filter("tractor-crate"),
          ]).toHaveLength(0);
          return;
        }
        const moving = {
          ...pose,
          x: pose.x + 2,
          y: pose.y - 1,
          heading: pose.heading + 0.75,
          vx: 2,
          vy: -1,
          omega: 0.75,
        };
        harness.withReducerTx(alice.auth, (ctx) =>
          saveShipMotion(ctx.db, moving),
        );
        step(0.5);
        expect(
          intakePosition(
            route()!,
            moving,
            harness.clock.now().microsSinceUnixEpoch,
          ),
        ).toEqual(shipToWorld(moving, [-47, 17]));
        guestAt(6);
        step(6);
        expect(door()).toBe(false);
        expect(route()?.notice).toContain("Seal suits");
        guestAt(0);
        if (delivery === "control") {
          // Fill every metre of the receiving grid. Keep the air and
          // the load outside until a real place becomes available.
          const boxes = Array.from({ length: 12 }, (_, i) => {
            const id = addGridCrate(db, shipId, "occupied-" + i);
            db.inventoryContainer.id.update({
              ...db.inventoryContainer.id.find(id)!,
              maxMassKg: 0,
            });
            db.shipCargoContainer.id.update({
              ...db.shipCargoContainer.id.find(id)!,
              x: 9.5 + (i % 3),
              y: -9 + Math.floor(i / 3),
            });
            return id;
          });
          step(0.1);
          expect(route()?.notice).toContain("floor");
          expect(lock()).toMatchObject({ phase: "pressurised" });
          for (const id of boxes) {
            db.shipCargoContainer.id.delete(id);
            db.inventoryContainerScope.containerId.delete(id);
            db.inventoryContainer.id.delete(id);
          }
        }
        step(0.1);
        expect(lock()).toMatchObject({ phase: "depressurising" });
        guestAt(6);
        step(4);
        expect(door()).toBe(false);
        // A disconnected visitor is safe. Give the crew three seconds
        // to leave after the interrupted cycle refills the chamber.
        guestAt(6, false);
        step(4);
        expect(lock()).toMatchObject({ phase: "pressurised" });
        step(3);
        step(4);
        expect(door()).toBe(true);
        if (delivery === "hold") {
          harness.withReducerTx(alice.auth, (ctx) =>
            signalShipLogic(ctx, shipId, "hold-controller", "open_inner"),
          );
          step(4);
          step(2.9);
          expect(lock()).toMatchObject({ phase: "pressurised", inner: "open" });
          expect(route()?.notice).toContain("crew");
          step(0.1);
          step(4);
          expect(door()).toBe(true);
        }
        expect(JSON.parse(route()!.path).phase).toBe("hold");
        step(0.75);
        expect(JSON.parse(route()!.path).phase).toBe("hold");
        step(0.05);
        expect(JSON.parse(route()!.path).phase).toBe("inside");
        if (delivery === "hold") {
          guestAt(0);

          const watch = () =>
            [
              ...world.visibleSalvageContainers(harness.viewContext(bob.auth)),
            ].find((r) => r.id === salvageId)?.pullPath;
          expect(JSON.parse(watch()!).points).toHaveLength(3);
          db.shipInventoryGrant.insert({
            id: "g",
            shipId,
            owner: alice.identity,
            granteeId: guest.characterId,
            granteeOwner: bob.identity,
            capability: "inventory.transfer",
            revoked: false,
            revision: 1n,
            expiresMicros: 2n ** 62n,
          });
          expect(watch()).toEqual(route()?.path);
        }
        if (delivery === "hold")
          expect(JSON.parse(route()!.path).points.at(-1)).toMatchObject({
            x: 8.75,
            y: -9.75,
            h: 0.5,
            s: 1.8,
          });
        expect(db.salvageContainer.id.find(salvageId)).toBeTruthy();
        step(2);
        if (remote) {
          const landed = "floor:" + salvageId;
          const floor = () =>
            [...db.salvageContainer.by_ship.filter(shipId)].filter((r) =>
              r.id.startsWith("floor:"),
            );
          expect(route()).toBeNull();
          expect(door()).toBe(true);
          expect(floor()).toHaveLength(1);
          const first = floor()[0]!;
          const item = [
            ...db.inventoryItem.by_container.filter(first.containerId),
          ][0]!;
          expect(db.inventoryContainer.id.find(item.containerId)?.shipId).toBe(
            shipId,
          );
          expect(
            [
              ...world.visibleSalvageContainers(
                harness.viewContext(alice.auth),
              ),
            ].find((r) => r.id === landed)?.pullPath,
          ).toBeTruthy();
          expect(
            [
              ...world.visibleSalvageContainers(harness.viewContext(bob.auth)),
            ].some((r) => r.id === landed),
          ).toBe(false);
          if (delivery === "interrupted batch") {
            db.shipPowerState.shipId.delete(shipId);
            harness.withReducerTx(w.operatorAuth, stepShipSalvageBeams);
            expect(db.salvageIntake.salvageId.find(landed)?.notice).toContain(
              "power",
            );
            expect(floor()[0]).toEqual(first);
            harness.withReducerTx(w.operatorAuth, (ctx) =>
              spawnShipWreckSalvage(ctx, shipId, pose.systemId, pose.x, pose.y),
            );
            expect(floor()).toHaveLength(0);
            expect(db.salvageContainer.id.find(salvageId)).toMatchObject({
              shipId: "",
              containerId: item.containerId,
            });
            expect(db.inventoryItem.id.find(item.id)).toEqual(item);
            return;
          }
          // A second pickup shares the open door, even on a single projector.
          w.stepWorldTicks(1);
          const [px, py] = shipToWorld(moving, [-60, 0]);
          const scrap = (sourceId: string) =>
            harness.withReducerTx(alice.auth, (ctx) => {
              layScrap(
                ctx,
                {
                  sourceId,
                  systemId: pose.systemId,
                  x: px,
                  y: py,
                  sourceName: "Scrap",
                  theme: "",
                  debris: "hull:400",
                },
                { "iron-ingot": 1 },
                24,
              );
              const other = [...ctx.db.salvageContainer.iter()].find(
                (p) => p.sourceId === sourceId,
              )!;
              return other.id;
            });
          const second = scrap("second");
          const hold = db.inventoryContainer.id.find("tractor-crate")!;
          const maxMassKg = harness.withReducerTx(alice.auth, (ctx) =>
            pileMassKg(ctx, first),
          );
          db.inventoryContainer.id.update({ ...hold, maxMassKg });
          const take = (id = second) =>
            harness.withReducerTx(alice.auth, (ctx) =>
              world.collectSalvage(ctx, { shipId, salvageId: id }),
            );
          expect(take).toThrow("Make room");
          expect(db.salvageContainer.id.find(second)?.shipId).toBe("");
          db.inventoryContainer.id.update(hold);
          take();
          step(5);
          expect(door()).toBe(true);
          step(2);
          expect(floor()).toHaveLength(2);
          expect(floor()[1].x !== first.x || floor()[1].y !== first.y).toBe(
            true,
          );
          expect(door()).toBe(true);
          if (delivery === "drive") {
            let took = 2;
            for (const name of [
              "third",
              "fourth",
              "fifth",
              "sixth",
              "seventh",
              "eighth",
            ]) {
              const st = lock();
              if (
                st?.kind === "airlock-controller" &&
                st.phase === "pressurising"
              )
                break;
              w.stepWorldTicks(1);
              take(scrap(name));
              step(5);
              expect(door()).toBe(true);
              step(2);
              took++;
            }
            expect(floor().length).toBe(took);
            expect(lock()).toMatchObject({ phase: "pressurising" });
            step(4);
            step(6);
            step(6);
            expect(floor()).toHaveLength(0);
            expect([
              ...db.inventoryItem.by_container.filter("tractor-crate"),
            ]).toMatchObject([{ quantity: took + 1 }]);
            return;
          }
          // The pilot leaves. The hoist still has two loads to deliver.
          db.station.id.update({
            ...db.station.shipId.find(shipId)!,
            occupantId: undefined,
          });
          db.character.id.update({
            ...db.character.id.find(characterId)!,
            connected: false,
          });
          step(0.05);
          step(0.6);
          expect(door()).toBe(false);
          expect(lock()).toMatchObject({ phase: "pressurising" });
          step(4);
          expect(
            JSON.parse(db.salvageIntake.salvageId.find(landed)!.path).points.at(
              -1,
            ),
          ).toMatchObject({
            x: 1.5,
            y: -7.5,
            h: 2,
          });
          const lifts = () =>
            [landed, "floor:" + second].map((id) => {
              const r = db.salvageIntake.salvageId.find(id)!;
              const [, start, raised, door] = JSON.parse(r.path).points;
              expect(
                Math.hypot(door.x - raised.x, door.y - raised.y) /
                  (door.s - raised.s),
              ).toBeCloseTo(5);
              return r.startMicros + BigInt(Math.round(start.s * 1e6));
            });
          const [a, b] = lifts();
          expect(b - a).toBe(350_000n);
          step(0.15);
          expect(lifts()).toEqual([a, b]);
          // The crate fills before arrival. Keep both jobs and replan.
          db.inventoryContainer.id.update({
            ...db.inventoryContainer.id.find("tractor-crate")!,
            maxMassKg: 0,
          });
          step(5);
          expect(floor()).toHaveLength(2);
          expect(db.salvageIntake.salvageId.find(landed)?.notice).toContain(
            "Make room",
          );
          // A full crate and two waiting parcels must not reverse a manual cycle.
          const request = (port: string) =>
            harness.withReducerTx(w.operatorAuth, (ctx) =>
              signalShipLogic(ctx, shipId, "hold-controller", port),
            );
          request("open_outer");
          step(4);
          step(5);
          expect(door()).toBe(true);
          expect(lock()).toMatchObject({ phase: "vacuum" });
          request("open_inner");
          step(4);
          expect(door()).toBe(false);
          expect(floor()).toHaveLength(2);
          const spare = addGridCrate(db, shipId, "spare");
          db.shipCargoContainer.id.update({
            ...db.shipCargoContainer.id.find(spare)!,
            x: 13,
            y: -2,
          });
          step(0.1);
          const [again, next] = lifts();
          expect(next - again).toBe(350_000n);
          expect(again).toBeGreaterThan(b);
          // Interrupt after the first lift but before the second.
          step(0.15);
          db.shipPowerState.shipId.delete(shipId);
          harness.withReducerTx(w.operatorAuth, stepShipSalvageBeams);
          expect(floor()).toHaveLength(2);
          step(0.1);
          const [restored, later] = lifts();
          expect(later - restored).toBe(350_000n);
          step(5);
          expect(floor()).toHaveLength(0);
        }
        expect(route()).toBeNull();
        expect(peek()).toBeUndefined();
        expect(
          [
            ...db.inventoryItem.by_container.filter(
              remote ? "spare" : "tractor-crate",
            ),
          ].reduce((n, row) => n + row.quantity, 0),
        ).toBe(remote ? 3 : 2);
        if (delivery === "hold") {
          const crate = db.shipCargoContainer.id.find("tractor-crate")!;
          db.shipCargoContainer.id.update({ ...crate, y: -10 });
          step(0.1);
          step(4);
          expect(door()).toBe(true);
          db.shipCargoContainer.id.update(crate);
        }
        step(0.1);
        step(4);
        expect(door()).toBe(false);
        step(4);
        expect(lock()).toMatchObject({ phase: "pressurised" });
        expect([...db.salvageDoor.iter()]).toHaveLength(0);
      },
    );
  },
);

test(
  "a suited owner can call the Wren's only airlock while a parcel waits for storage",
  { timeout: 30000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    w.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const player = w.connectDevPlayer("outside");
    const { shipId, characterId } = w.enterPlayer(player, "Outside");
    w.stepWorldTicks(2);
    const binding = shipPrefabBinding(db, shipId)!,
      logic = binding.logic!;
    expect(logic.chambers).toHaveLength(1);
    const [chamber] = logic.chambers;
    const entry = binding.eva.entries.find((e) => e.room === chamber.room)!;
    const panel = logic.panels.find(
      (p) =>
        p.side === "exterior" &&
        logic.graph.wires
          .get(p.deviceId + ".pressed")
          ?.some((link) => link.device === chamber.controllerId),
    )!;
    const pose = shipMotionOf(db, shipId)!;
    const [x, y] = shipToWorld(pose, panel.front);
    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const id = harness.withReducerTx(w.operatorAuth, (ctx) => {
          const floor = floorPlace(ctx, binding, chamber)!;
          for (const crate of ctx.db.shipCargoContainer.by_ship.filter(
            shipId,
          )) {
            ctx.db.inventoryContainer.id.update({
              ...ctx.db.inventoryContainer.id.find(crate.id)!,
              maxMassKg: 0,
            });
          }
          layScrap(
            ctx,
            {
              sourceId: "waiting",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Scrap",
              theme: "",
              debris: "hull:400",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "waiting",
          )!;
          const salvageId = stageParcel(
            ctx,
            pile.id,
            shipId,
            floor.deckId,
            floor.at,
          );
          const now = ctx.timestamp.microsSinceUnixEpoch;
          const doorId = entry.id;
          ctx.db.salvageIntake.insert({
            shipId,
            salvageId,
            characterId,
            doorId,
            revision: binding.revision,
            startMicros: now,
            endMicros: now,
            notice: "",
            path: JSON.stringify({
              shipId,
              doorId,
              phase: "inside",
              kind: "beam",
              mountId: "test",
              points: [{ x: floor.at[0], y: floor.at[1], h: 0, s: 0 }],
            }),
            transfer: JSON.stringify({
              controllerId: chamber.controllerId,
              floor,
              way: [],
            }),
          });
          floatFree(ctx, ctx.db.character.id.find(characterId)!, {
            shipId,
            deckId: floor.deckId,
            systemId: pose.systemId,
            x,
            y,
            vx: 0,
            vy: 0,
            heading: 0,
          });
          ctx.db.evaBody.characterId.update({
            ...ctx.db.evaBody.characterId.find(characterId)!,
            phase: "local",
            anchorShipId: shipId,
            localX: panel.front[0],
            localY: panel.front[1],
          });
          return salvageId;
        });
        const step = () => {
          w.stepShipPowerTicks(1, 4_000_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
        };
        step();
        expect(db.salvageIntake.salvageId.find(id)?.notice).toContain(
          "Make room",
        );
        // The last automatic cycle still has a close timer. A real
        // request to enter supersedes it, even if the crate is full.
        db.salvageDoor.insert({
          key: shipId + "/" + entry.id,
          shipId,
          doorId: entry.id,
          controllerId: chamber.controllerId,
          revision: binding.revision,
          closeMicros: harness.clock.now().microsSinceUnixEpoch,
        });
        harness.withReducerTx(player.auth, (ctx) =>
          world.pressShipButton(ctx, { shipId, deviceId: panel.deviceId }),
        );
        expect([...db.salvageDoor.by_ship.filter(shipId)]).toHaveLength(0);
        step();
        step();
        expect(logicDoorOpen(db, binding, entry.id)).toBe(true);
        expect(db.salvageContainer.id.find(id)?.shipId).toBe(shipId);
        harness.withReducerTx(player.auth, (ctx) =>
          signalShipLogic(ctx, shipId, chamber.controllerId, "open_inner"),
        );
        step();
        expect(logicDoorOpen(db, binding, entry.id)).toBe(false);
        expect(
          logicDeviceState(db, binding, chamber.controllerId),
        ).toMatchObject({ phase: "pressurised" });
      },
    );
  },
);

test(
  "floor goods block jump drive, factory line, crate placement and stay reachable across ship upgrades",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const player = w.connectDevPlayer("floor-guard");
    const { shipId, characterId } = w.enterPlayer(player, "Guard");
    w.stepWorldTicks(2);
    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const deckId = [...db.constructionDeck.by_instance.filter(shipId)][0]!.id;
    const pose = shipMotionOf(db, shipId)!;

    // Stage a loose parcel on a clear interior hold-grid tile (away from doors, inside jump drive footprint).
    const [ox, oy] = prefabOrigin(binding.doc);
    const holdGrid = prefabCargoGrids(binding.doc).find(
      (g) => g.room === "hold",
    )!;
    const spot = harness.withReducerTx(w.operatorAuth, (ctx) => {
      const planX = Math.floor(holdGrid.rect[0] + 1); // integer grid cell inside hold
      const planY = Math.floor(holdGrid.rect[1] + 2);
      const place = {
        deckId,
        x: planX,
        y: planY,
        at: [oy - (planY + 0.5), planX + 0.5 - ox] as [number, number],
      };
      const [x, y] = shipToWorld(pose, [-20, 0]);
      layScrap(
        ctx,
        {
          sourceId: "guard-parcel",
          systemId: pose.systemId,
          x,
          y,
          sourceName: "Ore",
          theme: "",
          debris: "hull:100",
        },
        { "iron-ingot": 1 },
        24,
      );
      const pile = [...ctx.db.salvageContainer.iter()].find(
        (p) => p.sourceId === "guard-parcel",
      )!;
      const fid = stageParcel(ctx, pile.id, shipId, place.deckId, place.at);
      const now = ctx.timestamp.microsSinceUnixEpoch;
      ctx.db.salvageIntake.insert({
        shipId,
        salvageId: fid,
        characterId,
        doorId: "hold-outer",
        revision: binding.revision,
        startMicros: now,
        endMicros: now,
        notice: "",
        path: JSON.stringify({
          shipId,
          doorId: "hold-outer",
          phase: "inside",
          kind: "beam",
          mountId: "test",
          points: [{ x: place.at[0], y: place.at[1], h: 0, s: 0 }],
        }),
        transfer: JSON.stringify({
          controllerId: chamber.controllerId,
          floor: place,
          way: [],
          dest: [1, -7],
          topM: 1,
        }),
      });
      return { place, fid };
    });

    // 1. Fitting a jump drive over waiting floor goods must refuse with the shared plain sentence.
    expect(() =>
      harness.withReducerTx(w.operatorAuth, (ctx) =>
        applyShipJumpDriveConfig(ctx, {
          shipId,
          installed: true,
          tankSize: "large",
        }),
      ),
    ).toThrow(FLOOR_GOODS_WAITING);

    // 2. Placing a cargo crate on the same tile must refuse with the exact same sentence.
    expect(() =>
      harness.withReducerTx(player.auth, (ctx) =>
        world.placeCargoContainer(ctx, {
          shipId,
          deckId,
          sizeClass: "cargo-crate-small",
          x: Math.floor(spot.place.x),
          y: Math.floor(spot.place.y),
          quarterTurns: 0,
          label: "Blocked",
          expectedRevision: ctx.db.ship.id.find(shipId)!.revision,
          operationId: "crate-on-floor-goods",
        }),
      ),
    ).toThrow(FLOOR_GOODS_WAITING);

    // 3. Building a factory store on the same tile must refuse with the exact same sentence.
    const room = buildRooms(
      binding.doc,
      prefabComponentCatalogFor(binding.catalog.revision),
    ).find((r) => r.id === "hold")!;
    const rx = Math.floor(spot.place.at[0] - room.x0);
    const ry = Math.floor(spot.place.at[1] - room.y0);
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      const ch = ctx.db.character.id.find(characterId)!;
      saveCharacter(ctx, {
        ...ch,
        localX: room.x0 + 0.5,
        localY: room.y0 + 0.5,
      });
    });
    expect(() =>
      harness.withReducerTx(player.auth, (ctx) =>
        world.buildFactoryLine(ctx, {
          roomId: "hold",
          seenJson: "",
          editsJson: JSON.stringify([
            { do: "belt", from: [rx, ry], to: [rx, ry + 1] },
          ]),
          expectedRevision:
            ctx.db.inventoryState.characterId.find(characterId)?.revision ?? 0n,
          operationId: "factory-on-floor-goods",
        }),
      ),
    ).toThrow(FLOOR_GOODS_WAITING);

    // 4. Upgrading a ship plan with floor goods on an obstructed spot keeps them clear,
    // reachable from spawn, and rebound in salvageIntake.
    w.configureStarterPrefab(FED_BASTION_PIN);
    const upPlayer = w.connectDevPlayer("floor-upgrade");
    const up = w.enterPlayer(upPlayer, "Upgrader");
    w.stepWorldTicks(2);
    const upInst = db.constructionInstance.id.find(up.shipId)!;
    const upDeckId = [...db.constructionDeck.by_instance.filter(up.shipId)][0]!
      .id;
    const upPose = shipMotionOf(db, up.shipId)!;
    const upFid = harness.withReducerTx(w.operatorAuth, (ctx) => {
      const [x, y] = shipToWorld(upPose, [-20, 0]);
      layScrap(
        ctx,
        {
          sourceId: "upgrade-floor-parcel",
          systemId: upPose.systemId,
          x,
          y,
          sourceName: "Ore",
          theme: "",
          debris: "hull:100",
        },
        { "iron-ingot": 1 },
        24,
      );
      const pile = [...ctx.db.salvageContainer.iter()].find(
        (p) => p.sourceId === "upgrade-floor-parcel",
      )!;
      // Place on an obstructed point [0, 0] so upgrade must relocate it to clear, reachable deck.
      const fid = stageParcel(ctx, pile.id, up.shipId, upDeckId, [0, 0]);
      const now = ctx.timestamp.microsSinceUnixEpoch;
      ctx.db.salvageIntake.insert({
        shipId: up.shipId,
        salvageId: fid,
        characterId: up.characterId,
        doorId: "hold-outer",
        revision: upInst.revision,
        startMicros: now,
        endMicros: now,
        notice: "",
        path: JSON.stringify({
          shipId: up.shipId,
          doorId: "hold-outer",
          phase: "inside",
          kind: "beam",
          mountId: "test",
          points: [{ x: 0, y: 0, h: 0, s: 0 }],
        }),
        transfer: JSON.stringify({
          controllerId: "hold-controller",
          floor: { deckId: upDeckId, x: 0, y: 0, at: [0, 0] },
          way: [],
          dest: [1, -7],
          topM: 1,
        }),
      });
      return fid;
    });
    harness.withReducerTx(w.operatorAuth, (ctx) =>
      upgradePrefabShip(ctx, {
        shipId: up.shipId,
        expectedSourceBlueprintSha256: FED_BASTION_PIN.blueprintSha256,
        expectedInstanceRevision: upInst.revision,
        targetPrefabId: FED_BASTION_REPAIR_PIN.prefabId,
        expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
        operationId: "upgrade-with-floor-goods",
        dryRun: false,
      }),
    );
    const afterPile = db.salvageContainer.id.find(upFid)!;
    expect(afterPile.shipId).toBe(up.shipId);
    const afterIntake = db.salvageIntake.salvageId.find(upFid);
    expect(afterIntake).toBeDefined();
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      const frame = deckFrame(ctx, up.shipId)!;
      const afterInst = ctx.db.constructionInstance.id.find(up.shipId)!;
      expect(
        canOccupyDeck(
          frame,
          {
            shipId: up.shipId,
            deckId: frame.deckId,
            position: [afterPile.x, afterPile.y],
          },
          0.25,
        ),
      ).toBe(true);
      const [g0, g1] = deckRouteGroups(
        frame,
        [
          [afterInst.spawnX, afterInst.spawnY],
          [afterPile.x, afterPile.y],
        ],
        0.25,
      );
      expect(g0).toBeGreaterThanOrEqual(0);
      expect(g1).toBe(g0);
    });
  },
);

test(
  "blocked floor parcels back off, respect per-tick cap, and replan immediately when the deck changes",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const p1 = w.connectDevPlayer("backoff-1"),
      s1 = w.enterPlayer(p1, "One");
    const p2 = w.connectDevPlayer("backoff-2"),
      s2 = w.enterPlayer(p2, "Two");
    w.stepWorldTicks(2);
    const pose1 = shipMotionOf(db, s1.shipId)!;
    harness.withReducerTx(p2.auth, (ctx) =>
      saveShipMotion(ctx.db, {
        ...shipMotionOf(ctx.db, s2.shipId)!,
        x: pose1.x + 500,
        y: pose1.y,
      }),
    );
    w.stepWorldTicks(6);
    for (const row of [...db.shipCargoContainer.by_ship.filter(s1.shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    for (const row of [...db.shipCargoContainer.by_ship.filter(s2.shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    const c1 = addGridCrate(db, s1.shipId, "backoff-dest-1");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(c1)!,
      x: 12,
      y: -2,
    });
    const c2 = addGridCrate(db, s2.shipId, "backoff-dest-2");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(c2)!,
      x: 12,
      y: -2,
    });

    const b1 = shipPrefabBinding(db, s1.shipId)!;
    const b2 = shipPrefabBinding(db, s2.shipId)!;
    const deck1 = [...db.constructionDeck.by_instance.filter(s1.shipId)][0]!.id;
    const deck2 = [...db.constructionDeck.by_instance.filter(s2.shipId)][0]!.id;
    const ch1 = b1.logic!.chambers.find((c) => c.room === "hold")!;
    const ch2 = b2.logic!.chambers.find((c) => c.room === "hold")!;

    const stageOn = (
      shipId: string,
      characterId: string,
      deckId: string,
      b: NonNullable<ReturnType<typeof shipPrefabBinding>>,
      ch: typeof ch1,
      count: number,
      tag: string,
    ) => {
      const ids: string[] = [];
      for (let i = 0; i < count; i++) {
        const fid = harness.withReducerTx(w.operatorAuth, (ctx) => {
          const place = floorPlace(ctx, b, ch)!;
          const pose = shipMotionOf(ctx.db, shipId)!;
          const src = `${tag}-${i}`;
          layScrap(
            ctx,
            {
              sourceId: src,
              systemId: pose.systemId,
              x: pose.x - 10,
              y: pose.y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (r) => r.sourceId === src,
          )!;
          const id = stageParcel(ctx, pile.id, shipId, deckId, place.at);
          const now = ctx.timestamp.microsSinceUnixEpoch;
          ctx.db.salvageIntake.insert({
            shipId,
            salvageId: id,
            characterId,
            doorId: "hold-outer",
            revision: b.revision,
            startMicros: now,
            endMicros: now,
            notice: "",
            path: JSON.stringify({
              shipId,
              doorId: "hold-outer",
              phase: "inside",
              kind: "beam",
              mountId: "test",
              points: [{ x: place.at[0], y: place.at[1], h: 0, s: 0 }],
            }),
            transfer: JSON.stringify({
              controllerId: ch.controllerId,
              floor: place,
              way: [{ id: "d-hold", at: [4, -9], toward: [-1, 0] }],
              dest: [1, -7],
              topM: 1,
            }),
          });
          return id;
        });
        ids.push(fid);
      }
      return ids;
    };

    const blockedIds = stageOn(
      s1.shipId,
      s1.characterId,
      deck1,
      b1,
      ch1,
      4,
      "blk",
    );
    // Block the inner corridor on ship 1 with a factory store.
    const blockerId = s1.shipId + "/block-corridor";
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      ctx.db.factoryLine.insert({
        id: blockerId,
        instanceId: s1.shipId,
        deckId: deck1,
        designId: "built",
        name: "Block",
        x: 3,
        y: -9,
        layoutJson: JSON.stringify({
          ...emptyLayout(2, 2),
          stores: [{ id: "s1", x: 0, y: 0, turns: 0 }],
        }),
        createdMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    });

    withEconomyFactors(
      {
        "setting:salvage-route:enabled": { price: 2 },
        "setting:salvage-route:plans-per-tick": { price: 0.5 },
      },
      () => {
        const tick = () => {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) =>
            deliverFreight(ctx, 24),
          );
        };
        // Tick 1: per-tick cap = 2, so only 2 of the 4 blocked parcels plan and get the notice.
        tick();
        const noticed1 = blockedIds.filter(
          (id) =>
            db.salvageIntake.salvageId.find(id)?.notice ===
            "Clear the way to the receiving crate.",
        );
        expect(noticed1).toHaveLength(2);

        // Tick 2: the first 2 are sleeping in backoff (0 slots used), so the remaining 2 plan.
        tick();
        const noticed2 = blockedIds.filter(
          (id) =>
            db.salvageIntake.salvageId.find(id)?.notice ===
            "Clear the way to the receiving crate.",
        );
        expect(noticed2).toHaveLength(4);

        // Stage 2 unblocked parcels on ship 2. Because all 4 blocked parcels on ship 1 are
        // in backoff, ship 2's 2 parcels consume both slots immediately on tick 3.
        const freeIds = stageOn(
          s2.shipId,
          s2.characterId,
          deck2,
          b2,
          ch2,
          2,
          "ok",
        );
        const snapBefore = blockedIds.map(
          (id) => db.salvageIntake.salvageId.find(id)!.endMicros,
        );
        tick();
        expect(
          freeIds.filter(
            (id) =>
              JSON.parse(db.salvageIntake.salvageId.find(id)!.transfer)
                .delivering,
          ),
        ).toHaveLength(2);
        // No writes to the 4 sleeping blocked parcels.
        expect(
          blockedIds.map(
            (id) => db.salvageIntake.salvageId.find(id)!.endMicros,
          ),
        ).toEqual(snapBefore);

        // Remove the obstacle while still well inside the 1 s backoff window (200 ms elapsed).
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          ctx.db.factoryLine.id.delete(blockerId);
        });
        // Deck changed -> immediate replan (2 on tick 4, 2 on tick 5 due to cap=2).
        tick();
        expect(
          blockedIds.filter(
            (id) =>
              JSON.parse(db.salvageIntake.salvageId.find(id)!.transfer)
                .delivering,
          ),
        ).toHaveLength(2);
        tick();
        expect(
          blockedIds.filter(
            (id) =>
              JSON.parse(db.salvageIntake.salvageId.find(id)!.transfer)
                .delivering,
          ),
        ).toHaveLength(4);
      },
    );
  },
);

test(
  "blocked inside way keeps the outer cargo door closed instead of venting air repeatedly",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const player = w.connectDevPlayer("no-vent");
    const { shipId, characterId } = w.enterPlayer(player, "Keeper");
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(player.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(player.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(player.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "seat-no-vent",
      }),
    );
    w.stepWorldTicks(4);

    const binding = shipPrefabBinding(db, shipId)!;
    const entry = binding.eva.entries.find((e) => e.id === "hold-outer")!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const deckId = [...db.constructionDeck.by_instance.filter(shipId)][0]!.id;
    // Block entry.inside inside the hold so the parcel cannot enter from hold-outer.
    const blockerId = shipId + "/block-entry";
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      ctx.db.factoryLine.insert({
        id: blockerId,
        instanceId: shipId,
        deckId,
        designId: "built",
        name: "EntryBlock",
        x: Math.floor(entry.inside[0]),
        y: Math.floor(entry.inside[1]),
        layoutJson: JSON.stringify({
          ...emptyLayout(1, 1),
          stores: [{ id: "s1", x: 0, y: 0, turns: 0 }],
        }),
        createdMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    });

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(player.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "blocked-entry-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "blocked-entry-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Step 25 s in 0.5 s increments: the parcel arrives outside hold-outer and waits.
        // The outer door must never open and the chamber must stay pressurised.
        let openedCount = 0;
        let nonPressurisedCount = 0;
        for (let i = 0; i < 50; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          if (logicDoorOpen(db, binding, "hold-outer")) openedCount++;
          const lock = logicDeviceState(db, binding, chamber.controllerId);
          if (
            lock?.kind === "airlock-controller" &&
            lock.phase !== "pressurised"
          )
            nonPressurisedCount++;
        }
        expect(openedCount).toBe(0);
        expect(nonPressurisedCount).toBe(0);
        expect([...db.salvageDoor.by_ship.filter(shipId)]).toHaveLength(0);
        expect(db.salvageIntake.salvageId.find(pileId)?.notice).toBe(
          "Clear the way to the receiving crate.",
        );

        // Clearing the obstacle lets the door open and stow the parcel cleanly.
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          ctx.db.factoryLine.id.delete(blockerId);
        });
        for (let i = 0; i < 40; i++) {
          w.stepShipPowerTicks(1, 1_000_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          if (
            !db.salvageContainer.id.find(pileId) &&
            !db.salvageContainer.id.find("floor:" + pileId)
          )
            break;
        }
        let stowed = 0;
        for (const c of db.shipCargoContainer.by_ship.filter(shipId))
          for (const it of db.inventoryItem.by_container.filter(c.id))
            stowed += it.quantity;
        expect(stowed).toBeGreaterThanOrEqual(1);
      },
    );
  },
);

test(
  "moving the receiving crate during an inside crossing routes around obstacles at indoor speed",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const player = w.connectDevPlayer("redirect-inside");
    const { shipId, characterId } = w.enterPlayer(player, "Mover");
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(player.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(player.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(player.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "seat-redirect",
      }),
    );
    w.stepWorldTicks(4);

    const binding = shipPrefabBinding(db, shipId)!;
    const deckId = [...db.constructionDeck.by_instance.filter(shipId)][0]!.id;
    const [ox, oy] = prefabOrigin(binding.doc);
    // Remove issued inner crate so the hold crate is the sole receiving crate (direct crossing, transfer === "").
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      for (const c of [...ctx.db.shipCargoContainer.by_ship.filter(shipId)]) {
        ctx.db.shipCargoContainer.id.delete(c.id);
      }
    });
    // Hold cargo grid is [9.5, -9, 12.5, -5] in plan coords.
    // Place a small crate at [9.5, -6] and a 1x1 factory store obstacle at [10.5, -6] right beside it.
    const grid = prefabCargoGrids(binding.doc).find((g) => g.room === "hold")!;
    const crateId = addGridCrate(db, shipId, "hold-redirect-crate");
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      const cr = ctx.db.shipCargoContainer.id.find(crateId)!;
      ctx.db.shipCargoContainer.id.update({
        ...cr,
        deckId,
        x: grid.rect[0],
        y: grid.rect[3] - 1,
      });
    });
    // Put a 1x1 factory tank at plan [10.5..11.5, -6..-5], directly between [9.5, -6] and [11.5, -6].
    const midPlanX = grid.rect[0] + 1;
    const midPlanY = grid.rect[3] - 1;
    const obsShipX = oy - (midPlanY + 1);
    const obsShipY = midPlanX - ox;
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      ctx.db.factoryLine.insert({
        id: shipId + "/mid-pillar",
        instanceId: shipId,
        deckId,
        designId: "built",
        name: "MidPillar",
        x: obsShipX,
        y: obsShipY,
        layoutJson: JSON.stringify({
          ...emptyLayout(1, 1),
          pieces: [
            { id: "p1", kind: "splitter", x: 0, y: 0, level: 0, turns: 0 },
          ],
        }),
        createdMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    });

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(player.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "redirect-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "redirect-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Advance in 50 ms ticks until the parcel enters phase === "inside" and is near the crate.
        let entered = false;
        for (let i = 0; i < 400; i++) {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const r = db.salvageIntake.salvageId.find(pileId);
          const now = harness.clock.now().microsSinceUnixEpoch;
          if (
            r &&
            JSON.parse(r.path).phase === "inside" &&
            r.endMicros - now <= 400_000n
          ) {
            entered = true;
            break;
          }
        }
        expect(entered).toBe(true);
        const beforeRoute = db.salvageIntake.salvageId.find(pileId)!;
        expect(beforeRoute.transfer).toBe("");

        // Move the receiving crate across the factory tank obstacle while crossing!
        const destPlanX = grid.rect[2] - 1;
        const destPlanY = grid.rect[3] - 1;
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          const cr = ctx.db.shipCargoContainer.id.find(crateId)!;
          ctx.db.shipCargoContainer.id.update({
            ...cr,
            x: destPlanX,
            y: destPlanY,
          });
        });

        // Advance past beforeRoute.endMicros so advanceIntake detects the moved crate and redirects.
        const waitMicros =
          beforeRoute.endMicros -
          harness.clock.now().microsSinceUnixEpoch +
          50_000n;
        w.stepShipPowerTicks(1, waitMicros > 50_000n ? waitMicros : 50_000n);
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageBeams(ctx);
        });

        const afterRoute = db.salvageIntake.salvageId.find(pileId)!;
        expect(afterRoute.startMicros).toBeGreaterThan(beforeRoute.startMicros);
        const afterPath = JSON.parse(afterRoute.path) as {
          points: { x: number; y: number; h: number; s: number }[];
        };
        const added = afterPath.points;
        expect(added.length).toBeGreaterThanOrEqual(4);

        // Every redirected horizontal leg must clear the obstacle and move at indoor speed (5 m/s, not 34 m/s).
        const frame = harness.withReducerTx(w.operatorAuth, (ctx) =>
          deckFrame(ctx, shipId)!,
        );
        const raised = {
          ...frame,
          obstacles: frame.obstacles.filter(
            (o) => !o.id.startsWith("ship-cargo:"),
          ),
          segments: frame.segments.filter(
            (s) => !s.id.startsWith("ship-cargo:"),
          ),
        };
        let totalDist = 0;
        let totalMoveTime = 0;
        let horizLegs = 0;
        for (let i = 1; i < added.length; i++) {
          const a = added[i - 1]!,
            b = added[i]!;
          const d = Math.hypot(b.x - a.x, b.y - a.y);
          if (d > 1e-4) {
            horizLegs++;
            totalDist += d;
            totalMoveTime += b.s - a.s;
            const hit = sweepDeckCircle(
              raised,
              {
                shipId: raised.shipId,
                deckId: raised.deckId,
                position: [a.x, a.y],
              },
              [b.x - a.x, b.y - a.y],
              0.25,
            );
            expect(hit.contacts).toEqual([]);
            expect(hit.exhausted).toBe(false);
          }
        }
        // Must take > 1 leg around the intervening obstacle rather than a straight line through it.
        expect(horizLegs).toBeGreaterThanOrEqual(2);
        expect(totalDist).toBeGreaterThan(2);
        // Indoor speed is 5 m/s (outdoor speed would be 34 m/s).
        expect(totalDist / totalMoveTime).toBeCloseTo(5, 1);

        // Advance to completion and verify the parcel stows into the moved crate.
        for (let i = 0; i < 80; i++) {
          w.stepShipPowerTicks(1, 200_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          if (!db.salvageIntake.salvageId.find(pileId)) break;
        }
        const stowed = [
          ...db.inventoryItem.by_container.filter(crateId),
        ].reduce((sum, it) => sum + it.quantity, 0);
        expect(stowed).toBe(1);
      },
    );
  },
);

test(
  "breaking off a beam pull halfway saves its drawn position and cells outside the hull",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const player = w.connectDevPlayer("breakoff-halfway");
    const { shipId, characterId } = w.enterPlayer(player, "Puller");
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(player.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(player.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(player.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "seat-breakoff",
      }),
    );
    w.stepWorldTicks(4);

    const binding = shipPrefabBinding(db, shipId)!;
    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [startX, startY] = shipToWorld(pose, [-60, 0]);
        const pileId = harness.withReducerTx(player.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "breakoff-ore",
              systemId: pose.systemId,
              x: startX,
              y: startY,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "breakoff-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        const route = db.salvageIntake.salvageId.find(pileId)!;
        expect(route).toBeTruthy();
        const halfMicros = (route.endMicros - route.startMicros) / 2n;
        w.stepShipPowerTicks(1, halfMicros);

        // Compute the exact drawn world position at the moment the beam breaks off.
        const now = harness.clock.now().microsSinceUnixEpoch;
        const drawn = intakePosition(route, shipMotionOf(db, shipId)!, now);

        // Break off the beam pull by leaving the pilot seat.
        harness.withReducerTx(player.auth, (ctx) => {
          world.leaveAuthoredPilot(ctx, {});
        });
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepShipSalvageBeams(ctx);
        });

        expect(db.salvageIntake.salvageId.find(pileId)).toBeNull();
        expect(db.shipSalvageBeam.salvageId.find(pileId)).toBeNull();
        const pile = db.salvageContainer.id.find(pileId)!;
        expect(pile).toBeTruthy();
        expect(pile.shipId).toBe("");
        // Row holds the drawn place within 0.5 m (not snapped back 30+ m to pickup).
        expect(
          Math.hypot(pile.x - drawn[0], pile.y - drawn[1]),
        ).toBeLessThanOrEqual(0.5);
        expect(Math.hypot(pile.x - startX, pile.y - startY)).toBeGreaterThan(
          15,
        );
        const expectedCell = spatialCell({ x: pile.x, y: pile.y });
        expect(pile.cellX).toBe(BigInt(expectedCell.cellX));
        expect(pile.cellY).toBe(BigInt(expectedCell.cellY));
        // Saved place lies strictly outside the ship hull.
        expect(
          hullSurfaceAt(
            binding.eva,
            worldToShip(shipMotionOf(db, shipId)!, [pile.x, pile.y]),
          ),
        ).toBeUndefined();
      },
    );
  },
);

test(
  "proven case: unsuited guest entering hold at s=0 of inside keeps parcel 2.6 m outside and finishes return_air",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const alice = w.connectDevPlayer("proven-owner"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("proven-guest"),
      guest = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    // Board Bob as an unsuited passenger onto Alice's Bastion (outside the hold initially).
    const pose0 = shipMotionOf(db, shipId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      saveShipMotion(ctx.db, {
        ...shipMotionOf(ctx.db, guest.shipId)!,
        systemId: pose0.systemId,
        x: pose0.x + 30,
        y: pose0.y + 30,
      }),
    );
    harness.withReducerTx(alice.auth, (ctx) =>
      world.grantShipPassenger(ctx, {
        shipId,
        granteeId: guest.characterId,
        expectedInstanceRevision:
          ctx.db.constructionInstance.id.find(shipId)!.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
        durationSeconds: 3600,
        operationId: "proven-invite",
      }),
    );
    const grant = [
      ...db.constructionPassengerGrant.by_grantee.filter(bob.identity),
    ][0]!;
    const place = db.constructionLocation.characterId.find(guest.characterId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      world.boardShipPassenger(ctx, {
        grantId: grant.id,
        expectedGrantRevision: grant.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          guest.characterId,
        )!.revision,
        operationId: "proven-board",
      }),
    );
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "proven-seat",
      }),
    );
    for (const row of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    const provenDest = addGridCrate(db, shipId, "proven-dest");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(provenDest)!,
      x: 12,
      y: -2,
    });
    harness.withReducerTx(w.operatorAuth, (ctx) =>
      applyShipJumpDriveConfig(ctx, {
        shipId,
        installed: true,
        tankSize: "large",
      }),
    );
    w.stepWorldTicks(6);

    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const entry = binding.eva.entries.find((e) => e.id === "hold-outer")!;

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "proven-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "proven-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Advance until the exact tick phase === "inside" begins (s = 0, still 2.6 m outside).
        let startedInside = false;
        for (let i = 0; i < 400; i++) {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const r = db.salvageIntake.salvageId.find(pileId);
          if (r && (JSON.parse(r.path) as PullPath).phase === "inside") {
            startedInside = true;
            break;
          }
        }
        expect(startedInside).toBe(true);
        const routeAtStart = db.salvageIntake.salvageId.find(pileId)!;
        const now0 = harness.clock.now().microsSinceUnixEpoch;
        const drawn0 = intakePosition(
          routeAtStart,
          shipMotionOf(db, shipId)!,
          now0,
        );
        const local0 = worldToShip(shipMotionOf(db, shipId)!, drawn0);
        expect(inChamber(chamber, local0)).toBe(false);
        expect(hullSurfaceAt(binding.eva, local0)).toBeUndefined();

        // Unsuited guest walks into Bastion's hold at s = 0 of "inside".
        const holdMid: P2 = [
          (chamber.bounds[0] + chamber.bounds[2]) / 2,
          (chamber.bounds[1] + chamber.bounds[3]) / 2,
        ];
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          saveCharacter(ctx, {
            ...ctx.db.character.id.find(guest.characterId)!,
            localX: holdMid[0],
            localY: holdMid[1],
          });
        });

        // Next tick: return_air starts, beam drops; parcel MUST stay outside at drawn place.
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageBeams(ctx);
        });

        expect(db.salvageIntake.salvageId.find(pileId)).toBeNull();
        expect(db.salvageContainer.id.find("floor:" + pileId)).toBeNull();
        const outsidePile = db.salvageContainer.id.find(pileId)!;
        expect(outsidePile).toBeTruthy();
        expect(outsidePile.shipId).toBe("");
        expect(
          Math.hypot(outsidePile.x - drawn0[0], outsidePile.y - drawn0[1]),
        ).toBeLessThanOrEqual(0.5);
        // Outside the door (~2.6 m from hatch), strictly clear of the hull.
        const savedLocal = worldToShip(shipMotionOf(db, shipId)!, [
          outsidePile.x,
          outsidePile.y,
        ]);
        expect(hullSurfaceAt(binding.eva, savedLocal)).toBeUndefined();
        expect(
          Math.hypot(
            savedLocal[0] - entry.hatch[0],
            savedLocal[1] - entry.hatch[1],
          ),
        ).toBeGreaterThan(2);
        // Goods neither lost nor doubled.
        expect(
          [
            ...db.inventoryItem.by_container.filter(outsidePile.containerId),
          ].reduce((sum, it) => sum + it.quantity, 0),
        ).toBe(1);

        // return_air finishes cleanly and restores hold to pressurised.
        for (let i = 0; i < 40; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const lock = logicDeviceState(db, binding, chamber.controllerId);
          if (
            lock?.kind === "airlock-controller" &&
            lock.phase === "pressurised"
          )
            break;
        }
        expect(
          logicDeviceState(db, binding, chamber.controllerId),
        ).toMatchObject({ phase: "pressurised" });
      },
    );
  },
);

test(
  "break-off in the doorway finishes inside when open (moving off the doorway before closing) and stays outside when closed",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const alice = w.connectDevPlayer("doorway-owner"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("doorway-guest"),
      guest = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    const pose0 = shipMotionOf(db, shipId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      saveShipMotion(ctx.db, {
        ...shipMotionOf(ctx.db, guest.shipId)!,
        systemId: pose0.systemId,
        x: pose0.x + 30,
        y: pose0.y + 30,
      }),
    );
    harness.withReducerTx(alice.auth, (ctx) =>
      world.grantShipPassenger(ctx, {
        shipId,
        granteeId: guest.characterId,
        expectedInstanceRevision:
          ctx.db.constructionInstance.id.find(shipId)!.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
        durationSeconds: 3600,
        operationId: "doorway-invite",
      }),
    );
    const grant = [
      ...db.constructionPassengerGrant.by_grantee.filter(bob.identity),
    ][0]!;
    const place = db.constructionLocation.characterId.find(guest.characterId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      world.boardShipPassenger(ctx, {
        grantId: grant.id,
        expectedGrantRevision: grant.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          guest.characterId,
        )!.revision,
        operationId: "doorway-board",
      }),
    );
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "doorway-seat",
      }),
    );
    w.stepWorldTicks(6);

    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const door = binding.logic!.doors.find((d) => d.doorId === "hold-outer")!;

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "doorway-open-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "doorway-open-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Advance in 50 ms steps until the drawn place is inside hold-outer's doorway while open.
        let inOpenDoorway = false;
        for (let i = 0; i < 400; i++) {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const r = db.salvageIntake.salvageId.find(pileId);
          if (!r) continue;
          const p = JSON.parse(r.path) as PullPath;
          if (p.phase !== "inside") continue;
          const now = harness.clock.now().microsSinceUnixEpoch;
          const at = pullPosition(p.points, Number(now - r.startMicros) / 1e6);
          if (
            inDoorway(door, at, 0.5) &&
            logicDoorOpen(db, binding, "hold-outer") === true
          ) {
            inOpenDoorway = true;
            break;
          }
        }
        expect(inOpenDoorway).toBe(true);

        // Unsuited guest enters hold while the parcel is in the open doorway.
        // Door must NOT close through the parcel: parcel moves inside first, then return_air proceeds.
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          saveCharacter(ctx, {
            ...ctx.db.character.id.find(guest.characterId)!,
            localX: 7,
            localY: -9,
          });
        });
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageBeams(ctx);
        });

        // Exterior pile gone; staged on a free floor spot inside hold, clear of the doorway.
        expect(db.salvageContainer.id.find(pileId)).toBeNull();
        const landed = db.salvageContainer.id.find("floor:" + pileId)!;
        expect(landed).toBeTruthy();
        expect(landed.shipId).toBe(shipId);
        expect(inChamber(chamber, [landed.x, landed.y])).toBe(true);
        expect(inDoorway(door, [landed.x, landed.y], 0.5)).toBe(false);
        // return_air already started closing the door (not stuck open in vacuum).
        expect(logicDoorOpen(db, binding, "hold-outer")).toBe(false);
        for (let i = 0; i < 40; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const lock = logicDeviceState(db, binding, chamber.controllerId);
          if (
            lock?.kind === "airlock-controller" &&
            lock.phase === "pressurised"
          )
            break;
        }
        expect(
          logicDeviceState(db, binding, chamber.controllerId),
        ).toMatchObject({ phase: "pressurised" });

        // Part 2: doorway break-off while hold-outer is NOT open -> stays outside clear of hull.
        const closedPileId = harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "doorway-closed-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "doorway-closed-ore",
          )!;
          const now = ctx.timestamp.microsSinceUnixEpoch;
          ctx.db.salvageIntake.insert({
            shipId,
            salvageId: pile.id,
            characterId,
            doorId: "hold-outer",
            revision: binding.revision,
            startMicros: now,
            endMicros: now + 1_000_000n,
            notice: "",
            path: JSON.stringify({
              shipId,
              doorId: "hold-outer",
              mountId: "tractor",
              kind: "beam",
              phase: "inside",
              points: [
                { x: door.center[0], y: door.center[1], h: 1, s: 0 },
                { x: 7, y: -9, h: 1, s: 1 },
              ],
            }),
            transfer: "",
          });
          releaseIntake(ctx, pile.id);
          return pile.id;
        });
        expect(db.salvageContainer.id.find("floor:" + closedPileId)).toBeNull();
        const keptOutside = db.salvageContainer.id.find(closedPileId)!;
        expect(keptOutside.shipId).toBe("");
        const outLocal = worldToShip(shipMotionOf(db, shipId)!, [
          keptOutside.x,
          keptOutside.y,
        ]);
        expect(hullSurfaceAt(binding.eva, outLocal)).toBeUndefined();
        expect(inDoorway(door, outLocal, 0.5)).toBe(false);
      },
    );
  },
);

test(
  "break-off inside the hold finishes onto the nearest reachable floor spot, triggers return_air on the last drive-side spot, and respects stow permission",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const alice = w.connectDevPlayer("inside-owner"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("inside-buyer"),
      buyer = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "inside-seat",
      }),
    );
    for (const row of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    const insideDest = addGridCrate(db, shipId, "inside-dest");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(insideDest)!,
      x: 12,
      y: -2,
    });
    harness.withReducerTx(w.operatorAuth, (ctx) =>
      applyShipJumpDriveConfig(ctx, {
        shipId,
        installed: true,
        tankSize: "large",
      }),
    );
    w.stepWorldTicks(6);

    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const door = binding.logic!.doors.find((d) => d.doorId === "hold-outer")!;
    const deckId = [...db.constructionDeck.by_instance.filter(shipId)][0]!.id;

    // Pre-fill all but 1 of the drive-side staging spots so the incoming parcel takes the last spot.
    const pose = shipMotionOf(db, shipId)!;
    const preSpots: P2[] = [];
    for (let k = 0; k < 20; k++) {
      const staged = harness.withReducerTx(w.operatorAuth, (ctx) => {
        const spot = floorPlace(ctx, binding, chamber);
        if (!spot) return false;
        const [sx, sy] = shipToWorld(pose, [-25 - k, 0]);
        layScrap(
          ctx,
          {
            sourceId: `pre-fill-${k}`,
            systemId: pose.systemId,
            x: sx,
            y: sy,
            sourceName: "Ore",
            theme: "",
            debris: "hull:100",
          },
          { "iron-ingot": 1 },
          24,
        );
        const p = [...ctx.db.salvageContainer.iter()].find(
          (r) => r.sourceId === `pre-fill-${k}`,
        )!;
        const fid = stageParcel(ctx, p.id, shipId, deckId, spot.at);
        if (!floorPlace(ctx, binding, chamber)) {
          // That filled the final free spot — remove it so the incoming parcel claims the last spot.
          const row = ctx.db.salvageContainer.id.find(fid)!;
          for (const it of [
            ...ctx.db.inventoryItem.by_container.filter(row.containerId),
          ])
            ctx.db.inventoryItem.id.delete(it.id);
          ctx.db.inventoryContainerScope.containerId.delete(row.containerId);
          ctx.db.inventoryContainer.id.delete(row.containerId);
          ctx.db.salvageContainer.id.delete(fid);
          return false;
        }
        preSpots.push(spot.at);
        return true;
      });
      if (!staged) break;
    }

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "inside-break-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "inside-break-ore",
          )!;
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Advance until the parcel is clearly inside the hold (past hold-outer's doorway).
        let insideHold = false;
        for (let i = 0; i < 400; i++) {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const r = db.salvageIntake.salvageId.find(pileId);
          if (!r) continue;
          const p = JSON.parse(r.path) as PullPath;
          if (p.phase !== "inside") continue;
          const now = harness.clock.now().microsSinceUnixEpoch;
          const at = pullPosition(p.points, Number(now - r.startMicros) / 1e6);
          if (inChamber(chamber, at) && !inDoorway(door, at, 0.5)) {
            insideHold = true;
            break;
          }
        }
        expect(insideHold).toBe(true);

        // Break off by leaving the pilot seat while inside the hold.
        harness.withReducerTx(alice.auth, (ctx) => {
          world.leaveAuthoredPilot(ctx, {});
        });
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepShipSalvageBeams(ctx);
        });

        // Staged onto the last free drive-side spot inside hold, reachable on foot.
        expect(db.salvageContainer.id.find(pileId)).toBeNull();
        const landed = db.salvageContainer.id.find("floor:" + pileId)!;
        expect(landed).toBeTruthy();
        expect(landed.shipId).toBe(shipId);
        expect(inChamber(chamber, [landed.x, landed.y])).toBe(true);
        expect(inDoorway(door, [landed.x, landed.y], 0.5)).toBe(false);
        // Distinct from the 3 pre-filled spots and reachable on foot.
        for (const s of preSpots) {
          expect(
            Math.hypot(landed.x - s[0], landed.y - s[1]),
          ).toBeGreaterThanOrEqual(0.9);
        }
        expect(
          [...db.inventoryItem.by_container.filter(landed.containerId)].reduce(
            (sum, it) => sum + it.quantity,
            0,
          ),
        ).toBe(1);
        // Immediate return_air fired because the last drive-side spot filled!
        expect(logicDoorOpen(db, binding, "hold-outer")).toBe(false);

        // Part 2: if the ship was sold (owner no longer allowed to stow), break-off inside
        // must NOT finish into the new owner's hold — it places the pile outside instead.
        const soldPileId = harness.withReducerTx(w.operatorAuth, (ctx) => {
          ctx.db.ship.id.update({
            ...ctx.db.ship.id.find(shipId)!,
            owner: bob.identity,
          });
          layScrap(
            ctx,
            {
              sourceId: "sold-inside-ore",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Ore",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1 },
            24,
          );
          const p = [...ctx.db.salvageContainer.iter()].find(
            (r) => r.sourceId === "sold-inside-ore",
          )!;
          const now = ctx.timestamp.microsSinceUnixEpoch;
          ctx.db.salvageIntake.insert({
            shipId,
            salvageId: p.id,
            characterId,
            doorId: "hold-outer",
            revision: binding.revision,
            startMicros: now,
            endMicros: now + 1_000_000n,
            notice: "",
            path: JSON.stringify({
              shipId,
              doorId: "hold-outer",
              mountId: "tractor",
              kind: "beam",
              phase: "inside",
              points: [{ x: 7, y: -9, h: 1, s: 0 }],
            }),
            transfer: "",
          });
          releaseIntake(ctx, p.id);
          return p.id;
        });
        expect(buyer.characterId).toBeTruthy();
        expect(db.salvageContainer.id.find("floor:" + soldPileId)).toBeNull();
        const ejected = db.salvageContainer.id.find(soldPileId)!;
        expect(ejected.shipId).toBe("");
        expect(
          hullSurfaceAt(
            binding.eva,
            worldToShip(shipMotionOf(db, shipId)!, [ejected.x, ejected.y]),
          ),
        ).toBeUndefined();
      },
    );
  },
);

test(
  "mixed pile with an item bound to another player breaks off outside the door instead of staging on deck",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const alice = w.connectDevPlayer("bound-owner"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("bound-other"),
      other = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "bound-seat",
      }),
    );
    for (const row of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    const boundDest = addGridCrate(db, shipId, "bound-dest");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(boundDest)!,
      x: 12,
      y: -2,
    });
    w.stepWorldTicks(6);

    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const entry = binding.eva.entries.find((e) => e.id === "hold-outer")!;
    const door = binding.logic!.doors.find((d) => d.doorId === "hold-outer")!;

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const pileId = harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "mixed-bound-pile",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Mixed",
              theme: "",
              debris: "hull:100",
            },
            { "iron-ingot": 1, "iron-ore": 1 },
            24,
          );
          const pile = [...ctx.db.salvageContainer.iter()].find(
            (p) => p.sourceId === "mixed-bound-pile",
          )!;
          const items = [
            ...ctx.db.inventoryItem.by_container.filter(pile.containerId),
          ];
          expect(items).toHaveLength(2);
          bindBought(ctx, other.characterId, items[0]!.id);
          world.collectSalvage(ctx, { shipId, salvageId: pile.id });
          return pile.id;
        });

        // Advance until the mixed bound pile is inside the hold (past hold-outer).
        let insideHold = false;
        for (let i = 0; i < 400; i++) {
          w.stepShipPowerTicks(1, 50_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const r = db.salvageIntake.salvageId.find(pileId);
          if (!r) continue;
          const p = JSON.parse(r.path) as PullPath;
          if (p.phase !== "inside") continue;
          const now = harness.clock.now().microsSinceUnixEpoch;
          const at = pullPosition(p.points, Number(now - r.startMicros) / 1e6);
          if (inChamber(chamber, at) && !inDoorway(door, at, 0.5)) {
            insideHold = true;
            break;
          }
        }
        expect(insideHold).toBe(true);

        // Break off while inside the hold by leaving the pilot seat.
        harness.withReducerTx(alice.auth, (ctx) => {
          world.leaveAuthoredPilot(ctx, {});
        });
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          stepShipSalvageBeams(ctx);
        });

        // Must NOT be staged on the deck; must sit outside hold-outer clear of the hull.
        expect(db.salvageIntake.salvageId.find(pileId)).toBeNull();
        expect(db.salvageContainer.id.find("floor:" + pileId)).toBeNull();
        const outside = db.salvageContainer.id.find(pileId)!;
        expect(outside).toBeTruthy();
        expect(outside.shipId).toBe("");
        const outLocal = worldToShip(shipMotionOf(db, shipId)!, [
          outside.x,
          outside.y,
        ]);
        expect(hullSurfaceAt(binding.eva, outLocal)).toBeUndefined();
        expect(inDoorway(door, outLocal, 0.5)).toBe(false);
        const expectedOut: P2 = [
          entry.hatch[0] + entry.normal[0] * 2.6,
          entry.hatch[1] + entry.normal[1] * 2.6,
        ];
        expect(
          Math.hypot(
            outLocal[0] - expectedOut[0],
            outLocal[1] - expectedOut[1],
          ),
        ).toBeLessThanOrEqual(0.5);
        // Both items (including the item bound to Bob) remain intact, never lost or doubled.
        const itemsAfter = [
          ...db.inventoryItem.by_container.filter(outside.containerId),
        ];
        expect(itemsAfter).toHaveLength(2);
        expect(
          itemsAfter.some(
            (it) =>
              db.itemBinding.itemId.find(it.id)?.characterId ===
              other.characterId,
          ),
        ).toBe(true);
        // Hold floor is unblocked: fitting a jump drive succeeds and return_air completes.
        expect(() =>
          harness.withReducerTx(w.operatorAuth, (ctx) =>
            applyShipJumpDriveConfig(ctx, {
              shipId,
              installed: true,
              tankSize: "large",
            }),
          ),
        ).not.toThrow();
        for (let i = 0; i < 40; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          const lock = logicDeviceState(db, binding, chamber.controllerId);
          if (
            lock?.kind === "airlock-controller" &&
            lock.phase === "pressurised"
          )
            break;
        }
        expect(
          logicDeviceState(db, binding, chamber.controllerId),
        ).toMatchObject({ phase: "pressurised" });
      },
    );
  },
);

test(
  "person standing in cargo door holds load before hatch with notice, resumes when clear, never pushes/closes them in, and times out outside at 60 s",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    const pin = SHIP_PLAN_PINS.find(
      (p) => p.prefabId === "fed.l.bastion-plan",
    )!;
    w.configureStarterPrefab(pin);
    const alice = w.connectDevPlayer("door-person-owner"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("door-person-crew"),
      guest = w.enterPlayer(bob, "Bob");
    w.stepWorldTicks(2);
    const pose0 = shipMotionOf(db, shipId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      saveShipMotion(ctx.db, {
        ...shipMotionOf(ctx.db, guest.shipId)!,
        systemId: pose0.systemId,
        x: pose0.x + 30,
        y: pose0.y + 30,
      }),
    );
    harness.withReducerTx(alice.auth, (ctx) =>
      world.grantShipPassenger(ctx, {
        shipId,
        granteeId: guest.characterId,
        expectedInstanceRevision:
          ctx.db.constructionInstance.id.find(shipId)!.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
        durationSeconds: 3600,
        operationId: "door-person-invite",
      }),
    );
    const grant = [
      ...db.constructionPassengerGrant.by_grantee.filter(bob.identity),
    ][0]!;
    const place = db.constructionLocation.characterId.find(guest.characterId)!;
    harness.withReducerTx(bob.auth, (ctx) =>
      world.boardShipPassenger(ctx, {
        grantId: grant.id,
        expectedGrantRevision: grant.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          guest.characterId,
        )!.revision,
        operationId: "door-person-board",
      }),
    );
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(alice.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
    ].find((row) => row.shipId === shipId)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "door-person-seat",
      }),
    );
    for (const row of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(row.id);
      db.inventoryContainerScope.containerId.delete(row.id);
      db.inventoryContainer.id.delete(row.id);
    }
    const doorDest = addGridCrate(db, shipId, "door-person-dest");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find(doorDest)!,
      x: 12,
      y: -2,
    });
    w.stepWorldTicks(6);

    const binding = shipPrefabBinding(db, shipId)!;
    const chamber = binding.logic!.chambers.find((c) => c.room === "hold")!;
    const entry = binding.eva.entries.find((e) => e.id === "hold-outer")!;
    const door = binding.logic!.doors.find((d) => d.doorId === "hold-outer")!;

    // Place Bob in EVA right in the cargo door opening.
    const standAt: P2 = [door.center[0], door.center[1]];
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      const ch = ctx.db.character.id.find(guest.characterId)!;
      const pose = shipMotionOf(ctx.db, shipId)!;
      const [wx, wy] = shipToWorld(pose, standAt);
      floatFree(ctx, ch, {
        shipId,
        deckId: [...ctx.db.constructionDeck.by_instance.filter(shipId)][0]!.id,
        systemId: pose.systemId,
        x: wx,
        y: wy,
        vx: 0,
        vy: 0,
        heading: 0,
      });
      ctx.db.evaBody.characterId.update({
        ...ctx.db.evaBody.characterId.find(guest.characterId)!,
        phase: "local",
        anchorShipId: shipId,
        localX: standAt[0],
        localY: standAt[1],
      });
    });

    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-30, 0]);
        const spawnAndPull = (src: string) =>
          harness.withReducerTx(alice.auth, (ctx) => {
            layScrap(
              ctx,
              {
                sourceId: src,
                systemId: pose.systemId,
                x,
                y,
                sourceName: "Ore",
                theme: "",
                debris: "hull:100",
              },
              { "iron-ingot": 1 },
              24,
            );
            const pile = [...ctx.db.salvageContainer.iter()].find(
              (p) => p.sourceId === src,
            )!;
            world.collectSalvage(ctx, { shipId, salvageId: pile.id });
            return pile.id;
          });

        const pile1 = spawnAndPull("door-person-ore-1");
        // Advance 25 s: load reaches the hatch and holds outside with "Step out of the cargo door".
        for (let i = 0; i < 50; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
        }
        const held = db.salvageIntake.salvageId.find(pile1)!;
        expect(held).toBeTruthy();
        expect(held.notice).toBe("Step out of the cargo door");
        expect((JSON.parse(held.path) as PullPath).phase).toBe("hold");
        // Bob was never pushed or closed in.
        const body1 = db.evaBody.characterId.find(guest.characterId)!;
        expect([body1.localX, body1.localY]).toEqual(standAt);
        expect(logicDoorOpen(db, binding, "hold-outer")).toBe(false);

        // Bob steps clear of the cargo door -> load resumes by itself and stows.
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          ctx.db.evaBody.characterId.update({
            ...ctx.db.evaBody.characterId.find(guest.characterId)!,
            localX: entry.hatch[0] + entry.normal[0] * 5,
            localY: entry.hatch[1] + entry.normal[1] * 5,
          });
        });
        for (let i = 0; i < 60; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          if (
            !db.salvageContainer.id.find(pile1) &&
            !db.salvageContainer.id.find("floor:" + pile1)
          )
            break;
        }
        expect(db.salvageContainer.id.find(pile1)).toBeNull();
        expect(db.salvageContainer.id.find("floor:" + pile1)).toBeNull();

        // Second load: Bob stands in the doorway for > 60 s -> times out and drops outside clear of hull.
        harness.withReducerTx(w.operatorAuth, (ctx) => {
          ctx.db.evaBody.characterId.update({
            ...ctx.db.evaBody.characterId.find(guest.characterId)!,
            localX: standAt[0],
            localY: standAt[1],
          });
        });
        const pile2 = spawnAndPull("door-person-ore-2");
        for (let i = 0; i < 140; i++) {
          w.stepShipPowerTicks(1, 500_000n);
          harness.withReducerTx(w.operatorAuth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageBeams(ctx);
          });
          if (!db.salvageIntake.salvageId.find(pile2)) break;
        }
        expect(db.salvageIntake.salvageId.find(pile2)).toBeNull();
        expect(db.salvageContainer.id.find("floor:" + pile2)).toBeNull();
        const dropped = db.salvageContainer.id.find(pile2)!;
        expect(dropped).toBeTruthy();
        expect(dropped.shipId).toBe("");
        const dropLocal = worldToShip(shipMotionOf(db, shipId)!, [
          dropped.x,
          dropped.y,
        ]);
        expect(hullSurfaceAt(binding.eva, dropLocal)).toBeUndefined();
        expect(
          Math.hypot(
            dropLocal[0] - (entry.hatch[0] + entry.normal[0] * 2.6),
            dropLocal[1] - (entry.hatch[1] + entry.normal[1] * 2.6),
          ),
        ).toBeLessThanOrEqual(0.5);
        // Bob still unpushed, hold still pressurised.
        const body2 = db.evaBody.characterId.find(guest.characterId)!;
        expect([body2.localX, body2.localY]).toEqual(standAt);
        expect(
          logicDeviceState(db, binding, chamber.controllerId),
        ).toMatchObject({ phase: "pressurised" });
      },
    );
  },
);
