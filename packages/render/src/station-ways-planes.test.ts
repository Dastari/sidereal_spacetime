import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, expect, it } from "vitest";
import {
  stationLinkOpening,
  type StationRect,
} from "@sidereal/content/station-plan";
import { measured } from "@sidereal/content/test-measured";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { createStationKit, readStationKitFile } from "./station-kit/kit-file";
import { opensForPlayer } from "./see-player";
import { stationWaysKit } from "./station-ways-kit";
import { sidesOf } from "./station-ways-pieces";
import { createStationWaysView } from "./station-ways-view";
import {
  flatOverlaps,
  meshFaces,
  meshInputs,
  openBacks,
  type FlatOverlap,
} from "./station/flat-overlaps";
import { createStationVessel } from "./station/vessel";

/**
 * No two surfaces of ways, walls and floors in one plane (#769): a graphics card
 * draws such a pair in shreds that change with every step of the camera, and the
 * software pictures of a review hardly show it. Everything here is what the game
 * draws, from all four sides and all four corners, so with the near walls cut low.
 *
 * `STATION_PLANES=all` asks every stop of every stair, lift and hoist and every
 * room; that takes minutes. Furniture and devices have their own test (#768).
 */
const ALL = process.env.STATION_PLANES === "all";
const TILT = 0.95,
  /** Quarter turns of the camera; from a corner two walls are cut low at once. */
  SIDES = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
  /** Bigger than what the eye can find: 5 cm². */
  LEAST_M2 = 5e-4;
/** The brackets of the bottles in the fire bay stand 0.16 mm behind the bottles;
 * waits for the next kit export. Nothing else comes that close without touching. */
const KNOWN = ({ gapM, paints }: FlatOverlap) =>
  paints[0] !== paints[1] && gapM > 1e-4 && gapM < 2e-4;

const kit = createStationKit(
  ["structure", "ways", "docks"].flatMap((group) => {
    const file = readFileSync(
      new URL(
        `../../../assets/runtime/station/kit-r001/${group}.glb`,
        import.meta.url,
      ),
    );
    return readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    );
  }),
);
const game = new StationWaysDouble(),
  { ways } = game,
  { plan } = game.station,
  engine = new NullEngine(),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
const camera = new ArcRotateCamera(
    "camera",
    0,
    TILT,
    30,
    Vector3.Zero(),
    scene,
  ),
  vessel = createStationVessel(
    scene,
    new TransformNode("ship", scene),
    { id: "s", planId: plan.id, planRevision: plan.revision },
    { kit, localMs: () => Number(game.now) / 1000 },
  );
afterAll(() => {
  vessel.dispose();
  engine.dispose();
});

interface Place {
  id: string;
  deck: number;
  at: [number, number];
  /** How far around it to look. */
  reachM: number;
  /** Of a stair or a lift, which must show no open end. */
  shaft?: StationRect;
}
/** Before the door or the open end of a link. */
function before(id: string, deck: number): Place {
  const link = plan.links.find((l) => l.id === id)!,
    [x0, y0, x1, y1] = link.rect,
    side =
      ways.shafts.get(id)?.doors.get(deck)?.side ??
      stationLinkOpening(link, deck)!.side,
    [, , , , , [nx, ny]] = sidesOf(link.rect).find(([name]) => name === side)!;
  return {
    id: `${id} on deck ${deck}`,
    deck,
    at: [
      (x0 + x1) / 2 + nx * ((x1 - x0) / 2 + 1.2),
      (y0 + y1) / 2 + ny * ((y1 - y0) / 2 + 1.2),
    ],
    reachM: Math.max(x1 - x0, y1 - y0) + 2,
    shaft: /lift$|^stair$/.test(link.kind) ? link.rect : undefined,
  };
}
/** Somewhere in a room, not on a stair or in a shaft. */
function inside(id: string): Place {
  const room = plan.rooms.find((r) => r.id === id)!,
    [x0, y0, x1, y1] = room.rect;
  for (let i = 5; i < 137; i++) {
    const x = x0 + ((x1 - x0) * (((i * 5) % 12) + 0.5)) / 12,
      y = y0 + ((y1 - y0) * (((i * 7) % 11) + 0.5)) / 11;
    if (
      !plan.links.some(
        ({ wing, rect: [a, b, c, d] }) =>
          wing === room.wing &&
          x > a - 1 &&
          x < c + 1 &&
          y > b - 1 &&
          y < d + 1,
      )
    )
      return { id, deck: room.deck, at: [x, y], reachM: 14 };
  }
  throw Error(`No free place in ${id}`);
}
const places: Place[] = ALL
  ? [
      ...plan.links.flatMap(({ id, stops }) =>
        stops.map(({ deck }) => before(id, deck)),
      ),
      ...plan.rooms.filter((r) => r.kind !== "void").map((r) => inside(r.id)),
    ]
  : [
      before("l1-lift-2", 3), // free on three sides, at the railing of the Atrium
      before("l4-lift-11", 3), // in the corner of a room, a stair beside it
      before("l1-stair-1", 3), // its hole lies along the railing
      before("l3-stair-8", 1), // stands free, one sees the back of its head
      before("l5-lift-13", 2), // at its lowest stop, on the floor of the room
      before("l2-goods-lift-6", 2),
      before("cargo-lift-1", 2), // at the landing zone of the cargo bay
      before("hoist-98-102", 2), // in the corner of a room
      before("hoist-152-60", 1), // in a corner where the wall across ends
      before("l3-lift-9", 1), // hoists beside each other are near
      inside("exchange"), // a counter that belongs to two rooms
      inside("counter"), // over a lift whose wall is cut on the deck below
      // The place of the plate, with its ring, corner marks and name.
      { id: "own-hangar-P2", deck: -1, at: [20, -50], reachM: 33.5 },
    ];
let visits = 0;
const CODE = [
  "./station/flat-overlaps.ts",
  "./station-ways-planes.test.ts",
].map((file) => readFileSync(new URL(file, import.meta.url)));

it.each(places)(
  "lays nothing in the plane of something else: $id",
  async ({ id, deck, at: [x, y], reachM, shaft }) => {
    game.add("me", deck, x, y);
    visits++;
    const floor = (deck - ways.zeroDeck) * plan.deckPitchM,
      box = (down: number) =>
        [
          x - reachM,
          floor - down,
          -y - reachM,
          x + reachM,
          floor + 6,
          -y + reachM,
        ] as const,
      flicker: string[] = [],
      open: string[] = [];
    /** What the game draws here from a side. */
    const drawn = (side: number) => {
      camera.alpha = (side * Math.PI) / 2;
      // Rooms around are built one after another, and those left fade out.
      for (let i = 0; i < 3; i++) {
        const displayed = { localX: x, localY: y, heading: 0 },
          state = {
            constructionDeckId: stationDeckId("s", deck),
            ...displayed,
            stationWays: { visit: `me/s/${visits}`, deck, ...game.rows() },
          };
        vessel.begin(state, displayed, 0.3);
        vessel.standing(displayed);
        // The first of them finishes what a new look has to build.
        vessel.update(state, displayed, camera, i ? 0.3 : Infinity);
      }
      return (scene.meshes as Mesh[]).filter(
        (mesh) =>
          mesh.isEnabled() &&
          mesh.isVisible &&
          mesh.getTotalVertices() &&
          !/surround|glow|furniture|room-fade/.test(mesh.name),
      );
    };
    const check = (side: number) => {
      const faces = drawn(side).flatMap(meshFaces),
        towards = [
          [
            Math.cos(camera.alpha) * Math.sin(TILT),
            Math.cos(TILT),
            Math.sin(camera.alpha) * Math.sin(TILT),
          ],
        ] as const;
      expect(faces.length).toBeGreaterThan(3);
      for (const found of flatOverlaps(faces, {
        within: box(1),
        towards,
        leastM2: LEAST_M2,
        // One black line across another, a shade apart, is nothing one can see.
        lightShare: 0.25,
      })) {
        const { a, b, areaM2, at, paints } = found;
        if (!KNOWN(found))
          flicker.push(
            `from side ${side}: ${a} and ${b}, ${(areaM2 * 1e4).toFixed(0)} cm² at ${at[0].toFixed(2)}, ${(-at[2]).toFixed(2)}, ${(at[1] - floor).toFixed(3)} up, ${paints.join(" on ")}`,
          );
      }
      // A cut pane, a rail or a band must end in something.
      if (shaft)
        for (const { name, areaM2, at } of openBacks(
          faces.filter(({ name }) => !/ clear(#\d+)?$/.test(name)),
          { within: box(0.1), towards },
        ))
          if (/^station (ways|cabin)/.test(name) && nearShaft(shaft, at))
            open.push(
              `from side ${side}: ${name}, ${(areaM2 * 1e4).toFixed(0)} cm² at ${at[0].toFixed(2)}, ${(-at[2]).toFixed(2)}, ${(at[1] - floor).toFixed(2)} up`,
            );
    };
    // The very same meshes in the very same places were looked at already.
    await measured(
      `flicker: ${id}`,
      [
        ...CODE,
        JSON.stringify([deck, x, y, reachM, shaft]),
        ...SIDES.map((side) => {
          const all = createHash("sha256");
          for (const input of drawn(side).flatMap(meshInputs))
            all.update(input);
          return all.digest("hex");
        }),
      ],
      () => {
        SIDES.forEach(check);
        expect(flicker).toEqual([]);
        expect(open).toEqual([]);
      },
    );
  },
  60_000,
);
/** Whether a point belongs to a shaft. */
const nearShaft = (
  [x0, y0, x1, y1]: StationRect,
  [x, , z]: readonly [number, number, number],
) => x > x0 - 0.3 && x < x1 + 0.3 && -z > y0 - 0.3 && -z < y1 + 0.3;

it("opens the panes of a lift for a person behind them, never the leaves of a door", () => {
  const { deck, at } = before("l1-lift-2", 3),
    displayed = { localX: at[0], localY: at[1], heading: 0 },
    state = {
      constructionDeckId: stationDeckId("s", deck),
      ...displayed,
      stationWays: { visit: "me/s/panes", deck, ...game.rows() },
    };
  game.add("me", deck, ...at);
  vessel.begin(state, displayed, 0.3);
  vessel.standing(displayed);
  vessel.update(state, displayed, camera, 0.3);
  const ways = scene.meshes.filter(({ name }) =>
      /^station (ways|cabin)/.test(name),
    ),
    of = (name: RegExp) => ways.filter((mesh) => name.test(mesh.name));
  for (const pane of [/^station ways 3 clear/, /leaf\.lift\..* clear/]) {
    expect(of(pane).length).toBeGreaterThan(0);
    expect(of(pane).every(opensForPlayer)).toBe(true);
  }
  const doors = of(/ leaf\.(?!lift)/);
  expect(doors.length).toBeGreaterThan(0);
  expect(doors.some(opensForPlayer)).toBe(false);
});

it("keeps what stands still on show until its next look is complete", () => {
  const scene = new Scene(engine),
    root = new TransformNode("station", scene),
    painters = stationWaysKit(scene, game.station, kit, {
      solid: new PBRMaterial("solid", scene),
      clear: new PBRMaterial("clear", scene),
      lampColor: () => [1, 1, 1],
    }),
    made = createStationWaysView(scene, ways, "main", root, painters),
    room = plan.rooms.find((r) => r.wing === "main")!,
    look = (camera: [number, number], ms?: number) =>
      made.update(
        game.live,
        game.now,
        {
          ...{ wing: "main", x: room.rect[0] + 2, y: room.rect[1] + 2 },
          ...{ height: (room.deck - ways.zeroDeck) * plan.deckPitchM, camera },
        },
        ms,
      ),
    solids = () =>
      scene.meshes.filter(
        (mesh) => /^station ways \d solid/.test(mesh.name) && mesh.isEnabled(),
      );
  look([0, -1]);
  const before = solids();
  expect(before.length).toBeGreaterThan(0);
  // From the other side camera-dependent pieces are built in several pictures
  // while keeping the previous look enabled; unchanged pieces stay cached.
  look([0, 1], 0);
  expect(solids()).toEqual(before);
  let pictures = 1;
  const sameSet = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((m, i) => m === b[i]);
  for (; sameSet(solids(), before); pictures++) {
    look([0, 1], 0);
    expect(solids().length).toBeGreaterThan(0);
    expect(pictures).toBeLessThan(5000);
  }
  // Finish remaining camera-dependent items, then verify flipping back hits cache immediately.
  for (; !made.settled(); pictures++) {
    look([0, 1], 0);
    expect(solids().length).toBeGreaterThan(0);
    expect(pictures).toBeLessThan(5000);
  }
  expect(pictures).toBeGreaterThan(10);
  look([0, -1], 0);
  expect(solids()).toEqual(before);
  made.dispose();
  scene.dispose();
});

it("builds doors behind the hatch over many pictures, and lacks none when somebody comes in", () => {
  const scene = new Scene(engine),
    root = new TransformNode("station", scene),
    painters = stationWaysKit(scene, game.station, kit, {
      solid: new PBRMaterial("solid", scene),
      clear: new PBRMaterial("clear", scene),
      lampColor: () => [1, 1, 1],
    }),
    made = createStationWaysView(scene, ways, "main", root, painters),
    rooms = plan.rooms.filter((r) => r.wing === "main"),
    room = rooms[0]!,
    some = rooms.slice(0, rooms.length / 2),
    look = (seen: readonly { id: string }[], ms?: number) =>
      made.update(
        game.live,
        game.now,
        {
          ...{ wing: "main", x: room.rect[0] + 2, y: room.rect[1] + 2 },
          height: (room.deck - ways.zeroDeck) * plan.deckPitchM,
          rooms: new Set(seen.map(({ id }) => id)),
        },
        ms,
      );
  root.setEnabled(false);
  look(some, 0);
  expect(made.settled()).toBe(false);
  let pictures = 1;
  for (; !made.settled(); pictures++) {
    look(some, 0);
    expect(pictures).toBeLessThan(5000);
  }
  expect(pictures).toBeGreaterThan(5);
  // They come in at another place than the one that was got ready.
  root.setEnabled(true);
  look(rooms, 0);
  expect(made.settled()).toBe(true);
  made.dispose();
  scene.dispose();
});
