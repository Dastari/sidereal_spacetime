/**
 * What moves and shines at a jump gate (#248): the machines on its roofs, the lamps beside the way and
 * the light that opens. Everything stands where `@sidereal/content/jump-gates` says; the solid halves are
 * drawn like every station (`station/exterior.ts`). The server says what the gate does.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { gateLook, type GateLook } from "@sidereal/content/jump-gates";
import { appearFades, canAppear } from "../appear-fade";
import { answersPing } from "../sensor-ping/answers";
import type { ArrivalAhead } from "../environment/reviewed-system-bodies";
import { buildShadersAhead } from "../mesh-readiness";
import { setMeshRole } from "../mesh-roles";
import {
  enqueueWebGPUPipelinePrewarm,
  enqueueWebGPUPipelinePrewarmRoot,
  getWebGPUPipelinePrewarm,
} from "../webgpu-pipeline-prewarm";
import { fadeableMaterial } from "../station/fade";
import { createStationGeometry, finishSteps } from "../station/geometry";
import { createStationGlow, stationGlowCards } from "../station/glow-cards";
import {
  createStationMaterials,
  STATION_OUTSIDE_ROW,
} from "../station/materials";
import type { StationKitPaint } from "../station-kit/paints";
import type { StationKit } from "../station-kit/kit-file";
import {
  createGlowMesh,
  GlowShape,
  type GlowQuad,
} from "../station-docking/glow";
import { dotsPerMetre } from "../screen-detail";
import { addFarSteps, gateStep, showStep } from "./far-steps";
import { createRingLight, repeatRing, ringBody } from "./ring";
import {
  copyOf,
  createPods,
  createStorm,
  makeWildShapes,
  type KeptShapes,
} from "./wild";
import { projectedRadiusPx } from "../presentation-lod";

export interface JumpGateState {
  id: string;
  look: string;
  factionId: string;
  x: number;
  y: number;
  heading: number;
  /** `TransitGatePhase`, seconds since it began and how long it lasts. */
  phase: string;
  elapsed: number;
  length: number;
  /** The other gate of the pair is in use, or this one is out of order. */
  busy: boolean;
  /** How far the light is open for a ship that comes out here, 0 to 1. */
  arriving: number;
  shipId: string;
  /** Where a ship comes out, and what is there. */
  beyond?: ArrivalAhead;
}
/** The ship is in the light this long after the travel began. */
const pullS = (s: JumpGateState) => gateLook(s.look)?.light.pullS ?? 0;
const VISIBLE_M = 3000,
  /** Loose generators have no station outside that shows them from farther away. */
  PODS_VISIBLE_M = 20_000,
  /** Half of the size on the screen at which they get their far version, and its middle for the near one. */
  PODS_M = 50,
  PODS_FAR_PX = 110,
  PODS_NEAR_PX = PODS_FAR_PX * 1.15;
/** The shape of a gate stays this long after the last one: longer than any flight to the other end. */
const KEPT_S = 60;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** How far the light is open: 0 shut, 1 a way for ships. */
export function gatePower(s: JumpGateState): number {
  if (s.arriving) return s.arriving;
  const p = clamp(s.elapsed / Math.max(0.001, s.length));
  switch (s.phase) {
    case "charging":
      // It ends when the energy is there, so it never looks finished before.
      return 0.12 + 0.36 * (1 - Math.exp(-s.elapsed));
    case "opening":
      return 0.48 + 0.52 * p * p * (3 - 2 * p);
    case "transit":
      // The way closes behind the ship.
      return 1 - 0.85 * clamp((s.elapsed - pullS(s) - 0.4) / 1.2);
    case "exit":
      return 0.15 * (1 - p);
    default:
      return 0;
  }
}
/** Ships that are in the light: nobody outside sees them. `gone`: those that went by their own drive. */
export const shipsInTheLight = (
  gates: readonly JumpGateState[],
  gone: readonly string[] = [],
) =>
  new Set([
    ...gone,
    ...gates.flatMap((gate) =>
      gate.phase === "transit" && gate.elapsed >= pullS(gate) && gate.shipId
        ? [gate.shipId]
        : [],
    ),
  ]);

const CURTAIN_VERTEX = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 at;
void main(){at=uv;gl_Position=worldViewProjection*vec4(position,1.0);}`;
/** A lens of light in the plane the ships fly in, and the lines that hold it. */
const CURTAIN_FRAGMENT = `precision highp float;
varying vec2 at;
uniform vec3 tint;
uniform float power;
uniform float time;
float line(float d,float w){return exp(-d*d/(w*w));}
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
void main(){
  // Thick in the middle and thin at the two sides.
  float bulge=sqrt(max(0.0,1.0-at.x*at.x));
  float s=at.y/max(0.06,bulge*0.92);
  float lines=0.0;
  for(int i=-5;i<=5;i++){
    float k=float(i)/5.0;
    float wave=0.012*sin(at.x*9.0+time*2.0+float(i)*1.7);
    lines+=(0.3+0.3*(1.0-abs(k)))*line(s-k*power-wave,0.022/max(0.35,bulge));
  }
  float body=(1.0-smoothstep(0.0,1.0,abs(s)))*power*power;
  float n=noise(vec2(at.x*7.0+time*0.3,s*5.0))*0.6+noise(vec2(at.x*18.0,s*14.0-time))*0.4;
  float core=line(s,0.16)*power*power;
  float side=pow(abs(at.x),10.0)*bulge*power*(1.0-smoothstep(0.1,1.0,abs(at.y)*1.6));
  lines*=0.35+0.65*power;
  vec3 light=tint*(lines*0.9+body*(0.18+0.5*n)+side)+mix(tint,vec3(1.0),0.75)*core*(0.55+0.5*n);
  gl_FragColor=vec4(light*(1.0-smoothstep(0.9,1.0,abs(at.y)))*smoothstep(0.0,0.1,power),1.0);
}`;

const linear = (hex: string) => {
  const { r, g, b } = Color3.FromHexString(hex).toLinearSpace();
  return [r, g, b] as const;
};
const FREE = linear("#3dff8f"),
  WAIT = linear("#ff9e1f"),
  STOP = linear("#ff3b30"),
  WHITE = linear("#dbe9ff");

/** From the colour of a gate that charges to that of an open one. */
const gateColour = ({ light }: GateLook) => {
  const charging = new Color3(...linear(light.charging)),
    open = new Color3(...linear(light.open));
  return (power: number) =>
    Color3.Lerp(charging, open, clamp((power - 0.48) / 0.3));
};
export function createCurtain(
  scene: Scene,
  root: TransformNode,
  look: GateLook,
) {
  const mesh = setMeshRole(new Mesh("jump-gate-light", scene), "effect"),
    data = new VertexData(),
    w = look.mouthM + 1,
    d = look.light.deepM;
  data.positions = [-w, 0, -d, w, 0, -d, w, 0, d, -w, 0, d];
  data.uvs = [-1, -1, 1, -1, 1, 1, -1, 1];
  data.indices = [0, 2, 1, 0, 3, 2];
  data.applyToMesh(mesh);
  const material = new ShaderMaterial(
    "jump-gate-light",
    scene,
    useNativeShaders(scene)
      ? CURTAIN_VERTEXWGSL
      : { vertexSource: CURTAIN_VERTEX, fragmentSource: CURTAIN_FRAGMENT },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "tint", "power", "time"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.position.y = 1.2;
  mesh.parent = root;
  const colour = gateColour(look),
    tint = new Vector3();
  return {
    mesh,
    set(power: number, seconds: number, _out?: boolean) {
      mesh.setEnabled(power > 0.01);
      const { r, g, b } = colour(power);
      material.setVector3("tint", tint.set(r, g, b));
      material.setFloat("power", power);
      // Kept small: the noise is not made for large numbers.
      material.setFloat("time", seconds % 600);
    },
    dispose() {
      material.dispose();
      mesh.dispose();
    },
  };
}

/** Roof machines, lamp bars and rings: hidden meshes that every gate of this look copies. The gate at the
 * other end of a jump then needs nothing new, and the page does not stop for it (#1637). */
function* buildSolids(scene: Scene, look: GateLook, kit: StationKit) {
  const geometry = createStationGeometry(STATION_OUTSIDE_ROW),
    { plan } = look,
    ground = plan.wings[0]!.decks[0]!;
  for (const part of look.parts)
    for (const { piece, wing: id, room, at, turns = 0 } of look.roofs) {
      yield;
      const wing = plan.wings.find((w) => w.id === id)!,
        { deck, storeys } = plan.rooms.find((r) => r.id === room)!,
        sink = geometry
          .at(part.at[0], part.at[1], 0, part.heading)
          .at(
            wing.origin[0],
            wing.origin[1],
            (deck - ground + storeys) * plan.deckPitchM - 0.1,
            (wing.angleDeg * Math.PI) / 180,
          );
      kit.stamp(sink, piece, at[0], at[1], 0, (turns * Math.PI) / 2, {
        lod: 0,
      });
    }
  function* both(
    piece: string,
    points: readonly (readonly [number, number])[],
  ) {
    for (const [x, y] of points)
      for (const side of [x, -x]) {
        yield;
        for (const layer of ["solid", "signal"] as const)
          kit.stamp(geometry, piece, side, y, 0, 0, { lod: 0, layer });
      }
  }
  yield* both(look.lampPiece ?? "dock.approach.bar", look.lamps);
  yield* both(look.lampPiece ?? "dock.lane.post", look.posts);
  // One mesh each: whoever sees a gate sees most of it, and each more is another draw (#766).
  const { rings } = look,
    makeStill = yield* geometry.packSteps(),
    ringed = rings && createStationGeometry(STATION_OUTSIDE_ROW),
    glows = [...geometry.glows];
  if (rings && ringed) {
    yield* ringBody(kit, ringed);
    for (const along of rings)
      for (const glow of ringed.glows)
        glows.push({
          ...glow,
          at: [glow.at[0], glow.at[1] + along, glow.at[2]],
        });
  }
  const makeRing = ringed && (yield* ringed.packSteps());
  yield;
  const still = makeStill("jump-gate", scene),
    ring = makeRing?.("jump-gate-ring", scene),
    meshes = [still, ring].filter((mesh) => mesh !== undefined);
  for (const mesh of meshes) mesh.setEnabled(false);
  const reachOf = (mesh?: Mesh) => {
      const { minimum, maximum } = mesh?.getBoundingInfo() ?? NOWHERE;
      return Math.max(
        Math.hypot(minimum.x, minimum.z),
        Math.hypot(maximum.x, maximum.z),
      );
    },
    along = Math.max(0, ...(rings ?? []).map(Math.abs));
  let thinned: Promise<void> | undefined;
  return {
    glows,
    /** How far its parts stand from its middle, metres. */
    reach: Math.max(reachOf(still), reachOf(ring) + along),
    /** Makes its versions for far away, once. */
    thinOut: (pause: () => Promise<void>) =>
      (thinned ??= (async () => {
        for (const mesh of meshes) await addFarSteps(mesh, pause);
      })()),
    /** The same triangles again, in the paints of the faction. */
    copy(
      root: TransformNode,
      { solid }: ReturnType<typeof createStationMaterials>,
    ) {
      const copies = meshes.map((mesh) => copyOf(mesh, root, solid));
      for (const copy of copies) showStep(copy, 0);
      if (rings && ring) repeatRing(copies.at(-1)!, rings);
      return copies;
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
    },
  };
}

const NOWHERE = { minimum: Vector3.Zero(), maximum: Vector3.Zero() };

/** One lamp quad on each bar and post, and where it is on the way: 0 at the gate. Ships keep right: the
 * lamps on the right show the way in, those on the left the way out. Nobody goes in at the back. */
function lampQuads(look: GateLook) {
  const quads: GlowQuad[] = [],
    lamps: { row: "in" | "out" | "back"; place: number; big: boolean }[] = [];
  const add = (
    [x, y]: readonly [number, number],
    half: number,
    up: number,
    place: number,
  ) => {
    for (const side of [x, -x]) {
      quads.push({
        shape: GlowShape.Lamp,
        at: [side, y, up],
        right: [half, 0, 0],
        up: [0, half, 0],
      });
      lamps.push({
        row: y > 0 ? "back" : side > 0 ? "in" : "out",
        place,
        big: half > 3,
      });
    }
  };
  look.lamps.forEach((at, i) =>
    add(at, 3, 1, i / Math.max(1, look.lamps.length - 1)),
  );
  // A buoy is lower than a post.
  for (const at of look.posts)
    look.lampPiece ? add(at, 5, 0.9, 1) : add(at, 7, 7.4, 1);
  return { quads, lamps };
}

export function createJumpGates(
  scene: Scene,
  options: {
    kit: () => Promise<StationKit>;
    paintSets?: readonly StationKitPaint[];
    glow?: () => boolean;
  },
) {
  interface Entry {
    key: string;
    /** Of its shape. */
    shape: string;
    root: TransformNode;
    light: ReturnType<typeof createCurtain>;
    lights: ReturnType<typeof createGlowMesh>;
    lamps: ReturnType<typeof lampQuads>["lamps"];
    glow: ReturnType<typeof createStationGlow>;
    /** All its shaders are there, also those of the light that is still off. */
    built: boolean;
    /** Shader compilation finished; an arriving gate may show immediately without waiting for pipelines. */
    shadersReady?: boolean;
    /** A ship is emerging from this gate now: never hold it back. */
    urgent?: boolean;
    /** It was in the picture. */
    seen?: boolean;
    pods?: ReturnType<typeof createPods>;
    /** Its solid parts, how far they reach, and which step of them is shown (`far-steps.ts`). */
    parts: readonly Mesh[];
    reach: number;
    step: number;
    dispose(): void;
  }
  interface Shape {
    solids: ReturnType<typeof finishSolids>;
    /** One fully prepared ring through the gap between preview and live rows. */
    spare?: Entry;
    wild: KeptShapes;
    steps?: ReturnType<typeof makeWildShapes>;
    usedAt: number;
  }
  /** Generators hold the light of their lamps, which has the colours of the faction. */
  const shapeKey = (s: JumpGateState, look: GateLook) =>
    look.pods ? `${s.look}|${s.factionId}` : s.look;
  function dropShape({ solids, wild, spare }: Shape) {
    spare?.dispose();
    solids.dispose();
    for (const { mesh } of wild.values()) mesh.dispose();
  }
  const keyOf = (s: JumpGateState) => `${s.look}|${s.factionId}`;
  const nextFrame = () =>
    new Promise<void>((done) => {
      scene.onAfterRenderObservable.addOnce(() => done());
    });
  const entries = new Map<string, Entry>(),
    /** Out of sight, with what was known of them last, until nothing of them is left in the picture. */
    going = new Set<{ entry: Entry; state: JumpGateState }>(),
    fades = appearFades(scene),
    shareOf = (entry: Entry) => fades?.share(entry.root) ?? 1,
    shapes = new Map<string, Shape>();
  /** The last state of each gate in the picture. */
  const states = new Map<string, JumpGateState>();
  function leave(id: string, entry: Entry) {
    const state = states.get(id);
    entries.delete(id);
    // During the tunnel the old rows and the preview can disappear before
    // an ordinary row reaches the camera. Retain only a hidden, finished ring.
    // Visible departures still go through their normal stipple fade.
    const shape = shapes.get(entry.shape);
    if (
      shape &&
      gateLook(entry.shape)?.rings &&
      entry.built &&
      !entry.root.isEnabled(false)
    ) {
      shape.spare?.dispose();
      shape.spare = entry;
      fades?.drop(entry.root);
      entry.root.name = entry.root.id = "jump-gate-standby";
      entry.seen = false;
      return;
    }
    if (!state || !fades || fades.still || !entry.root.isEnabled(false))
      return entry.dispose();
    const own = { entry, state };
    going.add(own);
    fades.leave(entry.root, () => {
      going.delete(own);
      entry.dispose();
    });
  }
  let kit: StationKit | undefined,
    asked = false,
    disposed = false;
  function ask() {
    if (asked) return;
    asked = true;
    options.kit().then(
      (loaded) => {
        kit = loaded;
      },
      (error: unknown) => {
        console.warn("jump gate unavailable", error);
      },
    );
  }
  const packing = new Map<string, ReturnType<typeof buildSolids>>();
  function finishSolids(look: GateLook, kit: StationKit) {
    return finishSteps(buildSolids(scene, look, kit));
  }
  /** Same geometry for both ends. Keep yielding if a live row overtakes the preview. */
  function packAhead(
    state: JumpGateState,
    look: GateLook,
    kit: StationKit,
    usedAt: number,
    until: number,
  ) {
    const key = shapeKey(state, look);
    if (shapes.has(key)) return true;
    let work = packing.get(key);
    if (!work) packing.set(key, (work = buildSolids(scene, look, kit)));
    do {
      const step = work.next();
      if (step.done) {
        packing.delete(key);
        shapes.set(key, { solids: step.value, wild: new Map(), usedAt });
        return performance.now() < until;
      }
    } while (performance.now() < until);
    return false;
  }
  function shapeOf(
    state: JumpGateState,
    look: GateLook,
    pieces: StationKit,
    usedAt: number,
  ): Shape {
    const key = shapeKey(state, look);
    let shape = shapes.get(key);
    if (!shape)
      shapes.set(
        key,
        (shape = {
          solids: finishSolids(look, pieces),
          wild: new Map(),
          usedAt,
        }),
      );
    return shape;
  }
  /** Makes a part of a wild gate; false when there is nothing left to make (#1694). */
  function makeAhead(
    state: JumpGateState,
    look: GateLook,
    pieces: StationKit,
    seconds: number,
  ): boolean {
    const known = shapes.has(shapeKey(state, look)),
      shape = shapeOf(state, look, pieces, seconds);
    shape.usedAt = seconds;
    if (!known) return true;
    if (!shape.steps) {
      const { lampColor, dispose } = createStationMaterials(
        scene,
        look.plan,
        options.paintSets ?? [],
        state.factionId,
      );
      dispose();
      shape.steps = makeWildShapes(scene, shape.wild, look, pieces, lampColor);
    }
    return !shape.steps.next().done;
  }
  function build(
    state: JumpGateState,
    look: GateLook,
    pieces: StationKit,
    seconds: number,
  ): Entry {
    const { solids, wild } = shapeOf(state, look, pieces, seconds),
      root = canAppear(
        answersPing(
          new TransformNode(`jump-gate:${state.id}`, scene),
          "station",
          { clearOnly: true },
        ),
      ),
      materials = createStationMaterials(
        scene,
        look.plan,
        options.paintSets ?? [],
        state.factionId,
      ),
      pods = look.pods && createPods(scene, root, look, materials, wild),
      light =
        look.light.kind === "rings"
          ? createRingLight(scene, root, look, gateColour(look))
          : look.pods
            ? createStorm(scene, root, look, gateColour(look), wild)
            : createCurtain(scene, root, look),
      { quads, lamps } = lampQuads(look),
      lights = createGlowMesh(scene, root, quads),
      glow = createStationGlow(scene, root, options.glow);
    fadeableMaterial(materials.solid);
    const { reach } = solids,
      parts = solids.copy(root, materials);
    glow.set([
      stationGlowCards(
        [...solids.glows, ...(pods?.glows ?? [])],
        materials.lampColor,
      ),
    ]);
    return {
      key: keyOf(state),
      shape: shapeKey(state, look),
      root,
      light,
      lights,
      lamps,
      glow,
      built: false,
      pods,
      reach,
      parts,
      step: 0,
      dispose() {
        glow.dispose();
        lights.dispose();
        light.dispose();
        root.dispose();
        materials.dispose();
      },
    };
  }
  /** Small on the screen: the far version. */
  function detail(entry: Entry): boolean {
    const { pods, root, parts, reach } = entry,
      camera = scene.activeCamera;
    if (!camera) return false;
    const away = Vector3.Distance(camera.globalPosition, root.position);
    entry.step = gateStep(dotsPerMetre(scene, away - reach), entry.step);
    let changed = false;
    for (const part of parts) if (showStep(part, entry.step)) changed = true;
    if (!pods) return changed;
    const px = projectedRadiusPx(
      PODS_M,
      away,
      camera.fov,
      scene.getEngine().getRenderHeight(),
    );
    return (
      pods.showFar(px < (pods.isFar() ? PODS_NEAR_PX : PODS_FAR_PX)) || changed
    );
  }
  /** Lamps run towards the gate on the way in, and away from it on the way out. */
  function shine(
    entry: Entry,
    s: JumpGateState,
    seconds: number,
    still: boolean,
    share: number,
  ) {
    const using = /alignment|charging|opening|transit/.test(s.phase),
      out = /fault|power_loss/.test(s.phase),
      entryColor =
        out || s.busy ? STOP : using || s.phase !== "standby" ? WAIT : FREE,
      speed = using ? 1.4 : 0.5;
    entry.lamps.forEach(({ row, place, big }, i) => {
      if (row === "back") {
        entry.lights.set(i, STOP, 0.3 * share);
        return;
      }
      const exit = row === "out",
        color = exit ? (s.arriving ? WAIT : WHITE) : entryColor,
        wave = still
          ? 0.6
          : 0.5 +
            0.5 *
              Math.cos(
                2 * Math.PI * (seconds * speed + (exit ? -place : place)),
              );
      entry.lights.set(
        i,
        color,
        share *
          (out && !exit
            ? 0.35
            : (big ? 0.7 : 0.25) + (big ? 0.2 : 0.75) * wave ** 3),
      );
    });
    entry.lights.flush();
  }
  function create(
    state: JumpGateState,
    look: GateLook,
    kit: StationKit,
    seconds: number,
  ) {
    const shape = shapes.get(shapeKey(state, look));
    if (shape?.spare?.key === keyOf(state)) {
      const made = shape.spare;
      shape.spare = undefined;
      shape.usedAt = seconds;
      made.root.name = made.root.id = `jump-gate:${state.id}`;
      made.step = 0;
      for (const part of made.parts) showStep(part, 0);
      // The root stays disabled until update has the live row. draw() supplies
      // its new transform, direction, power, lamp colours and current time.
      entries.set(state.id, made);
      return made;
    }
    const made = build(state, look, kit, seconds);
    made.urgent = state.arriving > 0;
    entries.set(state.id, made);
    made.root.setEnabled(false);
    // The curtain is the first thing lit at charge. The rest of the gate
    // keeps its ordinary priority, including its heavy station structure.
    enqueueWebGPUPipelinePrewarm(scene, made.light.mesh, "jump");
    const prewarm = getWebGPUPipelinePrewarm(scene);
    void buildShadersAhead(
      made.root.getChildMeshes(),
      nextFrame,
      () => entries.get(state.id) === made,
    ).then(async () => {
      if (entries.get(state.id) !== made) return;
      made.shadersReady = true;
      enqueueWebGPUPipelinePrewarmRoot(scene, made.root, "jump");
      if (!made.urgent && prewarm?.supported) {
        const meshes = made.root.getChildMeshes();
        const deadline = performance.now() + 1500;
        for (let waited = 0; waited < 45; waited++) {
          if (entries.get(state.id) !== made || scene.isDisposed) return;
          if (made.urgent || prewarm.ensureMeshReady(meshes, "jump")) break;
          if (performance.now() >= deadline) break;
          await new Promise<void>((done) => {
            const timer = setTimeout(done, 100);
            void nextFrame().then(() => {
              clearTimeout(timer);
              done();
            });
          });
        }
      }
      if (entries.get(state.id) !== made) return;
      made.built = true;
      void shapes.get(made.shape)?.solids.thinOut(nextFrame);
    });
    return made;
  }
  /** Where it stands, and all of it that is light. */
  function draw(
    entry: Entry,
    state: JumpGateState,
    origin: { x: number; y: number },
    seconds: number,
    still: boolean,
  ) {
    const { root, light, pods, glow } = entry,
      share = shareOf(entry),
      power = gatePower(state),
      time = still ? 0 : seconds;
    const x = state.x - origin.x,
      z = origin.y - state.y;
    if (!root.position.equalsToFloats(x, 0, z)) root.position.set(x, 0, z);
    if (root.rotation.y !== state.heading) root.rotation.y = state.heading;
    pods?.turn(power, time);
    // Light has no dots: it grows with the rest.
    light.set(power * share, time, !!state.arriving);
    glow.power(share);
    shine(entry, state, seconds, still, share);
  }
  return {
    /** Static only. No live power, ships, light or lane state. */
    prepare(
      poses: import("../arrival").ArrivalScene["gates"],
      seconds: number,
      until: number,
    ) {
      if (!poses.length) return true;
      ask();
      if (!kit || disposed) return false;
      for (const pose of poses) {
        const look = gateLook(pose.look);
        if (!look || entries.has(pose.id)) continue;
        if (performance.now() >= until) return false;
        const state = {
          ...pose,
          phase: "idle",
          elapsed: 0,
          length: 0,
          shipId: "",
          arriving: 0,
          busy: false,
        };
        if (!packAhead(state, look, kit, seconds, until)) return false;
        if (look.pods && makeAhead(state, look, kit, seconds)) return false;
        create(state, look, kit, seconds);
      }
      return poses.every((p) => !gateLook(p.look) || entries.get(p.id)?.built);
    },
    /** True when a gate came or went. */
    update(
      gates: readonly JumpGateState[],
      origin: { x: number; y: number },
      seconds: number,
      { still = false, hidden = false } = {},
      preview?: import("../arrival").ArrivalScene["gates"],
    ): boolean {
      let changed = false;
      const near = gates.filter(
        ({ x, y, arriving, look }) =>
          // The gate where a ship is about to come out is ready before it is seen.
          arriving > 0 ||
          Math.hypot(x - origin.x, y - origin.y) <
            (gateLook(look)?.pods ? PODS_VISIBLE_M : VISIBLE_M),
      );
      if (near.length) ask();
      const kept = new Set(near.map(({ id }) => id));
      if (preview)
        for (const pose of preview) {
          kept.add(pose.id);
          const gate = entries.get(pose.id);
          if (!gate) continue;
          if (
            !near.some((g) => g.id === pose.id) &&
            gate.root.isEnabled(false)
          ) {
            gate.root.setEnabled(false);
            changed = true;
          }
          const look = gateLook(pose.look);
          const shape =
            look &&
            shapes.get(
              look.pods ? pose.look + "|" + pose.factionId : pose.look,
            );
          if (shape) shape.usedAt = seconds;
        }
      for (const [id, entry] of entries)
        if (!kept.has(id)) {
          if (hidden) entry.root.setEnabled(false);
          leave(id, entry);
          states.delete(id);
          changed = true;
        }
      for (const own of [...going]) {
        const { entry, state } = own,
          back = near.find(({ id }) => id === state.id);
        if (back && !entries.has(back.id) && entry.key === keyOf(back)) {
          going.delete(own);
          entries.set(back.id, entry);
          fades!.arrive(entry.root);
        } else if (hidden) entry.root.setEnabled(false);
        else draw(entry, state, origin, seconds, still);
        changed = true;
      }
      if (!kit || disposed) return changed;
      // Live gates can come into range without any advance notice. Share the
      // same allowance between them, even after the preview has expired.
      const until = performance.now() + 2;
      for (const state of near) {
        const look = gateLook(state.look);
        if (!look) continue;
        let entry = entries.get(state.id);
        if (entry?.key !== keyOf(state)) {
          if (
            (fades || packing.has(shapeKey(state, look))) &&
            (performance.now() >= until ||
              !packAhead(state, look, kit, seconds, until))
          )
            continue;
          if (look.pods && makeAhead(state, look, kit, seconds)) continue;
          if (entry) leave(state.id, entry);
          entry = create(state, look, kit, seconds);
        }
        if (state.arriving > 0) {
          entry.urgent = true;
          if (entry.shadersReady) entry.built = true;
        }
        const shown = entry.built && !hidden;
        if (entry.root.isEnabled(false) !== shown) {
          entry.root.setEnabled(shown);
          // Who comes out of it sees it at once.
          if (shown && !entry.seen && !state.arriving)
            fades?.arrive(entry.root);
          else fades?.drop(entry.root);
          entry.seen ||= shown;
          changed = true;
        }
        if (shown) states.set(state.id, state);
        shapes.get(shapeKey(state, look))!.usedAt = seconds;
        const lit = entry.light.mesh.isEnabled(false);
        draw(entry, state, origin, seconds, still);
        if (detail(entry)) changed = true;
        if (lit !== entry.light.mesh.isEnabled(false)) changed = true;
        if (entry.glow.sync()) changed = true;
      }
      if (packing.size) {
        const needed = new Set(
          [...near, ...(preview ?? [])].map((pose) =>
            gateLook(pose.look)?.pods
              ? pose.look + "|" + pose.factionId
              : pose.look,
          ),
        );
        for (const key of packing.keys())
          if (!needed.has(key)) packing.delete(key);
      }
      for (const [key, shape] of shapes)
        if (seconds - shape.usedAt > KEPT_S) {
          dropShape(shape);
          shapes.delete(key);
        }
      return changed;
    },
    dispose() {
      disposed = true;
      for (const entry of [
        ...entries.values(),
        ...[...going].map((own) => own.entry),
      ])
        entry.dispose();
      entries.clear();
      going.clear();
      for (const shape of shapes.values()) dropShape(shape);
      shapes.clear();
      packing.clear();
    },
  };
}

const CURTAIN_VERTEXWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform worldViewProjection: mat4x4f;
varying at: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.at = vertexInputs.uv;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying at: vec2f;
uniform tint: vec3f;
uniform power: f32;
uniform time: f32;
fn line(d: f32, w: f32) -> f32 {
  return exp(-d * d / (w * w));
}
fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(41.3, 289.1))) * 43758.5);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let bulge = sqrt(max(0.0, 1.0 - fragmentInputs.at.x * fragmentInputs.at.x));
  let s = fragmentInputs.at.y / max(0.06, bulge * 0.92);
  var lines: f32 = 0.0;
  for (var i: i32 = -5; i <= 5; i++) {
    let k = f32(i) / 5.0;
    let wave = 0.012 * sin(fragmentInputs.at.x * 9.0 + uniforms.time * 2.0 + f32(i) * 1.7);
    lines += (0.3 + 0.3 * (1.0 - abs(k))) * line(s - k * uniforms.power - wave, 0.022 / max(0.35, bulge));
  }
  let body = (1.0 - smoothstep(0.0, 1.0, abs(s))) * uniforms.power * uniforms.power;
  let n = noise(vec2f(fragmentInputs.at.x * 7.0 + uniforms.time * 0.3, s * 5.0)) * 0.6 + noise(vec2f(fragmentInputs.at.x * 18.0, s * 14.0 - uniforms.time)) * 0.4;
  let core = line(s, 0.16) * uniforms.power * uniforms.power;
  let side = pow(abs(fragmentInputs.at.x), 10.0) * bulge * uniforms.power * (1.0 - smoothstep(0.1, 1.0, abs(fragmentInputs.at.y) * 1.6));
  lines *= 0.35 + 0.65 * uniforms.power;
  let light = uniforms.tint * (lines * 0.9 + body * (0.18 + 0.5 * n) + side) + mix(uniforms.tint, vec3f(1.0), 0.75) * core * (0.55 + 0.5 * n);
  fragmentOutputs.color = vec4f(light * (1.0 - smoothstep(0.9, 1.0, abs(fragmentInputs.at.y))) * smoothstep(0.0, 0.1, uniforms.power), 1.0);
}`,
};
