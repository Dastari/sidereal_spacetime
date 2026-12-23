import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { Scene } from "@babylonjs/core/scene";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { afterEach, expect, it, vi } from "vitest";
import { createStationView } from "../station/station-view";
import { attachStationShops } from "./attach";

const hired = vi.hoisted((): string[] => []);
vi.mock("./keeper", () => ({
  createShopKeepers: () => ({
    stand: async (shop: string) => void hired.push(shop),
    wear: async () => undefined,
    dispose() {},
  }),
}));
afterEach(() => vi.restoreAllMocks());

it("fills the shop the player looks into, and nothing they cannot see", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("station", scene);
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    async () => {
      const asset = new AssetContainer(scene);
      const body = MeshBuilder.CreateBox("body", { size: 0.2 }, scene);
      scene.removeMesh(body);
      asset.meshes.push(body);
      return asset;
    },
  );
  const view = createStationView(scene, root, {
    id: "k",
    planId: "keystone",
    planRevision: 1,
  });
  const shops = attachStationShops(scene, view);
  const station = stationStructure("keystone", 1)!;
  const { plan } = station;
  const layout = shopLayout(station, stationShop("weapons")!)!;
  const wing = plan.wings.find((w) => w.id === layout.wing)!;
  const stand = async (x: number, y: number) => {
    view.update({
      deck: 2,
      player: [x, y],
      toCamera: [0, -1],
      people: [{ deck: 2, x, y }],
      dt: Infinity,
    });
    shops.look(2, [x, y]);
    await shops.ready();
  };
  const goods = (room: string) =>
    scene.meshes.filter(
      (m) =>
        m instanceof InstancedMesh && m.name.startsWith(`shop-good:${room}/`),
    );
  await stand(...wingToStation(wing, layout.desks[0]!.at));
  expect(goods("guns").length).toBeGreaterThan(20);
  expect(goods("canteen")).toEqual([]);
  // One person a shop in view, the neighbour behind glass included.
  expect(hired).toContain("weapons");
  expect(hired).not.toContain("food-terrace");
  expect(new Set(hired).size).toBe(hired.length);

  // A good stands where the layout and the server's reach both say.
  const display = layout.displays.find((d) =>
    d.piece.includes("/stand.plinth-"),
  )!;
  const [mesh] = goods("guns").filter((m) => m.name.endsWith(`:${display.id}`));
  const [x, y] = wingToStation(wing, display.at);
  mesh!.computeWorldMatrix(true);
  const centre = mesh!.getBoundingInfo().boundingBox.centerWorld;
  expect(Math.hypot(centre.x - x, centre.z + y)).toBeLessThan(0.5);

  shops.stock([
    { shopId: "weapons", definitionId: display.definitionId, left: 0 },
  ]);
  await shops.ready();
  expect(goods("guns").some((m) => m.name.endsWith(`:${display.id}`))).toBe(
    false,
  );
  // Far away the room goes, and the goods with it. When the room is built again
  // the shop is filled before anybody looks into it.
  shops.stock([]);
  const walk = async (
    deck: number,
    [x, y]: readonly number[],
    seconds = 30,
  ) => {
    for (let i = 0; i < seconds * 10; i++) {
      view.update({
        deck,
        player: [x!, y!],
        toCamera: [0, -1],
        people: [{ deck, x: x!, y: y! }],
        dt: 0.1,
      });
      shops.look(deck, [x!, y!]);
    }
    await shops.ready();
  };
  const desk = wingToStation(wing, layout.desks[0]!.at);
  await walk(2, desk);
  const full = goods("guns").length,
    keepers = () => hired.filter((shop) => shop === "weapons").length;
  expect(full).toBeGreaterThan(20);
  expect(keepers()).toBe(1);
  const far = plan.rooms.find(({ id }) => id === "hq")!;
  await walk(far.deck, [
    (far.rect[0] + far.rect[2]) / 2,
    (far.rect[1] + far.rect[3]) / 2,
  ]);
  expect(view.rooms.node(layout.rooms[0]!)).toBeUndefined();
  expect(goods("guns")).toEqual([]);
  await walk(2, desk);
  expect(goods("guns")).toHaveLength(full);
  expect(keepers()).toBe(2);

  shops.dispose();
  expect(goods("guns")).toEqual([]);
  view.dispose();
  scene.dispose();
  engine.dispose();
});
