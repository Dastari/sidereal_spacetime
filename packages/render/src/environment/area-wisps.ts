import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { PING_FOG_WGSL } from "../sensor-ping/fog";
/**
 * Thin strands of fog that cross rocks and their edges when they are seen from above. Rocks stand higher than
 * the banks, so the fog itself never does. One sheet, drawn over what stands there, only round the nearest
 * rocks and never over a ship. Shots and flames are drawn after it.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { setMeshRole } from "../mesh-roles";
import {
  bindPingFog,
  PING_FOG_GLSL,
  PING_FOG_UNIFORMS,
} from "../sensor-ping/fog";
import { AREA_FOG_ORDER, type AreaFogNow } from "./area-fog";
import { rockPlace } from "./rock-place";

/** Metres from the ship to the end of the sheet, and its height: about the middle of the upper side of a rock. */
const REACH_M = 560,
  HEIGHT_M = 14,
  ROCKS = 8,
  SHIPS = 6;
const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 at;
void main(){
 at=position.xz;
 gl_Position=worldViewProjection*vec4(position,1.);
}`;
const fragmentSource = /* glsl */ `
precision highp float;
varying vec2 at;
uniform sampler2D areaNoise;
uniform sampler2D fogBody; // how the fog was carried (fog-flow.ts)
uniform vec4 fogFlow;  // where the ship is in it, metres across, how much of it counts
uniform vec4 place;    // where the ship is in the banks, and how far they have drifted, in turns
uniform vec4 how;      // turns a metre, how much is there, how far round the ship is clear, light of a strike
uniform float smoke;
uniform vec3 glow;
uniform vec3 strike;
uniform vec4 rocks[${ROCKS}];   // place from the ship with its share of strands between, radius
uniform vec4 ships[${SHIPS}];
uniform vec3 shade;    // how deep the shadow of a rock is, and where the strike is
${PING_FOG_GLSL}
void main(){
 float there=0.,over=0.,dark=0.,free=1.;
 for(int i=0;i<${ROCKS};i++){
  vec4 rock=rocks[i];
  there=max(there,smoothstep(rock.w*2.3+10.,rock.w*.8,distance(at,rock.xz))*rock.y);
  // Rocks are heavy stone: fog lies behind them and at their foot, only thin wisps cross them, and a
  // strike throws their shadow into the fog.
  if(rock.w>.1){
   vec2 q=(at-rock.xz)/rock.w,away=normalize(rock.xz-shade.yz+.01);
   over=max(over,(1.-length(q))*rock.y);
   float t=dot(q,away),s=abs(dot(q,vec2(-away.y,away.x)));
   dark=max(dark,smoothstep(1.,.15,s+.08*t)*smoothstep(.1,.5,t)*smoothstep(3.8,.9,t)*rock.y);
  }
 }
 for(int i=0;i<${SHIPS};i++){
  vec4 ship=ships[i];
  free*=smoothstep(ship.w+2.,ship.w+18.,distance(at,ship.xz));
 }
 there*=free*smoothstep(how.z*.62,how.z,length(at))*how.y;
 dark*=free*shade.x;
 if(there<.004&&dark<.004)discard;
 vec4 stream=vec4(0.);
 vec2 inFlow=abs(at+fogFlow.xy)/fogFlow.z;
 if(fogFlow.w>0.&&max(inFlow.x,inFlow.y)<.5)
  stream=texture2DLodEXT(fogBody,(at+fogFlow.xy)/fogFlow.z+.5,0.)*fogFlow.w;
 vec3 ping=pingHue.w>.5?pingFog(at):vec3(0.);
 vec2 p=place.xy+(at-stream.xy-ping.yz)*how.x;
 vec4 big=texture2DLodEXT(areaNoise,p+place.zw,0.);
 vec4 small=texture2DLodEXT(areaNoise,p*4.-place.zw*2.6,0.);
 vec2 curl=(big.rg-.5)*.42+(small.rg-.5)*.30;
 there*=1.-.72*smoothstep(.0,.45,over+(small.g-.5)*.9+(big.r-.5)*.5);
 // Their end is as torn as they are, not a circle.
 there*=smoothstep(.05,.55,there+(small.r-.5)*1.3+(big.b-.5)*.8);
 // Two layers of drawn out strands, which pass each other.
 vec2 along=vec2(p.x*1.7+p.y*1.25,p.y*6.-p.x*4.5);
 float one=texture2DLodEXT(areaNoise,along+curl+vec2(-place.w,place.z)*3.7+.29,0.).g;
 float two=texture2DLodEXT(areaNoise,vec2(p.x*2.4+p.y*1.7,p.y*7.2-p.x*5.4)-curl*1.4+vec2(place.z,-place.w)*2.9+.61,0.).b;
 one=1.-abs(one*2.-1.);two=1.-abs(two*2.-1.);
 float strand=smoothstep(.5,.98,one)*.62+smoothstep(.72,.98,two)*.48;
 strand=mix(strand,smoothstep(.32,.79,big.g*.3+small.r*.7),smoke);
 float veil=smoothstep(.34,.66,small.b*.6+big.b*.4);
 float a=min(.55,1.5*strand*(.35+.65*veil)+veil*.10)*there*clamp(1.+stream.z,0.,1.6);
 if(a<.004&&dark<.004)discard;
 gl_FragColor=vec4((glow*(.55+.75*strand)+strike*how.w*.34*(1.-dark)+pingHue.rgb*ping.x*(.25+.6*strand))*a,a+(1.-a)*dark);
}`;

/** A rock or a ship, in the scene, metres from the own ship. */
export interface FogBody {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  /** Of its middle, metres above the plane of the ships. */
  readonly height?: number;
}
/** Strands begin and end over this many metres. */
const COMES_M = 40;
/** The nearest `n` and how much of the strands each has: none where the sheet ends, and none as another one
 * takes its place among them. So nothing is cut off and nothing jumps. */
export function nearestBodies(all: readonly FogBody[], n: number) {
  const far = ({ x, z, radius }: FogBody) => Math.hypot(x, z) - radius,
    sorted = [...all].sort((a, b) => far(a) - far(b)),
    next = sorted[n] ? far(sorted[n]) : Infinity;
  return sorted.slice(0, n).map((body) => {
    // Strands reach this far from the middle of a rock: see the shader.
    const end = Math.hypot(body.x, body.z) + body.radius * 2.3 + 10,
      room = Math.min(REACH_M - end, next - far(body));
    return { body, share: Math.max(0, Math.min(1, room / COMES_M)) };
  });
}
export function createAreaWisps(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const mesh = setMeshRole(new Mesh("area-wisps", scene), "environment"),
    r = REACH_M;
  mesh.setVerticesData("position", [-r, 0, -r, r, 0, -r, r, 0, r, -r, 0, r]);
  mesh.setIndices([0, 1, 2, 0, 2, 3]);
  mesh.parent = parent;
  mesh.position.y = HEIGHT_M;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = AREA_FOG_ORDER + 0.25;
  const material = new ShaderMaterial(
    "area-wisps",
    scene,
    useNativeShaders(scene)
      ? { vertexSource: vertexSourceWGSL, fragmentSource: fragmentSourceWGSL }
      : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        ...["worldViewProjection", "place", "how", "glow", "strike"],
        ...["rocks", "ships", "shade", "fogFlow", "smoke"],
        ...PING_FOG_UNIFORMS,
      ],
      samplers: ["areaNoise", "fogBody"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
  material.disableDepthWrite = true;
  // Over the rock, whatever its height.
  material.depthFunction = Constants.ALWAYS;
  material.backFaceCulling = false;
  material.setTexture("areaNoise", noise);
  material.setTexture("fogBody", noise);
  mesh.material = material;
  mesh.setEnabled(false);
  const how = new Vector4(),
    flowAt = new Vector4(0, 0, 1, 0),
    pingHue = new Vector4(),
    color = new Vector3(),
    over = new Array<number>(ROCKS * 4).fill(0),
    clear = new Array<number>(SHIPS * 4).fill(0);
  /** The sheet lies over the rocks. Each of them counts where the camera sees it through the sheet. */
  const seen = (all: readonly FogBody[], camera: Camera | null) => {
    if (!camera) return all;
    const eye = camera.globalPosition;
    return all.map((b) => {
      const k = (eye.y - HEIGHT_M) / Math.max(1, eye.y - (b.height ?? 0));
      return {
        x: eye.x + (b.x - eye.x) * k,
        z: eye.z + (b.z - eye.z) * k,
        radius: b.radius * k,
      };
    });
  };
  /** The nearest of them; an empty place lies far away and is of no size. */
  const nearest = (name: string, into: number[], all: readonly FogBody[]) => {
    const n = into.length / 4,
      kept = nearestBodies(all, n);
    for (let i = 0; i < n; i++) {
      const { body: b, share = 0 } = kept[i] ?? {};
      into.splice(i * 4, 4, b?.x ?? 1e5, share, b?.z ?? 1e5, b?.radius ?? 0);
    }
    material.setArray4(name, into);
  };
  material.setVector4("place", how);
  material.setVector4("how", how);
  const stone = rockPlace(scene),
    shade = new Vector3();
  material.setVector3("shade", shade);
  material.setVector3("glow", color);
  material.setVector3("strike", color);
  nearest("rocks", over, []);
  nearest("ships", clear, []);
  return {
    mesh,
    ready: () => material.isReady(mesh),
    /** `shown` 0 to 1. `strike` is the light of the lightning now. */
    update(
      shown: number,
      camera: Camera | null,
      now: {
        readonly fog: AmbienceFog;
        readonly place: Readonly<Vector4>;
        readonly rocks?: readonly FogBody[];
        readonly ships?: readonly FogBody[];
        readonly strike: readonly [number, number, number];
        readonly light: number;
        readonly flow?: AreaFogNow["flow"];
      },
    ) {
      const { fog, flow, rocks = [], ships = [] } = now,
        // From the helm the fog itself stands before the rocks, and a sheet would be a line.
        above = camera
          ? Math.min(1, Math.max(0, (camera.globalPosition.y - 40) / 25))
          : 0,
        much = shown * above * Math.min(1, fog.density) * fog.lanes,
        on = much > 0.01 && rocks.length > 0;
      mesh.setEnabled(on);
      // Without a stream it lets go of the last one: that may be gone, and nothing is ready with a lost texture.
      material.setTexture("fogBody", now.flow?.body ?? noise);
      if (!on) return;
      material.setVector4("place", now.place as Vector4);
      if (flow) flowAt.copyFrom(flow.place);
      flowAt.w = flow?.share ?? 0;
      material.setVector4("fogFlow", flowAt);
      bindPingFog(material, scene, (...hue) =>
        material.setVector4("pingHue", pingHue.set(...hue)),
      );
      material.setFloat("smoke", fog.smoke ?? 0);
      material.setVector4(
        "how",
        how.set(1 / (fog.scaleM * 4), much, fog.clearM, now.light),
      );
      material.setVector3(
        "shade",
        shade.set(
          Math.min(0.8, 2.2 * Math.max(...stone.strike)),
          stone.strikeAt[0],
          stone.strikeAt[2],
        ),
      );
      material.setVector3("glow", color.set(...fog.glow).clone());
      material.setVector3("strike", color.set(...now.strike).clone());
      nearest("rocks", over, seen(rocks, camera));
      nearest("ships", clear, ships);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

const vertexSourceWGSL = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
varying at: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.at = vertexInputs.position.xz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}
`;

const fragmentSourceWGSL = /* wgsl */ `
varying at: vec2f;
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
var fogBodySampler: sampler;
var fogBody: texture_2d<f32>;
uniform fogFlow: vec4f;
uniform place: vec4f;
uniform how: vec4f;
uniform smoke: f32;
uniform glow: vec3f;
uniform strike: vec3f;
uniform rocks: array<vec4f, ${ROCKS}>;
uniform ships: array<vec4f, ${SHIPS}>;
uniform shade: vec3f;
${PING_FOG_WGSL}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var there: f32 = 0.;
  var over: f32 = 0.;
  var dark: f32 = 0.;
  var free: f32 = 1.;
  for (var i: i32 = 0; i < ${ROCKS}; i++) {
    let rock = uniforms.rocks[i];
    there = max(there, smoothstep(rock.w * 2.3 + 10., rock.w * .8, distance(fragmentInputs.at, rock.xz)) * rock.y);
    if (rock.w > .1) {
      let q = (fragmentInputs.at - rock.xz) / rock.w;
      let away = normalize(rock.xz - uniforms.shade.yz + .01);
      over = max(over, (1. - length(q)) * rock.y);
      let t = dot(q, away);
      let s = abs(dot(q, vec2f(-away.y, away.x)));
      dark = max(dark, smoothstep(1., .15, s + .08 * t) * smoothstep(.1, .5, t) * smoothstep(3.8, .9, t) * rock.y);
    }
  }
  for (var i: i32 = 0; i < ${SHIPS}; i++) {
    let ship = uniforms.ships[i];
    free *= smoothstep(ship.w + 2., ship.w + 18., distance(fragmentInputs.at, ship.xz));
  }
  there *= free * smoothstep(uniforms.how.z * .62, uniforms.how.z, length(fragmentInputs.at)) * uniforms.how.y;
  dark *= free * uniforms.shade.x;
  if (there < .004 && dark < .004) { discard; }
  var stream: vec4f = vec4f(0.);
  let inFlow = abs(fragmentInputs.at + uniforms.fogFlow.xy) / uniforms.fogFlow.z;
  if (uniforms.fogFlow.w > 0. && max(inFlow.x, inFlow.y) < .5) { stream = textureSampleLevel(fogBody, fogBodySampler, (fragmentInputs.at + uniforms.fogFlow.xy) / uniforms.fogFlow.z + .5, 0.) * uniforms.fogFlow.w; }
  let ping = select(vec3f(0.), pingFog(fragmentInputs.at), uniforms.pingHue.w > .5);
  let p = uniforms.place.xy + (fragmentInputs.at - stream.xy - ping.yz) * uniforms.how.x;
  let big = textureSampleLevel(areaNoise, areaNoiseSampler, p + uniforms.place.zw, 0.);
  let small = textureSampleLevel(areaNoise, areaNoiseSampler, p * 4. - uniforms.place.zw * 2.6, 0.);
  let curl = (big.rg - .5) * .42 + (small.rg - .5) * .30;
  there *= 1. - .72 * smoothstep(.0, .45, over + (small.g - .5) * .9 + (big.r - .5) * .5);
  there *= smoothstep(.05, .55, there + (small.r - .5) * 1.3 + (big.b - .5) * .8);
  let along = vec2f(p.x * 1.7 + p.y * 1.25, p.y * 6. - p.x * 4.5);
  var one: f32 = textureSampleLevel(areaNoise, areaNoiseSampler, along + curl + vec2f(-uniforms.place.w, uniforms.place.z) * 3.7 + .29, 0.).g;
  var two: f32 = textureSampleLevel(areaNoise, areaNoiseSampler, vec2f(p.x * 2.4 + p.y * 1.7, p.y * 7.2 - p.x * 5.4) - curl * 1.4 + vec2f(uniforms.place.z, -uniforms.place.w) * 2.9 + .61, 0.).b;
  one = 1. - abs(one * 2. - 1.);
  two = 1. - abs(two * 2. - 1.);
  var strand: f32 = smoothstep(.5, .98, one) * .62 + smoothstep(.72, .98, two) * .48;
  strand = mix(strand, smoothstep(.32, .79, big.g * .3 + small.r * .7), uniforms.smoke);
  let veil = smoothstep(.34, .66, small.b * .6 + big.b * .4);
  let a = min(.55, 1.5 * strand * (.35 + .65 * veil) + veil * .10) * there * clamp(1. + stream.z, 0., 1.6);
  if (a < .004 && dark < .004) { discard; }
  fragmentOutputs.color = vec4f((uniforms.glow * (.55 + .75 * strand) + uniforms.strike * uniforms.how.w * .34 * (1. - dark) + uniforms.pingHue.rgb * ping.x * (.25 + .6 * strand)) * a, a + (1. - a) * dark);
}
`;
