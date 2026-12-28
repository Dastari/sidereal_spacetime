import { clip, indexSurface } from "./hole-surface";
import { expect, test, vi } from "vitest";
import type { Message } from "../structure/work";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { createShipWoundLayer, hullOutward } from "./ship-wounds";

const doc = prefabById("fed.s.wren")!,
  catalog = prefabComponentCatalogFor("ship-components-v1@4");

/** Each look is a picture of its own: surfaces are found and pieces cut a little in each. */
function testScene() {
  const scene = new Scene(new NullEngine());
  let picture = 0;
  scene.getFrameId = () => picture++;
  return scene;
}

test("the wounds of all ships are instances of the same meshes and follow the row", () => {
  const scene = testScene();
  const ships = [0, 40].map((x) => {
    const root = new TransformNode("ship", scene);
    root.position.x = x;
    const hull = MeshBuilder.CreateBox("hull", { size: 7, height: 5 }, scene);
    hull.parent = root;
    return createShipWoundLayer(scene, root, doc, catalog, {
      exteriorOnly: true,
    });
  });
  const row = "55,31 -56,-1|turret";
  for (const ship of ships) {
    expect(ship.set(row, 0)).toBe(true);
    // A few looks for the surface of each hole; then everything stands and the picture can rest.
    let frames = 0;
    while (ship.set(row, 16) && frames < 100) frames++;
    expect(frames).toBeLessThan(20);
  }
  const wounds = () =>
    scene.meshes.filter((m) => m.name.startsWith("ship-wounds:"));
  expect(wounds()).toHaveLength(6);
  expect(
    new Set(wounds().map((m) => (m as InstancedMesh).sourceMesh)).size,
  ).toBe(2);
  // The hull is a box of 3.5 m to each side; the hole lies on it, not inside or beside it.
  const hole = wounds().find((m) => m.name.includes("hole:3.4"))!;
  expect(hole.position.x).toBeGreaterThan(2.9);
  expect(hole.position.x).toBeLessThan(3.8);

  // A part that breaks before one's eyes throws pieces, and they go away.
  ships[0]!.set(row + ",rad-a", 100);
  expect(wounds().length).toBeGreaterThan(8);
  ships[0]!.set(row + ",rad-a", 10_000);
  expect(wounds()).toHaveLength(7);
  // Mended.
  expect(ships[0]!.set("", 10_016)).toBe(true);
  expect(wounds()).toHaveLength(3);
  scene.dispose();
});

test("one sees into a room that has lost its air, not into one that only leaks", () => {
  const scene = testScene(),
    root = new TransformNode("ship", scene),
    hull = MeshBuilder.CreateBox("hull", { size: 7, height: 5 }, scene);
  hull.parent = root;
  const layer = createShipWoundLayer(scene, root, doc, catalog, {
      exteriorOnly: true,
    }),
    rooms = (row: string) => {
      for (let i = 0; i < 40; i++) layer.set(row, i * 16);
      return scene.meshes.filter(({ name }) => name === "ship-open-room")
        .length;
    },
    three = "55,31 55,36 55,41";
  expect(rooms(three)).toBe(0);
  expect(rooms(three + " 55,46")).toBe(1);
  // Also from straight above: each hole tears the edge of the roof.
  expect(scene.meshes.filter((m) => m.name.endsWith(":bite"))).toHaveLength(4);
  // From far it has another hull, and a lost ship is torn in its own way.
  layer.setHull("proxy");
  expect(rooms(three + " 55,46")).toBe(0);
  layer.setHull("full");
  expect(rooms(three + " 55,46")).toBe(1);
  expect(rooms(three + " 55,46||x")).toBe(0);
  // Mended, and nothing of it stays, not even when the next hit came while it was made.
  for (let frames = 1; frames < 30; frames++) {
    for (let i = 0; i < frames; i++) layer.set(three + " 55,46", i * 16);
    for (let i = 0; i < frames; i++) layer.set(three + " 55,46 55,50", i * 16);
    layer.set("", 1);
    expect(
      scene.meshes.filter((m) => /open-room$|:bite$/.test(m.name)),
    ).toEqual([]);
  }
  scene.dispose();
});

test("a hole looks out of the hull, also where two outlines touch", () => {
  const hull = prefabEvaModel(doc, catalog);
  expect(hullOutward(hull, [3.45, 1])).toEqual([1, 0]);
  expect(hullOutward(hull, [-3.45, 1])).toEqual([-1, 0]);
  const [x, y] = hullOutward(hull, [2.5, 5]);
  expect(x).toBeGreaterThan(0.5);
  expect(y).toBeGreaterThan(0.5);
});

test("a hole made in the simple hull of a far ship lies on the full hull when the ship is near", () => {
  const scene = testScene(),
    root = new TransformNode("ship", scene);
  const [far, near] = [9, 7].map((size) => {
    const hull = MeshBuilder.CreateBox("hull", { size, height: 8 }, scene);
    hull.parent = root;
    return hull;
  });
  const layer = createShipWoundLayer(scene, root, doc, catalog, {
    exteriorOnly: true,
  });
  const show = (hull: "full" | "proxy") => {
    far!.setEnabled(hull === "proxy");
    near!.setEnabled(hull === "full");
    layer.setHull(hull);
    for (let i = 0; i < 20; i++) layer.set("55,31", i);
    const holes = scene.meshes.filter((m) => m.name.includes(":hole:"));
    expect(holes).toHaveLength(1);
    return holes[0]!.position.x;
  };
  const away = show("proxy"),
    close = show("full");
  expect(away).toBeGreaterThan(close + 0.8);
  expect(show("proxy")).toBeCloseTo(away);
  scene.dispose();
});

test("a lost ship throws pieces of its hull, and whoever comes later sees it torn as well", () => {
  const scene = testScene(),
    ship = () => {
      const root = new TransformNode("ship", scene),
        hull = MeshBuilder.CreateBox("hull", { size: 30, height: 5 }, scene);
      hull.parent = root;
      hull.material = new PBRMaterial("armour", scene);
      return createShipWoundLayer(scene, root, doc, catalog, {
        exteriorOnly: true,
      });
    },
    count = (part: string) =>
      scene.getNodes().filter(({ name }) => name.includes(part)).length;
  const seen = ship();
  seen.set("", 0);
  seen.set("||x", 100);
  let most = 0;
  for (let now = 116; now < 6000; now += 50) {
    seen.set("||x", now);
    most = Math.max(most, count("ship-slab") ? count(":piece") : 0);
  }
  expect(most).toBeGreaterThan(3);
  for (let now = 6000; now < 24_000; now += 100) seen.set("||x", now);
  expect(count(":piece")).toBe(0);
  // The hull itself is torn there: no covers over the places any more.
  const torn = () =>
    scene.meshes.filter((m) => m.name.endsWith(":torn") && m.isEnabled());
  expect(count(":gap:")).toBe(0);
  expect(torn()).toHaveLength(1);
  // The same ship for somebody who was not there.
  const late = ship();
  for (let now = 24_000; now < 26_000; now += 16) late.set("||x", now);
  expect(count(":piece")).toBe(0);
  expect(torn()).toHaveLength(2);
  scene.dispose();
});

test("empty sockets vary by mount and keep their shape and turn across views", () => {
  const scene = testScene();
  const arrangement = (lost: string[]) => {
    const root = new TransformNode("ship", scene);
    const layer = createShipWoundLayer(
      scene,
      root,
      prefabById("fed.s.sentinel")!,
      catalog,
      { exteriorOnly: true, hide: () => true },
    );
    layer.set("|" + lost.join(","));
    return root
      .getChildMeshes()
      .filter((m) => m.name.includes(":lost:"))
      .map((m) => {
        const frame = (m as InstancedMesh).sourceMesh;
        // No torn rail sticks out beyond the edges of the base plate.
        const { minimum, maximum } = frame.getBoundingInfo().boundingBox;
        expect([minimum.x, minimum.z, maximum.x, maximum.z]).toEqual([
          -0.5, -0.5, 0.5, 0.5,
        ]);
        return [m.name, frame.name, m.rotationQuaternion!.asArray()];
      })
      .sort();
  };
  const lost = ["turret-e", "turret-s", "turret-w", "turret-n", "sensor"];
  const first = arrangement(lost);
  expect(first).toHaveLength(5);
  expect(new Set(first.map(([, mesh]) => mesh)).size).toBe(3);
  expect(
    new Set(first.map(([, , turn]) => JSON.stringify(turn))).size,
  ).toBeGreaterThan(1);
  expect(arrangement(lost.reverse())).toEqual(first);
  scene.dispose();
});

test("a salvo keeps its searches, but repair and disposal discard late replies", () => {
  const messages: Message[] = [];
  let worker!: Delayed;
  class Delayed {
    constructor() {
      worker = this;
    }
    postMessage(msg: Message) {
      messages.push(structuredClone(msg));
    }
    onmessage!: (e: unknown) => void;
    onerror!: () => void;
    terminate = vi.fn();
    reply() {
      const { id, request } = messages.shift()!;
      if (request.kind !== "surface") throw Error("expected a surface search");
      this.onmessage({
        data: {
          id,
          value: { spot: { at: request.probe.fallback, normal: [0, 1, 0] } },
        },
      });
    }
  }
  vi.stubGlobal("location", { search: "?structureWorker=1" });
  vi.stubGlobal("Worker", Delayed);
  const scene = testScene();
  try {
    const make = () => {
      const root = new TransformNode("ship", scene);
      MeshBuilder.CreateBox("hull", { size: 7, height: 5 }, scene).parent =
        root;
      const layer = createShipWoundLayer(scene, root, doc, catalog, {
        exteriorOnly: true,
      });
      return {
        layer,
        count: () =>
          root.getChildMeshes().filter((m) => m.name.includes(":hole:")).length,
        step: (row: string) => {
          for (let n = 0; n < 20; n++) layer.set(row, 1);
        },
      };
    };
    const one = make(),
      two = make();
    one.step("55,31|");
    two.step("55,31|");
    one.step("55,31 55,36|");
    expect(messages.length).toBe(2);
    worker.reply();
    expect(one.count()).toBe(0);
    one.step("55,31 55,36|");
    expect(one.count()).toBe(1);
    two.layer.dispose();
    worker.reply();
    one.step("");
    worker.reply();
    one.step("");
    expect([one.count(), two.count()]).toEqual([0, 0]);
    one.step("55,31|");
    worker.onerror();
    one.step("55,31|");
    expect(one.count()).toBe(1);
    one.layer.dispose();
  } finally {
    scene.dispose();
    vi.unstubAllGlobals();
  }
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

test("surface blocks skip distant triangles without moving the cut at a shared edge", () => {
  const positions = new Float32Array([
    3, 0, 0, 4, 0, 0, 4, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 1,
  ]);
  const indices = Array.from({ length: 101 }, (_, i) =>
    i < 100 ? [0, 1, 2] : [3, 4, 5],
  ).flat();
  const blocks = indexSurface({ positions, indices, matrix: [] });
  let reads = 0;
  const inspect = new Proxy(indices, {
    get(target, k, r) {
      if (k !== "length") reads++;
      return Reflect.get(target, k, r);
    },
  });
  const planes = [
    [1, 0, 0, 0],
    [-1, 0, 0, 1],
  ];
  const all = clip(positions, indices, planes).next();
  expect(all.value).toHaveLength(1);
  expect(clip(positions, inspect, planes, blocks).next()).toEqual(all);
  expect(reads).toBe(3);
});
