import { describe, expect, it } from "vitest";
import {
  KEYSTONE_PAD_PLAN as plan,
  stationPlanErrors,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { prefabEvaModel, rotate } from "./eva";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import {
  berthBoarding,
  berthPassages,
  shipToStation,
  type BerthedShip,
} from "./station-berth-floor";
import { fitBerth, shipDockProfile } from "./station-docking";
import {
  PAD,
  PAD_SECONDS,
  inHangarRoom,
  inOwnHangar,
  padMotion,
  padStairs,
  padTravelM,
} from "./station-pad";
import {
  STATION_BODY_RADIUS_M,
  readStationDeckId,
  stationDeckId,
  stationStructure,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";

const catalog = prefabComponentCatalogFor("ship-components-v1@4");
const station = stationStructure(plan.id, plan.revision)!;
const landed = PREFAB_SHIPS.flatMap((doc) => {
  const model = prefabEvaModel(doc, catalog),
    result = fitBerth(plan, "P1", shipDockProfile(model, doc.sizeClass));
  return result.ok ? [{ doc, model, fit: result.fit }] : [];
});

describe("landing pad", () => {
  it("is a plan that can be built, with the bay right above the hangar", () => {
    expect(stationPlanErrors(plan)).toEqual([]);
    expect(padTravelM(plan, "P1")).toBe(7.625);
  });

  it("takes ships of its size with engines and all, and no large ones", () => {
    expect(landed.map(({ doc }) => doc.id)).toContain("fed.m.wayfarer");
    for (const doc of PREFAB_SHIPS)
      if (doc.sizeClass === "L" || doc.sizeClass === "XL")
        expect(
          landed.some((ship) => ship.doc === doc),
          doc.id,
        ).toBe(false);
    const [x0, y0, x1, y1] = plan.rooms.find(
      ({ id }) => id === "pad-bay",
    )!.rect;
    for (const { doc, model, fit } of landed)
      for (const p of [
        ...model.hull.flatMap(({ outline }) => outline.outer),
        ...model.engines!.map(({ at, lengthM }): StationPoint => [
          at[0],
          at[1] - lengthM,
        ]),
      ]) {
        const [x, y] = rotate(p, fit.pose.heading);
        expect(x + fit.pose.x, doc.id).toBeGreaterThanOrEqual(x0 + PAD.clearM);
        expect(x + fit.pose.x, doc.id).toBeLessThanOrEqual(x1 - PAD.clearM);
        expect(y + fit.pose.y, doc.id).toBeGreaterThanOrEqual(y0 + PAD.clearM);
        expect(y + fit.pose.y, doc.id).toBeLessThanOrEqual(y1 - PAD.clearM);
      }
  });

  it("lets people walk from the door of every such ship down the stairs, and back aboard", () => {
    for (const { doc, model, fit } of landed) {
      const door = model.entries.find(({ id }) => id === fit.entryId)!,
        ship: BerthedShip = {
          shipId: "s",
          berthId: "P1",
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
          stationDeckFrame(station, "k", 0, {
            doors: new Set(),
            extra: open.extra,
          })!,
        out = rotate(door.normal, fit.pose.heading),
        stairs = padStairs(fit.pose, door),
        at = (position: StationPoint) => ({
          shipId: "k",
          deckId: stationDeckId("k", 0),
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
      expect(stairs.heightM(stairs.top)).toBeCloseTo(-PAD.topM);
      const foot = steps(stairs.top, out, 24);
      expect(stairs.heightM(foot), doc.id).toBe(0);
      expect(inHangarRoom(station, { deck: 0, x: foot[0], y: foot[1] })).toBe(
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
    expect(inOwnHangar("bay", "docked")).toBe(false);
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
