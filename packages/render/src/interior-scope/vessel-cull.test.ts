import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SHAPE_REVISION } from "@sidereal/content/ship-layout";
import { createShipGlowOccluders } from "../ship-glow-occluders";
import { hideRanges } from "../hidden-ranges";
import { createInteriorScope } from "./index";

const U = 32;
const tile = (id: string, x: number) => ({
  id,
  deckId: "deck",
  shape: "rectangle",
  revision: SHAPE_REVISION,
  vertices: [
    [x * U, 0],
    [(x + 4) * U, 0],
    [(x + 4) * U, 4 * U],
    [x * U, 4 * U],
  ],
  material: "deck.standard",
});
const cabin = (id: string, x: number) => ({
  id,
  deckId: "deck",
  name: id,
  type: "corridor",
  seed: [(x + 2) * U, 2 * U],
  boundaryIds: [],
  tileIds: ["t-" + id],
});
/** Three cabins in a row, 4 m each, with a door between a and b. */
const documentJson = JSON.stringify({
  layout: {
    decks: [{ id: "deck", order: 0 }],
    tiles: [tile("t-a", 0), tile("t-b", 4), tile("t-c", 8)],
    rooms: [cabin("a", 0), cabin("b", 4), cabin("c", 8)],
    partitions: [
      {
        id: "p",
        deckId: "deck",
        a: [4 * U, 0],
        b: [4 * U, 4 * U],
        seal: "design-sealed",
      },
    ],
    openings: [
      {
        id: "door",
        deckId: "deck",
        partitionId: "p",
        a: [4 * U, U],
        b: [4 * U, 3 * U],
        kind: "door",
        clearance: 16,
        sill: 0,
      },
    ],
    routes: [],
    nodes: [],
    fittings: [],
  },
});

let engine: NullEngine, scene: Scene, root: TransformNode;
/** One merged batch with a flat fitting of two triangles centred at each given x. */
function batch(name: string, at: number[], role = "equipment") {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  at.forEach((x, i) => {
    for (const [dx, dz] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ]) {
      positions.push(x + dx, 0.5, -2 + dz);
      normals.push(0, 1, 0);
    }
    indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const mesh = new Mesh(name, scene);
  Object.assign(new VertexData(), {
    positions,
    normals,
    indices: Uint32Array.from(indices),
  }).applyToMesh(mesh);
  mesh.parent = root;
  mesh.material = new PBRMaterial(name, scene);
  mesh.metadata = {
    role,
    authoredStudy: {
      materialKey: name,
      placementRanges: at.map((x, i) => ({
        object: `${name}-${x}`,
        piece: "crate",
        role,
        material: name,
        indexStart: i * 6,
        indexCount: 6,
      })),
    },
  };
  return mesh;
}
const triangles = (mesh: Mesh) =>
  mesh.isVisible ? mesh.subMeshes[0].indexCount / 3 : 0;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 10, 0), scene);
  root = new TransformNode("vessel", scene);
});
afterEach(() => engine.dispose());

const setup = (glowMasks: () => readonly Mesh[] = () => []) => {
  const setFittings = vi.fn();
  const scope = createInteriorScope(scene, {
    root,
    instanceId: "ship",
    deckId: "deck",
    documentJson,
    glowMasks,
    setFittings,
    cratePosition: (id) => [Number(id.split("-")[1]), 2],
  })!;
  const frame = (
    visibleRooms: string[] | undefined,
    x = 2,
    over: Partial<Parameters<typeof scope.frame>[0]> = {},
  ) =>
    scope.frame({
      scope: { instanceId: "ship", deckId: "deck", visibleRooms },
      interior: true,
      x,
      y: 2,
      dt: 0.1,
      ...over,
    });
  const settle = (visibleRooms: string[], x = 2) => {
    for (let i = 0; i < 12; i++) frame(visibleRooms, x);
  };
  return { scope, setFittings, frame, settle };
};

describe("drawing only the rooms a visitor is shown", () => {
  it("holds the glow masks from its first frame until their lists are whole again", () => {
    const mesh = batch("shared", [2, 6]);
    const calls: [boolean, number][] = [];
    const scope = createInteriorScope(scene, {
      root,
      instanceId: "ship",
      deckId: "deck",
      documentJson,
      glowMasks: () => [],
      holdGlowMasks: (on) => calls.push([on, triangles(mesh)]),
      setFittings: () => {},
    })!;
    const frame = (visibleRooms?: string[]) =>
      scope.frame({
        scope: visibleRooms && {
          instanceId: "ship",
          deckId: "deck",
          visibleRooms,
        },
        interior: true,
        x: 2,
        y: 2,
        dt: 0.1,
      });
    frame();
    frame(["a"]);
    frame(["a"]);
    expect(triangles(mesh)).toBe(2);
    expect(calls).toEqual([[true, 4]]);
    frame();
    expect(calls).toEqual([
      [true, 4],
      [false, 4],
    ]);
  });

  it("shortens shared batches and drops whole ones from the frame", () => {
    const shared = batch("shared", [2, 6, 10]);
    const far = batch("far", [6, 10]);
    const own = batch("own", [2]);
    const whole = [...shared.getIndices()!];
    const { frame, settle, scope } = setup();
    frame(["a"]);
    expect([shared, far, own].map(triangles)).toEqual([2, 0, 2]);
    expect(far.isVisible).toBe(false);
    // Picking and outlines keep reading the complete list.
    expect([...shared.getIndices()!]).toEqual(whole);
    frame(["a", "b"]);
    expect([shared, far, own].map(triangles)).toEqual([4, 2, 2]);
    expect(far.isVisible).toBe(true);
    settle(["a"]);
    expect([shared, far, own].map(triangles)).toEqual([2, 0, 2]);
    expect(scope.diagnostics()).toMatchObject({
      active: true,
      drawn: ["a"],
      hiddenMeshes: 1,
    });
  });

  it("keeps the rooms cut when a machine is taken away or put back", () => {
    const shared = batch("shared", [2, 6, 10]),
      upload = vi.spyOn(engine, "updateDynamicIndexBuffer"),
      { frame, settle } = setup(),
      who = {},
      /** The corners of the triangles with a surface that are drawn. */
      drawn = () => {
        const list = [...(upload.mock.lastCall![1] as Uint32Array)].slice(
          0,
          shared.subMeshes[0]!.indexCount,
        );
        return [...new Set(list)].map((i) => Math.floor(i / 4));
      },
      fittings = () => [...new Set(drawn())];
    frame(["a"]);
    // The one in the hidden room b goes, and comes back.
    hideRanges(shared, who, [{ indexStart: 6, indexCount: 6 }]);
    expect(fittings()).toEqual([0]);
    hideRanges(shared, who, []);
    expect(fittings()).toEqual([0]);
    // The one in the room that is shown: nothing of it, and nothing of the others.
    hideRanges(shared, who, [{ indexStart: 0, indexCount: 6 }]);
    expect(drawn()).toEqual([0]);
    frame(["a", "b"]);
    expect(drawn()).toEqual([0, 1, 1, 1, 1]);
    hideRanges(shared, who, []);
    settle(["a"]);
    expect(drawn()).toEqual([0, 0, 0, 0]);
  });

  it("adds a room without visiting the old triangles or restarting the cover", () => {
    const shared = batch("shared", [2, 6, 10]);
    const old = batch("plain", [6]);
    const { frame, scope, setFittings } = setup();
    frame(["a"]);
    frame(["a", "b"]);
    const previous = scope.diagnostics();
    const read = vi.spyOn(shared, "getVerticesData");
    old.dispose();
    const fresh = batch("known", [6, 10]);
    setFittings.mockClear();
    scope.extend();
    expect(scope.diagnostics().fading).toEqual(previous.fading);
    frame(["a", "b"]);
    expect(read).not.toHaveBeenCalled();
    expect(setFittings).toHaveBeenCalledOnce();
    expect([shared, fresh].map(triangles)).toEqual([4, 2]);
    expect(scope.diagnostics().batches).toBe(2);
    scope.refresh();
    frame(["a"]);
    expect(read).toHaveBeenCalled();
  });

  it("switches room lights off and on with their room", () => {
    const lamp = (x: number) => {
      const light = new PointLight(`lamp-${x}`, new Vector3(x, 2, -2), scene);
      light.parent = root;
      return light;
    };
    const near = lamp(2),
      far = lamp(6),
      outOfOrder = lamp(10);
    outOfOrder.setEnabled(false);
    const { frame, scope } = setup();
    frame(["a"]);
    expect([near, far, outOfOrder].map((l) => l.isEnabled())).toEqual([
      true,
      false,
      false,
    ]);
    frame(["a", "b", "c"]);
    // A lamp somebody else switched off is not ours to switch on.
    expect([near, far, outOfOrder].map((l) => l.isEnabled())).toEqual([
      true,
      true,
      false,
    ]);
    frame(["a"]);
    scope.dispose();
    expect(far.isEnabled()).toBe(true);
  });

  it("covers hidden rooms with one mesh and fades a room that opens", () => {
    batch("shared", [2, 6, 10]);
    const { frame } = setup();
    const covers = () =>
      scene.meshes
        .filter((m) => m.name.startsWith("room-cover"))
        .map((m) => m.name);
    frame(["a"]);
    expect(covers()).toEqual(["room-cover"]);
    frame(["a", "b"]);
    expect(covers().sort()).toEqual(["room-cover", "room-cover-fade:b"]);
    for (let i = 0; i < 4; i++) frame(["a", "b"]);
    expect(covers()).toEqual(["room-cover"]);
    frame(["a", "b", "c"]);
    for (let i = 0; i < 4; i++) frame(["a", "b", "c"]);
    expect(covers()).toEqual([]);
  });

  it("marks the shut doors of a live ship, whose openings have new ids", () => {
    batch("shared", [2, 6, 10]);
    const live = JSON.parse(documentJson);
    Object.assign(live.layout.openings[0], {
      id: "0d90c22f-69c0-4c2a-b2f8-226ac88bb5ac",
      kind: "passage",
    });
    const covers: (Mesh | undefined)[] = [];
    const scope = createInteriorScope(scene, {
      root,
      instanceId: "ship",
      deckId: "deck",
      documentJson: JSON.stringify(live),
      glowMasks: () => [],
      setFittings: () => {},
      onCover: (mesh) => covers.push(mesh),
    })!;
    const place = { instanceId: "ship", deckId: "deck" };
    const frame = (visibleRooms: string[]) =>
      scope.frame({
        scope: { ...place, visibleRooms },
        interior: true,
        x: 2,
        y: 2,
        dt: 0.1,
      });
    const red = (mesh: Mesh) => {
      const colours = mesh.getVerticesData("color")!;
      let corners = 0;
      for (let i = 0; i < colours.length; i += 4)
        if (colours[i] > 0.8 && colours[i + 1] < 0.5) corners++;
      return corners;
    };
    frame(["a"]);
    // One mark, on the door between the shown and the covered cabin.
    expect(red(covers.at(-1)!)).toBe(4);
    frame(["a", "b"]);
    expect(red(covers.at(-1)!)).toBe(0);
    // The halo mask never keeps a cover that is gone.
    const last = covers.at(-1)!;
    scope.dispose();
    expect(covers.at(-1)).toBeUndefined();
    expect(last.isDisposed()).toBe(true);
  });

  it("gives the whole ship back untouched when the scope ends", () => {
    const shared = batch("shared", [2, 6, 10]);
    const far = batch("far", [6, 10]);
    const before = scene.meshes.length;
    const { frame, setFittings } = setup();
    frame(["a"]);
    // Became the owner while aboard.
    expect(frame(undefined, 2, { scope: undefined })).toBe(true);
    expect([shared, far].map(triangles)).toEqual([6, 4]);
    expect(setFittings).toHaveBeenLastCalledWith(undefined);
    expect(scene.meshes.length).toBe(before);
    // And nothing more happens for an owner, frame after frame.
    expect(frame(undefined, 2, { scope: undefined })).toBe(false);
  });

  it("opens the hull view whole and starts over on the way back in", () => {
    const shared = batch("shared", [2, 6]);
    const { frame, scope } = setup();
    frame(["a", "b"]);
    frame(undefined, 2, { interior: false });
    expect(triangles(shared)).toBe(4);
    frame(["a"]);
    expect(scope.diagnostics().fading).toEqual({});
    expect(triangles(shared)).toBe(2);
  });

  it("does not believe an answer about another ship or deck", () => {
    const shared = batch("shared", [2, 6]);
    const { frame } = setup();
    frame(["a", "b"], 2, {
      scope: { instanceId: "old", deckId: "deck", visibleRooms: ["a", "b"] },
    });
    expect(triangles(shared)).toBe(2);
  });

  it("tells doors and buttons which side is drawn", () => {
    batch("shared", [2, 6, 10]);
    const { frame, setFittings } = setup();
    frame(["a"]);
    const shown = setFittings.mock.lastCall![0];
    expect(shown(4, 2)).toBe(true);
    expect(shown(8, 2)).toBe(false);
  });

  it("keeps people, items and crates until their room is covered", () => {
    batch("shared", [2, 6, 10]);
    const { frame, scope } = setup();
    const mate = { id: "mate", localX: 6, localY: 2 };
    const near = { id: "near", localX: 2, localY: 2 };
    const crate = { id: "crate-6" };
    const place = { instanceId: "ship", deckId: "deck" };
    const rows = (visibleRooms: string[], far: boolean) =>
      scope.rows({
        interiorScope: { ...place, visibleRooms },
        crewmates: far ? [near, mate] : [],
        groundItems: far ? [mate] : [],
        shipCargoContainers: far ? [crate] : [],
      });
    frame(["a", "b"]);
    rows(["a", "b"], true);
    // The server withholds the room and its rows together.
    const held = rows(["a"], false);
    expect(held.crewmates).toEqual([mate]); // `near` really left the open room.
    expect(held.groundItems).toEqual([mate]);
    expect(held.shipCargoContainers).toEqual([crate]);
    for (let i = 0; i < 12; i++) frame(["a"]);
    const gone = rows(["a"], false);
    expect(gone.crewmates).toEqual([]);
    expect(gone.shipCargoContainers).toEqual([]);
  });

  it("redraws the glow mask when equal-size room cuts exchange walls and on restore", () => {
    const mesh = batch("shared", [2, 6]);
    const layer = new GlowLayer("glow", scene);
    const glow = createShipGlowOccluders(scene, root, layer, true);
    glow.set([mesh]);
    const { settle, frame } = setup(() => glow.proxies);
    const mask = glow.proxies[0];
    const draw = () => layer.mainTexture._shouldRender();
    try {
      settle(["a"]);
      expect(triangles(mask)).toBe(2);
      expect(draw()).toBe(true);
      expect(draw()).toBe(false);
      settle(["b"], 6);
      expect(triangles(mask)).toBe(2);
      expect(draw()).toBe(true);
      expect(draw()).toBe(false);
      frame(undefined, 6, { scope: undefined });
      expect(triangles(mask)).toBe(4);
      expect(draw()).toBe(true);
    } finally {
      glow.dispose();
    }
  });

  it("shortens the merged glow masks without rebuilding them", () => {
    const shared = batch("shared", [2, 6, 10]);
    const far = batch("far", [6, 10]);
    const layer = new GlowLayer("glow", scene);
    const glow = createShipGlowOccluders(scene, root, layer);
    glow.set([shared, far]);
    const masks = glow.proxies;
    expect(masks).toHaveLength(1);
    const { frame } = setup(() => glow.proxies);
    frame(["a"]);
    expect(triangles(masks[0])).toBe(2);
    glow.update();
    expect(glow.proxies).toBe(masks);
    frame(["a", "b"]);
    expect(triangles(masks[0])).toBe(6);
    glow.update();
    expect(glow.proxies).toBe(masks);
    glow.dispose();
  });

  it("culls roomCullWhole thin-instanced equipment meshes when their room is hidden", () => {
    const mesh = batch("thin-fan", [6]);
    const mat = new Float32Array(16);
    mat[0] = mat[5] = mat[10] = mat[15] = 1;
    mesh.thinInstanceSetBuffer("matrix", mat, 16, false);
    mesh.metadata = { ...mesh.metadata, roomCullWhole: true };
    const { frame } = setup();
    frame(["a"]);
    expect(mesh.isVisible).toBe(false);
    frame(["a", "b"]);
    expect(mesh.isVisible).toBe(true);
  });

  it("does nothing on a deck without rooms", () => {
    expect(
      createInteriorScope(scene, {
        root,
        instanceId: "ship",
        deckId: "deck",
        documentJson: "{}",
        glowMasks: () => [],
        setFittings: () => {},
      }),
    ).toBeUndefined();
  });
});
