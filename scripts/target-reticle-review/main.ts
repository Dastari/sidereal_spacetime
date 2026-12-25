/** Review fixture: the production game UI and camera projection over stand-in
 * hulls. No connection or authority.
 *
 *   npx vite --config scripts/target-reticle-review/vite.config.ts --port 5399
 *   /scripts/target-reticle-review/index.html?scene=scanned
 *
 * Scenes: scanned, unscanned, locked, offscreen, gone, planet, moving, and tip:
 * guns aimed beside a thing with a tooltip. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import {
  createGameUI,
  type GameUIActions,
  type GameUIState,
} from "../../packages/canvas-ui/src/index";
import { projectTracks } from "../../packages/render/src/space-projection";

const params = new URLSearchParams(location.search);
const mode = params.get("scene") ?? "scanned";
const canvas = document.querySelector("canvas")!;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.008, 0.016, 0.04, 1);
const camera = new ArcRotateCamera(
  "camera",
  Math.PI / 2,
  Number(params.get("tilt") ?? 0.01),
  Number(params.get("distance") ?? 480),
  Vector3.Zero(),
  scene,
);
camera.fov = 0.5;
new HemisphericLight("light", new Vector3(0.3, 1, 0.2), scene);

function hull(name: string, w: number, d: number, tone: string) {
  const mesh = CreateBox(name, { width: w, height: 3, depth: d }, scene);
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.FromHexString(tone);
  mesh.material = material;
  return mesh;
}
hull("own", 8, 16, "#8fa5bd");
const planet = mode === "planet";
// 97 m ahead and right of the helm, as in the reported case.
const at = mode === "offscreen" ? { x: 900, y: 300 } : { x: 38, y: 89 };
const radius = planet ? 60 : 11;
const contact = planet
  ? CreateSphere("planet", { diameter: radius * 2 }, scene)
  : hull("sentinel", 15, 15, "#b0686c");
contact.setEnabled(mode !== "gone");
const key = planet ? "space:body:rock" : "space:ship:sentinel";
const vitals =
  mode === "unscanned" || planet ? undefined : { shield: 62, hull: 34 };
const point = { x: -70, y: -20 };

const state: GameUIState = {
  objectDetails: {
    placementId: key,
    name: planet ? "Rock" : "Sentinel",
    category: planet ? "Moon" : "Defense station",
    stats: [{ label: "Range", value: "97 m" }],
    actions: [],
    relativePosition: { x: at.x, y: at.y },
    position: at,
    vitals,
  },
  markerTarget: mode === "locked" ? { ...at, key, vitals } : undefined,
  tactical: {
    scope: "review",
    characterId: "pilot",
    systemId: "review",
    waypoint: point,
    active: false,
    stage: undefined,
    canPilot: true,
  },
  shipHud: { flight: "Review", powered: true, cruiseAvailable: false },
  status: "ready",
  error: "",
  modelStatus: "Ready",
  hasActor: true,
  connected: true,
  actorName: "Pilot",
  shipName: "Review ship",
  seated: true,
  interior: false,
  x: 0,
  y: 0,
  heading: 0,
  receipts: 0,
  pending: false,
  vistaId: "",
  reducedMotion: false,
  reducedFlash: false,
  destinations: [],
};
const nothing = () => {};
const actions: GameUIActions = {
  view: nothing,
  enter: nothing,
  rename: nothing,
  vista: nothing,
  motion: nothing,
  flash: nothing,
  camera: nothing,
  focusDestination: nothing,
  crew: nothing,
  dismiss: nothing,
  retry: nothing,
  objectDetails: { action: nothing, close: nothing },
  markerBasis: () => ({
    alpha: camera.alpha,
    scale: Math.cos(camera.beta),
    heading: 0,
  }),
  targetFrames: (tracks) =>
    projectTracks(
      tracks,
      { x: 0, y: 0 },
      scene.getTransformMatrix(),
      camera.getProjectionMatrix().m[5],
      () =>
        mode === "gone"
          ? "gone"
          : {
              x: contact.position.x,
              y: contact.position.y,
              z: contact.position.z,
              radius,
            },
    ),
};
if (mode === "tip") {
  const at = { x: 0.52, y: 0.3 };
  state.objectDetails = undefined;
  state.shipHud!.weapons = {
    selected: "guns",
    guns: { count: 2 },
    missiles: { count: 0 },
  };
  actions.readOverlay = () => ({
    origin: { x: 0.5, y: 0.47 },
    pointer: at,
    arc: 1,
    range: 400,
    effective: 280,
    distance: 28,
    damage: 1,
    inside: true,
    edges: [],
    outer: [],
    inner: [],
    contacts: [],
  });
  actions.objectTip = () => ({
    anchor: {
      x: innerWidth * at.x - 8,
      y: innerHeight * at.y - 8,
      w: 16,
      h: 16,
    },
    name: "Copper ore",
    rows: [
      { id: "collect", label: "Bring it aboard", key: "E", allowed: true },
      { id: "leave", label: "Leave the helm", allowed: true },
    ],
  });
}
createGameUI(canvas, scene, state, actions);

const started = performance.now();
engine.runRenderLoop(() => {
  const t = mode === "moving" ? (performance.now() - started) / 1000 : 0;
  contact.position.set(at.x + Math.sin(t) * 60, 0, -at.y);
  contact.rotation.y = t * 0.6;
  scene.render();
});
addEventListener("resize", () => engine.resize());
