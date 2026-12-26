import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { stationThingId } from "@sidereal/content/station-things";
import {
  CLOSED_PASSAGES,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RPG_BETA } from "../camera";
import { batchMachines } from "../conveyor/machine-batches";
import { createStationInspector } from "./inspect";
import { inspectModelFromVertexData } from "./inspect-model";
import { createStationView } from "./station-view";
import { createStationPieces } from "./pieces";
import type { StationVessel } from "./vessel";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

/** A player on deck 2 of Keystone, seen by the camera of the game. */
function stand(x: number, y: number, deck = 2) {
  const engine = new NullEngine({
    renderWidth: 1600,
    renderHeight: 900,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const ship = new TransformNode("ship", scene);
  const pieces = createStationPieces();
  const passages: StationPassages = CLOSED_PASSAGES;
  const view = createStationView(
    scene,
    ship,
    { id: "k", planId: "keystone", planRevision: 1 },
    { passages: () => passages, allPieces: pieces },
  );
  const camera = new ArcRotateCamera(
    "camera",
    Math.PI / 2,
    RPG_BETA,
    8 / Math.tan(0.25),
    new Vector3(x, 0.9, -y),
    scene,
  );
  camera.fov = 0.5;
  camera.target.y += view.station.decks.get(deck)!.elevationM;
  camera.getViewMatrix(true);
  view.update({
    deck,
    player: [x, y],
    toCamera: [0, -1],
    people: [],
    dt: Infinity,
  });
  // The cursor asks what was drawn.
  scene.render();
  const heard = new Map<string, (event: object) => void>();
  const canvas = {
    dataset: {} as Record<string, string>,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 1600,
      height: 900,
    }),
    addEventListener: (type: string, listener: (event: object) => void) =>
      heard.set(type, listener),
    removeEventListener: (type: string) => heard.delete(type),
  };
  const people: { id: string; x: number; y: number; z: number }[] = [];
  const machines: { id: string; meshes: Mesh[] }[] = [];
  let blocked = false,
    aiming = false,
    /** What is drawn is a ship and no station. */
    onShip = false,
    /** A camera of the station right under the cursor. */
    eye: { id: string; at: number; near: number; broken: boolean } | undefined,
    /** The large crate at the end of a production line, as its drawn box. */
    store: Mesh | undefined;
  const onChange = vi.fn(),
    onLost = vi.fn();
  let offers = (_: string) => true;
  const body = new TransformNode("body", scene),
    box = CreateBox("coat", { size: 0.5 }, scene);
  box.parent = body;
  const staff: { id: string; kiosk?: string }[] = [],
    served = new Set<string>();
  const vessel = {
    station: view,
    cameras: {
      cursor: () => eye,
      parts: () => [
        { mesh: box, instance: Matrix.Identity(), paint: new Float32Array(96) },
      ],
    },
    staff,
    staffBody: (id: string) =>
      served.has(id) ? { meshes: [box], front: body } : undefined,
    thingAt: (
      root: TransformNode,
      _deck: unknown,
      origin: Vector3,
      along: Vector3,
    ) => view.thingAt(root, deck, origin, along),
  } as unknown as StationVessel;
  const crew = { root: body };
  const inspector = createStationInspector(
    scene,
    canvas as unknown as HTMLCanvasElement,
    ship,
    {
      vessel: () => (onShip ? undefined : vessel),
      aboard: () => onShip,
      deckId: () => undefined,
      drones: { cursor: () => undefined, parts: () => undefined },
      crew: () => ({
        standing: () => people,
        body: (id) => (people.some((p) => p.id === id) ? { crew } : undefined),
      }),
      machines: () => machines,
      beltOrCrate: {
        pick: () => undefined,
        stores: () => (store ? ["line#ore"] : []),
        pickStore(ray, maxAt) {
          const at = store && ray.intersectsMesh(store).distance;
          return at && at < maxAt ? { id: "line#ore", at } : undefined;
        },
        model: (_sort, _id, into) =>
          inspectModelFromVertexData([
            {
              data: VertexData.ExtractFromMesh(store!),
              matrix: store!.computeWorldMatrix(true).multiply(into),
              tint: [1, 1, 1],
            },
          ]),
      },
      blocked: () => blocked,
      aiming: () => aiming,
      offers: (id) => offers(id),
      onLost,
      onChange,
    },
  );
  cleanup.push(() => {
    inspector.dispose();
    view.dispose();
    scene.dispose();
    engine.dispose();
  });
  const floorM = view.station.decks.get(deck)!.elevationM;
  const screen = (px: number, py: number, pz: number) => {
    const p = Vector3.Project(
      new Vector3(px, floorM + pz, -py),
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(1600, 900),
    );
    return { clientX: p.x, clientY: p.y };
  };
  let now = 0;
  return {
    view,
    scene,
    canvas,
    people,
    machines,
    staff,
    served,
    onChange,
    onLost,
    offer: (rule: typeof offers) => (offers = rule),
    inspector,
    screen,
    floorM,
    board: () => (onShip = true),
    block: (on: boolean) => (blocked = on),
    aim: (on: boolean) => (aiming = blocked = on),
    store: (next: Mesh) => (store = next),
    hang: (next: typeof eye) => (eye = next),
    outlined: () => scene.customRenderTargets.length,
    /** The first look at the room is over. */
    look() {
      while (!view.thingsReady(50));
    },
    point(at: { clientX: number; clientY: number }, pointerType = "mouse") {
      heard.get("pointermove")!({ ...at, pointerType });
      inspector.update((now += 16));
    },
    leave() {
      heard.get("pointerleave")!({});
      inspector.update((now += 16));
    },
    wait: (ms: number) => inspector.update((now += ms)),
  };
}
/** A closed door in a wall behind the player, and a point in front of it. */
function atDoor() {
  const s = stand(0, 0);
  const { decks } = s.view.station;
  const door = decks
    .get(2)!
    .openings.find(
      (o) =>
        o.kind === "sliding" && o.rooms.every((r) => r) && o.a[1] === o.b[1],
    )!;
  cleanup.splice(0).forEach((dispose) => dispose());
  const x = (door.a[0] + door.b[0]) / 2,
    y = door.a[1];
  const next = stand(x, y - 3);
  next.look();
  return { ...next, x, y, id: stationThingId("door", door.id) };
}

describe("looking at things on a station", () => {
  it("outlines what the mouse is on, and nothing once it leaves", () => {
    const s = atDoor();
    expect(s.outlined()).toBe(0);
    s.point(s.screen(s.x, s.y, 1.2));
    expect(s.inspector.state().hover).toBe(s.id);
    expect(s.canvas.dataset.prefabObject).toBe(s.id);
    expect(s.outlined()).toBe(1);
    // Nothing more is made while the mouse rests there.
    s.onChange.mockClear();
    s.wait(200);
    s.wait(200);
    expect(s.onChange).not.toHaveBeenCalled();
    s.leave();
    expect(s.canvas.dataset.prefabObject).toBe("");
    expect(s.outlined()).toBe(0);
  });
  it("outlines a camera only for who aims at it, and names it otherwise (#949)", () => {
    const s = atDoor(),
      at = s.screen(s.x, s.y, 1.2),
      eye = { id: "cam-1", at: 0.1, near: 0, broken: false };
    s.offer(() => false);
    s.hang(eye);
    s.point(at);
    expect(s.inspector.camera()).toBe("cam-1");
    expect(s.outlined()).toBe(0);
    s.aim(true);
    s.wait(200);
    expect(s.inspector.state().aimed).toBe(stationThingId("camera", "cam-1"));
    expect(s.outlined()).toBe(1);
    // It is no thing to use, so the pointer stays a crosshair.
    expect(s.canvas.dataset.prefabObject ?? "").toBe("");
    s.hang({ ...eye, broken: true });
    s.wait(200);
    expect(s.outlined()).toBe(0);
  });
  it("means the person who serves, not the whole kiosk around them (#915)", () => {
    const s = atDoor(),
      at = s.screen(s.x, s.y, 1.2),
      room = s.view.station.decks.get(2)!.openings[0]!.rooms[0]!;
    s.staff.push({ id: "k", kiosk: s.id, room, deck: -1 } as never);
    // Nobody is drawn there yet: the thing itself.
    expect(s.inspector.pick(at)).toBe(s.id);
    s.served.add("k");
    (s.view.rooms.visible as Set<string>).add(room);
    expect(s.inspector.pick(at)).toBe(stationThingId("staff", "k"));
    s.point(at);
    expect(s.inspector.state().hover).toBe(stationThingId("staff", "k"));
    expect(s.outlined()).toBe(1);
  });
  it("looks at a new room bit by bit, and hovers when that is done", () => {
    const s = stand(134, 118);
    expect(s.view.thingsReady(0)).toBe(false);
    s.point(s.screen(134, 118, 0));
    s.look();
    expect(s.view.thingsReady(0)).toBe(true);
  });
  it("stays out of the way while the weapon is up", () => {
    const s = atDoor();
    s.block(true);
    s.point(s.screen(s.x, s.y, 1.2));
    expect(s.outlined()).toBe(0);
    s.block(false);
    // The mouse did not move: it is asked again soon.
    s.wait(200);
    expect(s.inspector.state().hover).toBe(s.id);
  });
  it("selects by touch, without a hover", () => {
    const s = atDoor(),
      at = s.screen(s.x, s.y, 1.2);
    s.point(at, "touch");
    expect(s.inspector.state().hover).toBeUndefined();
    expect(s.inspector.pick(at)).toBe(s.id);
    s.inspector.select(s.id);
    s.wait(16);
    expect(s.inspector.state().selected).toBe(s.id);
    expect(s.outlined()).toBe(1);
    // A choice in space or on a ship is not for the station.
    s.inspector.select("prefab:other");
    s.wait(16);
    expect(s.outlined()).toBe(0);
  });
  it("outlines a thing where it stands", () => {
    const s = atDoor();
    s.inspector.select(s.id);
    s.wait(16);
    const mesh = s.scene.getMeshByName("station-thing-outlined")!;
    mesh.computeWorldMatrix(true);
    const { center } = mesh.getBoundingInfo().boundingBox,
      at = Vector3.TransformCoordinates(center, mesh.getWorldMatrix());
    expect(at.x).toBeCloseTo(s.x, 1);
    expect(-at.z).toBeCloseTo(s.y, 1);
    expect(at.y).toBeGreaterThan(s.floorM);
    // The scene itself does not draw it.
    expect(mesh.layerMask).toBe(0);
  });
  it("finds people before things, but not behind a wall", () => {
    const s = atDoor(),
      id = stationThingId("person", "mira");
    s.people.push({ id: "mira", x: s.x, y: s.y - 1, z: s.floorM });
    s.point(s.screen(s.x, s.y - 1, 1));
    expect(s.inspector.state().hover).toBe(id);
    expect(s.outlined()).toBe(1);
    // On the other side of the closed door.
    s.people[0]!.y = s.y + 2;
    s.point(s.screen(s.x, s.y + 2, 1));
    expect(s.inspector.state().hover).not.toBe(id);
    // Somebody who leaves takes the outline with them.
    s.people[0]!.y = s.y - 1;
    s.inspector.select(id);
    s.leave();
    expect(s.outlined()).toBe(1);
    s.people.length = 0;
    s.wait(16);
    expect(s.outlined()).toBe(0);
  });
  it("finds and outlines one machine of a line that is drawn as one (#1402)", () => {
    const s = atDoor();
    const root = new TransformNode("line", s.scene),
      steel = new PBRMaterial("steel", s.scene);
    for (const [id, dx] of [
      ["a", -0.8],
      ["b", 0.8],
    ] as const) {
      const box = CreateBox(id, { size: 0.6 }, s.scene);
      box.position.set(s.x + dx, s.floorM + 1, -(s.y - 1));
      box.parent = root;
      box.material = steel;
      s.machines.push({ id, meshes: [box] });
    }
    const together = batchMachines(
      s.scene,
      root,
      s.machines.map(({ meshes }) => ({ meshes, moves: () => false })),
    );
    // So the scene of the lines marks all it draws.
    for (const mesh of together.meshes)
      mesh.metadata = { ...mesh.metadata, role: "effect" };
    s.scene.render();
    // Nothing else here has something to offer.
    s.offer((id) => id.includes("machine"));
    for (const [id, dx] of [
      ["a", -0.8],
      ["b", 0.8],
    ] as const) {
      s.point(s.screen(s.x + dx, s.y - 1, 1));
      expect(s.inspector.state().hover).toBe(stationThingId("machine", id));
      expect(s.outlined()).toBe(1);
    }
    s.point(s.screen(s.x, s.y - 1, 1));
    s.wait(200);
    expect(s.inspector.state().hover).toBeUndefined();
  });
  it("outlines the large crate of a line only while it can be opened, here and aboard (#1732)", () => {
    for (const aboard of [false, true]) {
      const s = atDoor(),
        box = CreateBox("store", { size: 0.8 }, s.scene),
        id = stationThingId("store", "line#ore");
      box.position.set(s.x, s.floorM + 0.6, -(s.y - 1));
      s.store(box);
      s.scene.render();
      if (aboard) s.board();
      const on = s.screen(s.x, s.y - 1, 1);
      s.offer((thing) => thing === id);
      s.point(on);
      expect(s.inspector.state().hover).toBe(id);
      expect(s.outlined()).toBe(1);
      s.offer(() => false);
      s.wait(400);
      expect(s.inspector.state().hover).toBeUndefined();
      // A click still names it, in the next picture.
      s.scene.render();
      expect(s.inspector.pick(on)).toBe(id);
      cleanup.splice(0).forEach((dispose) => dispose());
    }
  });
  it("finds a machine built aboard a ship, where the ship finds its own things (#1536)", () => {
    const s = atDoor(),
      box = CreateBox("press", { size: 0.6 }, s.scene),
      id = stationThingId("machine", "press");
    box.position.set(s.x, s.floorM + 1, -(s.y - 1));
    box.material = new PBRMaterial("steel", s.scene);
    s.machines.push({ id: "press", meshes: [box] });
    s.scene.render();
    s.board();
    const on = s.screen(s.x, s.y - 1, 1),
      beside = s.screen(s.x + 1.5, s.y - 1, 1);
    s.point(on);
    expect(s.canvas.dataset.prefabObject).toBe(id);
    expect(s.inspector.pick(on)).toBe(id);
    // The doors and the rest are looked for by the ship itself, and what it
    // found under the cursor stays named when the machine is let go.
    expect(s.inspector.pick(beside)).toBeUndefined();
    s.canvas.dataset.prefabObject = "prefab:door";
    s.point(beside);
    s.wait(200);
    expect(s.inspector.state().hover).toBeUndefined();
    expect(s.canvas.dataset.prefabObject).toBe("prefab:door");
    s.inspector.select(id);
    s.wait(16);
    expect(s.inspector.state().selected).toBe(id);
  });
  it("outlines under the cursor only what has an action, and selects all", () => {
    const s = atDoor(),
      at = s.screen(s.x, s.y, 1.2);
    s.offer(() => false);
    s.point(at);
    expect(s.inspector.state().hover).toBeUndefined();
    expect(s.canvas.dataset.prefabObject ?? "").toBe("");
    expect(s.outlined()).toBe(0);
    // A click asks for the rest: what it is, who owns it.
    expect(s.inspector.pick(at)).toBe(s.id);
    s.inspector.select(s.id);
    s.wait(16);
    expect(s.outlined()).toBe(1);
    s.inspector.select(undefined);
    s.offer((id) => id === s.id);
    s.wait(200);
    expect(s.inspector.state().hover).toBe(s.id);
    // Too far away now: the tooltip is gone, and so is the line.
    s.offer(() => false);
    s.wait(200);
    expect(s.outlined()).toBe(0);
  });
  it("does not blink between two things in a row", () => {
    const s = atDoor();
    s.point(s.screen(s.x, s.y, 1.2));
    expect(s.inspector.state().hover).toBe(s.id);
    s.onChange.mockClear();
    // The gap between them, for three frames.
    for (let i = 0; i < 3; i++) s.point(s.screen(s.x, s.y - 2, 0));
    expect(s.inspector.state().hover).toBe(s.id);
    s.point(s.screen(s.x, s.y, 1.2));
    expect(s.onChange).not.toHaveBeenCalled();
    s.point(s.screen(s.x, s.y - 2, 0));
    s.wait(300);
    expect(s.inspector.state().hover).toBeUndefined();
  });
  it("lets go of a selected thing that is out of sight", () => {
    const s = atDoor();
    s.people.push({ id: "mira", x: s.x, y: s.y - 1, z: s.floorM });
    s.inspector.select(stationThingId("person", "mira"));
    s.wait(16);
    expect(s.outlined()).toBe(1);
    // Rows come and go for a moment: that alone ends nothing.
    s.people.length = 0;
    s.wait(300);
    expect(s.outlined()).toBe(0);
    expect(s.onLost).not.toHaveBeenCalled();
    s.wait(600);
    expect(s.onLost).toHaveBeenCalledOnce();
    s.wait(600);
    expect(s.onLost).toHaveBeenCalledOnce();
  });
  it("finds a thing on the deck below where it is drawn, not a storey higher", () => {
    // The report of #916: the door to the Proving Ground on deck 2, outlined from
    // the floor of deck 3 above it, seen through the hole of the Atrium.
    const s = stand(134, 50, 3),
      id = stationThingId("door", "atrium--lobby");
    s.look();
    const below = s.view.station.decks.get(2)!.elevationM - s.floorM;
    expect(s.view.rooms.visible.has("atrium")).toBe(true);
    for (let x = 129; x < 140; x++)
      for (const z of [0, 0.5, 1])
        expect(s.inspector.pick(s.screen(x, 60, z))).not.toBe(id);
    // What stands under the hole is found from up here.
    const tree = s.view.station.plan.fixtures.find((f) => f.id === "tree-127")!;
    expect(
      s.inspector.pick(s.screen(tree.at[0], tree.at[1], below + 0.3)),
    ).toBe(stationThingId("fixture", tree.id));
  });
});
