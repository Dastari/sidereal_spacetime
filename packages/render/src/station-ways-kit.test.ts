import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { callStationLift } from "@sidereal/sim/station-lift";
import { liftOf, type StationDoorway } from "@sidereal/sim/station-ways";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { createStationKit, readStationKitFile } from "./station-kit/kit-file";
import {
  cabinStamps,
  doorPanelStamps,
  gateSignal,
  liftPanelStamps,
  roomsBeside,
  sideStart,
  stationKitLinks,
} from "./station-ways-kit";
import { sidesOf } from "./station-ways-pieces";
import { createStationGeometry, type StationGlow } from "./station/geometry";
import { createStationVessel } from "./station/vessel";

const folder = new URL(
  "../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
const kit = createStationKit(
  ["structure", "ways", "docks"].flatMap((group) => {
    const file = readFileSync(new URL(`${group}.glb`, folder));
    return readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    );
  }),
);
const world = () => new StationWaysDouble();
/** From and to of a stamped panel along the wall of its door. */
function spans(way: StationDoorway, open: number, low = false) {
  return doorPanelStamps(kit, way, open, low).map(
    ({ id, x, y, turn, stretch }) => {
      const along = way.axis === 0 ? x : y,
        ahead = way.axis === 0 ? Math.cos(turn) : Math.sin(turn),
        length = kit.piece(id)!.cells[0] * stretch[0];
      return [along, along + ahead * length].sort((p, q) => p - q);
    },
  );
}

describe("station ways in kit pieces", () => {
  it("closes every door of Keystone from jamb to jamb and hides it when open", () => {
    const { ways } = world();
    for (const way of ways.doorways.values())
      for (const low of [false, true]) {
        const from = way.a[way.axis],
          to = way.b[way.axis],
          shut = spans(way, 0, low).sort((p, q) => p[0]! - q[0]!);
        expect(shut.length, way.id).toBeGreaterThan(1);
        let end = from;
        for (const [a, b] of shut) {
          expect(a, way.id).toBeCloseTo(end, 5);
          end = b!;
        }
        expect(end, way.id).toBeCloseTo(to, 5);
        for (const [a, b] of spans(way, 1, low))
          expect(b! <= from + 1e-6 || a! >= to - 1e-6, way.id).toBe(true);
      }
  });

  it("knows the two rooms of a door and the side each lies on", () => {
    const { ways } = world();
    for (const way of ways.doorways.values()) {
      const beside = roomsBeside(ways.plan, way);
      for (const { id, from } of beside) {
        const { rect } = ways.plan.rooms.find((r) => r.id === id)!,
          across = 1 - way.axis,
          middle = (rect[across]! + rect[across + 2]!) / 2;
        expect(Math.sign(middle - way.a[across]!), way.id).toBe(from);
      }
      if (beside.length === 2)
        expect(beside[0]!.from, way.id).toBe(-beside[1]!.from);
    }
  });

  it("starts a run along any side at its left end, seen from outside", () => {
    expect(sideStart(0, 5, 1, 3, [0, -1])).toMatchObject({ x: 1, y: 5 });
    expect(sideStart(0, 5, 1, 3, [0, 1])).toMatchObject({ x: 3, y: 5 });
    expect(sideStart(1, 5, 1, 3, [1, 0])).toMatchObject({ x: 5, y: 1 });
    expect(sideStart(1, 5, 1, 3, [-1, 0])).toMatchObject({ x: 5, y: 3 });
  });

  it("builds every cabin inside its shaft and leaves the way out free", () => {
    const { ways } = world();
    for (const shaft of ways.shafts.values()) {
      if (shaft.link.kind === "hoist") continue;
      const [x0, y0, x1, y1] = shaft.link.rect;
      for (const deck of shaft.spec.decks) {
        const still = cabinStamps(shaft, deck, false, 0, [0, -1]),
          moving = cabinStamps(shaft, deck, true, 0, [0, -1]);
        expect(moving.length).toBeGreaterThan(still.length);
        for (const { x, y, id } of moving) {
          expect(kit.has(id), id).toBe(true);
          expect(x).toBeGreaterThan(x0);
          expect(x).toBeLessThan(x1);
          expect(y).toBeGreaterThan(y0);
          expect(y).toBeLessThan(y1);
        }
        expect(liftPanelStamps(kit, shaft, deck, 0, [0, -1])).toHaveLength(2);
        expect(liftPanelStamps(kit, shaft, deck, 1, [0, -1])).toEqual([]);
      }
    }
  });

  it("shows red for a closed gate and a refusal, blue while it scans", () => {
    expect(gateSignal(undefined)).toBe("go");
    const state = { closed: false, shows: "pass", since: 0n, until: 0n };
    expect(gateSignal({ ...state, closed: true } as never)).toBe("stop");
    expect(gateSignal({ ...state, shows: "refused" } as never)).toBe("stop");
    expect(gateSignal({ ...state, shows: "scan" } as never)).toBe("scan");
  });
});

/** These tests build whole rooms; on a busy computer that takes a while. */
const SLOW_MS = 30_000;
/** The station in kit pieces as the game draws it, without a screen. */
function visit(deck: number, x: number, y: number) {
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera(
      "camera",
      Math.PI / 2,
      0.95,
      30,
      Vector3.Zero(),
      scene,
    ),
    game = world(),
    { plan } = game.station;
  game.add("me", deck, x, y);
  const vessel = createStationVessel(
    scene,
    new TransformNode("ship", scene),
    { id: "s", planId: plan.id, planRevision: plan.revision },
    { kit, localMs: () => Number(game.now) / 1000 },
  );
  const look = () => {
    const me = game.people.get("me")!,
      displayed = { localX: me.x, localY: me.y, heading: 0 },
      state = {
        constructionDeckId: stationDeckId("s", me.deck),
        ...displayed,
        stationWays: { visit: "me/s/1", deck: me.deck, ...game.rows() },
      };
    vessel.begin(state, displayed, 0.05);
    vessel.standing(displayed);
    vessel.update(state, displayed, camera, 0.05);
  };
  const drawn = (name: RegExp) =>
    scene.meshes.filter(
      (m) => name.test(m.name) && m.isEnabled() && m.getTotalVertices(),
    ) as Mesh[];
  return { game, vessel, look, drawn, scene, camera };
}

it(
  "moves a door without building anything again",
  () => {
    const { game, vessel, look, drawn } = visit(2, 130, 55);
    look();
    const still = drawn(/^station ways \d/);
    expect(still.length).toBeGreaterThan(0);
    let lit = 0;
    game.walkTo("me", 130, 66, {
      each() {
        look();
        if (drawn(/^station signal \d go/).length) lit++;
      },
    });
    expect(lit).toBeGreaterThan(0);
    const counts = new Set<number>();
    for (let i = 0; i < 40; i++) {
      game.step();
      look();
      counts.add(vesselMeshes());
    }
    // Leaves close and lamps change; the number of meshes stays small.
    expect(Math.max(...counts)).toBeLessThan(60);
    vessel.dispose();
    function vesselMeshes() {
      return drawn(/^station (ways|signal|cabin)/).length;
    }
  },
  SLOW_MS,
);

it(
  "draws the cabin at the height of the feet all the way down",
  () => {
    const { game, vessel, look, drawn } = visit(3, 118.4, 92.4);
    const lift = "l1-lift-2",
      shaft = game.ways.shafts.get(lift)!;
    game.lifts.set(
      lift,
      callStationLift(shaft.spec, liftOf(shaft, game.live), 3, false, game.now),
    );
    for (let i = 0; i < 240; i++) game.step();
    game.lifts.set(
      lift,
      callStationLift(shaft.spec, game.lifts.get(lift)!, 1, true, game.now),
    );
    const heights: number[] = [];
    for (let i = 0; i < 300; i++) {
      game.step();
      look();
      const [floor] = drawn(/cab\.floor/);
      if (!floor) continue;
      const at = Matrix.FromArray(floor.thinInstanceGetWorldMatrices()[0]!.m);
      heights.push(at.getTranslation().y);
    }
    expect(Math.max(...heights)).toBeCloseTo(5, 1);
    expect(Math.min(...heights)).toBeCloseTo(-5, 1);
    for (let i = 1; i < heights.length; i++)
      expect(heights[i]! - heights[i - 1]!).toBeLessThan(1e-6);
    vessel.dispose();
  },
  SLOW_MS,
);

it("draws every stair, lift and hoist at rest for a view from outside", () => {
  const { ways } = world(),
    links = stationKitLinks(kit),
    engine = new NullEngine(),
    scene = new Scene(engine);
  for (const { id, kind, rect, stops } of ways.plan.links)
    for (const { deck } of stops) {
      const geometry = createStationGeometry(0),
        floors = stops.map((s) => (s.deck - 2) * 5);
      links[kind](geometry, {
        w: rect[2] - rect[0],
        d: rect[3] - rect[1],
        from: Math.min(...floors),
        to: Math.max(...floors),
        at: (deck - 2) * 5,
        of: { plan: ways.plan, id, deck },
      });
      const mesh = geometry.build(id, scene)!;
      expect(mesh, `${id} on deck ${deck}`).toBeTruthy();
      expect(geometry.triangles).toBeLessThan(20_000);
      const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
      // Handrails and frames may stand a little over the edge of the hole.
      expect(minimum.x).toBeGreaterThan(-0.6);
      expect(maximum.x).toBeLessThan(rect[2] - rect[0] + 0.6);
      expect(minimum.z).toBeGreaterThan(-(rect[3] - rect[1]) - 0.6);
      expect(maximum.z).toBeLessThan(0.6);
      expect(maximum.y).toBeGreaterThan(0.8);
    }
  engine.dispose();
});

/** The frame of a lift sign shines: two lines across and two upright ones, all of
 * one length that nothing else of a lift has. Only those that look to the camera. */
const signLines = (glows: readonly StationGlow[], camera: [number, number]) =>
  glows.filter(({ u, v, round }) => {
    const [wide, high] = [Math.hypot(...u), Math.hypot(...v)];
    if (round || Math.abs(Math.max(wide, high) - 0.4048) > 1e-6) return false;
    // Shines to u x v; in the scene the station's Y is -Z.
    const out = [u[1] * v[2] - u[2] * v[1], u[0] * v[1] - u[1] * v[0]];
    return (out[0]! * camera[0] - out[1]! * camera[1]) / (wide * high) > 0.4;
  });

it.each([0, 1, 2, 3, 4, 5, 6, 7])(
  "shows the sign of a lift on every deck, camera at %i eighths of a turn",
  (eighth) => {
    const { station, ways } = world(),
      turn = (eighth * Math.PI) / 4,
      camera: [number, number] = [Math.cos(turn), Math.sin(turn)],
      links = stationKitLinks(kit, camera),
      without: string[] = [];
    for (const { id, kind, rect, stops } of ways.plan.links)
      for (const { deck } of /lift$/.test(kind) ? stops : []) {
        const geometry = createStationGeometry(0);
        links[kind](geometry, {
          w: rect[2] - rect[0],
          d: rect[3] - rect[1],
          from: 0,
          to: 5,
          at: 0,
          of: { plan: ways.plan, station, id, deck },
        });
        const facing = signLines(geometry.glows, camera);
        if (facing.length < 4) without.push(`${id} on deck ${deck}`);
      }
    expect(without).toEqual([]);
  },
);

/** Every eighth of a turn, as the camera direction in a wing. */
const AROUND = Array.from({ length: 8 }, (_, i): [number, number] => [
  Math.cos((i * Math.PI) / 4),
  Math.sin((i * Math.PI) / 4),
]);
describe("what one can see through stays whole (#914)", () => {
  const { ways } = world();
  it("keeps the glass doors of a lift, and cuts only the solid ones of a goods lift", () => {
    for (const shaft of ways.shafts.values())
      for (const camera of AROUND) {
        const deck = shaft.spec.decks[0]!,
          kinds = liftPanelStamps(kit, shaft, deck, 0, camera).map((s) => s.id);
        if (shaft.link.kind === "lift")
          expect(kinds).toEqual(["leaf.lift.glass", "leaf.lift.glass"]);
        if (shaft.link.kind !== "goods-lift") continue;
        const { side } = shaft.doors.get(deck)!,
          [, , , , , [nx, ny]] = sidesOf(shaft.link.rect).find(
            ([name]) => name === side,
          )!,
          near = nx * camera[0] + ny * camera[1] > 0.4;
        expect(kinds[0]).toBe(near ? "leaf.low.1" : "leaf.lift.goods");
      }
  });
  it("draws a stair the same from every side", () => {
    const { id, rect, stops } = [...ways.stairs.values()][0]!.link,
      drawn = AROUND.map((camera) => {
        const geometry = createStationGeometry(0);
        stationKitLinks(kit, camera).stair(geometry, {
          w: rect[2] - rect[0],
          d: rect[3] - rect[1],
          from: 0,
          to: 5,
          at: 0,
          of: { plan: ways.plan, id, deck: stops[0]!.deck },
        });
        return geometry.triangles;
      });
    expect(new Set(drawn).size).toBe(1);
  });
  it("leaves no side of a lift open: glass up to its frame, or a whole wall", () => {
    const lifts = [
      ["l1-lift-2", 3], // free on three sides
      ["l4-lift-11", 3], // in the corner of a room
      ["l5-lift-13", 2],
      ["l2-goods-lift-6", 2],
    ] as const;
    for (const [id, deck] of lifts) {
      const { link, doors, spec } = ways.shafts.get(id)!,
        [x0, y0, x1, y1] = link.rect,
        door = doors.get(deck)!,
        [, axis, line, , , normal] = sidesOf(link.rect).find(
          ([side]) => side === door.side,
        )!,
        out = line + 1.2 * (normal[0] + normal[1]),
        middle = [(x0 + x1) / 2, (y0 + y1) / 2],
        { vessel, look, drawn, camera } = visit(
          deck,
          axis ? out : middle[0]!,
          axis ? middle[1]! : out,
        ),
        floor = (deck - ways.zeroDeck) * 5,
        top = floor + (deck === spec.decks.at(-1) ? 4 : 5);
      for (let eighth = 0; eighth < 8; eighth++) {
        camera.alpha = (eighth * Math.PI) / 4;
        for (let i = 0; i < 3; i++) look();
        const high = drawn(/^station( ways \d solid|:)/).flatMap((mesh) => {
          const at = mesh.getVerticesData("position")!,
            place = mesh.computeWorldMatrix(true),
            points: [number, number][] = [];
          for (let i = 0; i < at.length; i += 3) {
            const p = Vector3.TransformCoordinates(
              Vector3.FromArray(at, i),
              place,
            );
            // The top frame of the glass, or the top of a wall.
            if (p.y > Math.min(top, floor + 4) - 0.35 && p.y < top + 0.05)
              points.push([p.x, -p.z]);
          }
          return points;
        });
        for (const [side, along, at, from, to] of sidesOf(link.rect)) {
          const ends = high
            .filter((p) => Math.abs(p[1 - along]! - at) < 0.3)
            .map((p) => p[along]!);
          const where = `${id}, side ${side}, camera at ${eighth} eighths`;
          expect(Math.min(...ends), where).toBeLessThan(from + 0.3);
          expect(Math.max(...ends), where).toBeGreaterThan(to - 0.3);
        }
      }
      vessel.dispose();
    }
  }, 60_000);
  it("hangs the sign over a side where it hides nobody behind the lift", () => {
    const { station } = world(),
      /** How far each line is towards the camera from the middle of the lift. */
      nearer = (id: string, deck: number, camera: [number, number]) => {
        const { kind, rect } = ways.shafts.get(id)!.link,
          [w, d] = [rect[2] - rect[0], rect[3] - rect[1]],
          geometry = createStationGeometry(0);
        stationKitLinks(kit, camera)[kind](geometry, {
          w,
          d,
          from: 0,
          to: 5,
          at: 0,
          of: { plan: ways.plan, station, id, deck },
        });
        return signLines(geometry.glows, camera).map(
          ({ at }) =>
            (at[0] - w / 2) * camera[0] + (-at[2] - d / 2) * camera[1],
        );
      };
    // Its only wall is in the west: from there somebody can stand behind it.
    for (const camera of AROUND.filter(([x]) => x < 0.1))
      for (const by of nearer("l1-lift-2", 2, camera))
        expect(by).toBeLessThan(0);
    // The wall of the lounge is behind this one, seen from its door.
    const { link, doors } = ways.shafts.get("l5-lift-13")!,
      [, , , , , [nx, ny]] = sidesOf(link.rect).find(
        ([side]) => side === doors.get(2)!.side,
      )!;
    const front = nearer("l5-lift-13", 2, [nx, ny]);
    expect(front).toHaveLength(4);
    for (const by of front) expect(by).toBeGreaterThan(1);
  });
});

it(
  "lets the stair down fall into the dark, seen from the deck above",
  () => {
    const { ways } = world(),
      stair = ways.stairs.get("l1-stair-4")!,
      [x0, y0, x1, y1] = stair.link.rect,
      // Before its top end; it climbs to the south.
      { vessel, look, drawn } = visit(stair.upper, (x0 + x1) / 2, y0 - 1.6);
    for (let i = 0; i < 5; i++) look();
    const [mesh, ...others] = drawn(
      new RegExp(`^station ways ${stair.lower} solid`),
    );
    expect(others).toEqual([]);
    expect(mesh!.getTotalIndices() / 3).toBeLessThan(60_000);
    const at = mesh!.getVerticesData("position")!,
      colors = mesh!.getVerticesData("color")!;
    /** Mean light of what stands between two heights in the hole of the stair. */
    const light = (from: number, to: number) => {
      let sum = 0,
        count = 0;
      for (let i = 0; i < at.length / 3; i++) {
        const [x, z, y] = [at[i * 3]!, at[i * 3 + 1]!, -at[i * 3 + 2]!];
        if (x < x0 - 0.3 || x > x1 + 0.3 || y < y0 - 0.3 || y > y1 + 0.3)
          continue;
        if (z < from || z > to) continue;
        sum += colors[i * 4]!;
        count++;
      }
      expect(count).toBeGreaterThan(20);
      return sum / count;
    };
    const top = light(4, 5),
      middle = light(2, 3),
      bottom = light(-0.5, 0.5);
    expect(top).toBeGreaterThan(1.3 * middle);
    expect(middle).toBeGreaterThan(1.3 * bottom);
    expect(bottom).toBeGreaterThan(0);
    vessel.dispose();
  },
  SLOW_MS,
);

it("does not wash a stair out with the lamps of its own handrails", () => {
  const { ways } = world(),
    stair = ways.stairs.get("l1-stair-1")!,
    [x0, y0, x1, y1] = stair.link.rect;
  const drawn = () => {
    const geometry = createStationGeometry(0);
    stationKitLinks(kit).stair(geometry, {
      w: x1 - x0,
      d: y1 - y0,
      from: 0,
      to: 5,
      at: 0,
      of: { plan: ways.plan, id: stair.link.id, deck: stair.lower },
    });
    return geometry;
  };
  const plain = drawn().shades(),
    lit = drawn();
  lit.light(
    lit.lamps.map(({ at, watts }) => ({ at, watts, color: [1, 1, 1] })),
    0.62,
  );
  const gain = lit
    .shades()
    .map((v, i) => v / (plain[i] || 1))
    .filter((_, i) => i % 4 === 0)
    .sort((a, b) => a - b);
  expect(gain[gain.length >> 1]).toBeGreaterThan(0.7);
  expect(gain[Math.floor(gain.length * 0.9)]).toBeLessThan(1.5);
});

it(
  "gives door lamps a glow in the one draw of the station, and stairs none",
  () => {
    const { game, vessel, look, drawn } = visit(2, 130, 55);
    /** Colours of the cards in view, as text. */
    const cards = () => {
      const [mesh, ...others] = drawn(/^station-glow$/);
      expect(mesh).toBeDefined();
      expect(others).toEqual([]);
      const rgb = mesh!.getVerticesData("color")!,
        out = new Set<string>();
      for (let i = 0; i < rgb.length; i += 12)
        out.add(
          [...rgb.slice(i, i + 3)]
            .map((v) => (v / Math.max(...rgb.slice(i, i + 3))).toFixed(1))
            .join(),
        );
      return out;
    };
    const green = "0.1,1.0,0.3";
    look();
    expect(cards()).not.toContain(green);
    let opened = 0;
    game.walkTo("me", 130, 66, {
      each() {
        look();
        if (cards().has(green)) opened++;
        // Buttons shine green too, but they are too small for a glow.
        if (cards().has(green))
          expect(drawn(/^station signal \d go/)).not.toEqual([]);
      },
    });
    expect(opened).toBeGreaterThan(0);
    expect(drawn(/^station-glow$/)[0]!.getTotalIndices() / 3).toBeLessThan(
      10_000,
    );
    vessel.dispose();
  },
  SLOW_MS,
);
