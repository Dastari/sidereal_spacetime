/** The autopilot and the radiation of a star, on the real module (#1716). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";

const REACH = 1200;

test("it flies round the radiation of a star, and never to a place inside", () => {
  const ship = pilotedShip("autopilot-star", FED_WREN_PLAN_PIN, 53),
    { db } = ship,
    { systemId } = ship.motion(),
    star = [...db.systemBody.by_system.filter(systemId)].find(
      ({ kind }) => kind === "star",
    )!,
    at = db.bodyWorldMotion.bodyId.find(star.id)!;
  ship.operator((ctx) =>
    ctx.db.systemBody.id.update({
      ...star,
      starJson: JSON.stringify({ radiationM: REACH }),
    }),
  );
  const fly = (goal: { x: number; y: number }) => {
    ship.move({
      ...{ x: at.x, y: at.y - 1700, heading: 0, vx: 0, vy: 0, omega: 0 },
    });
    ship.stepWorldTicks(2);
    ship.run(ship.pilot.auth, (ctx) =>
      worldModule.startShipAutopilot(ctx, {
        ...{ goalX: goal.x, goalY: goal.y, sequence: ship.next() },
      }),
    );
    let nearest = Infinity;
    const order = () => db.shipAutopilot.shipId.find(ship.shipId)!;
    for (let i = 0; order().active && i < 6_000; i++) {
      ship.stepWorldTicks(1);
      const { x, y } = ship.motion();
      nearest = Math.min(nearest, Math.hypot(x - at.x, y - at.y));
    }
    const { x, y } = ship.motion();
    return { nearest, reason: order().reason, x: x - at.x, y: y - at.y };
  };
  const round = fly({ x: at.x, y: at.y + 1700 });
  expect(round.reason).toBe("Arrived");
  expect(round.nearest).toBeGreaterThan(REACH);
  expect(round.y).toBeCloseTo(1700, -2);

  const inside = fly({ x: at.x + 200, y: at.y });
  expect(inside.reason).toBe("Arrived");
  expect(inside.nearest).toBeGreaterThan(REACH);
}, 240_000);
