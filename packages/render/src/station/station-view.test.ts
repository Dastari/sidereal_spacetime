import { expect, it, vi } from "vitest";
import { TUMBE_PLAN } from "@sidereal/content/station-plan";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { stationFurnishWalls } from "@sidereal/content/station-furnish";
import { stationDeckId } from "@sidereal/sim/station-structure";
import {
  CLOSED_PASSAGES,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { beamDirection, castPrefabBeam } from "@sidereal/sim/prefab-beam";
import { stationSections } from "@sidereal/sim/station-sections";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import {
  createStationGeometry,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_COLUMNS,
  STATION_PALETTE_ROWS,
  STATION_SLOTS,
  STATION_TABLE_BLOCKS,
  STATION_TABLE_ROWS,
} from "./geometry";
import { stationRoomLayout, stationWallIsLow } from "./layout";
import { createStationPieces, type StationWallSpec } from "./pieces";
import { createStationView } from "./station-view";
import { createStationOverview } from "./overview";
import { createStationRoom } from "./room-mesh";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
  stationPaletteRow,
  stationRoomRow,
  stationWingRow,
} from "./materials";
import { stationKitFaction } from "../station-kit/paints";
import { wallRun } from "../station-kit/runs";
import { createStationExteriors, stationRoofs } from "./exterior";
import * as facade from "../station-kit/facade";
import { stationFrontSteps, stationFronts } from "./facades";

const KEYSTONE = { id: "k", planId: "keystone", planRevision: 3 };
function setup() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return { engine, scene, root: new TransformNode("ship", scene) };
}
/** Which way triangles wind against their normals: always one sign. */
function winding(mesh: AbstractMesh) {
  const p = mesh.getVerticesData("position")!,
    n = mesh.getVerticesData("normal")!,
    at = (data: ArrayLike<number>, i: number) =>
      new Vector3(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]),
    index = mesh.getIndices()!;
  const signs = new Set<number>();
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]!, index[i + 1]!, index[i + 2]!],
      face = Vector3.Cross(
        at(p, b).subtract(at(p, a)),
        at(p, c).subtract(at(p, a)),
      );
    signs.add(Math.sign(Vector3.Dot(face, at(n, a))));
  }
  return [...signs];
}

it("winds every shape the way Babylon's own box does", () => {
  const { scene, engine } = setup();
  const right = winding(CreateBox("box", {}, scene));
  expect(right).toHaveLength(1);
  const shapes = createStationGeometry(0);
  shapes.box("primary", [0, 0, 0], [1, 2, 3]);
  shapes.at(3, 4, 5, 0.7).box("dark", [0, 0, 0], [1, 2, 3]);
  shapes.plate(
    "metal",
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    0,
  );
  shapes.drum("trim", [0, 0, 0], 1, 2);
  expect(winding(shapes.build("shapes", scene)!)).toEqual(right);
  engine.dispose();
});

it("gives every wall and opening of a room one side facing in", () => {
  const station = stationStructure("keystone", 3)!;
  const { sides, corners, room } = stationRoomLayout(station, "atrium")!;
  expect(room.polygon).toHaveLength(4);
  expect(sides).toHaveLength(4);
  expect(corners.map((corner) => corner.sides.length)).toEqual([2, 2, 2, 2]);
  for (const { normal, at } of sides)
    expect(
      normal[0] * (134 - at[0]) + normal[1] * (80 - at[1]),
    ).toBeGreaterThan(0);
});

it("cuts the walls between the player and the camera, from both rooms", () => {
  const wall = (normal: [number, number]) => ({
    normal,
    at: [10, 0] as [number, number],
  });
  // Camera to the west, wall on x = 10.
  expect(stationWallIsLow(wall([1, 0]), [12, 0], [-1, 0])).toBe(true);
  expect(stationWallIsLow(wall([-1, 0]), [12, 0], [-1, 0])).toBe(true);
  expect(stationWallIsLow(wall([1, 0]), [8, 0], [-1, 0])).toBe(false);
  expect(stationWallIsLow(wall([0, 1]), [8, 5], [-1, 0])).toBe(false);
});

it("shows the rooms in view, opens doors for people and shuts them again", () => {
  const { scene, root, engine } = setup();
  const view = createStationView(scene, root, KEYSTONE);
  const heard: number[] = [];
  view.rooms.onVisible((ids) => heard.push(ids.size));
  const look = (x: number, y: number, dt = Infinity, deck = 2) =>
    view.update({
      deck,
      player: [x, y],
      toCamera: [-0.9, 0.43],
      people: [{ deck, x, y }],
      dt,
    });
  expect(look(134, 90)).toBe(true);
  expect(view.rooms.visible.has("atrium")).toBe(true);
  expect(look(134, 90)).toBe(false);
  expect(heard).toHaveLength(2);
  const { draws, triangles } = view.stats();
  expect(draws).toBeLessThan(300);
  expect(triangles).toBeLessThan(600_000);
  // The gallery above looks down into the hall through the void.
  look(110, 80, Infinity, 3);
  const door = station()
    .decks.get(2)!
    .openings.find(({ kind }) => kind === "sliding")!;
  const [mx, my] = [(door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2];
  look(mx + 0.5, my + 0.5);
  const leaf = scene.meshes.find(
    ({ name }) => name === `station-door:${door.id}`,
  )!;
  expect(leaf.isEnabled(false)).toBe(false);
  view.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});
const station = () => stationStructure("keystone", 3)!;

it("keeps one walking frame while no door changes", () => {
  const { scene, root, engine } = setup();
  const view = createStationView(scene, root, KEYSTONE);
  const deck = stationDeckId("k", 2),
    middle = [{ deck: 2, x: 134, y: 80 }];
  const frame = view.walkFrame(deck, middle);
  expect(frame).toBeDefined();
  expect(view.walkFrame(deck, [{ deck: 2, x: 134.4, y: 80 }])).toBe(frame);
  expect(view.walkFrame(stationDeckId("other", 2), middle)).toBeUndefined();
  engine.dispose();
});

it("paints a room of another faction by itself, up to its own side of the wall", () => {
  const { scene, root, engine } = setup();
  const { plan } = station(),
    roomOf = (id: string) => plan.rooms.find((room) => room.id === id)!,
    watch = plan.rooms.filter(({ factionId }) => factionId === "security");
  expect(watch.map(({ id }) => id).sort()).toEqual([
    "hq",
    "interview",
    "secoff",
    "security",
  ]);
  // Every faction in the plan has a paint, and a row that no district has.
  for (const room of plan.rooms) {
    const row = stationRoomRow(plan, room) % STATION_PALETTE_ROWS;
    if (!room.factionId) {
      expect(row).toBe(stationPaletteRow(plan, room.district));
      continue;
    }
    expect(stationKitFaction(room.factionId), room.id).toBeDefined();
    expect(row).toBeGreaterThanOrEqual(plan.districts.length);
    expect(row).toBeLessThan(STATION_OUTSIDE_ROW);
  }
  // Rooms of one faction in two districts can still be lit apart.
  expect(stationRoomRow(plan, roomOf("hq"))).not.toBe(
    stationRoomRow(plan, roomOf("security")),
  );
  expect(stationRoomRow(plan, roomOf("secoff"))).toBe(
    stationRoomRow(plan, roomOf("security")),
  );
  // The hull of a wing from another builder has a row of its own too (#924).
  const wings = TUMBE_PLAN.wings.map(({ id }) =>
    stationWingRow(TUMBE_PLAN, id),
  );
  expect(wings[0]).toBe(STATION_OUTSIDE_ROW);
  expect(new Set(wings).size).toBe(3);
  expect(
    TUMBE_PLAN.rooms.map((r) => stationRoomRow(TUMBE_PLAN, r)),
  ).not.toEqual(expect.arrayContaining([wings[1]]));
  // A faction without a paint wears the colours of the station.
  expect(
    stationRoomRow(plan, { district: "market", factionId: "nobody" }),
  ).toBe(stationPaletteRow(plan, "market"));

  const view = createStationView(scene, root, KEYSTONE);
  view.update({
    deck: 2,
    player: [134, 102],
    toCamera: [0, -1],
    people: [{ deck: 2, x: 134, y: 102 }],
    dt: Infinity,
  });
  const rowsOf = (id: string) => {
    const rows = new Set<number>();
    for (const mesh of view.rooms.node(id)!.getChildMeshes())
      if (mesh.name.includes(`station:${id}:`)) {
        const uv = mesh.getVerticesData("uv2") ?? [];
        for (let i = 1; i < uv.length; i += 2)
          rows.add(Math.floor(uv[i]! * STATION_TABLE_ROWS));
      }
    return [...rows];
  };
  for (const id of ["security", "atrium", "arrivals"])
    expect(rowsOf(id), id).toEqual([stationRoomRow(plan, roomOf(id))]);
  engine.dispose();
});

it("lights one power section by itself, with all that stands in it", () => {
  const { scene, engine } = setup();
  const { plan } = station(),
    { ofRoom } = stationSections(plan)!,
    blockOf = (id: string) => {
      const room = plan.rooms.find((r) => r.id === id)!;
      return Math.floor(stationRoomRow(plan, room) / STATION_PALETTE_ROWS);
    };
  // Rooms share a block exactly when they share a breaker.
  const breakers = new Map<number, Set<string>>();
  for (const [room, section] of ofRoom) {
    expect(blockOf(room), room).toBeGreaterThan(0);
    breakers.set(
      blockOf(room),
      (breakers.get(blockOf(room)) ?? new Set()).add(section),
    );
  }
  expect([...breakers.values()].every(({ size }) => size === 1)).toBe(true);
  expect(breakers.size).toBe(new Set(ofRoom.values()).size);

  // A kiosk has a paint of its own; it comes from the block of its room.
  const row = blockOf("row") * STATION_PALETTE_ROWS,
    kiosk = STATION_PAINT_SET_ROW + 2;
  const geometry = createStationGeometry(row + 1);
  geometry.mesh({
    slot: "primary",
    palette: kiosk,
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
  });
  const uv = geometry.build("kiosk", scene)!.getVerticesData("uv2")!;
  expect(Math.floor(uv[1]! * STATION_TABLE_ROWS)).toBe(row + kiosk);

  const materials = createStationMaterials(scene, plan);
  // The picture of a thing asks with the row of its own power section.
  const step = STATION_TABLE_ROWS / STATION_TABLE_BLOCKS;
  expect(materials.paint(0, 1)[0]).toBeGreaterThan(0);
  expect(materials.paint(0, 1 + 3 * step)).toEqual(materials.paint(0, 1));
  const tables = {
    paint: new Uint8Array(),
    lamps: new Uint8Array(),
  };
  for (const [name, texture] of [
    ["paint", materials.solid.albedoTexture],
    ["lamps", materials.solid.emissiveTexture],
  ] as const)
    vi.spyOn(texture as RawTexture, "update").mockImplementation((data) => {
      tables[name] = (data as Uint8Array).slice();
    });
  const block = (data: Uint8Array, id: string) => {
    const size = data.length / STATION_TABLE_BLOCKS;
    return data.slice(blockOf(id) * size, (blockOf(id) + 1) * size);
  };
  // Glass shares the paint table. Its opacity must stay independent of lamp flags.
  for (const material of [materials.solid, materials.clear]) {
    expect(material.albedoTexture!.hasAlpha).toBe(false);
    expect(material.needAlphaTesting()).toBe(false);
  }
  const checkLampMask = () => {
    const paint = block(tables.paint, "row"),
      lamps = block(tables.lamps, "row");
    let dark = 0;
    for (let i = 0; i < paint.length; i += 4) {
      if ((i / 4) % STATION_PALETTE_COLUMNS >= STATION_SLOTS.length) continue;
      if (paint[i + 3]) continue;
      dark++;
      if (lamps[i] || lamps[i + 1] || lamps[i + 2])
        throw new Error(`Missing lamp at texel ${i / 4}`);
    }
    return dark;
  };
  materials.light("ships", "mains");
  expect(checkLampMask()).toBeGreaterThan(0);
  const lit = { ...tables };
  materials.light("ships", "emergency");
  expect(checkLampMask()).toBeGreaterThan(0);
  for (const name of ["paint", "lamps"] as const) {
    expect(block(tables[name], "guns")).toEqual(block(lit[name], "guns"));
    expect(block(tables[name], "row")).not.toEqual(block(lit[name], "row"));
  }
  // Every paint in it is darker, not only those of the district.
  const [before, after] = [block(lit.paint, "row"), block(tables.paint, "row")];
  for (let i = 0; i < before.length; i++)
    if (
      i % 4 < 3 &&
      (i >> 2) % STATION_PALETTE_COLUMNS < STATION_SLOTS.length &&
      before[i]! > 8
    )
      expect(after[i]!).toBeLessThan(before[i]! * 0.5);
  materials.light("ships", "mains");
  expect(tables).toEqual(lit);
  // An alarm: the red swells over darker rooms, the others stay as they are, and all of it goes.
  const sum = (data: Uint8Array, part: number) =>
      data.reduce((n, v, i) => n + (i % 4 === part ? v : 0), 0),
    ships = new Set(["ships"]);
  materials.alarm(ships, { in: 1, level: 0 });
  expect(checkLampMask()).toBe(0);
  materials.alarm(ships, { in: 1, level: 1 });
  expect(checkLampMask()).toBe(0);
  const top = { ...tables };
  materials.alarm(ships, { in: 1, level: 0.3 });
  for (const name of ["paint", "lamps"] as const)
    expect(block(top[name], "guns")).toEqual(block(lit[name], "guns"));
  const own = block(lit.paint, "row"),
    low = block(tables.paint, "row");
  expect(sum(low, 0)).toBeLessThan(sum(own, 0) * 0.85);
  // Only the red moves: the plain light does not go up and down with it.
  expect(low).toEqual(block(top.paint, "row"));
  const [high, less] = [block(top.lamps, "row"), block(tables.lamps, "row")];
  expect(sum(high, 0)).toBeGreaterThan(sum(less, 0) * 1.5);
  expect(sum(high, 0)).toBeGreaterThan(sum(high, 2) * 3);
  materials.light("ships", "low");
  materials.alarm(ships, { in: 1, level: 0.7 });
  expect(checkLampMask()).toBe(0);
  materials.light("ships", "mains");
  materials.alarm(new Set(), { in: 0, level: 0 });
  expect(tables).toEqual(lit);
  engine.dispose();
});

it("draws the outside only for people who are not in it", () => {
  const { scene, engine } = setup();
  const roofs = stationRoofs(station()).map(({ room }) => room.id);
  // The roof of a landing bay lies over its upper storey.
  expect(roofs).toContain("v-P1-3");
  const camera = new FreeCamera("c", new Vector3(110, 200, -70), scene);
  const outside = createStationExteriors(scene, { glassFadeMs: 0 });
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  const near = () =>
    scene.meshes.filter((mesh) => mesh.isEnabled()).map(({ name }) => name);
  const show = (inside?: string) =>
    outside.update([pose], { x: 0, y: 0 }, inside, camera, 720);
  expect(show()).toBe(true);
  expect(show()).toBe(false);
  expect(near()).toContain("station-exterior:shell");
  expect(near()).not.toContain("station-exterior:far");
  outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
  show();
  expect(near()).not.toContain("station-exterior:roof:pad-bay-P1");
  // A floor lies under it, and it goes away with the roof back on.
  expect(near()).toContain("station:pad-bay-P1:floor");
  outside.setOpenRoofs("k", new Set());
  show();
  expect(near()).toContain("station-exterior:roof:pad-bay-P1");
  expect(near()).not.toContain("station:pad-bay-P1:floor");
  outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
  show();
  camera.position.y = 9000;
  camera.computeWorldMatrix();
  show();
  // The far version takes a few frames; the near one stands until then.
  expect(near()).toContain("station-exterior:shell");
  const far = "station-exterior:far";
  while (!scene.getMeshByName(far)) show();
  expect(near()).not.toContain(far);
  expect(show()).toBe(true);
  expect(near()).toEqual([far]);
  show("k");
  expect(near()).toEqual([]);
  outside.update([], { x: 0, y: 0 }, undefined, camera, 720);
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});

it("draws neither version of the outside over a shut hangar, at any zoom", () => {
  const { scene, engine } = setup(),
    camera = new FreeCamera("c", new Vector3(110, 200, -70), scene),
    outside = createStationExteriors(scene, { glassFadeMs: 0 }),
    pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 },
    room = station().plan.berths.find(({ id }) => id === "P1")!.hangar!;
  const show = (heightM: number, alone?: boolean) => {
    camera.position.y = heightM;
    camera.computeWorldMatrix();
    outside.setHangar(
      "k",
      alone === undefined
        ? undefined
        : { room, liftM: alone ? 14 : 5, alone, dark: alone },
    );
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    return scene.meshes
      .filter((mesh) => mesh.isEnabled())
      .map(({ name }) => name);
  };
  const [near, far] = ["station-exterior:shell", "station-exterior:far"];
  show(9000);
  while (!scene.getMeshByName(far)) show(9000);
  for (const [height, drawn] of [
    [9000, far],
    [200, near],
  ] as const) {
    // On the way down, below, at every other zoom there, and on the way up.
    expect(show(height)).toContain(drawn);
    expect(show(height, false)).toContain(drawn);
    for (const other of [height, 200, 9000, height]) {
      const below = show(other, true);
      expect(below).toContain(`station:${room}:floor`);
      expect(
        below.filter((name) => !name.startsWith(`station:${room}:`)),
      ).toEqual([]);
    }
    expect(show(height, false)).toContain(drawn);
    expect(show(height)).toContain(drawn);
  }
  outside.dispose();
  engine.dispose();
});

it("has its roofs in the far version too when it was built from far away", () => {
  const roofs = (x: number) => {
    const { scene, engine } = setup(),
      camera = new FreeCamera("c", new Vector3(x, 9000, 0), scene),
      outside = createStationExteriors(scene, { glassFadeMs: 0 }),
      pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
    camera.computeWorldMatrix();
    while (!scene.getMeshByName("station-exterior:far"))
      outside.update([pose], { x, y: 0 }, undefined, camera, 720);
    const n = scene.getMeshByName("station-exterior:far")!.getTotalVertices();
    outside.dispose();
    engine.dispose();
    return n;
  };
  expect(roofs(30_000)).toBe(roofs(0));
});

it("changes to the far version before the largest zoom, and back only well after", () => {
  const { scene, engine } = setup(),
    camera = new FreeCamera("c", new Vector3(110, 200, -70), scene),
    outside = createStationExteriors(scene, { glassFadeMs: 0 }),
    pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  camera.fov = 0.5;
  const widest = 650;
  // Half the height of the view, metres, on a screen of 1080 lines.
  const far = (zoom: number) => {
    camera.position.y = zoom / Math.tan(camera.fov / 2);
    camera.computeWorldMatrix();
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, 1080);
    return !!scene.getMeshByName("station-exterior:far")?.isEnabled(false);
  };
  while (!scene.getMeshByName("station-exterior:far")) far(300);
  let out = 300,
    back = widest;
  while (!far(out)) out += 5;
  expect(out).toBeLessThan(widest - 50);
  while (far(back)) back -= 5;
  expect(back).toBeLessThan(out - 50);
  outside.dispose();
  engine.dispose();
});

it("lets the roof of a hangar fade over the bay, and come back the same way", () => {
  const { scene, engine } = setup(),
    camera = new FreeCamera("c", new Vector3(110, 200, -70), scene),
    outside = createStationExteriors(scene, { glassFadeMs: 1000 }),
    pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  let now = 5000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const at = (ms: number) => {
      now = ms;
      return outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    },
    mesh = (name: string) => scene.getMeshByName(name)!;
  at(5000);
  const roof = mesh("station-exterior:roof:pad-bay-P1");
  outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
  at(6000);
  expect(roof.isEnabled()).toBe(true);
  expect(mesh("station:pad-bay-P1:floor").isEnabled()).toBe(true);
  expect(at(6400)).toBe(true);
  expect(roof.visibility).toBeCloseTo(0.6);
  // Turned back halfway, it goes on from there.
  outside.setOpenRoofs("k", new Set());
  at(6400);
  at(6600);
  expect(roof.visibility).toBeCloseTo(0.8);
  outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
  at(6600);
  at(7500);
  expect(roof.isEnabled()).toBe(false);
  expect(at(7600)).toBe(false);
  outside.setOpenRoofs("k", new Set());
  at(8000);
  at(9100);
  expect(roof.isEnabled()).toBe(true);
  expect(roof.visibility).toBe(1);
  expect(mesh("station:pad-bay-P1:floor").isEnabled()).toBe(false);
  // A station that comes into view with the hangar open shows it open.
  outside.update([], { x: 0, y: 0 }, undefined, camera, 720);
  outside.setOpenRoofs("k", new Set(["pad-bay-P1"]));
  at(10000);
  expect(mesh("station-exterior:roof:pad-bay-P1").isEnabled()).toBe(false);
  clock.mockRestore();
  outside.dispose();
  engine.dispose();
});

it("yields to the arrival budget between composing station fronts", () => {
  const station = stationStructure("keystone", 3)!;
  const work = stationFrontSteps(station, new Map(), new Set());
  const compose = vi.spyOn(facade, "composeFacade");
  try {
    for (;;) {
      const before = compose.mock.calls.length;
      const step = work.next();
      expect(compose.mock.calls.length - before).toBeLessThanOrEqual(1);
      if (step.done) {
        expect(step.value.length).toBeGreaterThan(1);
        expect(compose).toHaveBeenCalledTimes(step.value.length);
        break;
      }
    }
  } finally {
    compose.mockRestore();
  }
});

it("opens a bay two storeys high from its floor to its roof", () => {
  const { scene, engine } = setup(),
    { plan } = stationStructure("keystone", 3)!,
    compiled = stationStructure(plan.id, plan.revision)!,
    pads = plan.berths.filter(({ kind }) => kind === "pad");
  // Nothing crosses the mouth halfway up: only the beam at its very top does.
  const fronts = stationFronts(compiled, new Map(), new Set()),
    across = fronts.flatMap(({ elevationM, facade }) =>
      facade.parts.flatMap(({ id, over }) =>
        pads.some(({ room }) => room === over) && /mouth/.test(id)
          ? [elevationM]
          : [],
      ),
    );
  expect(new Set(across)).toEqual(new Set([plan.deckPitchM]));
  // Nothing stands on the fronts of the hangars, in the way of ships over them.
  const boxes = fronts.flatMap(({ elevationM, decks, facade }) =>
    elevationM === -2 * plan.deckPitchM && decks === 2
      ? facade.parts.filter(({ id }) => id.includes("crest"))
      : [],
  );
  expect(boxes).toEqual([]);
  // The roof belongs to the bay, not to the open storey under it.
  const outside = createStationExteriors(scene, { glassFadeMs: 0 }),
    camera = new FreeCamera("c", new Vector3(30, 200, 30), scene),
    names = () => {
      outside.update(
        [{ id: "k", planId: plan.id, planRevision: 3, x: 0, y: 0, heading: 0 }],
        { x: 0, y: 0 },
        undefined,
        camera,
        720,
      );
      return scene.meshes.filter((m) => m.isEnabled()).map(({ name }) => name);
    };
  for (const { room } of pads) {
    outside.setOpenRoofs("k", new Set());
    expect(names()).toContain(`station-exterior:roof:${room}`);
    outside.setOpenRoofs("k", new Set([room]));
    expect(names()).not.toContain(`station-exterior:roof:${room}`);
  }
  outside.dispose();
  engine.dispose();
});

it("covers the station with roofs once, and glass over the Atrium", () => {
  const roofs = stationRoofs(station()),
    covering = (x: number, y: number) =>
      roofs
        .filter(
          ({ rect }) =>
            x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3],
        )
        .map(({ room }) => room.id);
  for (let x = 0.5; x < 220; x += 3)
    for (let y = 0.5; y < 138; y += 3) {
      const built = station().plan.rooms.some(
        ({ rect }) => x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3],
      );
      expect(covering(x, y), `${x},${y}`).toHaveLength(built ? 1 : 0);
    }
  expect(covering(134, 80)).toEqual(["v-atrium"]);
});

it("shows the real room through open glass from near by, and glow from afar", () => {
  const { scene, engine } = setup();
  const camera = new FreeCamera("c", new Vector3(100, 90, -190), scene);
  const synced: string[][] = [];
  const outside = createStationExteriors(scene, {
    glassFadeMs: 0,
    crew: () => ({
      body: () => undefined,
      sync: (people) => void synced.push(people.map(({ id }) => id)),
      frame() {},
      meshes: () => [],
      dispose() {},
    }),
  });
  const pose = { ...KEYSTONE, x: 0, y: 0, heading: 0 };
  const from = (x: number, y: number) => {
    outside.update([pose], { x: 0, y: 0 }, undefined, camera, 720, { x, y });
    return scene.meshes
      .filter((mesh) => mesh.isEnabled())
      .map(({ name }) => name);
  };
  // The large cargo bay is open to space, so its room is always there.
  const rooms = (names: string[]) => [
    ...new Set(
      names
        .filter((name) => name.startsWith("station:"))
        .map((name) => name.split(":")[1]),
    ),
  ];
  let drawn = from(100, 200);
  expect([...outside.roomsSeen("k")]).toEqual([]);
  expect(drawn).toContain("station-exterior:glow:wharf");
  expect(rooms(drawn)).toEqual(["cargo"]);
  drawn = from(100, 160);
  expect(drawn).toContain("station-exterior:clear:wharf");
  expect(drawn).not.toContain("station-exterior:glow:wharf");
  expect(drawn).toContain("station:wharf:floor");
  expect(drawn).toContain("station:arrivals:floor");
  expect(drawn.some((name) => name.startsWith("station:security"))).toBe(false);
  // The whole view, station only, against the budget of 300.
  expect(drawn.length).toBeLessThan(140);
  outside.syncPeople([{ id: "ann", stationId: "k" } as never]);
  outside.syncPeople([]);
  expect(synced).toEqual([["ann"], []]);
  drawn = from(100, 200);
  expect(rooms(drawn)).toEqual(["cargo"]);
  engine.dispose();
});

it("puts the frame of the cargo bay on its open wall, with a head at each beam", () => {
  const { scene, root, engine } = setup();
  const calls: { part: string; clear?: boolean; beams: readonly number[] }[] =
      [],
    plain = createStationPieces().cargoBay,
    view = createStationView(scene, root, KEYSTONE, {
      pieces: {
        cargoBay(sink, spec) {
          calls.push(spec);
          expect(spec.length).toBe(46);
          expect(spec.depth).toBeCloseTo(12, 6);
          const [x0, y0, x1, y1] = spec.landing;
          expect(x0).toBeGreaterThanOrEqual(0);
          expect(y0).toBeGreaterThanOrEqual(0);
          expect(x1).toBeLessThanOrEqual(spec.length);
          expect(y1).toBeLessThanOrEqual(12);
          plain(sink, spec);
        },
      },
    });
  const see = (toCamera: [number, number]) => {
    view.update({
      deck: 2,
      player: [41, 138],
      toCamera,
      people: [],
      dt: Infinity,
    });
    return view.rooms
      .node("cargo")!
      .getChildMeshes()
      .filter(
        (mesh) => mesh.isEnabled() && mesh.name.includes("station:cargo:"),
      )
      .map((mesh) => [mesh.name, mesh.getTotalIndices()]);
  };
  // The mouth faces north: whole from the south, away when seen over it.
  const south = see([0, -1]);
  expect(
    calls.map(({ part, clear }) => (clear ? "field" : part)).sort(),
  ).toEqual(["field", "floor", "frame"]);
  expect(calls[0]!.beams).toHaveLength(4);
  const north = see([0, 1]);
  expect(south).not.toEqual(north);
  engine.dispose();
});

it("keeps a wall flat where the code of the room is printed on it", () => {
  const { scene, root, engine } = setup();
  const walls: StationWallSpec[] = [],
    view = createStationView(scene, root, KEYSTONE, {
      pieces: { wall: (_, spec) => void walls.push(spec) },
    });
  // In Weapons: "M2" on its north, east and west walls.
  view.update({
    deck: 2,
    player: [92, 96],
    toCamera: [0, -1],
    people: [],
    dt: Infinity,
  });
  const marked = walls.filter(({ low, plain }) => !low && plain?.length);
  expect(marked.length).toBeGreaterThanOrEqual(3);
  for (const { length, plain, seed, style } of marked)
    for (const [from, to] of plain!)
      for (const { id, at, length: n } of wallRun(length, seed!, style, plain))
        if (at < to && at + n > from) expect(id).toMatch(/^face\.wall\.\d/);
  view.dispose();
  engine.dispose();
});

it("puts no pilaster behind a small wall screen", () => {
  const { scene, root, engine } = setup();
  const flat: number[] = [],
    view = createStationView(scene, root, KEYSTONE, {
      pieces: {
        wall: (_, { low, plain }) =>
          void (low || flat.push(...(plain ?? []).map(([a, b]) => b - a))),
      },
    });
  // In the canteen one hangs on the east wall.
  view.update({
    deck: 3,
    player: [107, 71.8],
    toCamera: [0, -1],
    people: [],
    dt: Infinity,
  });
  expect(flat.some((width) => width > 1 && width < 1.5)).toBe(true);
  view.dispose();
  engine.dispose();
});

it("knows the face and material of an accepted hit on every deck", () => {
  const { scene, engine, root } = setup();
  const view = createStationView(scene, root, KEYSTONE);
  const seen = new Set<string>();
  let hits = 0,
    agreed = 0;
  for (const [number, deck] of view.station.decks) {
    const model = stationBeamModel(view.station, number, CLOSED_PASSAGES)!;
    const wanted = new Map<string, string>([
      ...deck.walls.map((w) => [w.id, w.glass ? "glass" : "wall"] as const),
      ...deck.openings.map(
        ({ id, kind }) =>
          [
            id,
            kind === "window" || kind === "glass" ? "glass" : "door",
          ] as const,
      ),
    ]);
    const crates = new Set(
      deck.blockers.filter((b) => b.kind.includes("crate")).map((b) => b.id),
    );
    for (const room of deck.rooms)
      for (let k = 0; k < 24; k++) {
        const from = [
          room.polygon.reduce((sum, p) => sum + p[0], 0) / room.polygon.length,
          room.polygon.reduce((sum, p) => sum + p[1], 0) / room.polygon.length,
        ] as [number, number];
        const angle = 0.13 + k * 0.2618,
          slope = k % 2 ? -0.05 : 0;
        const hit = castPrefabBeam(model, from, angle, 30, undefined, slope);
        const height = 1.3 + slope * hit.distanceM;
        if (hit.kind === "none" || hit.distanceM < 0.4 || height < 0.05)
          continue;
        // StationView alone mounts walls, doors and blocker boxes (not ways-kit stairs/lifts or furnish glass).
        if (
          hit.kind === "glass" &&
          /^(rail|stair|lift|case|divider|screen):/.test(hit.targetId)
        )
          continue;
        hits++;
        // Loose pieces stop no later than a shot at a wall does.
        if (wanted.has(hit.targetId))
          expect(
            view.wall(number, from, beamDirection(angle), 60),
          ).toBeLessThan(hit.distanceM + 1e-6);
        const face = view.surface(number, from, hit.point, height);
        if (!face) continue;
        expect(
          Math.sin(angle) * face.normal.x -
            Math.cos(angle) * face.normal.z +
            slope * face.normal.y,
        ).toBeLessThan(0);
        seen.add(face.material);
        const want =
          wanted.get(hit.targetId) ??
          (hit.kind === "glass"
            ? hit.targetId.startsWith("screen:")
              ? face.material
              : "glass"
            : crates.has(hit.targetId)
              ? "crate"
              : "machine");
        if (face.material === want) agreed++;
      }
  }
  expect(hits).toBeGreaterThan(300);
  expect(agreed / hits).toBeGreaterThan(0.97);
  for (const m of ["wall", "glass", "door"]) expect(seen).toContain(m);
  const [deck] = view.station.decks.keys();
  expect(view.surface(deck!, [0, 0], [0, 2], 0)).toMatchObject({
    material: "floor",
  });
  view.dispose();
  engine.dispose();
});

it("draws what hangs on a wall with that wall, so both are cut together", () => {
  const { scene, root, engine } = setup();
  const station = stationStructure("keystone", 3)!,
    materials = createStationMaterials(scene, station.plan);
  let hanging = 0;
  for (const [room, rows] of Object.entries(station.furnish!.rooms)) {
    const walls = stationFurnishWalls(station.furnish, room);
    if (!walls.size) continue;
    // Full walls are the only thing drawn in full detail before a player comes.
    const withWall: number[] = [],
      loose: number[] = [];
    createStationRoom(
      scene,
      root,
      station,
      room,
      createStationPieces({
        dress: (_solid, _clear, { row, far }) =>
          void (far ? loose : withWall).push(rows.indexOf(row)),
      }),
      materials,
    );
    expect(
      withWall.sort((a, b) => a - b),
      room,
    ).toEqual([...walls.keys()].sort((a, b) => a - b));
    expect(loose.length, room).toBe(rows.length - walls.size);
    hanging += walls.size;
  }
  expect(hanging).toBeGreaterThan(100);
  engine.dispose();
});

it("shows a whole deck to a camera that belongs to nobody, room by room", () => {
  const { engine, scene, root } = setup(),
    view = createStationView(scene, root, KEYSTONE),
    rooms = createStationOverview(view.station),
    [deck] = [...view.station.decks.values()].filter((d) => d.rooms.length > 5),
    at = deck!.rooms[0]!.polygon[0]!,
    all = rooms(deck!.deck, at, Infinity);
  expect(all.size).toBeGreaterThanOrEqual(deck!.rooms.length);
  expect(rooms(deck!.deck, at, Infinity)).toBe(all);
  expect(rooms(deck!.deck, at, 1).size).toBeLessThan(all.size);
  const frame = {
    ...{ deck: deck!.deck, player: at, toCamera: [1, 0] as [number, number] },
    ...{ people: [], dt: 0.1, rooms: all, overview: true, sudden: true },
  };
  let looks = 0;
  while (view.rooms.visible.size < all.size && ++looks < 500) {
    view.update(frame);
    // What is in view is always built.
    for (const id of view.rooms.visible)
      expect(view.rooms.node(id)).toBeTruthy();
  }
  expect([...view.rooms.visible].sort()).toEqual([...all].sort());
  view.dispose();
  engine.dispose();
});

it("culls off-frustum open rooms from active mesh candidates and restores them when in view", () => {
  const { engine, scene, root } = setup();
  const camera = new FreeCamera("cam", new Vector3(134, 15, -110), scene);
  camera.setTarget(new Vector3(134, 0, -90));
  scene.activeCamera = camera;
  const view = createStationView(scene, root, KEYSTONE);
  view.update({
    deck: 2,
    player: [134, 90],
    toCamera: [0, -1],
    people: [{ deck: 2, x: 134, y: 90 }],
    dt: Infinity,
  });
  scene.render();
  const visibleCount = scene.getActiveMeshCandidates().length;
  expect(visibleCount).toBeGreaterThan(0);
  // Point camera far away in the opposite direction so all open rooms leave the frustum
  camera.position.set(134, 15, 200);
  camera.setTarget(new Vector3(134, 15, 400));
  scene.render();
  const culledCount = scene.getActiveMeshCandidates().length;
  expect(culledCount).toBeLessThan(visibleCount);
  // Look back at the room: candidates return immediately
  camera.position.set(134, 15, -110);
  camera.setTarget(new Vector3(134, 0, -90));
  scene.render();
  expect(scene.getActiveMeshCandidates().length).toBe(visibleCount);
  view.dispose();
  engine.dispose();
});

it("keeps closed-room meshes on scene.meshes while excluding closed rooms from active candidates", () => {
  const { engine, scene, root } = setup();
  const camera = new FreeCamera("cam", new Vector3(134, 15, -110), scene);
  camera.setTarget(new Vector3(134, 0, -80));
  scene.activeCamera = camera;
  const view = createStationView(scene, root, KEYSTONE);
  view.update({
    deck: 2,
    player: [134, 80],
    toCamera: [0, -1],
    people: [{ deck: 2, x: 134, y: 80 }],
    dt: Infinity,
  });
  // Build adjacent closed rooms next door
  for (let i = 0; i < 200; i++) {
    view.update({
      deck: 2,
      player: [134, 80],
      toCamera: [0, -1],
      people: [{ deck: 2, x: 134, y: 80 }],
      dt: 0.1,
    });
  }
  const closedNode = root
    .getChildTransformNodes(true)
    .find((n) => n.name.startsWith("station-room:") && !n.isEnabled(false));
  expect(closedNode).toBeDefined();
  const openNode = view.rooms.node([...view.rooms.visible][0]!)!;
  // Closed room meshes stay registered on scene.meshes (none stripped by closing),
  // closed rooms are excluded from active candidates, and a walker reparented out
  // of a closed room into an open room remains on scene.meshes and is drawn.
  const inSceneClosed = closedNode!
    .getChildMeshes(false)
    .filter((m) => scene.meshes.includes(m));
  expect(inSceneClosed.length).toBeGreaterThan(0);
  const walker = CreateBox("npc-walker", { size: 1 }, scene);
  walker.parent = closedNode!;
  scene.render();
  expect(scene.meshes.includes(walker)).toBe(true);
  const whileClosed = scene.getActiveMeshCandidates();
  const closedCandSet = new Set<AbstractMesh>();
  for (let i = 0; i < whileClosed.length; i++)
    closedCandSet.add(whileClosed.data[i]!);
  expect(closedCandSet.has(walker)).toBe(false);
  for (const m of inSceneClosed) expect(closedCandSet.has(m)).toBe(false);
  walker.parent = openNode;
  scene.render();
  expect(scene.meshes.includes(walker)).toBe(true);
  const whileOpen = scene.getActiveMeshCandidates();
  const openCandSet = new Set<AbstractMesh>();
  for (let i = 0; i < whileOpen.length; i++)
    openCandSet.add(whileOpen.data[i]!);
  expect(openCandSet.has(walker)).toBe(true);
  view.dispose();
  engine.dispose();
});

it("keeps two-storey Keystone room and three-storey hangar unculled when viewing their upper storeys", () => {
  const { engine, scene, root } = setup();
  const camera = new FreeCamera("cam", Vector3.Zero(), scene);
  camera.fov = 0.5;
  scene.activeCamera = camera;
  const view = createStationView(scene, root, KEYSTONE);
  const keptForRoom = (roomId: string) => {
    const node = view.rooms.node(roomId)!;
    const roomMeshes = new Set(node.getChildMeshes(false));
    const cands = scene.getActiveMeshCandidates();
    let kept = 0;
    for (let i = 0; i < cands.length; i++)
      if (roomMeshes.has(cands.data[i]!)) kept++;
    return kept;
  };
  // 1) Two-storey Keystone atrium (deck 2, elevation 0, storeys=2 -> top 10 m):
  // look slightly upward at y=8.5 m so the floor (y=0) is below the frustum.
  view.update({
    deck: 2,
    player: [134, 80],
    toCamera: [0, -1],
    people: [{ deck: 2, x: 134, y: 80 }],
    dt: Infinity,
    rooms: new Set(["atrium"]),
    sudden: true,
  });
  camera.position.set(134, 9.5, -55);
  camera.setTarget(new Vector3(134, 9.0, -80));
  scene.render();
  expect(keptForRoom("atrium")).toBeGreaterThan(0);

  // 2) Three-storey hangar own-hangar-P1 (deck -1, elevation -15, storeys=3 -> top 0 m):
  // look horizontally at y=-1.5 m so the floor (-15 m) and single-storey top (-11 m) are below the frustum.
  view.update({
    deck: -1,
    player: [28, -3],
    toCamera: [0, -1],
    people: [{ deck: -1, x: 28, y: -3 }],
    dt: Infinity,
    rooms: new Set(["own-hangar-P1"]),
    sudden: true,
  });
  camera.position.set(28, -1.5, 22);
  camera.setTarget(new Vector3(28, -1.5, 3));
  scene.render();
  expect(keptForRoom("own-hangar-P1")).toBeGreaterThan(0);

  view.dispose();
  engine.dispose();
});
