/**
 * Review scene for station signs: the rooms of a station plan as the
 * game draws them, seen by its deck camera. No server.
 *   window.__signs.look({ x, y, deck, orbit, zoom, people })
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import {
  STATION_AT_REST,
  type StationNow,
} from "@sidereal/content/station-panels";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { berthInfo } from "@sidereal/sim/station-docking";
import { createStationSigns } from "@sidereal/render/station-signs";
import { stationSignKit } from "@sidereal/canvas-ui/screens";
import { attachStationSigns } from "../../packages/render/src/station-signs/attach";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { createStationExteriors } from "../../packages/render/src/station/exterior";
import {
  createStationView,
  type StationViewFrame,
} from "../../packages/render/src/station/station-view";
import { createStationPowerLights } from "../../packages/render/src/station-power-lights";
import { stationPiecesFromKit } from "../../packages/render/src/station-kit/game-kit";
import { RPG_BETA } from "../../packages/render/src/camera";
import { stationFurnishPaintSets } from "../../packages/render/src/station-furnish/furnish";
import { stationFurnishPieces } from "../../packages/render/src/station-furnish/game-furnish";
import { createStationMap } from "../../packages/canvas-ui/src/station-map";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { loadCanvasFonts } from "../../packages/canvas-ui/src/typography";

const params = new URLSearchParams(location.search);
const plan = params.has("tumbe") ? TUMBE_PLAN : KEYSTONE_PLAN;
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

// The game's deck light, and none of the sun indoors.
cabinLighting(scene, [sky, sun]);

const root = new TransformNode("station", scene);
const input = {
  id: "keystone",
  planId: plan.id,
  planRevision: plan.revision,
  factionId: params.get("faction") ?? "federation",
};
// "?plain" shows the stand-in walls and floors instead of the station kit.
const kit = (outside: boolean) =>
  params.has("plain") ? Promise.resolve({}) : stationPiecesFromKit(outside);
const furniture = params.has("plain") ? {} : await stationFurnishPieces();
const view = createStationView(scene, root, input, {
  paintSets: stationFurnishPaintSets(),
  pieces: {
    ...(await kit(false)),
    ...furniture,
    // The scanner gates come with the live ways; here only their shape.
    fixture: {
      ...furniture.fixture,
      "scanner-gate"(sink) {
        for (const x of [-1.1, 0.6])
          sink.box("primary", [x, -0.6, 0], [x + 0.5, 0.6, 2.4]);
        sink.box("secondary", [-1.1, -0.3, 2.1], [1.1, 0.3, 2.4]);
      },
    },
  },
});
const exteriors = createStationExteriors(scene, {
  pieces: async () => ({ ...(await kit(true)), ...furniture }),
  paintSets: stationFurnishPaintSets(),
});
const lights = createStationPowerLights(plan, view.materials);
let extras: TransformNode | undefined;
let signs: ReturnType<typeof attachStationSigns>;

// Made-up ships, so the boards have something to say.
const berths = berthInfo(plan, [
  { berthId: "N1", state: "docked", shipName: "Kestrel" },
  { berthId: "N2", state: "docked", shipName: "Second Breakfast" },
  { berthId: "N3", state: "assigned" },
  { berthId: "L1", state: "clamping", shipName: "Meridian Star" },
  { berthId: "L2", state: "closed" },
  { berthId: "P1", state: "departing", shipName: "Ox" },
  { berthId: "C1", state: "docked", shipName: "Long Haul" },
]);

interface Look {
  x: number;
  y: number;
  deck?: number;
  /** Camera turn in degrees; 0 looks north, 90 looks east. */
  orbit?: number;
  /** Half the height of the view in metres; the game starts at 12. */
  zoom?: number;
  people?: [number, number][];
  /** Light the way to this room from where the camera looks. */
  guideTo?: string;
  /** Areas with an alarm. */
  alarm?: string[];
  /** Scanner gates that are shut, and doors that are locked. */
  shutGates?: string[];
  lockedDoors?: string[];
  /** Sections without all their power, by id of the section. */
  power?: Record<string, "low" | "emergency">;
  /** The state of the station: notice, alert or evacuation, and what is closed. */
  now?: Partial<StationNow>;
  /** The station from outside, as from a ship. */
  outside?: boolean;
}
// The roof print belongs to the outside, not to the rooms.
let roof: ReturnType<typeof createStationSigns> | undefined;
let last: StationViewFrame;
// Repeated stills in the same scene must advance the page wave monotonically.
let stillTime = 0;
const ways = stationWays(plan);
function look({
  x,
  y,
  deck = 2,
  orbit = 0,
  zoom = 12,
  people,
  guideTo,
  alarm,
  shutGates = [],
  lockedDoors = [],
  power = {},
  now,
  outside = false,
}: Look) {
  extras?.dispose(false, false);
  extras = new TransformNode("people", scene);
  const z = (deck - 2) * plan.deckPitchM;
  const a = (orbit * Math.PI) / 180;
  const walkers = people ?? [[x, y]];
  const frame = {
    deck,
    player: walkers[0] ?? [x, y],
    toCamera: [-Math.sin(a), -Math.cos(a)] as [number, number],
    people: walkers.map(([px, py]) => ({ deck, x: px, y: py })),
    dt: Infinity,
  };
  root.setEnabled(!outside);
  view.update(frame);
  lights.update(
    Object.entries(power).map(([sectionId, level]) => ({
      sectionId,
      level,
      motion: level === "low",
      sinceMicros: 0n,
    })),
    Infinity,
  );
  view.setDark(lights.dark());
  const suit = new StandardMaterial("suit", scene);
  suit.diffuseColor = Color3.FromHexString("#d9dde3");
  if (!outside)
    for (const [px, py] of walkers) {
      const body = CreateCapsule(
        "person",
        { height: 1.8, radius: 0.32 },
        scene,
      );
      body.material = suit;
      body.parent = extras;
      body.position.set(px, z + 0.9, -py);
    }
  if (outside) roof ??= createStationSigns(scene, plan);
  roof?.setRoofVisible(outside);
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
  signs.setNews({
    gates: shutGates.map((gateId) => ({
      gateId,
      closed: true,
      shows: "ready",
      sinceMicros: 0n,
    })),
    doors: lockedDoors.map((wayId) => ({
      wayId,
      open: false,
      fromOpen: 0,
      sinceMicros: 0n,
      locked: true,
      refused: false,
    })),
    berths,
    supplies: [
      {
        route: "supply",
        name: "Supply ship",
        when: "in 5 min",
        brings: ["Food", "Water"],
      },
      { route: "parts", name: "Parts ship", when: "in 2 h", news: "late" },
      { route: "metal", name: "Metal ship", when: "in 4 h", news: "lost" },
    ],
    light: lights.rooms(),
  });
  signs.setAlarm(
    alarm &&
      new Set(
        plan.rooms.filter((r) => alarm.includes(r.district)).map((r) => r.id),
      ),
  );
  signs.setStation?.({ ...STATION_AT_REST, ...now }, { deck, at: [x, y] });
  // Every page has turned before the picture is taken.
  if (!params.has("live"))
    for (let i = 0; i < 200; i++)
      signs.update(frame, ++stillTime + performance.now() / 1000, true);
  // On the side `toCamera` says: renderer z runs south.
  camera.alpha = Math.PI / 2 + a;
  camera.beta = RPG_BETA;
  camera.radius = zoom / Math.tan(camera.fov / 2);
  camera.minZ = Math.max(0.1, camera.radius * 0.02);
  camera.maxZ = 1600;
  camera.target.set(x, z + 0.8, -y);
  signs.update(frame, stillTime + performance.now() / 1000, true);
  last = frame;
  exteriors.update(
    outside ? [{ ...input, x: 0, y: 0, heading: 0 }] : [],
    { x: 0, y: 0 },
    undefined,
    camera,
    engine.getRenderHeight(),
    { x: 1e4, y: 1e4 },
  );
  return {
    rooms: [...view.rooms.visible],
    signs: signs.stats(),
    all: view.stats(),
  };
}

void loadCanvasFonts().then(async () => {
  signs = attachStationSigns(scene, root, view, {
    factionId: input.factionId,
    signKit: params.has("legacy") ? undefined : stationSignKit,
    furnished: !!furniture.dress,
  });
  look({ x: 134, y: 122 });
  await scene.whenReadyAsync();
  const still = params.has("still");
  engine.runRenderLoop(() => {
    signs.update(last, stillTime + performance.now() / 1000, still);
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
