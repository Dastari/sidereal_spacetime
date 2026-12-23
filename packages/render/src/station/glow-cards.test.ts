import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { createStationExteriors } from "./exterior";
import { createStationGeometry, type StationGlow } from "./geometry";
import { joinStationGlows, stationGlowCards } from "./glow-cards";
import { createStationView } from "./station-view";

const kit = createStationKit(
  STATION_KIT_URLS.flatMap((url) =>
    readStationKitFile(
      new Uint8Array(readFileSync(url.replace("/assets", "assets/runtime")))
        .buffer,
    ),
  ),
);
const KEYSTONE = { id: "k", planId: "keystone", planRevision: 1 };
const size = (v: readonly number[]) => Math.hypot(...v) * 2;
const glowsOf = (id: string, layer: "solid" | "signal" | "glow" = "solid") => {
  const geometry = createStationGeometry(3);
  kit.stamp(geometry, id, 0, 0, 0, 0, { layer });
  return geometry.glows;
};
const setup = () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const cards = () =>
    scene.meshes.filter(
      (mesh) => mesh.name === "station-glow" && mesh.isEnabled(),
    );
  return { engine, scene, cards };
};

describe("cards from the kit", () => {
  it("lays a strip along the light line of the hull", () => {
    const line = glowsOf("hull.lip.4").find(({ slot }) => slot === "emit_a")!;
    expect(line.round).toBe(false);
    expect(size(line.u)).toBeCloseTo(4, 2);
    expect(size(line.v)).toBeLessThan(0.1);
    expect(line.row).toBe(3);
    // It shines away from the wall: station -Y is +Z in the renderer.
    expect(line.u[0] * line.v[1] - line.u[1] * line.v[0]).toBeGreaterThan(0);
    // Upright on the wall: the renderer has Y up.
    expect(Math.abs(line.v[1])).toBeGreaterThan(0.02);
  });
  it("turns a strobe to the camera and lays a floor lamp flat", () => {
    expect(glowsOf("dock.strobe", "signal").map(({ round }) => round)).toEqual([
      true,
    ]);
    const pads = glowsOf("dock.cargo.pad.4", "signal");
    expect(pads).toHaveLength(4);
    for (const { round, u, v } of pads) {
      expect(round).toBe(false);
      expect(u[1]).toBeCloseTo(0, 6);
      expect(v[1]).toBeCloseTo(0, 6);
    }
  });
  it("leaves out lit panes, screens and dots on panels", () => {
    expect(glowsOf("hull.window.2", "glow")).toEqual([]);
    expect(glowsOf("bay.battery.2").every(({ u }) => size(u) >= 0.2)).toBe(
      true,
    );
    expect(glowsOf("bay.screen.2")).toHaveLength(1);
  });
  it("makes one card of strips that go on in the next piece", () => {
    const geometry = createStationGeometry(0);
    for (let i = 0; i < 5; i++) kit.stamp(geometry, "hull.lip.4", i * 4);
    const lines = joinStationGlows(geometry.glows).filter(
      ({ slot }) => slot === "emit_a",
    );
    expect(lines).toHaveLength(1);
    expect(size(lines[0]!.u)).toBeCloseTo(20, 2);
    expect(lines[0]!.at[0]).toBeCloseTo(10, 2);
  });
  it("lets the thin light line of a faction shine like a lamp", () => {
    const power = (slot: StationGlow["slot"], width: number) =>
      stationGlowCards(
        [
          {
            slot,
            row: 0,
            round: false,
            at: [0, 0, 0],
            u: [2, 0, 0],
            v: [0, 0, width / 2],
          },
        ],
        () => [1, 1, 1],
      )[8]!;
    expect(power("emit_a", 0.036)).toBe(1);
    expect(power("emit_b", 0.036)).toBeLessThan(0.7);
    expect(power("emit_a", 0.01)).toBeLessThan(0.5);
  });
});

it("lights the outside of the station with one draw, by the player's choice", () => {
  const { engine, scene, cards } = setup(),
    camera = new FreeCamera("c", new Vector3(100, 90, -190), scene);
  let on = true;
  const outside = createStationExteriors(scene, {
    pieces: stationKitPieces(kit, { hullLod: 1 }),
    glow: () => on,
  });
  const update = () =>
    outside.update(
      [{ ...KEYSTONE, x: 0, y: 0, heading: 0 }],
      { x: 0, y: 0 },
      undefined,
      camera,
      720,
    );
  update();
  expect(cards()).toHaveLength(1);
  expect(cards()[0]!.getTotalIndices() / 3).toBeGreaterThan(500);
  expect(cards()[0]!.getTotalIndices() / 3).toBeLessThan(10_000);
  on = false;
  expect(update()).toBe(true);
  expect(cards()).toHaveLength(0);
  expect(update()).toBe(false);
  engine.dispose();
});

it("lights all rooms in view with one draw, and drops the lamps of a cut wall", () => {
  const { engine, scene, cards } = setup(),
    view = createStationView(scene, new TransformNode("s", scene), KEYSTONE, {
      pieces: stationKitPieces(kit),
    });
  const look = (player: [number, number], toCamera: [number, number]) => {
    view.update({ deck: 2, player, toCamera, people: [], dt: Infinity });
    expect(cards()).toHaveLength(1);
    const triangles = cards()[0]!.getTotalIndices() / 3;
    expect(triangles).toBeLessThan(10_000);
    return triangles;
  };
  look([134, 122], [0, -1]);
  const [south, east] = [look([96, 122], [0, -1]), look([96, 122], [1, 0])];
  expect(south).toBeGreaterThan(0);
  expect(east).not.toBe(south);
  view.dispose();
  expect(cards()).toHaveLength(0);
  engine.dispose();
});

it("shows the real hall behind the new glass from near by, and its stage set from afar", () => {
  const { engine, scene } = setup(),
    camera = new FreeCamera("c", new Vector3(134, 60, -190), scene),
    pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 },
    outside = createStationExteriors(scene, {
      pieces: stationKitPieces(kit),
      glassFadeMs: 0,
    }),
    drawn = (x: number, y: number) => {
      outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720, { x, y });
      return scene.meshes
        .filter((mesh) => mesh.isEnabled())
        .map(({ name }) => name);
    };
  const far = drawn(134, 400);
  expect(far).toContain("station-exterior:glow:wharf");
  expect(far).not.toContain("station-exterior:clear:wharf");
  const near = drawn(134, 160);
  expect(near).not.toContain("station-exterior:glow:wharf");
  expect(near).toContain("station-exterior:clear:wharf");
  expect(near).toContain("station:wharf:floor");
  // The room above is not for visitors: it stays a blurred stage.
  expect(near.some((name) => name.startsWith("station:traffic"))).toBe(false);
  expect(drawn(134, 400)).toEqual(expect.arrayContaining(far));
  engine.dispose();
});
