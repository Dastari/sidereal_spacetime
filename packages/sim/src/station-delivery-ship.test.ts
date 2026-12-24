import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import {
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { describe, expect, it } from "vitest";
import { prefabEvaModel, rotate } from "./eva";
import type { FloorCrate } from "./station-cargo";
import {
  DELIVERY_SHIP,
  deliveryBerth,
  deliveryCrates,
  deliveryCratesAt,
  deliveryFloor,
  deliveryShipEngines,
  deliveryShipPose,
} from "./station-delivery-ship";
import {
  berthFrame,
  berthGroup,
  shipBerths,
  shipDockProfile,
  stationToWorld,
} from "./station-docking";

const ROUTES = Object.keys(DELIVERY_ROUTES) as DeliveryRoute[];
const none = new Set<string>();
/** The room, or the ship at another berth, that this point of the station frame is in. */
function blocked([x, y]: StationPoint, own: string): string | undefined {
  for (const { id, wing, rect, kind } of plan.rooms) {
    const { origin, angleDeg } = plan.wings.find((w) => w.id === wing)!,
      p = rotate([x - origin[0], y - origin[1]], (-angleDeg * Math.PI) / 180);
    const inside =
      p[0] > rect[0] && p[0] < rect[2] && p[1] > rect[1] && p[1] < rect[3];
    if (inside && kind !== "void") return id;
  }
  const group = berthGroup(plan, own);
  for (const berth of shipBerths(plan)) {
    if (berth.kind === "bay" || group.includes(berth.id)) continue;
    const { at, out, along } = berthFrame(plan, berth),
      d = [x - at[0], y - at[1]] as const,
      away = d[0] * out[0] + d[1] * out[1],
      side = d[0] * along[0] + d[1] * along[1];
    if (away > 0 && away < 30 && Math.abs(side) < 10) return berth.id;
  }
}
const kindOf = (id: string) => plan.berths.find((b) => b.id === id)!.kind;

describe("the ship of a delivery", () => {
  it("takes the cargo bay, else another outer berth, and never a hangar", () => {
    for (const route of ROUTES) {
      const taken = new Set<string>();
      const kinds: string[] = [];
      for (;;) {
        const fit = deliveryBerth(plan, route, { taken, closed: none });
        if (!fit) break;
        kinds.push(kindOf(fit.berthId));
        taken.add(fit.berthId);
      }
      expect(kinds[0], route).toBe("cargo");
      expect(kinds.length, route).toBeGreaterThan(1);
      expect(kinds).not.toContain("bay");
    }
  });
  it("comes in and leaves without a jump, clear of the station", () => {
    const { wayInSeconds, staySeconds, wayOutSeconds } = DELIVERY_SHIP;
    for (const route of ROUTES) {
      const doc = prefabById(DELIVERY_ROUTES[route].ship)!,
        { hull } = shipDockProfile(
          prefabEvaModel(doc, defaultPrefabComponentCatalog()),
          doc.sizeClass,
        );
      for (const { id } of shipBerths(plan)) {
        const fit = deliveryBerth(plan, route, {
          taken: new Set(
            shipBerths(plan).flatMap((b) => (b.id === id ? [] : [b.id])),
          ),
          closed: none,
        });
        if (!fit) continue;
        const at = (t: number) => deliveryShipPose(plan, id, fit.pose, t);
        expect(at(0)).toMatchObject(fit.pose);
        expect(at(staySeconds)).toMatchObject(fit.pose);
        expect(at(-wayInSeconds - 1)).toBeUndefined();
        expect(at(staySeconds + wayOutSeconds + 1)).toBeUndefined();
        let before = at(-wayInSeconds)!;
        for (let t = -wayInSeconds; t < staySeconds + wayOutSeconds; t += 0.5) {
          const pose = at(t)!;
          expect(Math.hypot(pose.x - before.x, pose.y - before.y)).toBeLessThan(
            40,
          );
          const turned = Math.abs(
            Math.atan2(
              Math.sin(pose.heading - before.heading),
              Math.cos(pose.heading - before.heading),
            ),
          );
          expect(turned, `${route} ${id} at ${t}`).toBeLessThan(0.15);
          for (const p of hull)
            expect(
              blocked(stationToWorld(pose, p), id),
              `${route} ${id} at ${t}`,
            ).toBeUndefined();
          before = pose;
        }
      }
      expect(deliveryShipEngines(route).length, route).toBeGreaterThan(0);
    }
  });
  it("sends its crates over in the beams to free places, before it leaves", () => {
    const there: FloorCrate[] = [
      { sizeClass: "cargo-crate-large", x: 36, y: 140, quarterTurns: 0 },
    ];
    const berth = deliveryBerth(plan, "parts", { taken: none, closed: none });
    const crates = deliveryCrates(plan, "parts", berth, [9_600], there)!;
    expect(crates.slots).toHaveLength(8);
    const boxes = [...there, ...deliveryFloor(crates)].map(
      ({ x, y, sizeClass }) =>
        [x, y, x + 2, y + (sizeClass.endsWith("large") ? 2 : 1)] as const,
    );
    boxes.forEach((a, i) =>
      boxes
        .slice(i + 1)
        .forEach((b) =>
          expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(
            false,
          ),
        ),
    );
    for (let t = 0; t < DELIVERY_SHIP.staySeconds; t++) {
      const beams = deliveryCratesAt(plan, crates, t).flatMap(
        ({ slot, beam }) => (beam === undefined ? [] : [slot.emitterId]),
      );
      expect(new Set(beams).size).toBe(beams.length);
    }
    const last = deliveryCratesAt(plan, crates, DELIVERY_SHIP.staySeconds - 5);
    expect(last.map(({ beam }) => beam)).toEqual(Array(8).fill(undefined));
    expect(deliveryCratesAt(plan, crates, DELIVERY_SHIP.cratesSeconds)).toEqual(
      [],
    );
    // No berth free: the goods stand there all the same.
    const without = deliveryCrates(plan, "supply", undefined, [30, 0, 5], [])!;
    expect(deliveryCratesAt(plan, without, 60)).toHaveLength(2);
  });
});
