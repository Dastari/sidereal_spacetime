import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { readFileSync } from "node:fs";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { landingPadSize } from "@sidereal/content/landing-pads";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { holdRings, laneGates, laneLamps } from "@sidereal/sim/station-lanes";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { shaderBudget } from "../shader-budget";
import { hidesShip } from "../see-player";
import { nearStation, wholeShip } from "../see-ship";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { createStationSurround } from "../station/surround";
import { stationCratePose } from "./cargo";
import { hullPlates, type HullPlate } from "./hull-floor";
import {
  createStationDockingView,
  landingPadSeen,
  openHangars,
  roofHeight,
  stationLights,
  type StationDockingState,
} from "./index";
import {
  LANE_UP_M,
  gateBoard,
  gatePieces,
  holdLabel,
  lampMatrices,
} from "./lane-gates";

const kit = createStationKit(
  ["structure", "docks"].flatMap((group) => {
    const file = readFileSync(
      new URL(
        `../../../../assets/runtime/station/kit-r001/${group}.glb`,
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
const plan = KEYSTONE_PLAN;
let engine: NullEngine, scene: Scene;
/** The docks once the pieces of their berths are loaded. */
async function dockingView(first = state()) {
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
  view.update(first, origin, 0);
  await Promise.resolve();
  return view;
}
/** Everything that draws: an instance's own source is not to be seen. */
const drawn = () =>
  scene.meshes.filter((m) => m.isEnabled() && m.isVisible).map((m) => m.name);
const part = (name: string) => scene.getTransformNodeByName(name)!;
/** Between which points a part lies in the frame of its berth, by its triangles. */
function span(name: string, berth: string) {
  scene.transformNodes.forEach((node) => node.computeWorldMatrix(true));
  const wall = part(berth).getWorldMatrix().clone().invert(),
    low = new Vector3(Infinity, Infinity, Infinity),
    high = low.scale(-1);
  for (const mesh of part(name).getChildMeshes()) {
    const at = (mesh as InstancedMesh).sourceMesh.getVerticesData("position")!,
      to = mesh.computeWorldMatrix(true).multiply(wall);
    for (let i = 0; i < at.length; i += 3) {
      const p = Vector3.TransformCoordinates(Vector3.FromArray(at, i), to);
      low.minimizeInPlace(p);
      high.maximizeInPlace(p);
    }
  }
  return { low, high };
}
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

it("stages hidden gun mounts after a quiet picture and drops a departed station", async () => {
  const load = vi.fn(async () => kit);
  const view = createStationDockingView(scene, load);
  const now = state(),
    budget = shaderBudget(scene);
  const stage = () => view.update(now, origin, 0, false, "all", 0, true, true);
  const next = async () => {
    scene.onAfterRenderObservable.notifyObservers(scene);
    await new Promise<void>((resolve) => setTimeout(resolve));
  };
  const guns = () => scene.getTransformNodeByName("station-guns");
  stage();
  await next();
  expect(load).toHaveBeenCalledOnce();
  expect(guns()).toBeNull();
  view.update(undefined, origin, 1);
  await next();
  expect(guns()).toBeNull();
  stage();
  budget.hold(true, false);
  await next();
  await next();
  expect(guns()).toBeNull();
  budget.hold(false, false);
  await next();
  expect(guns()?.isEnabled()).toBe(false);
  expect(view.ready(now)).toBe(false);
  expect(drawn()).toEqual([]);
  const mount = guns();
  view.update(now, origin, 2);
  expect(guns()).toBe(mount);
  expect(guns()?.isEnabled()).toBe(true);
  view.dispose();
});

it("keeps the docking gear hidden while an arriving station is assembled", async () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit)),
    now = state();
  view.update(now, origin, 0, false, "all", 0, true, true);
  await Promise.resolve();
  await Promise.resolve();
  const root = scene.getTransformNodeByName("station-docking")!;
  expect(root.isEnabled()).toBe(false);
  expect(root.getChildMeshes().some((m) => m.isEnabled())).toBe(false);
  expect(view.update(now, origin, 1)).toBe(true);
  expect(root.isEnabled()).toBe(true);
  view.dispose();
});

it("keeps only the walker's docked collar while boarding before the station shell is ready", async () => {
  const viewer = { berthId: "N2", phase: "docked" };
  const now = state({
    inside: true,
    viewer,
    ships: [{ ...viewer, collarM: 6, shiftM: 0 }],
  });
  const view = await dockingView(now);
  view.update(now, origin, 1, false, "docked");
  const sleeve = part("collar-N2-sleeve");
  expect(sleeve.isEnabled()).toBe(true);
  const aboard = { x: 1030, y: 609 };
  const waiting = (next: StationDockingState, at = aboard) =>
    view.update(next, at, 2, false, "all", 0, false, true);
  for (let i = 0; i < 5; i++) {
    waiting(now);
    expect(sleeve.isEnabled()).toBe(true);
    expect(part("collar-N2-sleeve")).toBe(sleeve);
    expect(part("collar-N2-lid").isEnabled()).toBe(false);
    expect(part("collar-N1").isEnabled()).toBe(false);
    expect(part("station-docking").position.asArray()).toEqual([-30, 0, 109]);
    expect(view.levels().some(({ level }) => level > 0)).toBe(false);
  }
  view.update(now, aboard, 3);
  expect(part("collar-N2-sleeve")).toBe(sleeve);
  expect(sleeve.isEnabled()).toBe(true);
  expect(part("collar-N1").isEnabled()).toBe(true);
  for (const change of [
    { viewer: undefined },
    { viewer: { ...viewer, phase: "releasing" } },
    { ships: [] },
    { stationId: "other" },
    { inside: false },
  ]) {
    view.update(now, origin, 4, false, "docked");
    waiting({ ...now, ...change });
    expect(sleeve.isEnabled()).toBe(false);
  }
  view.update(now, origin, 5, false, "docked");
  waiting(now, { x: 9000, y: 500 });
  expect(sleeve.isEnabled()).toBe(false);
  view.dispose();
});

it("keeps the pad lid under a spacewalker far from the return ship", () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit)),
    now = state();
  const away = { x: 9000, y: 500 };
  expect(
    view.update(now, away, 0, false, "all", 0, false, false, now.pose),
  ).toBe(true);
  expect(scene.getTransformNodeByName("station-docking")?.isEnabled()).toBe(
    true,
  );
  view.dispose();
});

it("places the docks beside the ship and takes them away again", async () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit)),
    now = state();
  expect(view.update(now, origin, 0)).toBe(true);
  // The berths come with the kit's files.
  expect(drawn().some((name) => name.startsWith("collar-"))).toBe(false);
  await Promise.resolve();
  expect(view.update(now, origin, 0)).toBe(true);
  expect(view.update(now, origin, 0)).toBe(false);
  const root = scene.getTransformNodeByName("station-docking")!;
  expect([root.position.x, root.position.z, root.rotation.y]).toEqual([
    100, -100, 0.4,
  ]);
  // A quiet dock: lights, gates and floating lamps, and one draw for all berths of a kind.
  const shown = scene.meshes.filter((m) => m.isEnabled() && m.isVisible),
    draws = new Set(
      shown.map((m) => (m instanceof InstancedMesh ? m.sourceMesh : m)),
    );
  expect(draws.size).toBeLessThan(14);
  expect(scene.meshes.some((m) => m.metadata?.role === undefined)).toBe(false);
  const triangles = shown.reduce((sum, m) => sum + m.getTotalIndices() / 3, 0);
  expect(triangles).toBeLessThan(40_000);
  expect(view.update(undefined, origin, 1)).toBe(true);
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
});

it("draws no guns, pylons and lamps for a player on the station", async () => {
  const now = state({ inside: true }),
    view = await dockingView(now);
  view.update(now, origin, 0);
  const lit = () => view.levels().filter(({ level }) => level > 0).length;
  const outside = drawn(),
    lamps = lit();
  expect(outside.some((name) => name.startsWith("station-lane-gates"))).toBe(
    true,
  );
  // Beside a window: the collars.
  expect(view.update(now, origin, 0, false, "docked")).toBe(true);
  expect(drawn()).toEqual(
    outside.filter(
      (name) =>
        !/^(station-lane-gates|berth-source:row:lane-lamps|hatch-|berth-lamp-)/.test(
          name,
        ),
    ),
  );
  expect(drawn().some((name) => name.startsWith("collar-"))).toBe(true);
  expect(lit()).toBe(0);
  // Nothing outside in view at all.
  expect(view.update(now, origin, 0, false, "none")).toBe(true);
  expect(drawn()).toEqual([]);
  expect(view.update(now, origin, 0, false, "none")).toBe(false);
  // In space again.
  expect(view.update(now, origin, 0)).toBe(true);
  expect(drawn()).toEqual(outside);
  expect(lit()).toBe(lamps);
});

it("runs green to a landing pad, amber on hold, and stands still with reduced motion", () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
  const calm = state();
  view.update(calm, origin, 0);
  expect(new Set(view.levels().map(({ signal }) => signal))).toEqual(
    new Set(["idle"]),
  );
  const assigned = state({
    viewer: { phase: "assigned", berthId: "P1" },
    traffic: { taken: new Set(["P1"]), closed: new Set() },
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

it("builds the docks of a far station when there is time, and shows them when they are near", async () => {
  const usual = await dockingView();
  usual.update(state(), origin, 1);
  const names = drawn().sort();
  usual.dispose();

  const view = createStationDockingView(scene, () => Promise.resolve(kit)),
    far = { x: origin.x + 50_000, y: origin.y },
    look = (at: typeof origin, quiet: boolean) =>
      view.update(state(), at, 1, false, "all", 0, quiet);
  expect(look(far, false)).toBe(false);
  expect(scene.getTransformNodeByName("station-docking")).toBeNull();
  expect(look(far, true)).toBe(false);
  // A little in every picture (#1904), and no half of them in between.
  const pads = () =>
      scene.transformNodes.filter(({ name }) => name.startsWith("pad-root")),
    done = () =>
      pads().length > 0 && pads().every((n) => n.parent!.isEnabled(false));
  expect(done()).toBe(false);
  for (let i = 0; i < 4000 && !done(); i++) {
    scene.onAfterRenderObservable.notifyObservers(scene);
    await new Promise((later) => setTimeout(later));
  }
  expect(done()).toBe(true);
  // No synchronous first build when the hidden roots are finally enabled.
  const ready = scene.meshes.map((m) => m.name);
  expect(ready.some((name) => name.startsWith("berth-source:base:"))).toBe(
    true,
  );
  expect(
    ready.some((name) => name.startsWith("berth-source:lock-quiet:")),
  ).toBe(true);
  scene.onAfterRenderObservable.notifyObservers(scene);
  await new Promise((later) => setTimeout(later));
  expect(drawn()).toEqual([]);
  expect(view.levels()).toEqual([]);
  const built = scene.meshes.length;
  expect(look(origin, true)).toBe(true);
  expect(drawn().sort()).toEqual(names);
  expect(scene.meshes.length).toBe(built);
  // Away again: hidden, and kept for the way back.
  expect(look(far, true)).toBe(true);
  expect(drawn()).toEqual([]);
  view.dispose();
  expect(scene.getTransformNodeByName("station-docking")).toBeNull();
});

it("keeps the lamps, arrows and rings of the lanes below the keels of ships", async () => {
  const view = await dockingView();
  view.update(state(), origin, 0);
  const points = (name: string) => {
    const at = scene.getMeshByName(name)!.getVerticesData("position")!;
    return Array.from({ length: at.length / 3 }, (_, i) =>
      Vector3.FromArray(at, i * 3),
    );
  };
  const inRooms = ({ y }: Vector3) => y > -1.4 && y < 1;
  // The bodies of the floating lamps end below their light.
  const body = points("berth-source:row:lane-lamps:far"),
    lamps = lampMatrices(plan);
  let floating = 0;
  for (let i = 0; i < lamps.length; i += 16) {
    if (lamps[i + 13]! > 0) continue; // On the pier of a cargo bay.
    floating++;
    const top = Math.max(...body.map(({ y }) => y)) * lamps[i + 5]!;
    expect(lamps[i + 13]! + top).toBeLessThan(LANE_UP_M + 0.9);
  }
  expect(floating).toBe(laneLamps(plan).length);
  // Where ships wait nothing shines in them either.
  const waiting = holdRings(plan).flatMap(({ at: [x, y] }) =>
    points("station-lane-lights").filter(
      (p) => Math.hypot(p.x - x, p.z + y) < 25,
    ),
  );
  expect(waiting.length).toBeGreaterThan(0);
  expect(waiting.filter(inRooms)).toEqual([]);
});

it("shows a ship on its way to a collar only the two lamps of its frame and the gate", () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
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
  // The sign and its halo on each head. The girder stays dark.
  expect(shown("inbound")).toEqual([
    "berth",
    "berth",
    ...Array.from({ length: 4 }, () => "gate"),
  ]);
  expect(shown("closed")).toEqual(["berth", "berth"]);
});

it("lights only the assigned approach and keeps Nelcynda's T2 warnings local", () => {
  const plan = NELCYNDA_PLAN;
  const { lights } = stationLights(plan);
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
  const show = (phase: string, berthId: string) => {
    view.update(
      state({
        plan,
        viewer: { phase, berthId },
        traffic: { taken: new Set(["T2"]), closed: new Set() },
      }),
      origin,
      0,
      true,
    );
    return view.levels();
  };
  expect(
    lights.some((l) => l.kind === "lamp" && l.lamp.laneId === "liners"),
  ).toBe(false);
  for (const [phase, signal] of [
    ["assigned", "inbound"],
    ["departing", "outbound"],
  ] as const) {
    const shown = show(phase, "T2");
    expect(shown.filter((l) => l.kind === "lamp" && l.level > 0)).toEqual([]);
    expect(
      shown.filter(
        (l) => l.kind === "berth" && l.signal === signal && l.level > 0,
      ),
    ).toHaveLength(2);
  }
  const pad = show("assigned", "P1");
  const rows = lights.flatMap((l, i) =>
    l.kind === "lamp" && pad[i]!.level > 0 ? [l.lamp.laneId] : [],
  );
  expect(new Set(rows)).toEqual(new Set(["west"]));
  expect(
    pad.filter(
      (l) => l.kind === "berth" && l.signal === "closed" && l.level > 0,
    ),
  ).toHaveLength(2);
  const wait = show("hold", "");
  expect(
    wait.some((l) => l.kind === "ring" && l.signal === "hold" && l.level > 0),
  ).toBe(true);
  expect(wait.filter((l) => l.kind === "lamp" && l.level > 0)).toEqual([]);
});

it("keeps the F4 hold label clear of the board without moving the waiting point", () => {
  const gate = laneGates(NELCYNDA_PLAN).find((g) => g.laneId === "liners")!;
  const ring = holdRings(NELCYNDA_PLAN).find((r) => r.lane === gate.laneId)!;
  const label = holdLabel(ring.at, gate);
  expect(ring.at).toEqual([290, 142]);
  expect(label[1] - gateBoard(gate).at[1]).toBeGreaterThan(10);
  expect(label[1] - ring.at[1]).toBeLessThan(6);
  expect(holdLabel([100, 142], gate)).toEqual([100, 142]);
});

it("leaves the way through a gate free, and connects its parts", () => {
  for (const gate of laneGates(plan)) {
    const put: { id: string; at: [number, number]; far: number }[] = [];
    gatePieces([gate])((id, x, y) => {
      const dx = x - gate.at[0],
        dy = y - gate.at[1];
      put.push({
        id,
        at: [x, y],
        far: Math.abs(dy * gate.dir[0] - dx * gate.dir[1]),
      });
    });
    // Towers stand outside the lane; what is over it is the girder, higher than its underside.
    const width = plan.lanes.find(({ id }) => id === gate.laneId)!.width;
    for (const { id, far } of put)
      if (id !== "dock.lane.girder.2")
        expect(far - 3.4).toBeGreaterThanOrEqual(width / 2 - 0.5);
    expect(put.filter(({ id }) => id === "dock.lane.tower")).toHaveLength(2);
  }
  const girder = kit.piece("dock.lane.girder.2")!;
  const low = Math.min(
    ...girder.lods[0]!.solid!.flatMap(({ positions }) =>
      positions.filter((_, i) => i % 3 === 2),
    ),
  );
  // The dish of a large ship reaches 8.5 m.
  expect(low).toBeGreaterThanOrEqual(9.5);
});

it("paints the full berth atlas on a CPU canvas from the first context request", () => {
  const context = {
    clearRect: vi.fn(),
    fillText: vi.fn(),
    measureText: () => ({
      actualBoundingBoxAscent: 80,
      actualBoundingBoxDescent: 10,
    }),
  };
  const getContext = vi.fn(() => context);
  const create = vi
    .spyOn(engine, "createCanvas")
    .mockImplementation(
      (width, height) =>
        ({ width, height, getContext }) as unknown as ReturnType<
          typeof engine.createCanvas
        >,
    );
  const view = createStationDockingView(scene, () =>
    Promise.resolve(undefined),
  );
  vi.stubGlobal("document", {});
  try {
    view.update(state(), origin, 0);
    expect(getContext).toHaveBeenNthCalledWith(1, "2d", {
      willReadFrequently: true,
    });
    expect(create).toHaveBeenCalledWith(
      1024,
      128 * Math.ceil(context.fillText.mock.calls.length / 2),
    );
    expect(context.fillText).toHaveBeenCalledWith(
      "HOLD",
      expect.any(Number),
      expect.any(Number),
    );
  } finally {
    vi.unstubAllGlobals();
    create.mockRestore();
    view.dispose();
  }
});

it("opens its gates for the own ship: all of them stand where the game looks for it", async () => {
  for (const plan of [KEYSTONE_PLAN, TUMBE_PLAN, NELCYNDA_PLAN])
    for (const { at } of laneGates(plan))
      for (const metres of [0, 40]) {
        const far = 1 + metres / Math.hypot(...at);
        expect(
          nearStation(
            { plan, pose: { x: 7, y: 9 } },
            { x: 7 + at[0] * far, y: 9 + at[1] * far },
          ),
        ).toBe(true);
      }
  const view = await dockingView();
  view.update(state(), origin, 1);
  // Shaders ask the source of a copy.
  const meshes = part("station-lane-gates").getChildMeshes(),
    sources = meshes.map((mesh) => (mesh as InstancedMesh).sourceMesh);
  expect(meshes.length).toBeGreaterThan(0);
  for (const mesh of [
    ...meshes,
    ...sources,
    scene.getMeshByName("station-berth-numbers"),
  ])
    // Letters need a page to draw on.
    if (mesh) expect(hidesShip(mesh)).toBe(true);
});

it("opens over all of the ship, not only over its deck", () => {
  const ship = prefabEvaModel(
      prefabById("fed.s.wren")!,
      defaultPrefabComponentCatalog(),
    )!,
    frame = wholeShip(ship);
  expect(ship.engines!.length).toBeGreaterThan(0);
  for (const { at, lengthM, halfWidthM } of ship.engines!) {
    expect(frame.centerY - frame.halfY!).toBeLessThanOrEqual(at[1] - lengthM);
    expect(frame.centerX + frame.halfX!).toBeGreaterThanOrEqual(
      at[0] + halfWidthM,
    );
  }
  for (const [x, y] of ship.hull.flatMap(({ outline }) => outline.outer)) {
    expect(Math.abs(x - frame.centerX)).toBeLessThanOrEqual(
      frame.halfX! + 1e-9,
    );
    expect(Math.abs(y - frame.centerY)).toBeLessThanOrEqual(
      frame.halfY! + 1e-9,
    );
  }
});

it("says stop, go and wait at a gate by shape, not by colour alone", async () => {
  const view = await dockingView();
  const signs = (change: Partial<StationDockingState>) => {
    view.update(state(change), origin, 0);
    const { lights } = stationLights(plan),
      shown = view.levels();
    return new Set(
      lights.flatMap((l, i) =>
        l.kind === "gate" && l.face && l.laneId === "people"
          ? [shown[i]!.shape]
          : [],
      ),
    );
  };
  const seen = [
    signs({}),
    signs({ viewer: { phase: "assigned", berthId: "N1" } }),
    signs({ viewer: { phase: "hold", berthId: "" } }),
    signs({
      traffic: { taken: new Set(), closed: new Set(["N1", "N2", "N3", "N4"]) },
    }),
  ];
  expect(seen.map((set) => set.size)).toEqual([1, 1, 1, 1]);
  expect(new Set(seen.flatMap((set) => [...set])).size).toBe(4);
  // "Wait" swells and fades, but nobody meets a dark sign.
  view.update(
    state({ viewer: { phase: "hold", berthId: "" } }),
    origin,
    2.8 / 2,
  );
  const { lights } = stationLights(plan),
    darkest = view
      .levels()
      .filter((_, i) => lights[i]!.kind === "gate" && lights[i]!.face)
      .map(({ level }) => level);
  expect(Math.min(...darkest)).toBeGreaterThan(0.3);
});

it("fills a floor with old hull plates of many sizes, none on another", () => {
  const rows = 34,
    length = 46;
  for (const seed of [1, 2]) {
    const plates = hullPlates(rows, length, seed),
      area = ({ rows, from, to }: HullPlate) => rows * (to - from),
      sum = (of: readonly HullPlate[]) =>
        of.reduce((all, plate) => all + area(plate), 0);
    // They fill the floor, and none lies on another.
    expect(sum(plates)).toBeCloseTo(rows * length, 6);
    for (const a of plates)
      for (const b of plates)
        if (a !== b)
          expect(
            a.row < b.row + b.rows &&
              b.row < a.row + a.rows &&
              a.from < b.to - 1e-6 &&
              b.from < a.to - 1e-6,
          ).toBe(false);
    // Mostly bare, about one in five in old paint, and of many sizes.
    const painted = plates.filter((plate) => plate.painted);
    expect(painted.length / plates.length).toBeGreaterThan(0.12);
    expect(painted.length / plates.length).toBeLessThan(0.28);
    expect(sum(painted) / sum(plates)).toBeLessThan(0.33);
    expect(
      new Set(plates.map((plate) => area(plate).toFixed(0))).size,
    ).toBeGreaterThan(5);
  }
});

it("lays the landing pad of the outpost from old hull plates, over all of it", async () => {
  const at = (plan: StationPlan, inside: boolean) =>
      state({
        plan,
        inside,
        floorSeen: () => true,
        pads: [
          {
            berthId: "P1",
            motion: { down: 0, hatch: 1, struts: 1 },
            below: false,
          },
        ],
      }),
    hull = (shape: string, detail: string) =>
      scene.getMeshByName(
        `berth-source:row:pad-hull:P1:${shape}:${detail}`,
      ) as Mesh | null,
    view = await dockingView(at(TUMBE_PLAN, true));
  view.update(at(TUMBE_PLAN, true), origin, 1);
  const copies = hull("box", "near")!.thinInstanceCount;
  expect(copies).toBeGreaterThan(1000);
  expect(hull("rivet", "near")!.thinInstanceCount).toBeGreaterThan(400);
  // Up to the edge of the plate, below the marks along it, and no further.
  const wide = part("pad-hull:P1").scaling.z,
    reach = [0, 0, -1];
  for (const { m } of hull("box", "near")!.thinInstanceGetWorldMatrices()) {
    reach[0] = Math.max(reach[0]!, Math.abs(m[12]!) + Math.abs(m[0]!) / 2);
    reach[1] = Math.max(
      reach[1]!,
      (Math.abs(m[14]!) + Math.abs(m[10]!) / 2) * wide,
    );
    reach[2] = Math.max(reach[2]!, m[13]! + m[5]!);
  }
  expect(reach[0]).toBeCloseTo(22.85, 1);
  expect(reach[1]).toBeCloseTo(16.85, 1);
  expect(reach[2]! + part("pad-hull:P1").position.y).toBeLessThan(0.012);
  // From space only the plates themselves.
  view.update(at(TUMBE_PLAN, false), origin, 2);
  expect(hull("box", "near")).toBeNull();
  expect(hull("rivet", "far")).toBeNull();
  expect(hull("box", "far")!.thinInstanceCount).toBeLessThan(copies / 3);
  view.dispose();
  const other = await dockingView(at(plan, true));
  other.update(at(plan, true), origin, 1);
  expect(hull("box", "near")).toBeNull();
  other.dispose();
});

it("takes the roof off a landing bay for its pilot nearby, and for everybody while a ship comes or goes", () => {
  const near = { x: -20, y: -3 },
    pose = { x: 0, y: 0, heading: 0 },
    open = (phase: string, berthId: string, at = near) => [
      ...openHangars(state({ pose, viewer: { phase, berthId } }), at),
    ],
    pad = (hatch: number) =>
      state({
        pose,
        pads: [
          {
            berthId: "P1",
            motion: { down: 0, hatch, struts: 1 },
            below: false,
          },
        ],
      });
  expect(open("assigned", "P1")).toEqual(["pad-bay-P1"]);
  expect(open("hold", "P1")).toEqual([]);
  expect(open("assigned", "P1", { x: -200, y: -3 })).toEqual([]);
  expect(open("assigned", "C1", { x: 41, y: 157 })).toEqual([]);
  expect([...openHangars(state({ pose }), near)]).toEqual([]);
  expect([...openHangars(pad(1), near)]).toEqual(["pad-bay-P1"]);
  expect([...openHangars(pad(0), near)]).toEqual([]);
  const walking = { x: 2, y: -3 };
  expect([...openHangars(state({ pose }), walking, "maglocked")]).toEqual([
    "pad-bay-P1",
  ]);
  for (const at of [
    { x: 25, y: 15 },
    { x: 25, y: -21 },
    { x: 51, y: -3 },
  ])
    expect([...openHangars(pad(1), at, "maglocked")]).toEqual(["pad-bay-P1"]);
  for (const at of [
    { x: 25, y: -3 },
    { x: 25, y: 14.2 },
    { x: 52.3, y: -3 },
    { x: 41, y: 143 },
  ])
    expect([...openHangars(pad(1), at, "maglocked")]).toEqual([]);
  expect([...openHangars(pad(1), walking, "free")]).toEqual([]);
  expect([...openHangars(pad(1), { x: -900, y: 60 })]).toEqual([]);
});

it("brings the collar out once the clamps hold the ship", async () => {
  const view = await dockingView();
  const at = (phase: string) =>
    state({ ships: [{ berthId: "N2", phase, collarM: 9, shiftM: 1 }] });
  view.update(state(), origin, 0);
  const sleeve = () => part("collar-N2-sleeve"),
    /** How far from the wall a part ends. */
    reach = (name: string) => span(name, "collar-N2").high.z;
  view.update(at("clamping"), origin, 1);
  expect(sleeve().isEnabled()).toBe(false);
  const docked = at("docked");
  view.update(docked, origin, 5);
  view.update(docked, origin, 6);
  expect(sleeve().isEnabled()).toBe(true);
  expect(sleeve().position.z).toBeLessThan(3);
  view.update(docked, origin, 9);
  expect(sleeve().position.z).toBeCloseTo(3, 6);
  // The walkway meets the ship's door; the pads of the clamps stop short of it.
  expect(reach("collar-N2-sleeve")).toBeCloseTo(9, 1);
  expect(reach("collar-N2-hand-0")).toBeCloseTo(8.6, 1);
  expect(reach("collar-N2-base")).toBeLessThan(6.2);
  expect(part("collar-N2-lid").isEnabled()).toBe(true);
  view.update(state({ ...at("docked"), inside: true }), origin, 10);
  expect(part("collar-N2-lid").isEnabled()).toBe(false);
  // Nothing goes over the heads of those who walk through.
  for (const name of ["collar-N2-base", "collar-N2-sleeve"])
    expect(span(name, "collar-N2").high.y).toBeLessThan(2.8);
});

it("runs a hatch as an airlock: its outer door opens only with the air out (#772)", async () => {
  const view = await dockingView(),
    parts = () => [
      ...new Set(
        drawn()
          .filter((name) => name.startsWith("hatch-"))
          .map((name) => name.split(":")[0]!),
      ),
    ],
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
    door = (id = "N2") => part(`hatch-${id}-door`);
  at(0);
  expect(parts()).toEqual([]);
  expect(at(1, "open")).toBe(true);
  expect(parts()).toContain("hatch-N2-door");
  at(2, "venting");
  expect(door().scaling.x).toBe(1);
  // Shut, it fills the end of the fixed walkway.
  const shut = span("hatch-N2-door", "hatch-N2");
  expect(shut.low.x).toBeCloseTo(-1.35, 1);
  expect(shut.high.x).toBeCloseTo(1.35, 1);
  expect((shut.low.z + shut.high.z) / 2).toBeCloseTo(4.4, 1);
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
  expect(parts()).toEqual(
    expect.arrayContaining(["hatch-EVA-body", "hatch-EVA-door"]),
  );
  expect(parts()).not.toContain("hatch-EVA-quiet");
  // In space a quiet lock is one piece.
  view.update(state(), origin, 11);
  expect(parts()).toEqual(["hatch-EVA-quiet", "hatch-EVA-S-quiet"]);
});

it("draws berths of one size from the same meshes and drops them after use", async () => {
  const view = await dockingView(),
    at = (...berths: string[]) =>
      view.update(
        state({
          ships: berths.map((berthId) => ({
            berthId,
            phase: "docked",
            collarM: 8,
            shiftM: 0,
          })),
        }),
        origin,
        1,
      ),
    sources = () =>
      scene.meshes.filter((m) => m.name.startsWith("berth-source:")).length;
  at();
  const quiet = sources();
  at("N2");
  const one = sources();
  expect(one).toBeGreaterThan(quiet);
  at("N2", "N3", "L1");
  expect(sources()).toBe(one);
  at();
  expect(sources()).toBe(quiet);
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
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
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

it("shuts the hatch over a landing pad inside its bay, and then has only the hangar round the ship", async () => {
  const at = (hatch: number) =>
      state({
        plan: plan,
        floorSeen: () => true,
        pads: [
          {
            berthId: "P1",
            motion: { down: 1, hatch, struts: 1 },
            below: hatch === 0,
          },
        ],
        landed: [
          {
            shipId: "own",
            berthId: "P1",
            dropM: 12.6,
            struts: 1,
            stairs: 0,
            entryId: "",
            aboard: true,
          },
        ],
      }),
    room = plan.rooms.find(
      ({ id }) => id === plan.berths.find(({ id }) => id === "P1")!.room,
    )!,
    half =
      Math.min(room.rect[2] - room.rect[0], room.rect[3] - room.rect[1]) / 2,
    view = await dockingView(at(1));
  for (const hatch of [0.98, 0.7]) {
    view.update(at(hatch), origin, Infinity);
    for (const leaf of ["pad-leaf-l:P1", "pad-leaf-r:P1"]) {
      const { low, high } = span(leaf, "pad-root:P1");
      expect(Math.max(-low.z, high.z)).toBeLessThan(half);
    }
  }
  const seen = (hatch: number) => {
    const { hangar, inside } = landingPadSeen(at(hatch), origin)!;
    return [!!inside, hangar.alone];
  };
  // The black round the hangar is there before the station behind it goes.
  expect([0.7, 0.2, 0].map(seen)).toEqual([
    [false, false],
    [true, false],
    [true, true],
  ]);
  // Even the largest ship must leave the stone and the lift lobby beyond
  // the plate intact while the hatch is crossing the ship in either direction.
  const berth = NELCYNDA_PLAN.berths.find(({ id }) => id === "P1")!,
    { shipM, padM } = landingPadSize(berth.maxClass)!;
  for (const hatch of [0.7, 0.5, 0.26]) {
    const { openM } = landingPadSeen(
      { ...at(hatch), plan: NELCYNDA_PLAN },
      origin,
    )!;
    expect(openM).toBeGreaterThanOrEqual(0);
    for (const i of [0, 1] as const)
      expect(shipM[i] + 2 * openM).toBeLessThanOrEqual(padM[i]);
  }
  view.dispose();
});

it("places the surround in the lifted station before its exterior exists", () => {
  const pad = landingPadSeen(
    state({
      pose: { x: origin.x + 50, y: origin.y + 10, heading: Math.PI / 2 },
      pads: [
        {
          berthId: "P1",
          motion: { down: 1, hatch: 0, struts: 1 },
          below: true,
        },
      ],
      landed: [
        {
          shipId: "own",
          berthId: "P1",
          dropM: 12.625,
          struts: 1,
          stairs: 1,
          entryId: "",
          aboard: true,
        },
      ],
    }),
    origin,
  )!;
  const ship = new TransformNode("ship", scene),
    camera = new ArcRotateCamera("eye", 0, 1, 10, Vector3.Zero(), scene),
    surround = createStationSurround(scene);
  camera.setPosition(new Vector3(60, 32, -14));
  camera.computeWorldMatrix();
  surround.update(pad.inside, ship, camera, Infinity);
  const {
    _vectors3: { eye },
  } = surround.mesh!.material as unknown as {
    _vectors3: { eye: Vector3 };
  };
  // Relative to the station (50, 12.625, -10), then undo its quarter turn.
  expect(eye.asArray()).toEqual([
    expect.closeTo(4),
    expect.closeTo(19.375),
    expect.closeTo(10),
  ]);
});
