import { readFileSync } from "node:fs";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  KEYSTONE_PAD_PLAN as padPlan,
  KEYSTONE_PLAN as plan,
  TUMBE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { TUMBE_OLD_PLAN } from "@sidereal/content/station-tumbe-old";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import {
  STATION_CHANNEL,
  channelRowCount,
  stationChannel,
} from "@sidereal/sim/station-channel";
import { holdRings, laneGates, laneLamps } from "@sidereal/sim/station-lanes";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationCratePose } from "./cargo";
import type { BerthKit } from "./berth-kit";
import { createChannel } from "./channel";
import { hullFloor, hullPlates, type HullPlate } from "./hull-floor";
import {
  createStationDockingView,
  landingPadSeen,
  openHangars,
  roofHeight,
  shipsUnderRoof,
  stationLights,
  type StationDockingState,
} from "./index";
import { LANE_UP_M, gatePieces, lampMatrices } from "./lane-gates";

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

it("shows the field in the mouth of a hangar only when that hangar is drawn", async () => {
  const hangar = plan.berths.find(({ id }) => id === "H2")!.room,
    now = state({ inside: true, floorSeen: (room) => room === hangar }),
    view = await dockingView(now);
  view.update(now, origin, 0, false, "docked");
  // The curtain and the line on its sill.
  expect(view.levels().filter(({ level }) => level > 0)).toHaveLength(2);
});

it("runs green to a cargo bay, amber on hold, and stands still with reduced motion", () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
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
  await vi.waitFor(() =>
    expect(
      scene.meshes.some(({ name }) => name.startsWith("berth-source:")),
    ).toBe(true),
  );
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
  // On each head of the gate the sign and its halo, and the line across the lane.
  expect(shown("inbound")).toEqual([
    "berth",
    "berth",
    ...Array.from({ length: 5 }, () => "gate"),
  ]);
  expect(shown("closed")).toEqual(["berth", "berth"]);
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

it("lays the hangar floor of the outpost from old hull plates, and leaves every other floor", () => {
  const { rowM } = STATION_CHANNEL,
    channel = stationChannel(
      TUMBE_OLD_PLAN,
      TUMBE_OLD_PLAN.berths.find(({ id }) => id === "R1")!,
    )!,
    rows = channelRowCount(channel),
    length = 9;
  for (const seed of [1, 2]) {
    const plates = hullPlates(rows, length, seed),
      area = ({ rows, from, to }: HullPlate) => rows * rowM * (to - from),
      sum = (of: readonly HullPlate[]) =>
        of.reduce((all, plate) => all + area(plate), 0);
    // They fill the floor, and none lies on another.
    expect(sum(plates)).toBeCloseTo(rows * rowM * length, 6);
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
  /** The rows of draws of a floor, by name, with the number of copies. */
  const floor = (at: StationPlan, id: string) => {
    const made = new Map<string, number>(),
      kit = {
        row: (_: unknown, key: string) => ({
          set: (places: Float32Array) => made.set(key, places.length / 16),
          dispose() {},
        }),
      } as unknown as BerthKit,
      berth = at.berths.find((b) => b.id === id)!;
    createChannel(
      scene,
      new TransformNode("station", scene),
      kit,
      at,
      berth,
      stationChannel(at, berth)!,
    ).set(true, undefined, 0, "near");
    return made;
  };
  const outpost = floor(TUMBE_OLD_PLAN, "R1");
  expect(outpost.get("channel:R1:0")).toBe(rows * 2);
  expect(outpost.get("channel:R1:box")).toBeGreaterThan(400);
  expect(outpost.get("channel:R1:rivet")).toBeGreaterThan(200);
  // No more draws than the covers it replaces: shade, front and two more.
  expect(outpost.size).toBe(4);
  expect([...floor(plan, "H2").keys()].join()).not.toMatch(/box|rivet/);
});

it("lays the landing pad of the outpost from old hull plates too, over all of it", async () => {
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
  const other = await dockingView(at(padPlan, true));
  other.update(at(padPlan, true), origin, 1);
  expect(hull("box", "near")).toBeNull();
  other.dispose();
});

it("draws old hull plates only as far as the covers reach under the rim", () => {
  const { box } = hullFloor(4, 9, 1, false),
    count = box.paints.length / 4,
    reach = (start: number) => {
      const out = new Float32Array(count * 16);
      box.place(
        out,
        0,
        () => start,
        10,
        0,
        1,
        (row) => row,
      );
      let far = 0,
        seen = 0;
      for (let o = 0; o < out.length; o += 16) {
        // Along the way of the cover: the middle, and half of a piece that is not turned.
        if (!out[o]) continue;
        seen++;
        if (!out[o + 2]) far = Math.max(far, -out[o + 12]! + out[o]! / 2);
      }
      return { far, seen };
    };
  const shut = reach(0.6),
    open = reach(6);
  expect(shut.seen).toBe(count);
  expect(open.seen).toBeLessThan(count);
  expect(open.far).toBeLessThan(10.4);
  expect(reach(10.5).seen).toBe(0);
});

it("takes the roof off the hangar of a pilot who is near it", () => {
  const near = { x: -20, y: 116 },
    pose = { x: 0, y: 0, heading: 0 },
    open = (phase: string, berthId: string, at = near) => [
      ...openHangars(state({ pose, viewer: { phase, berthId } }), at),
    ];
  expect(open("assigned", "H1")).toEqual(["h1"]);
  expect(open("docked", "H1")).toEqual(["h1"]);
  expect(open("hold", "H1")).toEqual([]);
  expect(open("assigned", "H1", { x: -200, y: 116 })).toEqual([]);
  expect(open("assigned", "C1", { x: 41, y: 157 })).toEqual([]);
  expect([...openHangars(state({ pose }), near)]).toEqual([]);
});

it("opens a hangar to everybody while a ship flies in, and hides one that rests under the closed roof", () => {
  const over = (ahead: number) =>
      state({
        pose: { x: 0, y: 0, heading: 0 },
        deep: [
          {
            berthId: "H2",
            heldId: "ship",
            ship: {
              pose: { x: 34, y: 84, heading: 0 },
              model: { hull: [], entries: [] },
              ahead,
              bridge: 0,
            },
          },
        ],
      }),
    near = { x: -60, y: 60 },
    moving = openHangars(over(1), near),
    resting = openHangars(over(0), near);
  expect([...moving]).toEqual(["h2"]);
  expect([...openHangars(over(1), { x: -900, y: 60 })]).toEqual([]);
  expect([...resting]).toEqual([]);
  // Its guns and dishes are higher than the roof.
  expect([...shipsUnderRoof(over(0), resting)]).toEqual(["ship"]);
  expect([...shipsUnderRoof(over(1), moving)]).toEqual([]);
  expect([...shipsUnderRoof(over(0), new Set(["h2"]))]).toEqual([]);
  // Who walks on the station sees it in its hall.
  expect([...shipsUnderRoof({ ...over(0), inside: true }, resting)]).toEqual(
    [],
  );
});

it("opens the field of a hangar round an engine that reaches out, only while the ship is drawn (#1305)", async () => {
  const sizes = vi.spyOn(ShaderMaterial.prototype, "setArray2"),
    openings = () =>
      sizes.mock.lastCall![1].filter((size, i) => i % 2 === 0 && size > 0);
  const resting = (inside: boolean) =>
    state({
      inside,
      pose: { x: 0, y: 0, heading: 0 },
      deep: [
        {
          berthId: "REFIT",
          heldId: "ship",
          ship: {
            // The bow points in; the engine starts 1 m inside the mouth and is 4 m long.
            pose: { x: 200, y: 40, heading: Math.PI / 2 },
            model: {
              hull: [],
              entries: [],
              engines: [
                {
                  at: [2, -19],
                  upM: 1.5,
                  lengthM: 4,
                  halfWidthM: 1.4,
                  halfHeightM: 1.2,
                },
              ],
            },
            ahead: 0,
            bridge: 1,
          },
        },
      ],
    });
  const view = await dockingView(resting(true));
  expect(openings()).toEqual([1.5]);
  view.update(resting(false), origin, 1);
  expect(openings()).toEqual([]);
  sizes.mockRestore();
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
        plan: padPlan,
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
    room = padPlan.rooms.find(
      ({ id }) => id === padPlan.berths.find(({ id }) => id === "P1")!.room,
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
    const { hangar, inside } = landingPadSeen(at(hatch))!;
    return [!!inside, hangar.alone];
  };
  // The black round the hangar is there before the station behind it goes.
  expect([0.7, 0.2, 0].map(seen)).toEqual([
    [false, false],
    [true, false],
    [true, true],
  ]);
  view.dispose();
});
