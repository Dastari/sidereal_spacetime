import { describe, expect, it } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
  stationPlanErrors,
  type StationPoint,
  type StationRoom,
} from "@sidereal/content/station-plan";
import { G, mountSizeRank } from "@sidereal/content/construction-grammar";
import {
  LANDING_PAD,
  LANDING_PAD_CLASSES,
  landingPadSize,
  type LandingPadClass,
} from "@sidereal/content/landing-pads";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  SMALL_CRAFT,
} from "@sidereal/content/prefabs";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { evaSolidAt, prefabEvaModel, rotate } from "./eva";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import {
  berthBoarding,
  berthPassages,
  shipToStation,
  type BerthedShip,
} from "./station-berth-floor";
import { fitBerth, shipDockProfile } from "./station-docking";
import { berthDoorDeck, berthDoorstep } from "./station-doorstep";
import {
  LANE_LAMPS,
  lampSignal,
  laneLamps,
  laneSignals,
} from "./station-lanes";
import {
  PAD,
  PAD_SECONDS,
  inHangarRoom,
  inOwnHangar,
  padMotion,
  padRect,
  padStairs,
  padStand,
  padTravelM,
} from "./station-pad";
import { structureOfShip } from "./structure/from-ship";
import {
  STRUT_SECONDS,
  groundUnder,
  stairsOf,
  stairsReach,
} from "./structure/landing";
import { stationHullModel } from "./station-hull";
import {
  STATION_BODY_RADIUS_M,
  readStationDeckId,
  stationDeckId,
  stationStructure,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";

const catalog = prefabComponentCatalogFor("ship-components-v1@4");
const station = stationStructure(plan.id, plan.revision)!;
const landed = [...PREFAB_SHIPS, ...SHIP_PLANS].flatMap((doc) => {
  const model = prefabEvaModel(doc, catalog),
    profile = shipDockProfile(model, doc.sizeClass);
  return ["P1", "P2"].flatMap((berthId) => {
    const result = fitBerth(plan, berthId, profile);
    return result.ok ? [{ doc, model, profile, berthId, fit: result.fit }] : [];
  });
});
const sizeOf = (berthId: string) =>
  plan.berths.find(({ id }) => id === berthId)!.maxClass;

/** Everything that players can mount on a hull of this class. */
const partsFor = (size: LandingPadClass) => {
  const most = mountSizeRank(G.blueprintSizeClasses[size].maxMount);
  return catalog.list().flatMap((spec) => {
    const box = prefabComponentDefinition(spec.id, catalog.revision)?.mount
      .envelopeM;
    return !box ||
      (spec.category === "propulsion" && mountSizeRank(spec.sizeClass) > most)
      ? []
      : [{ spec, box }];
  });
};
/** How far the longest part for one side of the hull stands out (m). */
const longest = (size: LandingPadClass, attach: "face" | "rear") =>
  Math.max(
    ...partsFor(size).flatMap(({ spec, box: [[, y0], [, y1, z1]] }) =>
      spec.attach.includes(attach) ? [Math.max(-y0, y1, z1)] : [],
    ),
  );

describe("landing pad", () => {
  it("comes up to the feet of every ship, large or small", () => {
    const low = [...PREFAB_SHIPS, ...SHIP_PLANS, ...SMALL_CRAFT].map((doc) => {
      const { small, stairs } = structureOfShip(doc, catalog),
        model = prefabEvaModel(doc, catalog),
        stand = padStand(model);
      expect(!!model.small, doc.id).toBe(!!small);
      if (stairs) {
        expect(stand.topM).toBe(groundUnder(!!small) / 16);
        expect(stand.stairTopM).toBeCloseTo(stairsOf(!!small).landing / 16, 1);
        expect(stand.stairRunM).toBeCloseTo(stairsReach(!!small) / 16, 1);
      }
      // Down, both sizes stand on the same floor.
      expect(stand.topM - padTravelM(plan, "P1", stand)).toBe(-15);
      return !!small;
    });
    expect(new Set(low).size).toBe(2);
    expect(PAD.strutSeconds).toBe(STRUT_SECONDS);
  });
  it("shows a pilot with a reservation the way over the pad with lamps", () => {
    for (const { id, at } of plan.berths.filter(({ kind }) => kind === "pad")) {
      const signals = laneSignals(
          plan,
          { taken: new Set([id]), closed: new Set() },
          { phase: "assigned", berthId: id },
        ),
        lamps = laneLamps(plan).filter(({ berthId }) => berthId === id);
      expect(
        Math.min(
          ...lamps.map((l) => Math.hypot(l.at[0] - at[0], l.at[1] - at[1])),
        ),
      ).toBeLessThan(LANE_LAMPS.spurHalfM + 1);
      expect(
        new Set(lamps.map((l) => lampSignal(l, signals, true).signal)),
      ).toEqual(new Set(["inbound"]));
    }
  });
  it("is a plan that can be built, with each bay right above its hangar", () => {
    expect(stationPlanErrors(plan)).toEqual([]);
    expect(padTravelM(plan, "P1")).toBe(12.625);
    const small: typeof plan = {
      ...plan,
      berths: plan.berths.map((b) =>
        b.id === "P1" ? { ...b, maxClass: "L" } : b,
      ),
    };
    expect(stationPlanErrors(small)).toContain(
      "pad-bay-P1 is too small for ships of size L",
    );
  });

  it.each(LANDING_PAD_CLASSES)(
    "takes every ship that can be built in class %s, with the longest parts on any side",
    (size) => {
      const [length, width] = G.blueprintSizeClasses[size].maxCells,
        [l, w] = [length / 2, width / 2],
        side = longest(size, "face"),
        stern = Math.max(side, longest(size, "rear")),
        { padM, bayM, hangarM } = landingPadSize(size)!,
        room = (id: string) => plan.rooms.find((r) => r.id === id)!,
        around = (
          id: string,
          [long, wide]: readonly [number, number],
        ): StationRoom => ({
          ...room(id),
          rect: [-long / 2, -wide / 2, long / 2, wide / 2],
        }),
        pad: typeof plan = {
          ...plan,
          rooms: [around("pad-bay-P1", bayM), around("own-hangar-P1", hangarM)],
          berths: plan.berths.flatMap((b) =>
            b.id === "P1"
              ? [{ ...b, maxClass: size, at: [-bayM[0] / 2, 0] }]
              : [],
          ),
        };
      // Guns on all sides, or on one side only.
      for (const [bow, port, aft, starboard] of [
        [1, 1, 1, 1],
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 1],
      ] as const)
        for (const door of [-1, 1]) {
          const reach: StationPoint[] = [
              [w + starboard * side, l + bow * side],
              [-w - port * side, -l - aft * stern],
            ],
            result = fitBerth(pad, "P1", {
              shipClass: size,
              hull: [
                [-w, -l],
                [w, l],
              ],
              outside: reach,
              airlocks: [{ id: "a", hatch: [door * w, 0], normal: [door, 0] }],
            });
          expect(result.ok).toBe(true);
          if (!result.ok) continue;
          for (const p of reach) {
            const [x, y] = rotate(p, result.fit.pose.heading);
            expect(Math.abs(x + result.fit.pose.x)).toBeLessThanOrEqual(
              padM[0] / 2 - LANDING_PAD.clearM + 1e-6,
            );
            expect(Math.abs(y + result.fit.pose.y)).toBeLessThanOrEqual(
              padM[1] / 2 - LANDING_PAD.clearM + 1e-6,
            );
          }
        }
    },
  );

  it("leaves the way into each bay clear, and the way from the south airlock to the mooring", () => {
    const hull = stationHullModel(station),
      solid = (x: number, y: number) => evaSolidAt(hull, [x, y], new Set());
    for (const berth of plan.berths.filter(({ kind }) => kind === "pad")) {
      const [x0, y0, x1, y1] = padRect(plan, berth)!;
      for (let x = berth.at[0] - 40; x < x1; x += 0.5)
        for (let y = y0; y <= y1; y += 2)
          expect(solid(x, y), `${berth.id} at ${x}, ${y}`).toBe(false);
      expect(solid(x0, y1 + 3.4)).toBe(true);
    }
    const from = plan.berths.find(({ id }) => id === "EVA-S")!.at,
      to = plan.outside!.find(({ id }) => id === "mooring-1")!.at;
    for (let t = 0.04; t <= 1; t += 0.01)
      for (const side of [-3, 0, 3])
        expect(
          solid(
            from[0] + (to[0] - from[0]) * t + side,
            from[1] + (to[1] - from[1]) * t,
          ),
        ).toBe(false);
  });

  it("is high enough for the highest gun, in the bay and under the shut hatch", () => {
    const mount = Math.max(...Object.values(G.mountTiles.heightTexels)) / 16,
      gun = Math.max(
        ...partsFor("L").flatMap(({ spec, box }) =>
          spec.attach.includes("top") ? [box[1][2]] : [],
        ),
      ),
      topM = G.deck.roofTexels / 16 + mount + gun,
      { bayStoreys, roofGunM } = LANDING_PAD,
      travel = padTravelM(plan, "P1");
    expect(mount + gun).toBeLessThanOrEqual(roofGunM);
    expect(topM).toBeLessThan(
      (bayStoreys - 1) * plan.deckPitchM + plan.clearHeightM,
    );
    // Down, it stands clear below the pad's own upper place, where the hatch is.
    expect(topM - travel).toBeLessThan(PAD.topM - 1);
  });

  it("takes all our ships up to its size, and sends larger ones to the collars", () => {
    for (const doc of PREFAB_SHIPS) {
      const profile = shipDockProfile(
          prefabEvaModel(doc, catalog),
          doc.sizeClass,
        ),
        got = ["P1", "P2"].map((id) => {
          const result = fitBerth(plan, id, profile);
          return result.ok || result.code;
        });
      expect(got, doc.id).toEqual(
        doc.sizeClass === "XL"
          ? ["collars-only", "collars-only"]
          : [doc.sizeClass === "L" ? "too-big" : true, true],
      );
    }
    for (const { doc, profile, berthId, fit } of landed) {
      const berth = plan.berths.find(({ id }) => id === berthId)!,
        [x0, y0, x1, y1] = padRect(plan, berth)!;
      for (const p of [...profile.hull, ...profile.outside!]) {
        const [x, y] = rotate(p, fit.pose.heading);
        expect(
          x + fit.pose.x > x0 &&
            x + fit.pose.x < x1 &&
            y + fit.pose.y > y0 &&
            y + fit.pose.y < y1,
          `${doc.id} on a pad of size ${sizeOf(berthId)}`,
        ).toBe(true);
      }
    }
  });

  it("lets people walk from the door of every such ship down the stairs, and back aboard", () => {
    for (const { doc, model, berthId, fit } of landed) {
      const door = model.entries.find(({ id }) => id === fit.entryId)!,
        ship: BerthedShip = {
          shipId: "s",
          berthId,
          kind: "pad",
          collarM: 0,
          shiftM: 0,
          pose: fit.pose,
          model,
          entryId: fit.entryId,
          openEntries: new Set([fit.entryId]),
          open: true,
        },
        passages = berthPassages(plan, [ship]),
        shut = berthPassages(plan, [
          { ...ship, open: false, openEntries: new Set() },
        ]),
        frame = (open = passages) =>
          stationDeckFrame(station, "k", -1, {
            doors: new Set(),
            extra: open.extra,
          })!,
        out = rotate(door.normal, fit.pose.heading),
        stand = padStand(model),
        stairs = padStairs(fit.pose, door, stand),
        at = (position: StationPoint) => ({
          shipId: "k",
          deckId: stationDeckId("k", -1),
          position,
        });
      const steps = (
        from: StationPoint,
        way: StationPoint,
        count: number,
        open = passages,
      ) => {
        let here = from;
        for (let i = 0; i < count; i++)
          here = walkDeckCircle(
            frame(open),
            at(here),
            [way[0] * 0.2, way[1] * 0.2],
            STATION_BODY_RADIUS_M,
          ).position as StationPoint;
        return here;
      };
      expect(
        canOccupyDeck(frame(), at(stairs.top), STATION_BODY_RADIUS_M),
        doc.id,
      ).toBe(true);
      expect(stairs.heightM(stairs.top)).toBeCloseTo(-stand.topM);
      const foot = steps(stairs.top, out, 24);
      expect(stairs.heightM(foot), doc.id).toBe(0);
      expect(inHangarRoom(station, { deck: -1, x: foot[0], y: foot[1] })).toBe(
        true,
      );
      // Back up to the hatch, where the ship takes over.
      const back: StationPoint = [-out[0], -out[1]];
      let here = foot,
        aboard: ReturnType<typeof berthBoarding>;
      for (let i = 0; i < 40 && !aboard; i++) {
        here = steps(here, back, 1);
        aboard = berthBoarding([ship], here, back);
      }
      expect(aboard?.entry.id, doc.id).toBe(door.id);
      // With the door shut there are no stairs, and the hull stops whoever walks at it.
      const hatch = shipToStation(fit.pose, door.hatch),
        stopped = steps(foot, back, 40, shut);
      expect(
        (stopped[0] - hatch[0]) * out[0] + (stopped[1] - hatch[1]) * out[1],
        doc.id,
      ).toBeGreaterThan(0);
    }
  });

  it("moves without a jump from phase to phase", () => {
    const end = (phase: string, s: number) => padMotion(phase, s, 5);
    expect(end("clamping", 5)).toEqual({ down: 0, hatch: 1, struts: 1 });
    expect(end("sinking", 0)).toEqual(end("clamping", 5));
    expect(end("sinking", PAD_SECONDS)).toEqual(end("docked", 0));
    expect(end("rising", 0)).toEqual(end("releasing", 9));
    expect(end("rising", PAD_SECONDS)).toEqual(end("departing", 0));
    // The hatch never shuts on a pad that is still on its way.
    for (let s = 0; s <= PAD_SECONDS; s += 0.1)
      for (const phase of ["sinking", "rising"]) {
        const { down, hatch } = padMotion(phase, s);
        expect(hatch === 1 || down === 1).toBe(true);
      }
    expect(inOwnHangar("pad", "docked")).toBe(true);
    expect(inOwnHangar("pad", "rising")).toBe(false);
    expect(inOwnHangar("collar", "docked")).toBe(false);
  });

  it("knows the place beside the lock in each hangar, also in a turned wing", () => {
    for (const { id, revision } of [plan, TUMBE_PLAN, NELCYNDA_PLAN]) {
      const station = stationStructure(id, revision)!;
      for (const { id, hangar } of station.plan.berths)
        if (hangar)
          expect(
            station.roomAt(
              berthDoorDeck(station, id),
              ...berthDoorstep(station, id)!,
            )?.id,
          ).toBe(hangar);
    }
  });
  it("gives every hangar a deck of its own", () => {
    const mine = stationDeckId("keystone", 0, "ship-a");
    expect(mine).not.toBe(stationDeckId("keystone", 0, "ship-b"));
    expect(mine).not.toBe(stationDeckId("keystone", 0));
    expect(readStationDeckId(mine)).toEqual({
      stationId: "keystone",
      deck: 0,
      hangarId: "ship-a",
    });
  });
});
