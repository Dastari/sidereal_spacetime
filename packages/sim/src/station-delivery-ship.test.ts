import {
  KEYSTONE_PAD_PLAN,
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

import { stationPosts } from "./station-posts";
import {
  shuttleFit,
  shuttleGivesWay,
  SHUTTLE_ASIDE_M,
  shuttlePhase,
  shuttlePose,
  shuttleVisits,
} from "./station-shuttles";
import { stationStructure } from "./station-structure";
import { visitorNow } from "./station-visitors";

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
  it("takes the cargo bay first, and never a hangar", () => {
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
      expect(kinds).not.toContain("bay");
    }
  });
  it("leaves the landing pads to players", () => {
    const all = shipBerths(KEYSTONE_PAD_PLAN).map(({ id }) => id),
      taken = new Set(all.filter((id) => !/^P/.test(id)));
    expect(all).toContain("P1");
    for (const route of ROUTES)
      expect(
        deliveryBerth(KEYSTONE_PAD_PLAN, route, { taken, closed: none }),
      ).toBeUndefined();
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
        // From rest, where the supply ship that flew here stands still.
        const first = at(-wayInSeconds + 0.5)!;
        expect(Math.hypot(first.x - before.x, first.y - before.y)).toBeLessThan(
          2,
        );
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

describe("the shuttles of the visitors", () => {
  const station = stationStructure(plan.id, plan.revision)!,
    DAY = Date.UTC(2026, 11, 25),
    visits = shuttleVisits(station, DAY, DAY + 6 * 3_600_000);
  const turned = (a: number, b: number) =>
    Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  it("stand at the gate when somebody comes out of it or goes in", () => {
    expect(visits.length).toBeGreaterThan(20);
    const rounds = stationPosts(plan).flatMap(({ round }) => round ?? []);
    for (const visit of visits) {
      expect(kindOf(visit.berthId)).toBe("gate");
      const gate = plan.berths.find(({ id }) => id === visit.berthId)!.at,
        seen = new Set<number>(),
        party = rounds.filter(({ party }) => visit.id.startsWith(party + "/"));
      for (let t = 0; t < visit.staySeconds; t++) {
        const now = visit.arrivesMs + t * 1000;
        expect(shuttlePhase(visit, now)).toBe("docked");
        party.forEach((round, i) => {
          const at = visitorNow(station, round, now);
          if (at.doing !== "walks") return;
          if (Math.hypot(at.x - gate[0], at.y - gate[1]) < 3) seen.add(i);
        });
      }
      expect(seen.size, visit.id).toBe(party.length);
    }
  });
  it("come one at a time, and the same for every player whenever they look", () => {
    const at = (ms: number) =>
      shuttleVisits(station, ms, ms + 1000).map(({ id }) => id);
    for (let ms = DAY; ms < DAY + 6 * 3_600_000; ms += 7000) {
      const now = at(ms);
      expect(now.length).toBeLessThan(2);
      if (now[0]) expect(visits.map(({ id }) => id)).toContain(now[0]);
    }
  });
  it("stay clear of the station also on the ways round a ship in space", () => {
    // Every kind of shuttle at every gate they use.
    const kinds = new Map(visits.map((v) => [v.berthId + v.ship, v]));
    for (const visit of kinds.values()) {
      const doc = prefabById(visit.ship)!,
        { hull } = shipDockProfile(
          prefabEvaModel(doc, defaultPrefabComponentCatalog()),
          doc.sizeClass,
        );
      for (const aside of SHUTTLE_ASIDE_M)
        for (let t = -49; t < visit.staySeconds + 45; t += t < 0 ? 0.5 : 1) {
          const pose = shuttlePose(
            plan,
            visit,
            visit.arrivesMs + t * 1000,
            undefined,
            { inM: aside, outM: aside },
          )!;
          for (const p of hull)
            expect(
              blocked(stationToWorld(pose, p), visit.berthId),
              `${visit.berthId} ${aside} at ${t}`,
            ).toBeUndefined();
        }
    }
  });
  it("give way at once to whoever is given a gate, without a jump and clear of the station", () => {
    for (const visit of visits.slice(0, 12)) {
      expect(shuttleGivesWay(plan, visit, new Set(["N1"]))).toBe(false);
      // One large ship fills both gates of the hall.
      expect(shuttleGivesWay(plan, visit, new Set(["L1"]))).toBe(true);
      expect(shuttleGivesWay(plan, visit, new Set(["L2"]))).toBe(true);
      const doc = prefabById(visit.ship)!,
        { hull } = shipDockProfile(
          prefabEvaModel(doc, defaultPrefabComponentCatalog()),
          doc.sizeClass,
        );
      expect(shuttleFit(plan, visit)?.collarM).toBe(6);
      for (const left of [undefined, -45, -20, -6, 5, 30]) {
        const pose = (t: number) =>
          shuttlePose(
            plan,
            visit,
            visit.arrivesMs + t * 1000,
            left === undefined ? undefined : visit.arrivesMs + left * 1000,
          );
        let before = pose(-49.5)!;
        for (let t = -49.5; t < 100; t += 0.25) {
          const now = pose(t);
          if (!now) {
            // Far away, or it would vanish before somebody's eyes.
            expect(before.x - 220).toBeGreaterThan(300);
            break;
          }
          // Near the gate it is slow; a sharp turn is made far outside.
          expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeLessThan(
            now.x < 400 ? 12 : 30,
          );
          expect(
            turned(now.heading, before.heading),
            `${left} at ${t}`,
          ).toBeLessThan(0.15);
          for (const p of hull)
            expect(
              blocked(stationToWorld(now, p), visit.berthId),
              `${left} at ${t}`,
            ).toBeUndefined();
          before = now;
        }
        if (left !== undefined && left > 0)
          expect(pose(left + 45.5), "gone").toBeUndefined();
      }
    }
  });
});
