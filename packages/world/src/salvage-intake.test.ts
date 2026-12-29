import { applyShipJumpDriveConfig } from "./jump-drive";
import { evaBodyModel } from "@sidereal/sim/structure/skin";
import { expect, test } from "vitest";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { SHIP_PLANS, WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { evaSolids, prefabEvaModel, shipToWorld } from "@sidereal/sim/eva";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import {
  blocked,
  receivingDoor,
  routeAround,
} from "@sidereal/sim/salvage-route";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { saveCharacter } from "./character-place";
import { saveShipMotion } from "./ship-place";
import { shipMotionOf } from "./ship-motion";
import { floatFree } from "./eva";
import { floorPlace, freightPath } from "./salvage-staging";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { sweepDeckCircle } from "@sidereal/sim/construction-collision";
import { jumpDriveDeckObstacles } from "@sidereal/sim/jump-drive-place";
import { withLines } from "@sidereal/sim/factory-line-designs";
import type { P2 } from "@sidereal/sim/eva";
import { FED_WREN_PLAN_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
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
import { stepSalvageDoors, intakePosition } from "./salvage-intake";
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
            for (const name of ["third", "fourth"]) {
              w.stepWorldTicks(1);
              take(scrap(name));
              step(5);
              expect(door()).toBe(true);
              step(2);
            }
            expect(floor().map((r) => [r.x, r.y])).toEqual(
              [5.5, 6.5, 7.5, 8.5].map((x) => [x, -10.4375]),
            );
            expect(lock()).toMatchObject({ phase: "pressurising" });
            step(4);
            step(6);
            expect(floor()).toHaveLength(0);
            expect([
              ...db.inventoryItem.by_container.filter("tractor-crate"),
            ]).toMatchObject([{ quantity: 5 }]);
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
