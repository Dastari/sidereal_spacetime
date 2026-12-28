import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { advanceIonHeat, ionColour } from "./ion-colour";
import { setMeshRole } from "../mesh-roles";
import { driveOutput, fraction, type Playback } from "../orbital-motion";
import {
  TEMPLATE_MAIN_ENGINE_PIECE,
  type TemplatePropulsionPlan,
} from "./authored-template-propulsion";
import { prefabExhaustActuator, type ExhaustJet } from "./exhaust";
import { authoredInstanceMatrix } from "./wayfarer-authored-study";

/** The workshop fits the complete study pod to the module envelope. The flight
 * force application point can sit well inside that model. Use its aft face. */
export function orbitalNozzles(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  plan: TemplatePropulsionPlan,
  view: "deck" | "flight",
  includeSteering = false,
) {
  const pieces = new Map(plan.pieces.map((p) => [p.id, p]));
  const origin = prefabOrigin(doc);
  return plan.instances.flatMap((row) => {
    if (
      !row.object.startsWith("propulsion:") ||
      (row.view !== "both" && row.view !== view)
    )
      return [];
    const pod = pieces.get(row.piece);
    if (!pod) return [];
    const id = row.object.replace(/^propulsion:/, "mount-");
    const steering = includeSteering && /^drive\.rcs\.t[2-5]\./.test(pod.id);
    if (!steering && prefabExhaustActuator(id, doc, catalog)?.kind !== "main")
      return [];
    const fit = Matrix.FromArray(
      authoredInstanceMatrix(pod.frame, row.matrix, origin),
    );
    if (pod.exits)
      return pod.exits.map(([x, y, z, radius]) => ({
        id,
        center: Vector3.TransformCoordinates(new Vector3(x, z, -y), fit),
        outward: Vector3.TransformNormal(Vector3.Forward(), fit).normalize(),
        up: Vector3.TransformNormal(Vector3.Up(), fit).normalize(),
        radius,
        offset: 0,
      }));
    if (pod.id !== TEMPLATE_MAIN_ENGINE_PIECE) return [];
    const { boundsMin: lo, boundsMax: hi } = pod;
    const exit = new Vector3(lo[0], (lo[2] + hi[2]) / 2, -(lo[1] + hi[1]) / 2);
    const outward = Vector3.TransformNormal(Vector3.Left(), fit).normalize();
    const up = Vector3.TransformNormal(Vector3.Up(), fit);
    const across = Vector3.TransformNormal(Vector3.Forward(), fit);
    const radius =
      Math.min(
        up.length() * (hi[2] - lo[2]),
        across.length() * (hi[1] - lo[1]),
      ) / 2;
    return [
      {
        id,
        center: Vector3.TransformCoordinates(exit, fit),
        outward,
        up: up.normalize(),

        radius,
        offset: 0.052,
      },
    ];
  });
}

/** Bind each bank to its original actuator once. Both local and remote ships
 * pass achieved output through this adapter, including zero and loss of input. */
export function mountExhaust(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  plan: TemplatePropulsionPlan,
) {
  if (!plan.pieces.some((p) => p.exits)) return undefined;
  const bySource = new Map<
    string,
    { nozzleX: number; nozzleY: number; height: number; radius: number }[]
  >();
  const axes = new Map<string, Vector3>();
  for (const { id, center, radius, outward } of orbitalNozzles(
    doc,
    catalog,
    plan,
    "flight",
    true,
  )) {
    axes.set(id, outward);
    const group = bySource.get(id) ?? [];
    group.push({
      nozzleX: center.x,
      nozzleY: -center.z,
      height: center.y,
      radius: 0.62 * radius,
    });
    bySource.set(id, group);
  }
  if (!bySource.size) return undefined;
  return (jets: ExhaustJet[]) =>
    jets.flatMap((jet) => {
      // The centre actuator feeds every forward-facing port of a steering
      // cluster. The lateral jets keep their own fixed, along-face positions.
      const id = jet.kind === "rcs" ? jet.id.split("#", 1)[0]! : jet.id;
      const bank = bySource.get(id);
      if (!bank) return [jet];
      if (jet.kind === "rcs") {
        const axis = axes.get(id)!;
        if (axis.x * jet.exhaustX - axis.z * jet.exhaustY < 0.99) return [jet];
      }
      return bank.map((port, index) => ({
        ...jet,
        ...port,
        id: index ? jet.id + "#exit-" + index : jet.id,
      }));
    });
}

// One camera-facing gradient per nozzle. Its centre remains attached in
// ship space. Projecting the axis gives a short, tapered side profile and
// a round halo aft without masking the authored concentric emitter rings.
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec3 axis;
uniform float ionPhase;
uniform mat4 worldView;
uniform mat4 projection;
varying vec2 plane;
varying vec3 direction;
varying float phase;
void main() {
  vec4 center = worldView * vec4(position, 1.);
  vec3 exitAxis = mat3(worldView) * axis;
  direction = normalize(exitAxis);
  plane = uv;
  phase = ionPhase + dot(position, vec3(1.83, 3.17, .43));
  center.xy += uv * length(exitAxis);
  gl_Position = projection * center;
}`;
const fragmentSource = `
precision highp float;
uniform vec3 plume;
uniform float supply;
uniform float overload;
uniform float thrust;
varying vec2 plane;
varying vec3 direction;
varying float phase;
void main() {
  float side = length(direction.xy);
  vec2 dir = direction.xy / max(.001, side);
  float along = dot(plane, dir);
  float across = abs(dot(plane, vec2(-dir.y, dir.x)));
  float radius2 = dot(plane, plane);
  // Aft, leave the emitter rings visible. In profile, project the
  // collar and its two cooling bands along the nozzle axis.
  float profile = smoothstep(.22, .95, side);
  float arc = along + .38 * across * across;
  float waist = mix(.81, .39, smoothstep(.15, 1.42, arc));
  float collar = smoothstep(-.26, -.02, along) *
                 (1. - smoothstep(.58, .95, arc)) *
                 (1. - smoothstep(waist - .12, waist, across));
  float band = 1. - smoothstep(.025, .095, min(abs(arc - .17), abs(arc - .49)));
  vec2 offset = plane - direction.xy * .47;
  float flare = exp(-1.8 * dot(offset, offset)) + .32 * exp(-.82 * radius2);
  // A moving compression knot crosses a tapered inner plume. Aft, the
  // same pulse washes over the lip without covering the authored rings.
  float lengthScale = .18 + .82 * thrust + .36 * overload;
  float travel = along / lengthScale;
  float pressure = .5 + .5 * cos(8. * travel - phase);
  float tailWidth = mix(.48, .03, smoothstep(.15, 1.74, travel)) *
                    (.84 + .16 * pressure);
  float tail = profile * smoothstep(.06, .38, along) *
               (1. - smoothstep(.36, 1.75, travel)) *
               (1. - smoothstep(.1 * tailWidth, tailWidth, across));
  float lip = (1. - profile) * (1. - smoothstep(.02, .19, abs(radius2 - .57)));
  vec3 tint = plume;
  vec3 ion = tint * tint;
  vec3 corona = ion * ion * flare * (1.32 + .12 * sin(phase));
  vec3 core = profile * collar * (ion * 1.85 + tint * (.35 + band * .92));
  core += tint * (.68 * exp(-6. * radius2) + lip * (.16 + .1 * pressure));
  core += mix(tint, vec3(1.), .36) * tail * (.51 + 1.62 * pressure);
  gl_FragColor = vec4((corona + core) * supply, 1.);
}`;

/** Local workshop preview only. One additive batch per bank, shared by all
 * active drives. Normal depth testing keeps the far drives behind the ship. */
export function orbitalExhaust(
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  plan: TemplatePropulsionPlan,
  view: "deck" | "flight",
  controls?: Playback,
) {
  const nozzles = orbitalNozzles(doc, catalog, plan, view);
  return previewPlumes(parent, nozzles, ionColour(new Color3(), 0), controls);
}

export function previewPlumes(
  parent: TransformNode,
  nozzles: readonly {
    center: Vector3;
    outward: Vector3;
    up: Vector3;
    radius: number;
    offset: number;
  }[],
  colour: Color3,
  controls?: Playback,
) {
  if (!nozzles.length) return;
  const positions: number[] = [],
    axes: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const haloRadius = 2.5;
  for (const { center, outward, up, radius, offset } of nozzles) {
    // The study emitter is centred 5.2% of a half-height below the casing
    // midpoint. Seat the billboard just beyond the last ring to avoid z-fighting.
    const anchor = center
      .add(outward.scale(0.12 * radius))
      .subtractInPlace(up.scale(offset * radius));
    const axis = outward.scale(radius);
    const base = positions.length / 3;
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      positions.push(anchor.x, anchor.y, anchor.z);
      axes.push(axis.x, axis.y, axis.z);
      uvs.push(haloRadius * x, haloRadius * y);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    // Vertex positions expand in the shader. Include the halo in frustum tests.
    const span = Vector3.One().scaleInPlace(haloRadius * radius);
    min.minimizeInPlace(anchor.subtract(span));
    max.maximizeInPlace(anchor.add(span));
  }
  const scene = parent.getScene();
  const material = new ShaderMaterial(
    "orbital-nozzle",
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "axis", "uv"],
      uniforms: [
        "worldView",
        "projection",
        "plume",
        "supply",
        "overload",
        "thrust",
        "ionPhase",
      ],
      needAlphaBlending: true,
    },
  );
  const tint = colour.clone();
  material.setColor3("plume", tint);
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_ADD;
  const mesh = setMeshRole(new Mesh("orbital-nozzles", scene), "effect");
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.uvs = uvs;
  data.applyToMesh(mesh);
  mesh.setVerticesData("axis", axes, false, 3);
  mesh.setBoundingInfo(new BoundingInfo(min, max));
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.material = material;
  let phase = 0,
    heat = 0;
  const update = (dt: number) => {
    if (!parent.isEnabled() && dt > 0) return;
    const thrust = controls ? driveOutput(controls) : 1;
    const supply =
      fraction(controls?.supply ?? 1) *
      thrust *
      (controls?.state === "damaged" ? 0.26 : 1);
    const overload = controls?.state === "overload";
    mesh.isVisible = supply > 0 && controls?.effects !== false;
    if (!mesh.isVisible) return;
    if (!controls?.paused) {
      heat = advanceIonHeat(
        heat,
        overload || !!controls?.redline,
        Math.min(0.1, dt),
      );
      material.setColor3("plume", ionColour(tint, heat, colour));
      phase =
        (phase + Math.min(0.1, dt) * (4 + 7 * thrust + (overload ? 8 : 0))) %
        (2 * Math.PI);
    }
    material.setFloat("ionPhase", phase);
    material.setFloat("supply", supply);
    material.setFloat("thrust", thrust);
    material.setFloat("overload", overload ? 1 : 0);
  };
  update(0);
  const observer = scene.onBeforeRenderObservable.add(() =>
    update(scene.getEngine().getDeltaTime() / 1000),
  );
  mesh.onDisposeObservable.addOnce(() =>
    scene.onBeforeRenderObservable.remove(observer),
  );
  mesh.onDisposeObservable.addOnce(() => material.dispose());
  return mesh;
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute axis: vec3f;
uniform ionPhase: f32;
uniform worldView: mat4x4f;
uniform projection: mat4x4f;
varying plane: vec2f;
varying direction: vec3f;
varying phase: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var centerValue: vec4f = uniforms.worldView * vec4f(vertexInputs.position, 1.);
  let exitAxis = mat3x3f(uniforms.worldView[0].xyz, uniforms.worldView[1].xyz, uniforms.worldView[2].xyz) * vertexInputs.axis;
  vertexOutputs.direction = normalize(exitAxis);
  vertexOutputs.plane = vertexInputs.uv;
  vertexOutputs.phase = uniforms.ionPhase + dot(vertexInputs.position, vec3f(1.83, 3.17, .43));
  centerValue = vec4f(centerValue.xy+(vertexInputs.uv * length(exitAxis)), centerValue.zw);
  vertexOutputs.position = uniforms.projection * centerValue;
}`,
  fragmentSource: /* wgsl */ `
uniform plume: vec3f;
uniform supply: f32;
uniform overload: f32;
uniform thrust: f32;
varying plane: vec2f;
varying direction: vec3f;
varying phase: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let side = length(fragmentInputs.direction.xy);
  let dir = fragmentInputs.direction.xy / max(.001, side);
  let along = dot(fragmentInputs.plane, dir);
  let across = abs(dot(fragmentInputs.plane, vec2f(-dir.y, dir.x)));
  let radius2 = dot(fragmentInputs.plane, fragmentInputs.plane);
  let profile = smoothstep(.22, .95, side);
  let arc = along + .38 * across * across;
  let waist = mix(.81, .39, smoothstep(.15, 1.42, arc));
  let collar = smoothstep(-.26, -.02, along) * (1. - smoothstep(.58, .95, arc)) * (1. - smoothstep(waist - .12, waist, across));
  let band = 1. - smoothstep(.025, .095, min(abs(arc - .17), abs(arc - .49)));
  let offset = fragmentInputs.plane - fragmentInputs.direction.xy * .47;
  let flare = exp(-1.8 * dot(offset, offset)) + .32 * exp(-.82 * radius2);
  let lengthScale = .18 + .82 * uniforms.thrust + .36 * uniforms.overload;
  let travel = along / lengthScale;
  let pressure = .5 + .5 * cos(8. * travel - fragmentInputs.phase);
  let tailWidth = mix(.48, .03, smoothstep(.15, 1.74, travel)) * (.84 + .16 * pressure);
  let tail = profile * smoothstep(.06, .38, along) * (1. - smoothstep(.36, 1.75, travel)) * (1. - smoothstep(.1 * tailWidth, tailWidth, across));
  let lip = (1. - profile) * (1. - smoothstep(.02, .19, abs(radius2 - .57)));
  let tint = uniforms.plume;
  let ion = tint * tint;
  let corona = ion * ion * flare * (1.32 + .12 * sin(fragmentInputs.phase));
  var core: vec3f = profile * collar * (ion * 1.85 + tint * (.35 + band * .92));
  core += tint * (.68 * exp(-6. * radius2) + lip * (.16 + .1 * pressure));
  core += mix(tint, vec3f(1.), .36) * tail * (.51 + 1.62 * pressure);
  fragmentOutputs.color = vec4f((corona + core) * uniforms.supply, 1.);
}`,
};
