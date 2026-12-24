import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { every } from "@sidereal/content/test-every";
import { berthFrame } from "@sidereal/sim/station-docking";
import { compileStation, hostedStation } from "@sidereal/sim/station-structure";
import index from "../../../../assets/runtime/station/kit-r001/index.json";
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { createStationExteriors, isOnRoof, stationRoofs } from "./exterior";
import { stationFronts } from "./facades";
import { stationRoofFields } from "./roof-fields";
import { fanPlan, smallPlan, stretchedKeystone } from "./sample-plans";

const PLANS: [string, StationPlan][] = [
  ["Keystone", KEYSTONE_PLAN],
  ["one small wing", smallPlan()],
  ["four wings at odd angles", fanPlan()],
  ["wings at other angles", fanPlan([-40, 7, 33, 1])],
  ["Keystone, larger", stretchedKeystone(1.5, 1.25)],
  ["Keystone, wider", stretchedKeystone(1.25, 1)],
];
const frontsOf = (plan: StationPlan) =>
  stationFronts(compileStation(plan), new Map(), new Set());

const BUILT = PLANS.map(([name, plan]) => {
  const station = compileStation(plan);
  return [
    name,
    { plan, station, fronts: stationFronts(station, new Map(), new Set()) },
  ] as const;
});

describe("the outside of every plan", () => {
  it("has every outer wall in one front, with pieces of the kit", () =>
    every(BUILT, (_, { plan, station, fronts }) => {
      const outer = [...station.decks.values()]
        .flatMap(({ walls }) => walls)
        .filter(({ kind }) => kind === "hull" || kind === "curtain");
      expect(new Set(fronts.flatMap(({ walls }) => walls))).toEqual(
        new Set(outer),
      );
      const known = new Set(Object.keys(index.pieces));
      for (const { facade, length } of fronts)
        for (const { id, at, length: wide } of facade.parts) {
          expect(known).toContain(id);
          expect(at).toBeGreaterThan(-0.01);
          expect(at + wide).toBeLessThan(length + 0.01);
        }
    }));
  it("keeps the way of ships and people free at every berth", () =>
    every(BUILT, (_, { plan, station, fronts }) => {
      for (const berth of plan.berths) {
        const least = { collar: 7, gate: 4, eva: 2.5 }[berth.kind as "collar"];
        if (!least) continue;
        const { at: door } = berthFrame(plan, berth);
        let nearest = Infinity,
          found = false;
        for (const { at, turn, facade, length, elevationM } of fronts) {
          const [x, y] = [door[0] - at[0], door[1] - at[1]],
            along = x * Math.cos(turn) + y * Math.sin(turn),
            off = Math.abs(y * Math.cos(turn) - x * Math.sin(turn));
          if (off > 0.5 || along < 0 || along > length || elevationM) continue;
          found = true;
          for (const { id, at: from, length: wide } of facade.parts)
            if (/\.(pylon|buttress|crest)\./.test(id))
              nearest = Math.min(
                nearest,
                Math.max(from - along, along - from - wide),
              );
        }
        expect(found, berth.id).toBe(true);
        expect(nearest, berth.id).toBeGreaterThan(least - 0.01);
      }
    }));
  it("finds a roof for every code and name", () =>
    every(BUILT, (_, { plan, station, fronts }) => {
      for (const { room, at } of stationRoofFields(plan)) {
        const [x0, y0, x1, y1] = plan.rooms.find(({ id }) => id === room)!.rect;
        expect(at[0] > x0 && at[0] < x1 && at[1] > y0 && at[1] < y1).toBe(true);
      }
    }));
  it("has nothing but plates under every code and name", () =>
    every(BUILT, (_, { plan, station, fronts }) => {
      for (const field of stationRoofFields(plan)) {
        const [w, d] = [field.width, field.depth],
          [x, y] = [field.at[0] - w / 2, field.at[1] - d / 2];
        let covered = 0;
        for (const { room, rect } of stationRoofs(station))
          if (isOnRoof(station, field, room))
            covered +=
              Math.max(0, Math.min(x + w, rect[2]) - Math.max(x, rect[0])) *
              Math.max(0, Math.min(y + d, rect[3]) - Math.max(y, rect[1]));
        // The margin of a code may reach over the edge.
        expect(covered / (w * d), field.room).toBeGreaterThan(0.75);
      }
    }));
});

it("leaves the other wings as they are when one gets longer", () => {
  const plan = fanPlan(),
    longer = {
      ...plan,
      wings: plan.wings.map((wing) =>
        wing.id === "d"
          ? { ...wing, bounds: [0, 0, 61, 17] as typeof wing.bounds }
          : wing,
      ),
      berths: plan.berths.filter(({ wing }) => wing !== "d"),
      rooms: plan.rooms.map((room) =>
        room.id === "d21"
          ? { ...room, rect: [33, 0, 61, 17] as typeof room.rect }
          : room,
      ),
    },
    of = (p: StationPlan) =>
      frontsOf(p).filter(({ walls }) => walls[0]?.wing !== "d");
  expect(of(longer).map(({ facade }) => facade)).toEqual(
    of(plan).map(({ facade }) => facade),
  );
});

it("stays within what a view may cost, one and a half times as wide", () => {
  const kit = createStationKit(
      STATION_KIT_URLS.flatMap((url) =>
        readStationKitFile(
          new Uint8Array(readFileSync(url.replace("/assets", "assets/runtime")))
            .buffer,
        ),
      ),
    ),
    plan = stretchedKeystone(1.5, 1.25),
    pose = {
      id: "large",
      planId: plan.id,
      planRevision: plan.revision,
      x: 0,
      y: 0,
      heading: 0,
    };
  hostedStation({ ...pose, stationId: pose.id }, () => ({ plan }));
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new FreeCamera("c", new Vector3(170, 200, 0), scene),
    outside = createStationExteriors(scene, {
      pieces: stationKitPieces(kit, { hullLod: 1 }),
      glassFadeMs: 0,
    });
  outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  const drawn = scene.meshes.filter((mesh) => mesh.isEnabled()),
    triangles = drawn.reduce(
      (sum, mesh) => sum + mesh.getTotalIndices() / 3,
      0,
    );
  expect(drawn.length).toBeLessThan(300);
  expect(triangles).toBeGreaterThan(100_000);
  expect(triangles).toBeLessThan(600_000);
  // Far off: the plates in one draw, and the soft light of the lamps.
  const far = () => scene.getMeshByName("station-exterior:far");
  camera.position.y = 9000;
  camera.computeWorldMatrix();
  const update = () =>
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  while (!far()) update();
  update();
  expect(
    scene.meshes.filter((mesh) => mesh.isEnabled()).map(({ name }) => name),
  ).toEqual(expect.arrayContaining(["station-exterior:far", "station-glow"]));
  expect(scene.meshes.filter((mesh) => mesh.isEnabled())).toHaveLength(2);
  expect(far()!.getIndices()!.length / 3).toBeGreaterThan(2000);
  expect(far()!.getIndices()!.length / 3).toBeLessThan(5500);
  engine.dispose();
});
