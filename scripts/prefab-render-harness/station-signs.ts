/**
 * Review scene for station signs: any part of a station plan in plain grey
 * boxes, seen by the deck camera of the game. No server.
 *   window.__signs.look({ x, y, deck, orbit, zoom, rooms? })
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import {
  compileStation,
  stationFixtureSize,
} from "@sidereal/sim/station-structure";
import { createStationSigns } from "@sidereal/render/station-signs";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createStationMap } from "../../packages/canvas-ui/src/station-map";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { loadCanvasFonts } from "../../packages/canvas-ui/src/typography";

const params = new URLSearchParams(location.search);
const plan = KEYSTONE_PLAN;
const canvas = document.getElementById("view") as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.012, 0.016, 0.024, 1);
scene.environmentTexture = new HDRCubeTexture(
  "/assets/materials/frontier-workshop.hdr",
  scene,
  128,
  false,
  true,
  false,
  true,
);
scene.environmentIntensity = 0.28;
const camera = new ArcRotateCamera(
  "deck",
  0,
  RPG_BETA,
  47,
  Vector3.Zero(),
  scene,
);
camera.fov = 0.5;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;

/** Graphite plates, 2 m, thin seams and bolts: a stand-in for the kit floor. */
function plates() {
  const size = 1024;
  const texture = new DynamicTexture("plates", size, scene, true);
  const c = texture.getContext() as unknown as CanvasRenderingContext2D;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const v = 40 + ((i * 7 + j * 13) % 5) * 3;
      c.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
      c.fillRect(i * 256, j * 256, 256, 256);
      c.strokeStyle = "#14161b";
      c.lineWidth = 5;
      c.strokeRect(i * 256, j * 256, 256, 256);
      c.fillStyle = "#1c1f25";
      for (const x of [22, 234])
        for (const y of [22, 234]) {
          c.beginPath();
          c.arc(i * 256 + x, j * 256 + y, 5, 0, 7);
          c.fill();
        }
    }
  texture.update();
  texture.anisotropicFilteringLevel = 16;
  return texture;
}
const plate = plates();
const wallPaint = new PBRMaterial("wall", scene);
wallPaint.albedoColor = Color3.FromHexString("#8b8a86").toLinearSpace();
wallPaint.metallic = 0;
wallPaint.roughness = 0.7;
const box = new PBRMaterial("box", scene);
box.albedoColor = Color3.FromHexString("#4b4f57").toLinearSpace();
box.metallic = 0.1;
box.roughness = 0.6;

const station = compileStation(plan);
let world: TransformNode | undefined;
let signs: ReturnType<typeof createStationSigns>;

interface Look {
  x: number;
  y: number;
  deck?: number;
  /** Camera turn in degrees; 0 looks north, 90 looks east. */
  orbit?: number;
  /** Half the height of the view in metres; the game starts at 12. */
  zoom?: number;
  /** Rooms in view. Left out: every room of the deck within 45 m. */
  rooms?: string[];
  people?: [number, number][];
  /** Light the way to this room from where the camera looks. */
  guideTo?: string;
  /** Areas with an alarm. */
  alarm?: string[];
  /** The station from outside, as from a ship. */
  outside?: boolean;
}
const ways = stationWays(plan);
function look({
  x,
  y,
  deck = 2,
  orbit = 0,
  zoom = 12,
  rooms,
  people,
  guideTo,
  alarm,
  outside = false,
}: Look) {
  world?.dispose(false, false);
  world = new TransformNode("station", scene);
  const z = (deck - 2) * plan.deckPitchM;
  const near = plan.rooms.filter(
    (r) =>
      r.deck === deck &&
      !outside &&
      r.kind !== "void" &&
      (rooms
        ? rooms.includes(r.id)
        : r.rect[0] < x + 45 &&
          r.rect[2] > x - 45 &&
          r.rect[1] < y + 45 &&
          r.rect[3] > y - 45),
  );
  const seen = new Set(near.map((r) => r.id));
  const add = (mesh: Mesh, px: number, py: number, pz: number) => {
    mesh.position.set(px, z + pz, -py);
    mesh.parent = world!;
    return mesh;
  };
  for (const room of near) {
    const [x0, y0, x1, y1] = room.rect;
    const floor = CreateGround(
      "floor",
      { width: x1 - x0, height: y1 - y0 },
      scene,
    );
    const m = new PBRMaterial("floor", scene);
    const t = plate.clone()!;
    t.uScale = (x1 - x0) / 8;
    t.vScale = (y1 - y0) / 8;
    m.albedoTexture = t;
    m.metallic = 0.25;
    m.roughness = 0.52;
    floor.material = m;
    add(floor, (x0 + x1) / 2, (y0 + y1) / 2, 0);
  }
  const back = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] } as const;
  void back;
  const a = (orbit * Math.PI) / 180,
    dir = [Math.sin(a), Math.cos(a)];
  const at = (px: number, py: number) =>
    near.find(
      (r) =>
        px > r.rect[0] && px < r.rect[2] && py > r.rect[1] && py < r.rect[3],
    );
  for (const wall of station.decks.get(deck)!.walls) {
    const [p, q] = [wall.a, wall.b];
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const vertical = Math.abs(p[0] - q[0]) < 0.01;
    const sides = vertical
      ? [at(mid[0] - 0.4, mid[1]), at(mid[0] + 0.4, mid[1])]
      : [at(mid[0], mid[1] - 0.4), at(mid[0], mid[1] + 0.4)];
    if (!sides[0] && !sides[1]) continue;
    // Full height only at the far edge of what is in view.
    const n = vertical ? [1, 0] : [0, 1];
    const facing = n[0] * dir[0] + n[1] * dir[1];
    const tall = facing > 0.3 ? !sides[1] : facing < -0.3 ? !sides[0] : false;
    const h = tall ? plan.clearHeightM : 1.1;
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const mesh = CreateBox(
      "wall",
      {
        width: vertical ? 0.25 : long + 0.25,
        depth: vertical ? long + 0.25 : 0.25,
        height: h,
      },
      scene,
    );
    mesh.material = wallPaint;
    add(mesh, mid[0], mid[1], h / 2);
  }
  for (const f of plan.fixtures) {
    const size = stationFixtureSize(f);
    if (!size || f.deck !== deck || !seen.has(f.room)) continue;
    const mesh =
      f.kind === "tree"
        ? CreateCylinder(
            "tree",
            { diameter: size[0], height: 0.7, tessellation: 40 },
            scene,
          )
        : CreateBox(
            "fixture",
            { width: size[0], depth: size[1], height: size[2] },
            scene,
          );
    mesh.material = box;
    add(mesh, f.at[0], f.at[1], f.kind === "tree" ? 0.35 : size[2] / 2);
  }
  for (const link of plan.links)
    if (
      link.stops.some((s) => s.deck === deck && seen.has(s.room)) &&
      link.kind !== "hoist"
    ) {
      const [x0, y0, x1, y1] = link.rect;
      const mesh = CreateBox(
        "link",
        { width: x1 - x0, depth: y1 - y0, height: 0.5 },
        scene,
      );
      mesh.material = box;
      add(mesh, (x0 + x1) / 2, (y0 + y1) / 2, 0.25);
    }
  const suit = new StandardMaterial("suit", scene);
  suit.diffuseColor = Color3.FromHexString("#d9dde3");
  for (const [px, py] of people ?? [[x, y]]) {
    const body = CreateCapsule("person", { height: 1.8, radius: 0.32 }, scene);
    body.material = suit;
    add(body, px, py, 0.9);
  }
  for (const room of plan.rooms)
    signs.setRoomVisible(room.id, seen.has(room.id));
  signs.setView(a);
  signs.setRoofVisible(outside);
  if (outside)
    for (const room of plan.rooms) {
      if (room.kind === "void") continue;
      const [x0, y0, x1, y1] = room.rect;
      const h = room.storeys * plan.deckPitchM;
      const mesh = CreateBox(
        "roof",
        { width: x1 - x0 - 0.3, depth: y1 - y0 - 0.3, height: h },
        scene,
      );
      const paint = new PBRMaterial("roof", scene);
      const tone = 0.05 + ((x0 + y0) % 5) * 0.008;
      paint.albedoColor = new Color3(tone, tone * 1.04, tone * 1.1);
      paint.metallic = 0.2;
      paint.roughness = 0.55;
      mesh.material = paint;
      const at = (room.deck - 2) * plan.deckPitchM + h / 2;
      mesh.position.set((x0 + x1) / 2, at, -(y0 + y1) / 2);
      mesh.parent = world;
    }
  const from = plan.rooms.find(
    (r) =>
      r.deck === deck &&
      r.kind !== "void" &&
      x >= r.rect[0] &&
      x <= r.rect[2] &&
      y >= r.rect[1] &&
      y <= r.rect[3],
  );
  signs.setGuide(
    guideTo && from
      ? stationGuide(
          ways,
          { wing: from.wing, deck, room: from.id, at: [x, y] },
          guideTo,
        )
      : undefined,
  );
  signs.setAlarm(
    alarm &&
      new Set(
        plan.rooms.filter((r) => alarm.includes(r.district)).map((r) => r.id),
      ),
  );
  // The game: alpha = pi - heading + orbit looks east; north is a quarter on.
  camera.alpha = Math.PI / 2 - a;
  camera.beta = RPG_BETA;
  camera.radius = zoom / Math.tan(camera.fov / 2);
  camera.minZ = Math.max(0.1, camera.radius * 0.02);
  camera.maxZ = 1600;
  camera.target.set(x, z + 0.8, -y);
  signs.setPeople(people ?? [[x, y]]);
  signs.update(performance.now() / 1000, true);
  return { ...signs.stats() };
}

void loadCanvasFonts().then(async () => {
  signs = createStationSigns(scene, plan, {
    floorFaces: params.get("faces") === "view" ? "view" : "walker",
  });
  look({ x: 134, y: 122 });
  await scene.whenReadyAsync();
  const still = params.has("still");
  engine.runRenderLoop(() => {
    signs.update(performance.now() / 1000, still);
    scene.render();
  });
  const board = document.getElementById("board") as HTMLCanvasElement;
  /** The map window over the scene, as at a board in the Arrivals hall. */
  function kiosk(room?: string) {
    board.hidden = false;
    let guiding: string | undefined;
    const ui = new CanvasUI(board);
    const map = createStationMap(
      () => ({
        plan,
        here: { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
        guiding,
      }),
      {
        guide: (to) => {
          guiding = to;
        },
        close: () => {},
        reducedMotion: () => true,
      },
    );
    ui.draw = () => map.draw(ui);
    ui.invalidate();
    ui.paint();
    map.select(room);
    return {};
  }
  Object.assign(window, {
    __signs: { look, kiosk, scene, signs, engine },
    __signsReady: true,
  });
});
addEventListener("resize", () => engine.resize());
