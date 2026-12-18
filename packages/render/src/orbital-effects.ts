import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Playback } from "./orbital-motion";

// Analytic falloff in the WebGL inspection stage. These translucent effects
// need no image assets, dynamic lights, or full-screen bloom pass.
function glow(scene: Scene, colour: Color3, mode: number) {
  const material = new ShaderMaterial(
    "inspection-glow",
    scene,
    {
      vertexSource: `
      precision highp float;
      attribute vec3 position;
      attribute vec2 uv;
      uniform mat4 worldViewProjection;
      varying vec2 vUV;
      void main(){ vUV=uv; gl_Position=worldViewProjection*vec4(position,1.0); }`,
      fragmentSource: `
      precision highp float;
      varying vec2 vUV;
      uniform vec3 colour;
      uniform float mode, phase, energy;
      void main(){
        vec2 q = vUV*2.0-1.0;
        float d = dot(q,q);
        float t = vUV.y;
        float brightness;
        if (mode < 0.5){
          brightness = 0.7*exp(-7.0*d) + 1.8*exp(-72.0*d)
            + 0.29*exp(-40.0*abs(q.x*q.y)-3.2*d);
        } else if(mode < 1.5) {
          float bands = pow(0.5+0.5*cos(29.0*t+phase),4.0);
          float rays = pow(0.5+0.5*cos(vUV.x*50.2655+3.0*t),5.0);
          brightness = (0.1+0.28*bands+0.35*rays)*(1.0-smoothstep(0.58,1.0,t));
        } else if(mode > 2.5) {
          float trim = step(0.78,cos(t*19.0));
          float rail = step(0.56,sin(25.13*vUV.x+phase));
          brightness = 0.26 + rail*0.2 + trim*0.76;
        } else {
          brightness = pow(t,2.4)*(0.72+0.2*sin(30.0*t-phase))*(1.0-smoothstep(0.88,1.0,t));
        }
        gl_FragColor=vec4(mix(colour,vec3(1.0),smoothstep(0.8,2.0,brightness)),min(1.0,energy*brightness));
      }`,
    },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "colour", "mode", "phase", "energy"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_ADD;
  material.setColor3("colour", colour).setFloat("mode", mode);
  return material;
}

// Local Atlas choreography only. No game ticks, targets or combat events.
type Pattern = "salvo" | "launch" | "beam" | "tractor" | "scan" | "shield";
export function effectPattern(id: string): Pattern | undefined {
  const [, family] = /^module\.([\w-]+)\.(?:sm|md|lg|xl)$/.exec(id) ?? [];
  switch (family) {
    case "plasma-turret":
    case "point-defense":
    case "flak-cannon":
    case "autocannon":
    case "side-cannon":
    case "railgun":
      return "salvo";
    case "missile-pod":
    case "torpedo-launcher":
      return "launch";
    case "mining-laser":
    case "laser-cannon":
      return "beam";
    case "tractor-projector":
      return "tractor";
    case "sensor-dish":
    case "radar-array":
    case "scanner-mast":
    case "relay-beacon":
      return "scan";
    case "shield-emitter":
    case "shield-generator":
      return "shield";
  }
}

// Offsets are fractions of each authored glTF bounding box. The face sockets
// point along +Z and roof sockets along -Z. Keep the atlas auto-fit independent
// of pulse position, and leave the inspected geometry and materials untouched.
function sockets(id: string, min: Vector3, max: Vector3) {
  const [, family, size] = id.split(".");
  const n = size === "sm" ? 1 : size === "md" ? 2 : 3;
  const w = max.x - min.x,
    h = max.y - min.y;
  const face = family === "side-cannon" || family === "torpedo-launcher";
  const point = (x: number, y: number, z = face ? max.z : min.z) =>
    new Vector3(x * w, min.y + y * h, z);
  const pair = (x: number, y: number) => [point(-x, y), point(x, y)];
  switch (family) {
    case "torpedo-launcher":
      return n === 2 ? [point(0, 0.5)] : pair(0.226, 0.5);
    case "side-cannon":
      return n === 1
        ? [point(0, 0.5)]
        : n === 2
          ? pair(0.226, 0.5)
          : [...pair(0.302, 0.5), point(0, 0.6)];
    case "missile-pod":
      return Array.from({ length: n === 3 ? 9 : n * 2 }, (_, i) =>
        point(
          ((i % n) + 0.5) / n - 0.5,
          0.526 + (0.277 * Math.floor(i / n)) / (n === 3 ? 2 : 1),
          min.z * 0.914,
        ),
      );
    case "plasma-turret":
      return n === 2 ? [point(0, 0.69)] : pair(0.215, 0.62);
    case "point-defense":
      return n === 1 ? [point(0, 0.644)] : pair(0.173, 0.65);
    case "autocannon":
      return n === 1
        ? [point(0, 0.62)]
        : n === 2
          ? pair(0.165, 0.64)
          : [...pair(0.205, 0.57), point(0, 0.73)];
    case "flak-cannon":
      return n === 1
        ? pair(0.117, 0.633)
        : n === 2
          ? [...pair(0.114, 0.59), point(0, 0.78)]
          : [...pair(0.137, 0.55), ...pair(0.137, 0.74)];
    case "railgun":
      return n === 2
        ? pair(0.114, 0.64)
        : [...pair(0.134, 0.56), ...pair(0.134, 0.74)];
    case "laser-cannon":
      return n === 1
        ? [point(0, 0.62)]
        : n === 2
          ? [point(0, 0.574), point(0, 0.782)]
          : pair(0.2, 0.63);
    case "mining-laser":
      return [point(0, 0.703)];
    case "tractor-projector":
      return [point(0, 0.68, -0.16 * w)];
    default:
      return [point(0, 0.73, 0)];
  }
}

const pulseColours: Record<Pattern, string> = {
  salvo: "#ff9738",
  launch: "#ff6c26",
  beam: "#57c3ff",
  tractor: "#19e9fd",
  shield: "#9b6aff",
  scan: "#2cebc7",
};
export function atlasEffect(
  scene: Scene,
  id: string,
  min: Vector3,
  max: Vector3,
  controls: Playback,
) {
  const pattern = effectPattern(id);
  if (!pattern) return;
  const root = new TransformNode("atlas:" + pattern, scene);
  const radial = pattern === "shield" || pattern === "scan";
  const line = pattern === "tractor" || pattern === "beam";
  const launch = pattern === "launch";
  const width = max.x - min.x;
  const anchors = sockets(id, min, max);
  const forward = /^module\.(side-cannon|torpedo-launcher)\./.test(id) ? 1 : -1;
  // Effect local +Y follows the projected flow.
  root.rotation.x = radial ? 0 : (forward * Math.PI) / 2;
  root.scaling.setAll(width);
  const colour = Color3.FromHexString(
    id.includes("plasma") ? "#bc5cff" : pulseColours[pattern],
  );
  function additive(name: string, tint: Color3) {
    const m = new StandardMaterial("atlas:" + name, scene);
    m.disableLighting = true;
    m.emissiveColor = tint;
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    m.alphaMode = Constants.ALPHA_ADD;
    m.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
    return m;
  }
  const bright = additive("core", Color3.Lerp(colour, Color3.White(), 0.85));
  const tint = additive("haze", colour);
  const mist = radial ? undefined : glow(scene, colour, line ? 1 : 2);
  const spot = glow(scene, colour, 0);
  const flash = CreatePlane("spark", { size: 1 }, scene);
  flash.material = spot;
  flash.isPickable = false;
  flash.billboardMode = Mesh.BILLBOARDMODE_ALL;
  function cone(
    name: string,
    base: number,
    tip: number,
    material: StandardMaterial | ShaderMaterial,
  ) {
    const mesh = CreateCylinder(
      name,
      {
        diameterTop: tip,
        diameterBottom: base,
        height: 1,
        cap: Mesh.NO_CAP,
        tessellation: 20,
      },
      scene,
    );
    mesh.parent = root;
    mesh.material = material;
    mesh.isPickable = false;
    return mesh;
  }
  const core = radial
    ? undefined
    : cone(
        "streak",
        line ? 0.014 : launch ? 0.031 : 0.013,
        line ? 0.009 : launch ? 0.065 : 0.035,
        bright,
      );
  const haze = !mist
    ? undefined
    : cone(
        "bloom",
        line ? 0.12 : 0.009,
        pattern === "tractor" ? 0.52 : line ? 0.074 : launch ? 0.12 : 0.069,
        mist,
      );
  const dart = launch ? glow(scene, colour, 3) : undefined;
  const heavy = id.includes("torpedo");
  const head = dart
    ? cone("courier", heavy ? 0.128 : 0.074, 0.008, dart)
    : undefined;
  const rings = Array.from(
    { length: radial || pattern === "tractor" ? 3 : 1 },
    (_, i) => {
      const mesh = CreateTorus(
        "wave-" + i,
        { diameter: 1, thickness: radial ? 0.015 : 0.038, tessellation: 36 },
        scene,
      );
      mesh.parent = root;
      mesh.material = tint;
      mesh.isPickable = false;
      return mesh;
    },
  );
  let clock = 0;
  const period = launch ? 1.65 : line ? 2.35 : radial ? 2.9 : 0.82;
  return (delta: number) => {
    const off = controls.state === "off" || controls.supply === 0;
    root.setEnabled(!off);
    flash.setEnabled(!off);
    if (off) {
      clock = 0;
      return;
    }
    const hot = controls.state === "overload";
    if (!controls.paused)
      clock += Math.max(0, Math.min(delta, 0.1)) * (hot ? 1.65 : 1);
    const count = clock / period;
    const t = count % 1;
    root.position.copyFrom(anchors[Math.floor(count) % anchors.length]);
    const strength = (controls.supply ?? 1) * (hot ? 1.28 : 1);
    const envelope = radial
      ? 1
      : line
        ? Math.min(1, t * 9, (1 - t) * 5)
        : Math.min(1, t * 16, Math.max(0, (0.81 - t) * 4));
    bright.alpha = Math.min(1, strength * envelope);
    tint.alpha = Math.min(
      1,
      strength * envelope * (line ? 0.34 : radial ? 0.47 : 0.58),
    );
    mist
      ?.setFloat("energy", strength * envelope * 0.83)
      .setFloat("phase", clock * 15);
    flash.position.copyFrom(root.position);
    flash.position.z += radial ? 0 : forward * 0.03 * width;
    const boost = radial ? 0.25 : line ? 0.78 : Math.max(0, 1 - t * 2.25);
    flash.scaling.setAll(width * (0.27 + 0.51 * boost));
    spot
      .setFloat("energy", strength * envelope * boost * 1.6)
      .setFloat("phase", clock);
    if (core && haze) {
      const reach = line ? 0.9 * envelope : launch ? 1.96 * t * t : 1.7 * t;
      const len = line ? reach : Math.min(reach, launch ? 0.32 : 0.24);
      if (head && dart) {
        const body = Math.min(reach, heavy ? 0.3 : 0.19);
        head.scaling.y = Math.max(0.001, body);
        head.position.y = reach - body * 0.5;
        dart
          .setFloat("phase", clock * 6)
          .setFloat("energy", strength * envelope);
        core.scaling.y = Math.max(0.001, Math.min(reach - body, len * 0.6));
        core.position.y = reach - body - core.scaling.y * 0.5;
      } else {
        core.scaling.y = Math.max(0.001, len);
        core.position.y = reach - len / 2;
      }
      haze.scaling.y = Math.max(0.001, reach);
      haze.position.y = reach / 2;
    }
    for (let i = 0; i < rings.length; i++) {
      const wave = (t * (line ? 3 : 1) + i / rings.length) % 1;
      const ring = rings[i];
      if (radial) {
        const shield = pattern === "shield";
        ring.scaling.setAll(
          shield ? 1.12 * Math.sin(wave * Math.PI) : 0.16 + wave * 1.12,
        );
        ring.position.y = shield ? (wave - 0.56) * 1.28 : wave * 0.36;
        ring.visibility = Math.sin(wave * Math.PI);
      } else if (line) {
        const d = pattern === "tractor" ? 1 - wave : wave;
        ring.position.y = 0.9 * d * envelope;
        ring.scaling.setAll(0.115 + d * (pattern === "tractor" ? 0.41 : 0.07));
        ring.visibility = Math.sin(wave * Math.PI);
      } else {
        ring.position.y = 0.013 + t * 0.15;
        ring.scaling.setAll(0.047 + t * (launch ? 0.46 : 0.32));
        ring.visibility = Math.max(0, 1 - 2 * t);
      }
    }
  };
}
