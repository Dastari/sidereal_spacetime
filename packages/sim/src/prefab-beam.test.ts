import { describe, expect, it } from "vitest";
import { withBow } from "@sidereal/content/bow-profiles";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  BEAM_HEIGHT_M,
  FLOOR_TOP_M,
  SHELL_INSET_M,
  castBeamWithShips,
  castPrefabBeam,
  castSegmentBeam,
  prefabBeamModel,
  withStanding,
} from "./prefab-beam";
import { prefabShipObjects } from "./prefab-deck-objects";
import { BODY_HEIGHT_M, CROUCHED_AIM_M, MUZZLE_HEIGHT_M } from "./body";
import { cargoBeamObjects } from "./cargo-containers";
import { castCharacterBeam } from "./combat-damage";
import { prefabToShipMetres } from "./prefab-construction";
import { every } from "@sidereal/content/test-every";

const catalog = defaultPrefabComponentCatalog();
const wren = prefabById("fed.s.wren")!;
const model = prefabBeamModel(wren, catalog);
const toShip = prefabToShipMetres(wren);
/** Aim angle (0 = ship +y / fore) towards a plan direction. */
const FORE = 0;
const PORT = -Math.PI / 2; // ship -x
const STARBOARD = Math.PI / 2; // ship +x
const AFT = Math.PI;

describe("prefab beam", () => {
  it("lets a crate cover who crouches behind it, and not who stands there", () => {
    // Along the hall, with the crate one step before the person.
    const [from, behind] = [toShip([6.7, 2.5]), toShip([4.5, 2.5])];
    const crates = cargoBeamObjects(
      [
        {
          id: "c",
          sizeClass: "cargo-crate-small",
          x: 5,
          y: 2,
          quarterTurns: 0,
        },
      ],
      prefabOrigin(wren),
    );
    const d = Math.hypot(behind[0] - from[0], behind[1] - from[1]);
    const hits = (stance: "standing" | "crouched", things = crates) => {
      const aimM = stance === "standing" ? MUZZLE_HEIGHT_M : CROUCHED_AIM_M,
        rise = (aimM - MUZZLE_HEIGHT_M) / d,
        wall = castPrefabBeam(
          withStanding(model, () => things),
          from,
          AFT,
          d,
          MUZZLE_HEIGHT_M,
          rise,
        );
      return !!castCharacterBeam(
        from,
        AFT,
        wall.distanceM,
        [
          {
            id: "p",
            x: behind[0],
            y: behind[1],
            topM: BODY_HEIGHT_M[stance],
          },
        ],
        undefined,
        rise,
      );
    };
    expect(hits("standing")).toBe(true);
    expect(hits("crouched")).toBe(false);
    expect(hits("crouched", [])).toBe(true);
  });

  it("never leaves the ship from any deck position: every 60 m shot stops inside the hull", () => {
    for (const plan of [
      [8.625, 3.5],
      [6, 3],
      [6.5, 5],
      [4.5, 1],
      [1.5, 3],
    ] as const) {
      const o = toShip([plan[0], plan[1]]);
      for (let k = 0; k < 64; k++) {
        const hit = castPrefabBeam(model, o, (k / 64) * Math.PI * 2, 60);
        expect(hit.kind, `${plan} ${k}`).not.toBe("none");
        expect(hit.distanceM).toBeLessThan(14);
      }
    }
  });

  it("stops at the exterior shell's inner face, not the outline", () => {
    // Hall centre (plan 6,3) aiming starboard through the open hold door: the hull at plan y 0.
    const hall = toShip([6, 3]);
    const through = castPrefabBeam(model, hall, STARBOARD, 60);
    expect(["hull", "hatch"]).toContain(through.kind);
    expect(through.distanceM).toBeCloseTo(3 - SHELL_INSET_M, 6);
    // From the same spot a little aft (plan x 4), the hold partition at y 2 stops it.
    const wall = castPrefabBeam(model, toShip([4, 3]), STARBOARD, 60);
    expect(wall.kind).toBe("wall");
    expect(wall.distanceM).toBeCloseTo(1 - 0.0625, 6);
    // Bridge approach, aiming port: glass-free exterior wall of the bridge at plan y 7.
    const bridge = toShip([8.625, 3.5]);
    const hull = castPrefabBeam(model, bridge, PORT, 60);
    expect(hull.kind).toBe("hull");
    expect(hull.distanceM).toBeCloseTo(3.5 - SHELL_INSET_M, 6);
  });

  it("passes open interior doorways and stops at glazed partitions", () => {
    // From the hall centre, aim aft through d-engine: the beam crosses the door and the engine
    // room's clear walkway and stops at the aft hull.
    const hall = toShip([6, 3]);
    const aft = castPrefabBeam(model, hall, AFT, 60);
    expect(aft.kind).toBe("hull");
    expect(aft.distanceM).toBeCloseTo(6 - SHELL_INSET_M, 6);
    // In the engine room, aiming port: the reactor front at plan y 4.1 (its catalog envelope).
    const reactor = castPrefabBeam(model, toShip([1.5, 3]), PORT, 60);
    expect(reactor.kind).toBe("object");
    expect(reactor.targetId).toBe("mount:reactor");
    expect(reactor.distanceM).toBeCloseTo(4.1 - 3, 6);
    // From the bunk room, aiming fore: the glazed bridge partition (plan x 8) stops the beam.
    const bunks = toShip([6.5, 5]);
    const fore = castPrefabBeam(model, bunks, FORE, 60);
    expect(fore.kind).toBe("glass");
  });

  it("only furniture taller than the beam stops it", () => {
    // Hold crate (1 m) sits below the beam; aim at it from the hold and the far wall is hit.
    const hold = toShip([3.75, 1.8]);
    const low = castPrefabBeam(model, hold, STARBOARD, 60);
    expect(low.kind).not.toBe("object");
    // The same line at knee height hits the crate.
    const knee = castPrefabBeam(model, hold, STARBOARD, 60, 0.5);
    expect(knee.kind).toBe("object");
    expect(knee.targetId).toBe("socket:hold:0");
    expect(BEAM_HEIGHT_M).toBeGreaterThan(1);
  });

  it("bow profiles stop a beam where the sloped roof comes down (r9 sloped bow preserved)", () => {
    // Reconstruct Wren's r9 sloped bow profile to preserve sloped-roof beam interception coverage.
    const slopedWren = structuredClone(wren);
    slopedWren.volumes[0]!.tiles = slopedWren.volumes[0]!.tiles.map((t) =>
      t.x >= 9 ? withBow(t, (t.x - 8) as 1 | 2 | 3) : t,
    );
    slopedWren.edges = slopedWren.edges.filter((e) => e.id !== "canopy-bow");
    const slopedModel = prefabBeamModel(slopedWren, catalog);
    // Just inside the nose, a beam at head height meets the roof slope before the outline.
    const nose = toShip([10.9, 3.5]);
    const high = castPrefabBeam(slopedModel, nose, FORE, 60, 1.9);
    expect(high.kind).toBe("hull");
    expect(high.targetId.startsWith("bow-")).toBe(true);
    const chest = castPrefabBeam(slopedModel, nose, FORE, 60);
    expect(chest.distanceM).toBeGreaterThan(high.distanceM);

    // Wren r10 (#242): flat walkable bridge deck with wraparound outline canopy stops fore shots at glass.
    const canopyHit = castPrefabBeam(model, nose, FORE, 60, 1.9);
    expect(canopyHit.kind).toBe("glass");
  });

  it("another ship's hull stops a beam that leaves the shooter's ship", () => {
    // Shoot from outside our own hull (plan x -6: aft of the drives) so the ray escapes, towards a
    // second Wren 20 m further aft and turned around.
    const origin = toShip([-6, 3]);
    const target = { id: "other", x: 0, y: -25, heading: Math.PI, model };
    const hit = castBeamWithShips(
      { model, x: 0, y: 0, heading: 0 },
      origin,
      AFT,
      60,
      [target],
    );
    expect(hit.kind).toBe("ship");
    expect(hit.targetId).toBe("other");
    // The other ship's nose (plan x 12 -> 6 m fore of its origin) faces us at y -25 + 6.
    expect(origin[1] - hit.distanceM).toBeCloseTo(-25 + 6, 6);
    // Out of range: nothing.
    const far = castBeamWithShips(
      { model, x: 0, y: 0, heading: 0 },
      origin,
      AFT,
      5,
      [target],
    );
    expect(far.kind).toBe("none");
  });

  it("native construction ships use their walking-collision segments", () => {
    const hit = castSegmentBeam(
      [{ id: "w", a: [-1, 2], b: [1, 2] }],
      [0, 0],
      0,
      60,
    );
    expect(hit).toEqual({
      kind: "wall",
      targetId: "w",
      distanceM: 2,
      point: [0, 2],
    });
    expect(castSegmentBeam([], [0, 0], 0, 60).kind).toBe("none");
  });

  it("a shot from a ship's centre never escapes the hull, for every ship", () =>
    every(PREFAB_SHIPS, (prefab) => {
      const m = prefabBeamModel(prefab, catalog);
      // Ship-local origin is the prefab bounding-box centre, inside the hull.
      const o: [number, number] = [0, 0];
      for (let k = 0; k < 16; k++) {
        const hit = castPrefabBeam(m, o, (k / 16) * Math.PI * 2, 200);
        expect(hit.kind).not.toBe("none");
      }
    }));
});

it("stops an inclined ray on top of a low crate or on the earlier vertical face", () => {
  const low = {
    ...model,
    bow: [],
    segments: [],
    objects: [
      {
        id: "box",
        polygon: [
          [-1, 1],
          [1, 1],
          [1, 3],
          [-1, 3],
        ] as [number, number][],
        z: [0, 0.8] as [number, number],
      },
    ],
  };
  expect(castPrefabBeam(low, [0, 0], 0, 4, 1.3, 0).kind).toBe("none");
  const top = castPrefabBeam(low, [0, 0], 0, 4, 1.3, -0.35);
  expect(top.kind).toBe("object");
  expect(top.distanceM).toBeGreaterThan(1);
  expect(top.distanceM).toBeLessThan(3);
  expect(castPrefabBeam(low, [0, 0], 0, 4, 1.3, -0.9).distanceM).toBe(1);
});

it("aligns ship deck objects and crates to their exact drawn height above the floor (#724)", () => {
  const hold = toShip([3.75, 1.8]);
  // Hold crate (socket:hold:0) stands 0.522 m above the floor: 0.502 m hits, 0.542 m passes over.
  const crateHeight = 0.522;
  const hitBelow = castPrefabBeam(
    model,
    hold,
    STARBOARD,
    60,
    crateHeight - 0.02,
  );
  const hitAbove = castPrefabBeam(
    model,
    hold,
    STARBOARD,
    60,
    crateHeight + 0.02,
  );
  expect(hitBelow).toMatchObject({ kind: "object", targetId: "socket:hold:0" });
  expect(hitAbove.targetId).not.toBe("socket:hold:0");
  // Placed cargo crate via cargoBeamObjects uses the same FLOOR_TOP_M band.
  const placed = cargoBeamObjects(
    [
      {
        id: "c1",
        sizeClass: "cargo-crate-small",
        x: 7,
        y: 3,
        quarterTurns: 0,
      },
    ],
    prefabOrigin(wren),
  );
  const placedTopAboveFloor = placed[0]!.z[1] - FLOOR_TOP_M;
  const placedModel = { ...model, segments: [], bow: [], objects: placed };
  const from = toShip([5.5, 3.5]);
  expect(
    castPrefabBeam(placedModel, from, FORE, 10, placedTopAboveFloor - 0.02),
  ).toMatchObject({ kind: "object", targetId: "ship-cargo:c1" });
  expect(
    castPrefabBeam(placedModel, from, FORE, 10, placedTopAboveFloor + 0.02)
      .kind,
  ).toBe("none");
});

it("a half wall that a door opening cut stops a shot only where it still stands", () => {
  const doc = prefabById("fed.m.wayfarer")!,
    ship = prefabBeamModel(doc, catalog),
    at = prefabToShipMetres(doc),
    // Along the deck to port, at knee height, over the line of the wall.
    shot = (x: number) =>
      castPrefabBeam(ship, at([x, 1]), PORT, 1, 0.5).targetId;
  expect(shot(2.5)).toBe("socket:PART_near_3");
  expect(shot(3.5)).not.toBe("socket:PART_near_3");
  // The box to select is as long as what is drawn.
  const wall = prefabShipObjects(doc, catalog).find(
    (o) => o.id === "socket:PART_near_0",
  )!;
  expect(wall.max[0] - wall.min[0]).toBeCloseTo(1.754, 2);
});
