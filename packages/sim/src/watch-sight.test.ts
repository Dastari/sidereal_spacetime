import { describe, expect, it } from "vitest";
import { STATION_CAMERAS } from "@sidereal/content/station-cameras";
import {
  beamAround,
  cameraEyes,
  cameraHead,
  cameraInRay,
  cameraSwings,
  cameraTurnLimit,
  cameraWatcher,
  CAMERA_LENS_M,
  CAMERA_RANGE_M,
} from "./station-cameras";
import {
  CLOSED_PASSAGES,
  STATION_WALL_HALF_M,
  stationStructure,
  stationToWing,
} from "./station-structure";
import { stationBeamModel } from "./station-walk";
import { castPrefabBeam, type PrefabBeamModel } from "./prefab-beam";
import {
  bestSighting,
  cameraYaw,
  clearLine,
  conspicuous,
  CROUCHED_M,
  inView,
  knowsWhere,
  look,
  MEMORY,
  noticeLevel,
  noticeStage,
  seenFan,
  SIGHT,
  sightRange,
  startled,
  STANDING_M,
  type Notice,
  type Watcher,
} from "./watch-sight";

const eye = (over: Partial<Watcher> = {}): Watcher => ({
  id: "w",
  kind: "patrol",
  x: 0,
  y: 0,
  yaw: 0,
  ...over,
});
const at = (x: number, y: number, shows = 1) => ({
  x,
  y,
  shows,
  heightM: STANDING_M,
});
/** Empty floor with one box in front, one metre deep. */
const boxed = (heightM: number): PrefabBeamModel => ({
  prefabId: "t",
  segments: [],
  hull: [],
  bow: [],
  bounds: [-50, -50, 50, 50],
  objects: [
    {
      id: "box",
      polygon: [
        [-2, 4],
        [2, 4],
        [2, 5],
        [-2, 5],
      ],
      z: [0, heightM],
    },
  ],
});

describe("the seen area", () => {
  it("is ahead, not behind, and all round only close by", () => {
    expect(inView(eye(), at(0, 10))).toBeGreaterThan(0);
    expect(inView(eye(), at(0, -10))).toBe(0);
    expect(inView(eye(), at(0, -2))).toBe(1);
    // Aim angles run clockwise from north: east is a quarter turn.
    expect(inView(eye({ yaw: Math.PI / 2 }), at(10, 0))).toBeGreaterThan(0);
    expect(inView(eye({ yaw: Math.PI / 2 }), at(-10, 0))).toBe(0);
  });
  it("ends sooner for somebody who hides, and weakens with distance", () => {
    const low = conspicuous({ crouched: true }),
      far = SIGHT.patrol.rangeM * 0.8;
    expect(inView(eye(), at(0, far))).toBeGreaterThan(0);
    expect(inView(eye(), at(0, far, low))).toBe(0);
    expect(inView(eye(), at(0, 5))).toBeGreaterThan(inView(eye(), at(0, 15)));
    expect(sightRange(SIGHT.patrol, 100)).toBe(SIGHT.patrol.rangeM * 1.25);
  });
  it("has a blind spot right below a camera", () => {
    expect(inView(eye({ kind: "camera" }), at(0, 0.8))).toBe(0);
    expect(inView(eye({ kind: "camera" }), at(0, 3))).toBeGreaterThan(0);
  });
  it("stops at cover for who is low enough, and a camera looks over more", () => {
    const line = (h: number, eyeM: number, bodyM: number, y: number) =>
      clearLine(boxed(h), { x: 0, y: 0 }, eyeM, { x: 0, y }, bodyM);
    // Cover of 1.1 m: seen standing, hidden crouched, from a drone's height.
    expect(line(1.1, SIGHT.patrol.eyeM, STANDING_M, 5.5)).toBe(true);
    expect(line(1.1, SIGHT.patrol.eyeM, CROUCHED_M, 5.5)).toBe(false);
    // A camera sees a crouched body again a little further behind it.
    expect(line(1.1, SIGHT.camera.eyeM, CROUCHED_M, 5.2)).toBe(false);
    expect(line(1.1, SIGHT.camera.eyeM, CROUCHED_M, 9)).toBe(true);
    expect(line(3, SIGHT.camera.eyeM, STANDING_M, 9)).toBe(false);
  });
});
it("hiding helps, haste and shots do not, a silenced gun stays small", () => {
  const plain = conspicuous({});
  expect(conspicuous({ crouched: true })).toBeLessThan(plain);
  expect(conspicuous({ dark: true })).toBeLessThan(plain);
  expect(conspicuous({ hidden: 0.3 })).toBeLessThan(plain);
  // A lamp gives away whoever carries it, most of all in the dark.
  expect(conspicuous({ lamp: true })).toBeGreaterThan(plain);
  expect(conspicuous({ lamp: true, dark: true })).toBeGreaterThan(
    conspicuous({ lamp: true }),
  );
  expect(conspicuous({ running: true })).toBeGreaterThan(plain);
  expect(conspicuous({ armed: true })).toBeGreaterThan(plain);
  const loud = conspicuous({ crouched: true, dark: true, fired: "loud" });
  expect(loud).toBeGreaterThan(conspicuous({ running: true, armed: true }));
  expect(conspicuous({ fired: "quiet" })).toBeLessThan(loud / 2 + 0.01);
  // Nothing anybody wears hides them completely.
  expect(conspicuous({ hidden: 5 })).toBeGreaterThan(0.3);
});
it("asks the best eye first and looks no further when that one sees", () => {
  let lines = 0;
  const near = eye({ id: "near", y: 6 }),
    far = eye({ id: "far" });
  const seen = bestSighting(
    [far, near, eye({ id: "away", yaw: Math.PI })],
    at(0, 12),
    () => {
      lines++;
      return true;
    },
  );
  expect(seen?.watcher.id).toBe("near");
  expect(lines).toBe(1);
  expect(
    bestSighting([far, near], at(0, 12), (w) => w.id === "far")?.watcher.id,
  ).toBe("far");
  expect(bestSighting([far], at(0, 12), () => false)).toBeUndefined();
});

describe("noticing", () => {
  const spot = { x: 1, y: 2 };
  const memory = MEMORY.security;
  it("takes a moment, goes over suspicion, and writes only its course", () => {
    let n: Notice | undefined,
      writes = 0;
    const stages = new Set<string>();
    for (let now = 0; now <= 3000; now += 300) {
      const next = look(n, 0.6, spot, memory, now);
      if (next !== n) writes++;
      n = next;
      stages.add(noticeStage(n, memory, now));
    }
    expect([...stages]).toEqual(["unaware", "suspicious", "alerted"]);
    expect(writes).toBe(2);
  });
  it("holds, falls and is forgotten once out of view", () => {
    let n = look(undefined, 8, spot, memory, 0);
    n = look(n, 8, spot, memory, 1000)!;
    expect(noticeStage(n, memory, 1000)).toBe("alerted");
    const gone = look(n, 0, spot, memory, 2000)!;
    expect(gone.seen).toBe(false);
    expect(look(gone, 0, spot, memory, 3000)).toBe(gone);
    expect(knowsWhere(gone, memory, 3900)).toBe(true);
    expect(knowsWhere(gone, memory, 4100)).toBe(false);
    expect(noticeStage(gone, memory, 4100)).toBe("alerted");
    expect(noticeStage(gone, memory, 8000)).toBe("suspicious");
    expect(look(gone, 0, spot, memory, 10_100)).toBeUndefined();
  });
  it("knows a loud neighbour at once", () => {
    const n = startled(spot, 0);
    expect(knowsWhere(n, memory, 100)).toBe(true);
    // Seen again, the attention stays full.
    expect(look(n, 0.3, spot, memory, 4000)).toMatchObject({
      alerted: true,
      seen: true,
      level: 1,
    });
    expect(noticeLevel(n, memory, 60_000)).toBe(0);
  });
});

describe("cameras on Keystone", () => {
  const station = stationStructure("keystone", 1)!,
    cameras = [...cameraEyes(station).values()];
  it("hang on a solid wall of their own room, once each", () => {
    expect(cameras).toHaveLength(STATION_CAMERAS.keystone!.cameras.length);
    expect(new Set(cameras.map(({ id }) => id)).size).toBe(cameras.length);
    for (const c of cameras) {
      const wing = station.plan.wings.find(({ id }) => id === c.wing)!;
      expect(station.roomAt(c.deck, c.x, c.y)?.id, c.id).toBe(c.room);
      const wall = station.decks.get(c.deck)!.walls.find((w) => {
        if (!w.rooms.includes(c.room) || w.kind === "rail" || w.glass)
          return false;
        const [ax, ay] = stationToWing(wing, w.a),
          [bx, by] = stationToWing(wing, w.b),
          [x, y] = c.at;
        return (
          x >= Math.min(ax, bx) - 0.2 &&
          x <= Math.max(ax, bx) + 0.2 &&
          y >= Math.min(ay, by) - 0.2 &&
          y <= Math.max(ay, by) + 0.2
        );
      });
      expect(wall, c.id).toBeDefined();
    }
    expect(STATION_WALL_HALF_M).toBe(0.125);
  });
  it("swing from side to side by the clock alone, with a rest at the ends", () => {
    const c = cameras[0]!,
      all = Array.from({ length: 400 }, (_, i) =>
        cameraYaw(c, (i / 400) * c.periodMs),
      );
    expect(Math.min(...all)).toBeCloseTo(c.yaw - c.swing);
    expect(Math.max(...all)).toBeCloseTo(c.yaw + c.swing);
    expect(cameraYaw(c, 12_345 + c.periodMs * 9)).toBeCloseTo(
      cameraYaw(c, 12_345),
    );
  });
  it("see much of the rooms people pay and enter in, and never all of them", () => {
    const share = (room: string) => {
      const r = station.rooms.get(room)!,
        wing = station.plan.wings.find(({ id }) => id === r.wing)!,
        beam = stationBeamModel(station, r.deck, CLOSED_PASSAGES)!,
        own = cameras.filter((c) => c.room === room);
      let seen = 0,
        all = 0;
      const [x0, y0, x1, y1] = r.rect;
      for (let u = x0 + 0.5; u < x1; u++)
        for (let v = y0 + 0.5; v < y1; v++) {
          const t = (wing.angleDeg * Math.PI) / 180,
            x = wing.origin[0] + u * Math.cos(t) - v * Math.sin(t),
            y = wing.origin[1] + u * Math.sin(t) + v * Math.cos(t);
          all++;
          seen += +own.some((c) =>
            [-1, -0.5, 0, 0.5, 1].some(
              (s) =>
                inView(
                  {
                    id: c.id,
                    kind: "camera",
                    x: c.x,
                    y: c.y,
                    yaw: c.yaw + s * c.swing,
                  },
                  { x, y, heightM: STANDING_M, shows: 1 },
                ) > 0 &&
                clearLine(beam, c, CAMERA_LENS_M, { x, y }, STANDING_M),
            ),
          );
        }
      return seen / all;
    };
    for (const room of [
      "security",
      "guns",
      "armour",
      "general",
      "arrivals",
      "fcheck",
    ]) {
      const part = share(room);
      expect(part, room).toBeGreaterThan(0.3);
      expect(part, room).toBeLessThan(0.97);
    }
  }, 30_000);
  it("costs a few walls a line and gives the same answer", () => {
    const c = cameras.find(({ room }) => room === "arrivals")!,
      beam = stationBeamModel(station, c.deck, CLOSED_PASSAGES)!,
      part = beamAround(beam, c.x, c.y, CAMERA_RANGE_M);
    expect(part.segments.length).toBeLessThan(beam.segments.length / 4);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2,
        one = castPrefabBeam(part, [c.x, c.y], a, CAMERA_RANGE_M, 2.7, -0.1);
      expect(one).toEqual(
        castPrefabBeam(beam, [c.x, c.y], a, CAMERA_RANGE_M, 2.7, -0.1),
      );
    }
  });
  it("draws on the floor exactly what the rule sees", () => {
    const c = cameras.find(({ room }) => room === "security")!,
      beam = beamAround(
        stationBeamModel(station, c.deck, CLOSED_PASSAGES)!,
        c.x,
        c.y,
        CAMERA_RANGE_M,
      ),
      fan = {
        from: c.yaw - 0.5,
        to: c.yaw + 0.5,
        rays: 21,
        steps: 24,
        rangeM: 14,
      },
      out = seenFan(beam, { ...c, eyeM: CAMERA_LENS_M }, fan, CROUCHED_M);
    let differ = 0;
    out.forEach((v, i) => {
      const a =
          fan.from + ((fan.to - fan.from) * Math.floor(i / fan.steps)) / 20,
        d = (((i % fan.steps) + 0.5) * fan.rangeM) / fan.steps;
      const line = clearLine(
        beam,
        c,
        CAMERA_LENS_M,
        { x: c.x + Math.sin(a) * d, y: c.y + Math.cos(a) * d },
        CROUCHED_M,
      );
      if (line !== !!v) differ++;
    });
    expect(differ).toBeLessThanOrEqual(out.length * 0.01);
    expect(out.some(Boolean)).toBe(true);
  });
  it("is hit by a shot that goes up to it, and not by one that passes", () => {
    const c = cameras.find(({ room }) => room === "guns")!,
      from = [
        c.x + Math.sin(c.wallYaw) * 6,
        c.y + Math.cos(c.wallYaw) * 6,
      ] as const,
      back = c.wallYaw + Math.PI;
    const shot = (turn = 0, reach = 6.4, up = 1.4, deck = c.deck) =>
      cameraInRay(station, deck, from, back + turn, reach, up / 5.58)?.camera
        .id;
    expect(shot()).toBe(c.id);
    // Level, stopped halfway, beside it, on another deck.
    expect(shot(0, 6.4, 0)).toBeUndefined();
    expect(shot(0, 3)).toBeUndefined();
    expect(shot(0.2)).toBeUndefined();
    expect(shot(0, 6.4, 1.4, c.deck + 1)).toBeUndefined();
  });
  it("turns after somebody at its own speed, as far as it can, and back", () => {
    const c = cameras.find(({ room }) => room === "guns")!,
      at = {
        x: c.x + Math.sin(c.wallYaw + 1) * 5,
        y: c.y + Math.cos(c.wallYaw + 1) * 5,
      },
      seen = { fromYaw: 0, goalYaw: 0, atMs: 1_000, seen: true };
    expect(cameraHead(c, 1_000, seen, at)).toBeCloseTo(0);
    expect(cameraHead(c, 1_400, seen, at)).toBeCloseTo(
      SIGHT.camera.turnRate * 0.4,
    );
    expect(cameraHead(c, 9_000, seen, at)).toBeCloseTo(1);
    const behind = {
      x: c.x + Math.sin(c.wallYaw + 3),
      y: c.y + Math.cos(c.wallYaw + 3),
    };
    expect(cameraHead(c, 9_000, seen, behind)).toBeCloseTo(cameraTurnLimit(c));
    const lost = { fromYaw: 1, goalYaw: 1.2, atMs: 9_000, seen: false };
    expect(cameraHead(c, 12_900, lost)).toBeCloseTo(1.2);
    expect(cameraSwings(c, 12_900, lost)).toBe(false);
    expect(cameraSwings(c, 18_000, lost)).toBe(true);
    expect(cameraWatcher(c, 18_000, lost).yaw).toBeCloseTo(
      cameraWatcher(c, 18_000).yaw,
    );
  });
});
