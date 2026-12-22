import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabEvaModel } from "./eva";
import { fitBerth, shipDockProfile, stationToWorld } from "./station-docking";
import {
  CARGO_STEP_S,
  HEAVIEST_CRATE_KG,
  STATION_CARGO,
  cargoAt,
  cargoBayAt,
  cargoHeading,
  cargoPath,
  chooseEmitter,
  crateCentre,
  cratePoseAt,
  emitterLimits,
  freeFloorSpot,
  type CargoFlight,
  type FloorCrate,
} from "./station-cargo";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";

const bay = cargoBayAt(plan, "C1")!;
/** A crate in the hold of a ship at C1, two metres behind its cargo door. */
function flightFrom(shipId: string, landing: [number, number]): CargoFlight {
  const doc = prefabById(shipId)!,
    model = prefabEvaModel(
      doc,
      prefabComponentCatalogFor("ship-components-v1@4"),
    ),
    result = fitBerth(plan, "C1", shipDockProfile(model, doc.sizeClass));
  if (!result.ok) throw Error(result.code);
  const { pose, entryId } = result.fit,
    door = model.entries.find(({ id }) => id === entryId)!,
    [doorX, doorY] = stationToWorld(pose, door.hatch),
    [x, y] = stationToWorld(pose, [
      door.hatch[0] - door.normal[0] * 2,
      door.hatch[1] - door.normal[1] * 2,
    ]);
  return {
    berthId: "C1",
    hold: { x, y, z: 0, turn: pose.heading },
    landing: { x: landing[0], y: landing[1], z: 0, turn: 0 },
    doorX,
    doorY,
  };
}

describe("the way of a crate", () => {
  it("leads from every working hold through the ship's door to any landing slot, and rests there", () => {
    for (const ship of [
      "fed.m.wayfarer",
      "fed.m.wayfarer-fleet",
      "fed.m.heron-fleet",
      "fed.l.kestrel-fleet",
      "fed.l.albatross-fleet",
    ])
      for (const slot of [
        [21, 135],
        [41, 138],
        [53, 142],
      ] as [number, number][]) {
        const flight = flightFrom(ship, slot),
          path = cargoPath(plan, flight);
        const first = path.poses[0]!,
          last = path.poses.at(-1)!;
        expect([first.x, first.y, first.z]).toEqual([
          flight.hold.x,
          flight.hold.y,
          0,
        ]);
        expect(last.x).toBeCloseTo(slot[0], 5);
        expect(last.y).toBeCloseTo(slot[1], 5);
        expect(last.z).toBeCloseTo(0, 5);
        expect(last.turn).toBeCloseTo(
          flight.hold.turn +
            Math.atan2(
              Math.sin(-flight.hold.turn),
              Math.cos(-flight.hold.turn),
            ),
        );
        expect(path.seconds).toBeLessThan(35);
        expect(path.lowerSeconds).toBeGreaterThan(path.doorSeconds + 1);
        expect(path.lowerSeconds).toBeLessThan(path.seconds - 0.3);
        const atDoor = cratePoseAt(path, path.doorSeconds);
        expect(
          Math.hypot(atDoor.x - flight.doorX, atDoor.y - flight.doorY),
        ).toBeLessThan(0.8);
        // Never faster than the dock allows, and never through the floor or the ceiling.
        path.poses.forEach((p, i) => {
          const q = path.poses[i + 1];
          if (q)
            expect(
              Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / CARGO_STEP_S,
            ).toBeLessThan(STATION_CARGO.speedMs + 0.1);
          expect(p.z).toBeGreaterThan(-0.05);
          expect(p.z + 1.5).toBeLessThan(plan.clearHeightM);
        });
      }
  });
  it("flies high enough over crates that already stand on the landing zone", () => {
    const flight = flightFrom("fed.l.albatross-fleet", [21, 135]),
      path = cargoPath(plan, flight);
    for (const p of path.poses)
      if (p.y < 141 && Math.hypot(p.x - 21, p.y - 135) > 2)
        expect(p.z).toBeGreaterThan(1.6);
  });
  it("follows the clock both ways, stops in the air, and ends at both ends", () => {
    const go = { atSeconds: 5, markMicros: 1_000_000n, heading: 1 };
    expect(cargoAt(go, 20, 3_000_000n)).toBe(7);
    expect(cargoAt({ ...go, heading: -1 }, 20, 3_000_000n)).toBe(3);
    expect(cargoAt({ ...go, heading: 0 }, 20, 90_000_000n)).toBe(5);
    expect(cargoAt(go, 20, 90_000_000n)).toBe(20);
    expect(cargoAt({ ...go, heading: -1 }, 20, 90_000_000n)).toBe(0);
  });
});

describe("where a crate should go", () => {
  const flying = {
    load: false,
    released: true,
    shipHere: true,
    powered: true,
    doorOpen: true,
    slotClear: true,
    atSeconds: 10,
    path: { doorSeconds: 4, lowerSeconds: 16 },
  };
  it("goes out when released, and back when the release is taken back", () => {
    expect(cargoHeading(flying)).toBe(1);
    expect(cargoHeading({ ...flying, released: false })).toBe(-1);
    expect(cargoHeading({ ...flying, load: true })).toBe(-1);
    expect(cargoHeading({ ...flying, load: true, released: false })).toBe(1);
  });
  it("lands when the ship is gone, whatever was asked", () => {
    for (const load of [false, true])
      for (const released of [false, true])
        for (const doorOpen of [false, true])
          expect(
            cargoHeading({
              ...flying,
              load,
              released,
              doorOpen,
              shipHere: false,
              atSeconds: 1,
            }),
          ).toBe(1);
  });
  it("hangs still without power", () => {
    expect(cargoHeading({ ...flying, powered: false })).toBe(0);
    expect(cargoHeading({ ...flying, powered: false, shipHere: false })).toBe(
      0,
    );
  });
  it("waits on its own side of a shut door", () => {
    const shut = { ...flying, doorOpen: false };
    expect(cargoHeading({ ...shut, atSeconds: 2 })).toBe(0);
    expect(cargoHeading(shut)).toBe(1);
    const home = { ...shut, released: false };
    expect(cargoHeading(home)).toBe(-1);
    expect(cargoHeading({ ...home, atSeconds: 5 })).toBe(0);
    expect(cargoHeading({ ...home, atSeconds: 2 })).toBe(-1);
  });
});

describe("a slot with somebody on it", () => {
  it("keeps the crate above it until they step away", () => {
    const over = {
      load: false,
      released: true,
      shipHere: true,
      powered: true,
      doorOpen: true,
      slotClear: false,
      path: { doorSeconds: 4, lowerSeconds: 16 },
    };
    expect(cargoHeading({ ...over, atSeconds: 15.9 })).toBe(1);
    expect(cargoHeading({ ...over, atSeconds: 16.05 })).toBe(0);
    expect(cargoHeading({ ...over, atSeconds: 16.05, slotClear: true })).toBe(
      1,
    );
    expect(cargoHeading({ ...over, atSeconds: 16.05, released: false })).toBe(
      -1,
    );
    // Already on its way down.
    expect(cargoHeading({ ...over, atSeconds: 16.4 })).toBe(1);
  });
});

describe("places and emitters", () => {
  it("fills the landing zone without overlap, with room to walk, until it is full", () => {
    const crates: FloorCrate[] = [];
    for (;;) {
      const spot = freeFloorSpot(
        bay.landing,
        crates,
        "cargo-crate-large",
        STATION_CARGO.landingGapM,
        [41, 138.5],
      );
      if (!spot) break;
      crates.push({ sizeClass: "cargo-crate-large", ...spot });
    }
    expect(crates.length).toBeGreaterThanOrEqual(24);
    const boxes = crates.map((c) => {
      const s = cargoFootprintForRotation(
        cargoContainerSpec(c.sizeClass)!,
        c.quarterTurns,
      )!;
      return [c.x, c.y, c.x + s.width, c.y + s.height] as const;
    });
    boxes.forEach((a, i) => {
      expect(a[0]).toBeGreaterThanOrEqual(bay.landing[0]);
      expect(a[1]).toBeGreaterThanOrEqual(bay.landing[1]);
      expect(a[2]).toBeLessThanOrEqual(bay.landing[2]);
      expect(a[3]).toBeLessThanOrEqual(bay.landing[3]);
      for (const b of boxes.slice(i + 1))
        expect(
          Math.max(b[0] - a[2], a[0] - b[2], b[1] - a[3], a[1] - b[3]),
        ).toBeGreaterThanOrEqual(1);
    });
    expect(crateCentre(crates[0]!)).toEqual([41, 138.5]);
  });
  it("uses the nearest free emitter that can hold the crate and reach both ends", () => {
    const flight = flightFrom("fed.l.albatross-fleet", [25, 138]);
    const first = chooseEmitter(bay, new Set(), flight, HEAVIEST_CRATE_KG);
    expect(first).toEqual({ ok: true, emitterId: "C1-beam-1" });
    expect(
      chooseEmitter(bay, new Set(["C1-beam-1"]), flight, 100),
    ).toMatchObject({ emitterId: "C1-beam-2" });
    const all = new Set(bay.emitters.map(({ id }) => id));
    expect(chooseEmitter(bay, all, flight, 100)).toEqual({
      ok: false,
      code: "busy",
    });
    const { maxTargetMassKg } = emitterLimits(bay.emitters[0]!.component);
    expect(chooseEmitter(bay, new Set(), flight, maxTargetMassKg + 1)).toEqual({
      ok: false,
      code: "too-heavy",
    });
    const away = { ...flight, hold: { ...flight.hold, y: 400 } };
    expect(chooseEmitter(bay, new Set(), away, 100)).toEqual({
      ok: false,
      code: "too-far",
    });
  });
});
