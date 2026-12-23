import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { afterEach, beforeEach, expect, it } from "vitest";
import { stationCratePose } from "./cargo";
import {
  createStationDockingView,
  openHangar,
  roofHeight,
  type StationDockingState,
} from "./index";

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
let serial = 0;
const state = (
  change: Partial<StationDockingState> = {},
): StationDockingState => ({
  revision: `r${++serial}`,
  stationId: "k",
  plan,
  pose: { x: 1000, y: 500, heading: 0.4 },
  traffic: { taken: new Set(), closed: new Set() },
  ships: [],
  inside: false,
  ...change,
});
const origin = { x: 900, y: 400 };

it("places the docks beside the ship and takes them away again", () => {
  const view = createStationDockingView(scene);
  expect(view.update(state(), origin, 0)).toBe(true);
  const root = scene.getTransformNodeByName("station-docking")!;
  expect([root.position.x, root.position.z, root.rotation.y]).toEqual([
    100, -100, 0.4,
  ]);
  // A quiet dock: lights, solids, and two draws per collar.
  expect(scene.meshes.filter((m) => m.isEnabled()).length).toBeLessThan(20);
  expect(scene.meshes.some((m) => m.metadata?.role === undefined)).toBe(false);
  const triangles = scene.meshes.reduce(
    (sum, m) => sum + m.getTotalIndices() / 3,
    0,
  );
  expect(triangles).toBeLessThan(40_000);
  expect(view.update(undefined, origin, 1)).toBe(true);
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
});

it("draws no guns, pylons and lamps for a player on the station", () => {
  const view = createStationDockingView(scene),
    now = state({ inside: true });
  view.update(now, origin, 0);
  const drawn = () =>
      scene.meshes.filter((mesh) => mesh.isEnabled()).map(({ name }) => name),
    lit = () => view.levels().filter(({ level }) => level > 0).length;
  const outside = drawn(),
    lamps = lit();
  expect(outside).toContain("station-dock-solids");
  // Beside a window: the collars, and the fields in the mouths of the hangars.
  expect(view.update(now, origin, 0, false, "docked")).toBe(true);
  expect(drawn()).toEqual(
    outside.filter(
      (name) => name !== "station-dock-solids" && !name.startsWith("hatch-"),
    ),
  );
  expect(drawn().some((name) => name.startsWith("collar-"))).toBe(true);
  const bays = plan.berths.filter(({ kind }) => kind === "bay").length;
  expect(lit()).toBe(bays * 2);
  // Nothing outside in view at all.
  expect(view.update(now, origin, 0, false, "none")).toBe(true);
  expect(drawn()).toEqual([]);
  expect(view.update(now, origin, 0, false, "none")).toBe(false);
  // In space again.
  expect(view.update(now, origin, 0)).toBe(true);
  expect(drawn()).toEqual(outside);
  expect(lit()).toBe(lamps);
});

it("runs green to a cargo bay, amber on hold, and stands still with reduced motion", () => {
  const view = createStationDockingView(scene);
  const calm = state();
  view.update(calm, origin, 0);
  expect(new Set(view.levels().map(({ signal }) => signal))).toEqual(
    new Set(["idle"]),
  );
  const assigned = state({
    viewer: { phase: "assigned", berthId: "ORE" },
    traffic: { taken: new Set(["ORE"]), closed: new Set() },
  });
  view.update(assigned, origin, 0);
  const lit = () =>
    view.levels().map((l) => (l.signal === "inbound" ? l.level : 0));
  const before = lit();
  expect(before.filter((l) => l > 0).length).toBeGreaterThan(20);
  view.update(assigned, origin, 0.5);
  expect(lit()).not.toEqual(before);
  view.update(assigned, origin, 0.5, true);
  const steady = lit();
  view.update(assigned, origin, 0.9, true);
  expect(lit()).toEqual(steady);
  view.update(state({ viewer: { phase: "hold", berthId: "" } }), origin, 1);
  expect(
    view
      .levels()
      .filter(({ kind }) => kind === "ring")
      .map(({ signal }) => signal),
  ).toEqual(["hold", "hold", "hold", "hold"]);
});

it("shows a ship on its way to a collar only the two lamps of its frame and the gate", () => {
  const view = createStationDockingView(scene);
  view.update(
    state({
      viewer: { phase: "assigned", berthId: "N2" },
      traffic: { taken: new Set(["N3"]), closed: new Set() },
    }),
    origin,
    0,
  );
  const shown = (signal: string) =>
    view
      .levels()
      .filter((l) => l.signal === signal)
      .map(({ kind }) => kind);
  expect(shown("inbound")).toEqual(["berth", "berth", "gate", "gate"]);
  expect(shown("closed")).toEqual(["berth", "berth"]);
});

it("takes the roof off the hangar of a pilot who is near it", () => {
  const near = { x: -20, y: 116 },
    pose = { x: 0, y: 0, heading: 0 },
    open = (phase: string, berthId: string, at = near) => [
      ...openHangar(state({ pose, viewer: { phase, berthId } }), at),
    ];
  expect(open("assigned", "H1")).toEqual(["h1"]);
  expect(open("docked", "H1")).toEqual(["h1"]);
  expect(open("hold", "H1")).toEqual([]);
  expect(open("assigned", "H1", { x: -200, y: 116 })).toEqual([]);
  expect(open("assigned", "C1", { x: 41, y: 157 })).toEqual([]);
  expect([...openHangar(state({ pose }), near)]).toEqual([]);
});

it("brings the collar out once the clamps hold the ship", () => {
  const view = createStationDockingView(scene);
  const at = (phase: string) =>
    state({ ships: [{ berthId: "N2", phase, collarM: 9, shiftM: 1 }] });
  view.update(state(), origin, 0);
  const sleeve = () => scene.getMeshByName("collar-N2-sleeve")!;
  view.update(at("clamping"), origin, 1);
  expect(sleeve().isEnabled()).toBe(false);
  const docked = at("docked");
  view.update(docked, origin, 5);
  view.update(docked, origin, 6);
  expect(sleeve().isEnabled()).toBe(true);
  expect(sleeve().position.z).toBeGreaterThan(-3);
  view.update(docked, origin, 9);
  expect(sleeve().position.z).toBeCloseTo(-3, 6);
  view.update(state({ ...at("docked"), inside: true }), origin, 10);
  expect(scene.getMeshByName("collar-N2-lid")!.isEnabled()).toBe(false);
});

it("runs a hatch as an airlock: its outer door opens only with the air out (#772)", () => {
  const view = createStationDockingView(scene),
    drawn = () =>
      scene.meshes.filter((mesh) => mesh.isEnabled()).map(({ name }) => name),
    at = (seconds: number, phase?: string, berthId = "N2", ships = 0) =>
      view.update(
        state({
          inside: true,
          hatches: phase ? [{ berthId, phase }] : [],
          ships: ships
            ? [{ berthId, phase: "docked", collarM: 6, shiftM: 0 }]
            : [],
        }),
        origin,
        seconds,
        false,
        "docked",
      ),
    door = (id = "N2") => scene.getMeshByName(`hatch-${id}-door`)!;
  at(0);
  expect(drawn().some((name) => name.startsWith("hatch-"))).toBe(false);
  expect(at(1, "open")).toBe(true);
  expect(drawn()).toContain("hatch-N2-door");
  at(2, "venting");
  expect(door().scaling.x).toBe(1);
  at(5, "space");
  at(6, "space");
  expect(door().scaling.x).toBeCloseTo(0.1);
  at(7, "filling");
  at(8, "filling");
  expect(door().scaling.x).toBe(1);
  // A ship that arrives has its own collar there.
  at(9, "filling", "N2", 1);
  expect(door().isEnabled()).toBe(false);
  // A suit lock has walls of its own, and no lid while somebody is in it.
  at(10, "venting", "EVA");
  expect(drawn()).toEqual(
    expect.arrayContaining(["hatch-EVA-body", "hatch-EVA-door"]),
  );
  expect(drawn()).not.toContain("hatch-EVA-quiet");
  // In space a quiet lock is one piece.
  view.update(state(), origin, 11);
  expect(drawn().filter((name) => name.startsWith("hatch-"))).toEqual([
    "hatch-EVA-quiet",
    "hatch-EVA-S-quiet",
  ]);
});

it("finds the top of the building for the roof numbers", () => {
  expect(roofHeight(plan, [120, 133])).toBe(10);
  expect(roofHeight(plan, [20, 116])).toBe(5);
  expect(roofHeight(plan, [-200, 0])).toBe(0);
});

it("draws a crate where the server's own path has it", () => {
  const bay = plan.cargoBays![0]!;
  const row = {
    containerId: "a",
    bayId: bay.id,
    sizeClass: "cargo-crate-large",
    place: "beam",
    slotX: 30,
    slotY: 136,
    slotTurns: 0,
    emitterId: bay.emitters[0]!.id,
    holdX: 41,
    holdY: 152,
    holdZ: 0,
    holdTurn: 0,
    doorX: 41,
    doorY: 149,
    atSeconds: 0,
    markSeconds: 100,
    heading: 1,
  };
  const start = stationCratePose(plan, row, 100);
  expect([start.pose.x, start.pose.y]).toEqual([41, 152]);
  expect(start.emitter?.[2]).toBe(bay.emitters[0]!.upM);
  const end = stationCratePose(plan, row, 200).pose;
  const rest = stationCratePose(plan, { ...row, place: "landing" }, 0);
  expect(end.x).toBeCloseTo(rest.pose.x, 5);
  expect(end.y).toBeCloseTo(rest.pose.y, 5);
  expect(rest.emitter).toBeUndefined();
  // One draw for all beams, and none once the crates are down.
  const view = createStationDockingView(scene);
  const beams = () => scene.getMeshByName("station-cargo-beams");
  view.update(state(), origin, 0);
  expect(beams()).toBeNull();
  view.update(state({ cargo: { rows: [row], serverSeconds: 103 } }), origin, 1);
  expect(beams()!.isEnabled()).toBe(true);
  expect(view.update(state({ cargo: undefined }), origin, 2)).toBe(true);
  expect(beams()!.isEnabled()).toBe(false);
  view.dispose();
  expect(scene.meshes).toHaveLength(0);
});
