/**
 * Close-ups of a station person at a counter (#877), without a station: every
 * job, gesture and mood, from the side one wants to see.
 *   window.__people.pose({ job, at, gesture, say, mood, look, yaw, from }) → picture
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createShopKeepers } from "../../packages/render/src/station-shops/keeper";
import { shopKeeperLook } from "../../packages/content/src/station-shop-keepers";
import type { Act } from "../../packages/render/src/station-people/mind";

let clock = 1000;
performance.now = () => clock;

interface Ask extends Partial<Act> {
  /** Seconds after the last picture. */
  after?: number;
  say?: string;
  /** Camera: turn from the front, height angle, distance, height of its aim. */
  from?: [alpha: number, beta: number, radius: number, up: number];
}

async function main() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true }),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.13, 0.15, 0.2, 1);
  const camera = new ArcRotateCamera(
    "eye",
    0,
    1.2,
    3,
    new Vector3(0, 0.95, 0),
    scene,
  );
  camera.fov = 0.6;
  camera.minZ = 0.05;
  new HemisphericLight("sky", new Vector3(0, 1, 0.4), scene).intensity = 1.5;
  new DirectionalLight("key", new Vector3(-0.5, -1, -0.8), scene).intensity = 2;
  const finishes = {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  };
  finishes.lit.metallic = 0.25;
  finishes.lit.roughness = 0.55;
  finishes.glow.unlit = true;
  const wood = new PBRMaterial("counter", scene);
  wood.albedoColor = new Color3(0.1, 0.11, 0.13);
  wood.metallic = 0;
  const counter = MeshBuilder.CreateBox(
    "counter",
    { width: 3, height: 0.9, depth: 0.8 },
    scene,
  );
  counter.position.set(0, 0.45, 1.1);
  counter.material = wood;
  const floor = MeshBuilder.CreateGround(
    "floor",
    { width: 6, height: 6 },
    scene,
  );
  floor.material = wood;
  const keepers = createShopKeepers(scene, finishes);
  let dt = 16;
  engine.getDeltaTime = () => dt;
  const pump = setInterval(() => ((clock += 16), scene.render()), 5);
  const shop = new URLSearchParams(location.search).get("shop") ?? "general",
    { stationShop } = await import("@sidereal/content/station-shops"),
    body = await keepers.wake(
      shopKeeperLook(shop, stationShop(shop)!.fitout),
      () => true,
    );
  if (!body) throw Error("nobody woke up");
  body.node.parent = new TransformNode("post", scene);
  await new Promise((done) => setTimeout(done, 2500));
  clearInterval(pump);
  const act: Act = {
    ahead: 0,
    right: 0,
    yaw: 0,
    eyes: 0,
    job: "rest",
    jobS: 0,
    mood: "neutral",
  };
  Object.assign(window, {
    __people: {
      pose({ after = 1.2, say, from = [0, 1.25, 2.6, 0.95], ...next }: Ask) {
        if (next.job && next.job !== act.job && next.jobS === undefined)
          act.jobS = 0;
        Object.assign(act, next);
        if (say) body.talk.say(say);
        counter.setEnabled(
          !!next.job && ["lean", "type", "wipe"].includes(next.job),
        );
        for (let left = after; left > 0; left -= 1 / 30) {
          dt = 1000 / 30;
          clock += dt;
          act.jobS += 1 / 30;
          body.step(1 / 30, act, { counter: { topM: 0.9, gapM: 0.7 } });
          scene.render();
        }
        camera.alpha = Math.PI / 2 + from[0];
        camera.beta = from[1];
        camera.radius = from[2];
        camera.target.set(0, from[3], act.ahead);
        dt = 0.001;
        scene.render();
        return canvas.toDataURL("image/jpeg", 0.92);
      },
    },
    __ready: true,
  });
}
main().catch((error) =>
  Object.assign(window, { __error: String(error?.stack ?? error) }),
);
