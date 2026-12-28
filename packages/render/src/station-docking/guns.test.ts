import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gunKitPiece, turretFor, type GunKitNode } from "../gun-kit";
import * as origins from "../station-gun-origins";
import { stationGunOrigins } from "../station-gun-origins";
import { createStationGuns } from "./guns";

let engine: NullEngine, scene: Scene, root: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  root = new TransformNode("station", scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
const box = async (_: Scene, id: string) => {
  const nodes: GunKitNode[] = id.startsWith("mount.")
    ? ["frame"]
    : ["yaw", "barrel"];
  return new Map(
    nodes.map((node): [GunKitNode, Mesh] => {
      const mesh = MeshBuilder.CreateBox(`${id}:${node}`, {}, scene);
      mesh.isVisible = false;
      return [node, mesh];
    }),
  );
};
const settle = () => new Promise((done) => setTimeout(done));
const id = "gun-4-laser";
const node = (name: string) =>
  scene.getTransformNodeByName(`station-gun:${id}:${name}`)!;
const turn = () => node("yaw").rotation.y;
const none = new Set<string>();
const make = (load = box) =>
  createStationGuns(scene, root, plan, "federation", load);
/** Looks of the copies that are drawn, and how many. */
const looks = () => {
  const out = new Map<string, number>();
  for (const mesh of scene.meshes)
    if (mesh.isAnInstance && mesh.isEnabled(false)) {
      const look = mesh.name.split(":").at(-1)!;
      out.set(look, (out.get(look) ?? 0) + 1);
    }
  return Object.fromEntries(out);
};

it("puts a gun and its ring on every mount, and takes all of it away", async () => {
  const guns = make();
  expect(guns.update(0, false)).toBe(false);
  await settle();
  expect(guns.update(0.05, false)).toBe(true);
  expect(guns.update(0.1, false)).toBe(false);
  // Seven arms with three weapons of three parts, ring, body and barrels.
  expect(looks()).toEqual({ idle: 63 });
  // Their shader is that of the mesh they copy: it has to know the dots of the fade.
  for (const mesh of scene.meshes)
    if (mesh instanceof InstancedMesh)
      expect(mesh.sourceMesh.metadata.appears).toBe(true);
  guns.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(
    scene.textures.filter(({ name }) => name.startsWith("gun-")),
  ).toHaveLength(0);
});

it("keeps same-size station rings on their own gun's palette", async () => {
  const sample = stationGunOrigins(plan).get(id)!;
  const spy = vi.spyOn(origins, "stationGunOrigins").mockReturnValueOnce(
    new Map([
      ["warm", { ...sample, component: "plasma-turret.t5.md" }],
      ["standard", { ...sample, component: "autocannon.md" }],
    ]),
  );
  const guns = make();
  spy.mockRestore();
  await settle();
  guns.update(0, false);
  const palette = (gun: string) => {
    const copies = scene.meshes.filter(
      (m) => m.isAnInstance && m.name.startsWith("station-gun:" + gun + ":"),
    );
    expect(copies).toHaveLength(3);
    expect(new Set(copies.map((m) => m.material)).size).toBe(1);
    return copies[0].material;
  };
  expect(palette("warm")).not.toBe(palette("standard"));
  guns.dispose();
  expect(scene.materials).toHaveLength(0);
});

it("lights its lamps by what it does", async () => {
  const guns = make();
  await settle();
  guns.update(0, false);
  guns.aim(new Set([id]), new Map([[id, 0.5]]), 0);
  guns.update(0.05, false);
  expect(looks()).toEqual({ idle: 60, firing: 3 });
  expect(node("barrel").position.z).toBeGreaterThan(0);
  for (let t = 0.1; t < 2; t += 0.05) guns.update(t, false);
  expect(looks()).toEqual({ idle: 60, tracking: 3 });
  expect(node("barrel").position.z).toBe(0);
  const pointed = turn();
  // Without power all lamps go out, the barrels sink and the gun stays where it looks.
  for (let t = 2; t < 14; t += 0.05) guns.update(t, false, false);
  expect(looks()).toEqual({ off: 63 });
  expect(node("pitch").rotation.x).toBeLessThan(-0.1);
  expect(turn()).toBe(pointed);
  for (let t = 14; t < 20; t += 0.05) guns.update(t, false);
  expect(looks()).toEqual({ idle: 63 });
  expect(node("pitch").rotation.x).toBe(0);
  expect(turn()).toBeCloseTo(0, 2);
});

it("goes with the roof it stands on, and with the platform of its strut", async () => {
  const guns = make(),
    drawn = (seen: "all" | "struts" | "none") => {
      guns.update(0, false, true, seen);
      return scene.transformNodes.filter(
        (node) => node.name.endsWith(":frame") && node.isEnabled(false),
      ).length;
    };
  await settle();
  // Seven batteries of three guns; one of them stands on a strut.
  expect(drawn("all")).toBe(21);
  expect(drawn("struts")).toBe(3);
  expect(drawn("none")).toBe(0);
  expect(drawn("all")).toBe(21);
  guns.dispose();
});

it("leaves nothing behind when the station goes before its models arrive", async () => {
  const guns = make();
  guns.dispose();
  await settle();
  expect(scene.meshes).toHaveLength(0);
});

it("turns a gun the short way to its target, and back after the fight", async () => {
  const guns = make();
  await settle();
  guns.update(0, false);
  guns.aim(none, new Map([[id, 2 * Math.PI - 0.5]]), 0);
  for (let t = 0; t <= 1; t += 0.05) guns.update(t, false);
  expect(turn()).toBeCloseTo(-0.5, 2);
  for (let t = 1; t <= 16; t += 0.05) guns.update(t, false);
  expect(turn()).toBeCloseTo(0, 2);
  // Without motion it simply looks there.
  guns.aim(none, new Map([[id, 1]]), 16);
  guns.update(16.05, true);
  expect(turn()).toBeCloseTo(1);
});

it("has a model, a ring and muzzles for every weapon of Keystone", () => {
  const components = new Set(
    [...stationGunOrigins(plan).values()].map((o) => o.component),
  );
  expect(components.size).toBe(3);
  for (const component of components) {
    expect(gunKitPiece(component), component).toBeDefined();
    expect(turretFor(component), component).toBeDefined();
  }
  for (const { sockets, y, tip, deck } of stationGunOrigins(plan).values()) {
    expect(sockets[0]!.y).toBe(y);
    expect(y).toBeGreaterThan(deck + 0.375);
    expect(sockets[0]!.z).toBeCloseTo(-tip);
  }
});
