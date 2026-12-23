import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { stationHeight, stationStairTread } from "@sidereal/sim/station-ways";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import {
  doorLeaves,
  doorPortal,
  scannerGate,
  stairSteps,
  type WayBox,
} from "./station-ways-pieces";
import {
  createStationWaysView,
  stationShownDeck,
  stationGroundNear,
  stationStairGround,
  type StationCabinLook,
  type StationDeckLook,
} from "./station-ways-view";

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.dispose()));
function view(world = new StationWaysDouble()) {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const made = createStationWaysView(
    scene,
    world.ways,
    "main",
    new TransformNode("station", scene),
  );
  return { world, scene, made };
}
const meshes = (scene: Scene) =>
  (scene.meshes as Mesh[]).filter((m) => m.isEnabled() && m.thinInstanceCount);

it("draws every way of the station within a small part of the budget", () => {
  const { world, scene, made } = view();
  made.update(world.live, world.now, {
    wing: "main",
    x: 134,
    y: 70,
    height: 5,
  });
  const drawn = meshes(scene);
  expect(drawn.length).toBeLessThanOrEqual(21);
  const triangles = drawn.reduce((n, m) => n + m.thinInstanceCount * 12, 0);
  expect(triangles).toBeGreaterThan(5_000);
  expect(triangles).toBeLessThan(60_000);
});

it("draws no cabin of a shaft whose rooms are out of sight, except one's own", () => {
  const { world, scene, made } = view();
  const cabins = (x: number, y: number, rooms: string[]) => {
    made.update(world.live, world.now, {
      wing: "main",
      x,
      y,
      height: 0,
      rooms: new Set(rooms),
    });
    return meshes(scene)
      .filter((m) => m.name.startsWith("station cabins"))
      .reduce((n, m) => n + m.thinInstanceCount, 0);
  };
  expect(cabins(59, 80, ["street"])).toBe(0);
  const one = cabins(130, 70, ["atrium"]);
  expect(one).toBeGreaterThan(0);
  // In a shut cabin no room is in view, only the cabin.
  const own = cabins(118, 92, []);
  expect(own).toBeGreaterThan(0);
  expect(own).toBeLessThanOrEqual(one);
});

it("shows every stair and shaft that goes down, without the room below", () => {
  const world = new StationWaysDouble(),
    { ways } = world,
    looks = new Map<number, StationDeckLook>();
  let cabins: readonly StationCabinLook[] = [];
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine),
    made = createStationWaysView(
      scene,
      ways,
      "main",
      new TransformNode("station", scene),
      {
        deck: (_, deck) => ({
          still: (look) => void looks.set(deck, look),
          moving: () => {},
        }),
        cabins: () => (list) => void (cabins = list),
      },
    );
  const links = [...ways.stairs.values(), ...ways.shafts.values()];
  let checked = 0;
  for (const { link } of links)
    for (const above of link.stops) {
      const below = link.stops.find((s) => s.deck === above.deck - 1);
      if (!below) continue;
      checked++;
      const see = (...rooms: string[]) => {
        made.update(world.live, world.now, {
          wing: "main",
          x: 0,
          y: 0,
          height: (above.deck - ways.zeroDeck) * ways.plan.deckPitchM,
          rooms: new Set(rooms),
        });
        const { flights, landings, pits } = looks.get(below.deck)!;
        return {
          pit: [...pits.stairs, ...pits.shafts].some((s) => s.link === link),
          whole:
            flights.some((s) => s.link === link) ||
            landings.some(({ shaft }) => shaft.link === link),
        };
      };
      const name = `${link.id} below deck ${above.deck}`;
      expect(see(above.room), name).toEqual({ pit: true, whole: false });
      // Nothing else of the deck below comes with it.
      expect(looks.get(below.deck)!.doors, name).toEqual([]);
      const rests = ways.shafts.get(link.id)?.home === below.deck;
      if (rests)
        expect(
          cabins.some(({ shaft }) => shaft.link === link),
          name,
        ).toBe(true);
      expect(see(above.room, below.room), name).toEqual({
        pit: false,
        whole: true,
      });
      expect(see("nowhere"), name).toEqual({ pit: false, whole: false });
    }
  expect(checked).toBeGreaterThan(20);
});

it("writes nothing to the GPU while nothing changes", () => {
  const { world, scene, made } = view();
  const focus = { wing: "main", x: 134, y: 70, height: 0 };
  made.update(world.live, world.now, focus);
  let writes = 0;
  for (const mesh of scene.meshes as Mesh[]) {
    const set = mesh.thinInstanceSetBuffer.bind(mesh);
    mesh.thinInstanceSetBuffer = (...args) => (writes++, set(...args));
  }
  for (let i = 0; i < 100; i++)
    made.update(world.live, world.now + BigInt(i * 16_000), focus);
  expect(writes).toBe(0);
});

it("shows the next deck once, on the way up and on the way down, at every stair", () => {
  const world = new StationWaysDouble();
  for (const stair of world.ways.stairs.values()) {
    const [x0, y0, x1, y1] = stair.link.rect,
      up = stair.link.up!,
      cx = (x0 + x1) / 2,
      cy = (y0 + y1) / 2;
    const at = (t: number) =>
      ({
        n: { x: cx, y: y0 + (y1 - y0) * t },
        s: { x: cx, y: y1 - (y1 - y0) * t },
        e: { x: x0 + (x1 - x0) * t, y: cy },
        w: { x: x1 - (x1 - x0) * t, y: cy },
      })[up];
    let shown: number | undefined;
    const seen: number[] = [];
    const go = (t: number) => {
      const height = stationHeight(
        world.ways,
        world.live,
        {
          wing: "main",
          deck: stair.lower,
          link: stair.link.id,
          ...at(t),
        },
        world.now,
      );
      shown = stationShownDeck(world.ways, height, shown);
      if (seen.at(-1) !== shown) seen.push(shown);
    };
    for (let i = 0; i <= 200; i++) go(i / 200);
    for (let i = 200; i >= 0; i--) go(i / 200);
    expect(seen, stair.link.id).toEqual([
      stair.lower,
      stair.upper,
      stair.lower,
    ]);
  }
});

it("does not blink on a step where the decks change over", () => {
  const { ways } = new StationWaysDouble();
  const up = stationShownDeck(ways, 3.71, 2);
  expect(up).toBe(3);
  expect(stationShownDeck(ways, 3.6, up)).toBe(3);
  expect(stationShownDeck(ways, 3.6, 2)).toBe(2);
  expect(stationShownDeck(ways, 3.3, up)).toBe(2);
});

const covers = (b: WayBox, x: number, y: number) =>
  Math.abs(x - b.at[0]) <= b.size[0] / 2 + 1e-6 &&
  Math.abs(y - b.at[1]) <= b.size[1] / 2 + 1e-6;
it("draws every step at the height that feet are told", () => {
  const { ways } = new StationWaysDouble();
  for (const stair of ways.stairs.values()) {
    const [x0, y0, x1, y1] = stair.link.rect,
      steps = stairSteps(stair).filter((b) => b.tone === "tread");
    const alongX = stair.link.up === "e" || stair.link.up === "w";
    for (let i = 0; i < 97; i++) {
      const part = (i + 0.5) / 97,
        x = alongX ? x0 + (x1 - x0) * part : (x0 + x1) / 2,
        y = alongX ? (y0 + y1) / 2 : y0 + (y1 - y0) * part;
      const tread = stationStairTread(stair, x, y);
      // Boxes overlap by a centimetre at their edges; stay off those.
      const top = Math.max(
        0,
        ...steps
          .filter((b) => covers(b, x, y))
          .map((b) => b.at[2] + b.size[2] / 2),
      );
      const below = Math.max(tread.heightM - top, top - tread.heightM);
      const edge = steps.some(
        (b) =>
          Math.abs(
            Math.abs(alongX ? x - b.at[0] : y - b.at[1]) -
              b.size[alongX ? 0 : 1] / 2,
          ) < 0.02,
      );
      if (!edge) expect(below, `${stair.link.id} ${i}`).toBeLessThan(1e-6);
    }
  }
});

it("leaves the whole doorway free when a door is open, and shows its lamp", () => {
  const { ways } = new StationWaysDouble();
  for (const way of ways.doorways.values()) {
    expect(doorLeaves(way, 1, false)).toEqual([]);
    const mid = [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2] as const;
    const standing = doorPortal(way, "ready").filter(
      (b) => covers(b, mid[0], mid[1]) && b.at[2] - b.size[2] / 2 < 2.4,
    );
    expect(standing.every((b) => b.size[2] < 0.03)).toBe(true);
  }
  const door = ways.doorways.get("atrium--lobby")!;
  const tones = (lamp: "ready" | "refused") =>
    new Set(doorPortal(door, lamp).map((b) => b.tone));
  expect(tones("ready").has("stop")).toBe(false);
  expect(tones("refused").has("stop")).toBe(true);
});

it("shows a green arrow when you may pass and red when you may not", () => {
  const { ways } = new StationWaysDouble();
  const gate = [...ways.gates.values()][0]!;
  const tones = (shows?: "refused" | "scan", closed = false) =>
    new Set(
      scannerGate(
        gate,
        shows || closed
          ? { shows: shows ?? "ready", closed, since: 0n }
          : undefined,
      ).map((b) => b.tone),
    );
  expect(tones().has("go")).toBe(true);
  expect(tones().has("stop")).toBe(false);
  for (const red of [tones("refused"), tones(undefined, true)]) {
    expect(red.has("stop")).toBe(true);
    expect(red.has("go")).toBe(false);
  }
  expect(tones("scan").has("scan")).toBe(true);
});

it("tells feet the step in the station's own frame, with one function for a stair", () => {
  const { ways } = new StationWaysDouble();
  const ground = stationStairGround(ways, "l1-stair-1")!;
  expect(stationStairGround(ways, "l1-stair-1")).toBe(ground);
  expect(stationStairGround(ways, "l1-lift-2")).toBeUndefined();
  // Deck 2 to 3, y 63 to 73, then the landing.
  expect(ground(118, -62)).toBe(0);
  expect(ground(118, -74)).toBeCloseTo(5);
  expect(ground(118, -68.01)).toBeCloseTo(2.5);
  // On it, a step before and after it, and never beside, below or above it.
  const [x0, y0, x1, y1] = ways.stairs.get("l1-stair-1")!.link.rect,
    x = (x0 + x1) / 2;
  expect(stationGroundNear(ways, x, 68, 2.6)).toBe(ground);
  expect(stationGroundNear(ways, x, y0 - 1, 0)).toBe(ground);
  expect(stationGroundNear(ways, x, y0 - 2, 0)).toBeUndefined();
  expect(stationGroundNear(ways, x, y1 + 1, 5)).toBe(ground);
  expect(stationGroundNear(ways, x, y1 + 1, 0)).toBeUndefined();
  expect(stationGroundNear(ways, x, y0 - 1, 5)).toBeUndefined();
  expect(stationGroundNear(ways, x1 + 0.4, 68, 0)).toBeUndefined();
});
