import { describe, expect, it } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import { shuttlePose, shuttleVisits } from "@sidereal/sim/station-shuttles";
import {
  forgetPublishedStationPlan,
  prepareStationPlan,
  registerStationPlanDocument,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { shuttlePhaseAt, shuttlePoseAt, shuttlesNow } from "./visitor-shuttles";

const wren = prefabById("fed.s.wren")!,
  radius = (id: string) =>
    prefabEvaModel(prefabById(id)!, defaultPrefabComponentCatalog()).radiusM,
  station = stationStructure(plan.id, plan.revision)!,
  // One that is alone for a while.
  visits = shuttleVisits(station, 1.8e12, 1.8e12 + 12 * 3_600_000),
  visit = visits.find(
    (v, i) =>
      i > 0 && (visits[i + 1]?.arrivesMs ?? 0) - v.arrivesMs > 8 * 60_000,
  )!;

/** Looks four times a second while a ship lies at `at`, until `until` seconds after the arrival. */
function watch(
  at: (seconds: number) => readonly [number, number] | undefined,
  until: number,
  planRevision = plan.revision,
) {
  const table = (key: string, rows: () => any[]) => ({
      iter: () => rows().values(),
      [key]: { find: (id: unknown) => rows().find((row) => row[key] === id) },
    }),
    place = { now: undefined as readonly [number, number] | undefined };
  const db = {
    ownCharacters: table("id", () => [
      { id: "me", connected: true, shipId: "wren" },
    ]),
    ownStationVisit: table("characterId", () => []),
    ownStationBerth: table("shipId", () => []),
    visibleStationBerths: table("key", () => []),
    visibleStations: table("stationId", () => [
      {
        ...{ stationId: "keystone", planId: plan.id, x: 0, y: 0 },
        ...{ planRevision, heading: 0 },
      },
    ]),
    visibleShipMotion: table("shipId", () => [
      {
        ...{ shipId: "wren", vx: 0, vy: 0, heading: 0, omega: 0 },
        ...{ x: place.now?.[0] ?? 0, y: place.now?.[1] ?? -600 },
      },
    ]),
    visibleShipDescriptions: table("shipId", () => [
      {
        shipId: "wren",
        publishedExteriorAssetId: prefabExteriorAssetId(wren.id),
        appearanceRevision: BigInt(wren.revision),
      },
    ]),
  } as unknown as DbConnection["db"];
  const seen: {
    t: number;
    x: number;
    y: number;
    phase?: string;
    thrust: number;
    gap: number;
  }[] = [];
  for (let t = -49; t < until; t += 0.25) {
    place.now = at(t);
    const now = visit.arrivesMs + t * 1000,
      one = shuttlesNow(db, now).find((s) => s.visit.id === visit.id),
      pose = one && shuttlePoseAt(one, now);
    if (!pose) continue;
    seen.push({
      ...{ t, ...pose, phase: shuttlePhaseAt(one!, now) },
      gap: place.now
        ? Math.hypot(pose.x - place.now[0], pose.y - place.now[1]) -
          radius(wren.id) -
          radius(visit.ship)
        : Infinity,
    });
  }
  return seen;
}
const straight = (t: number) => {
  const { x, y } = shuttlePose(plan, visit, visit.arrivesMs + t * 1000)!;
  return [x, y] as const;
};
const steps = (seen: ReturnType<typeof watch>) =>
  Math.max(
    ...seen
      .slice(1)
      .map((s, i) => Math.hypot(s.x - seen[i]!.x, s.y - seen[i]!.y)),
  );

describe("a shuttle of the visitors", () => {
  it("flies at a newly visible station without finishing its room build", () => {
    const ref = { stationId: "keystone", planId: plan.id, planRevision: 517 };
    registerStationPlanDocument({
      plan: { ...plan, revision: ref.planRevision },
    });
    try {
      const seen = watch(() => undefined, 1, ref.planRevision);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen).toEqual(watch(() => undefined, 1));
      // A synchronous compile would leave no preparation steps for this revision.
      expect(prepareStationPlan(ref).next().done).toBe(false);
    } finally {
      forgetPublishedStationPlan(plan.id + "@" + ref.planRevision);
    }
  });

  it("flies round a ship that lies on its way, and is not late", () => {
    const there = straight(-34),
      seen = watch(() => there, visit.staySeconds + 40);
    expect(Math.min(...seen.map(({ gap }) => gap))).toBeGreaterThan(3);
    expect(seen.find(({ t }) => t === 1)?.phase).toBe("docked");
    expect(steps(seen)).toBeLessThan(15);
  });
  it("waits outside while a ship lies before its gate, and comes when the way is free", () => {
    const there = straight(-14),
      seen = watch((t) => (t < 40 ? there : undefined), 95);
    expect(Math.min(...seen.map(({ gap }) => gap))).toBeGreaterThan(3);
    const at30 = seen.find(({ t }) => t === 30)!,
      at39 = seen.find(({ t }) => t === 39)!;
    expect(at30.phase).toBeUndefined();
    expect(at30.thrust).toBe(0);
    expect(Math.hypot(at39.x - at30.x, at39.y - at30.y)).toBeLessThan(0.01);
    expect(seen.some(({ phase }) => phase === "docked")).toBe(true);
    expect(steps(seen)).toBeLessThan(15);
  });
  it("turns back when nobody lets it in, and stays at the gate when nobody lets it out", () => {
    const there = straight(-14),
      seen = watch(() => there, 200);
    expect(Math.min(...seen.map(({ gap }) => gap))).toBeGreaterThan(3);
    expect(seen.at(-1)!.t).toBeLessThan(150);
    const { staySeconds } = visit,
      held = watch(
        (t) => (t > 10 && t < staySeconds + 60 ? there : undefined),
        staySeconds + 130,
      );
    expect(held.find(({ t }) => t === staySeconds + 50)?.phase).toBe("docked");
    expect(Math.min(...held.map(({ gap }) => gap))).toBeGreaterThan(0);
    // The way is free again: it goes.
    expect(held.at(-1)!.t).toBeLessThan(staySeconds + 120);
  });
});
