/**
 * One shop's goods on plain furniture, from the game camera:
 * station-shops.html?shop=weapons&view=room|front. Placement review only.
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import "@babylonjs/loaders/glTF";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { createShopGoods } from "../../packages/render/src/station-shops/goods";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };

const query = new URLSearchParams(location.search);
const canvas = document.createElement("canvas");
canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
document.body.append(canvas);
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.05, 0.06, 0.08, 1);
new HemisphericLight("sky", new Vector3(0, 1, 0), scene).intensity = 0.55;
new DirectionalLight("key", new Vector3(-0.4, -1, -0.5), scene).intensity = 1.1;

const keeper = stationShop(query.get("shop") ?? "weapons")!;
const layout = shopLayout(KEYSTONE, keeper)!;
const room = KEYSTONE_PLAN.rooms.find((r) => r.id === layout.rooms[0])!;
const [x0, y0, x1, y1] = room.rect;
const wing = new TransformNode("wing", scene);
const floor = MeshBuilder.CreateGround(
  "floor",
  { width: x1 - x0, height: y1 - y0 },
  scene,
);
const dark = new StandardMaterial("floor", scene);
dark.diffuseColor = new Color3(0.12, 0.13, 0.15);
floor.material = dark;
floor.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
const counter = layout.pieces.find((p) => p.kind === "counter")!;
const turn = (counter.rotationDeg * Math.PI) / 180;
const view = query.get("view");
const close = view === "front" || view === "case" || view === "counter";
const rack =
  (view === "case"
    ? layout.pieces.find((p) => p.kind === "wall-case")
    : view === "counter"
      ? counter
      : undefined) ??
  layout.pieces.find((p) => p.kind === "island") ??
  layout.pieces.find((p) => p.kind === "shelf");
const target =
  close && rack
    ? new Vector3(rack.at[0], 1.1, -rack.at[1])
    : new Vector3((x0 + x1) / 2, 0.6, -(y0 + y1) / 2);
// The customers' side, looking down as the game does.
const camera = new ArcRotateCamera(
  "game",
  Math.PI / 2 - turn,
  close ? 1.25 : 0.85,
  close ? 5.5 : Math.max(x1 - x0, y1 - y0) * 1.35,
  target,
  scene,
);
camera.minZ = 0.1;
const counts = new SceneInstrumentation(scene);
const shop = createShopGoods(scene).show(layout, wing, {
  pieces: true,
  keeper,
});
// Goods are drawn for a customer close by.
shop.look(counter.at, true);
// A shopkeeper dresses while the scene draws.
engine.runRenderLoop(() => scene.render());
await shop.ready();
await scene.whenReadyAsync();
scene.onAfterRenderObservable.addOnce(() => {
  Object.assign(window, {
    shopReview: {
      ready: true,
      draws: () => counts.drawCallsCounter.current,
      triangles: () => scene.getActiveIndices() / 3,
      goods: layout.displays.length,
    },
  });
});
