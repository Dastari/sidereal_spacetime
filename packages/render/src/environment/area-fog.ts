/**
 * Fog of an area. It is cut into slices that stand across the line of sight, drawn from far to near with the
 * depth of the picture, so whatever stands in it comes out of it: rocks and hulls are dark before the light
 * that comes up through it. The same slices work from above the deck and at the helm.
 *
 * It lies round the plane of the ships and thins out near the own ship; further away it also rises over
 * things, until nothing is seen of them. Banks and lanes belong to the place, not to the camera.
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
import { softCeiling } from "./area-sky";
import { createViewAxes } from "./jump-wave-pass";

const SLICES = 11;
export const FOG_LIGHTS = 8;
/** The place in the banks starts again after so many turns: each share of it that the shader reads (such as
 * 2.6 or .35) is whole by then, or the pattern would jump. */
const WHOLE = 20;
/** So many of the nearest rocks have wisps over them, and so many of the nearest ships none. */
const WISPS_OVER = 8,
  WISPS_CLEAR = 6;
/** Metres below and above the plane of the ships that hold fog. */
const BELOW_M = 130,
  ABOVE_M = 46;
/** After the sky and before everything else that is clear: glass, flames, lamps and shots. */
export const AREA_FOG_ORDER = 1;

const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec3 ahead;
uniform vec3 right;
uniform vec3 up;
uniform vec4 span; // first depth, last depth, slices, height of the camera
varying vec3 fromEye;varying float thick;
void main(){
 float u=(position.z+.5)/span.z,k=span.y/span.x;
 float depth=span.x*pow(k,u);
 vec3 ray=ahead+right*position.x+up*position.y;
 thick=depth*log(k)/span.z*length(ray);
 fromEye=ray*depth;
 gl_Position=worldViewProjection*vec4(fromEye,1.);
}`;
const fragmentSource = /* glsl */ `
precision highp float;
varying vec3 fromEye;varying float thick;
uniform sampler2D areaNoise;
uniform vec3 eye;       // the camera from the ship
uniform vec4 fogPlace;  // where the ship is in the banks, and how far they have drifted, in turns
uniform vec4 fogShape;  // density, clear, reach, lanes
uniform vec4 fogSize;   // turns a metre, share that is seen, seconds, light on all of it
uniform vec3 fogColor;
uniform vec3 fogGlow;
uniform vec4 fogStrike; // place from the ship, how bright
uniform vec3 fogStrikeHue;
uniform float fogLights;
uniform vec4 wispOver[${WISPS_OVER}];  // rocks: place from the ship, radius
uniform vec4 wispClear[${WISPS_CLEAR}]; // other ships, the same
uniform vec4 fogLightAt[${FOG_LIGHTS}];   // place from the ship, reach
uniform vec4 fogLightHue[${FOG_LIGHTS}];
${softCeiling(0.3, 2.2)}
void main(){
 vec3 p=eye+fromEye;
 float len=length(p.xz);
 // Nothing can be here: over the banks and not where wisps are. Most of the picture ends at this line.
 float most=smoothstep(fogShape.y*.55,fogShape.z,len+fogShape.z*.21+7.);
 float high=mix(-9.,${ABOVE_M.toFixed(1)},most*most*(3.-2.*most))+15.;
 // Thin wisps cross the rocks and their edges, and keep clear of every ship.
 float wisps=0.;
 if(p.y>3.&&len>fogShape.y*.6){
  for(int i=0;i<${WISPS_OVER};i++){
   vec4 rock=wispOver[i];
   wisps=max(wisps,smoothstep(rock.w*2.2+8.,rock.w*.9,distance(p.xz,rock.xz)));
  }
  for(int i=0;i<${WISPS_CLEAR};i++){
   vec4 ship=wispClear[i];
   wisps*=smoothstep(ship.w,ship.w+16.,distance(p.xz,ship.xz));
  }
  wisps*=smoothstep(fogShape.y*.6,fogShape.y*.95,len)*fogShape.w;
 }
 if((p.y>high&&wisps<.01)||p.y<${(-BELOW_M).toFixed(1)})discard;
 // Read without a level of detail: a browser refuses the other way after a line like that.
 vec3 ray=normalize(fromEye);
 float s=fogSize.x;
 vec2 at=fogPlace.xy+p.xz*s+p.y*vec2(.41,-.29)*s;
 vec4 big=texture2DLodEXT(areaNoise,at+fogPlace.zw,0.);
 vec2 bend=(big.rg-.5)*.17;
 vec4 small=texture2DLodEXT(areaNoise,at*4.+bend-fogPlace.zw*2.6,0.);
 // Drawn out and thin, they drift faster than the banks and another way.
 float wisp=0.;
 if(wisps>.01){
  vec2 drawn=vec2(at.x*1.7+at.y*1.25,at.y*6.-at.x*4.5);
  vec4 thin=texture2DLodEXT(areaNoise,drawn+bend*2.2+(small.rg-.5)*.34+vec2(-fogPlace.w,fogPlace.z)*3.7+.29,0.);
  float strand=1.-abs(thin.g*2.-1.);
  wisp=wisps*smoothstep(.70,.97,strand)*smoothstep(.30,.56,big.b*.6+small.b*.4)*smoothstep(3.,12.,p.y);
 }
 float cloud=big.r*.66+small.g*.34;
 float bank=smoothstep(.30,.70,cloud);
 float r=len+(big.g-.5)*fogShape.z*.42+(small.r-.5)*14.;
 float away=smoothstep(fogShape.y*.55,fogShape.z,r);
 // Near the ship it lies below, far away it stands above everything.
 float top=mix(-9.,${ABOVE_M.toFixed(1)},away*away*(3.-2.*away))+(small.r-.5)*16.;
 // Far away it ends softly, or the edge of each slice would be a line at the horizon.
 float body=smoothstep(top+7.,top-9.-.09*max(0.,len-150.),p.y)*smoothstep(${(-BELOW_M).toFixed(1)},${(-BELOW_M * 0.55).toFixed(1)},p.y);
 float lane=mix(1.,.14+1.5*bank,fogShape.w);
 float sigma=fogShape.x*lane*body*(.0035+.040*away*away*(60./(60.+fogShape.z*.25)));
 sigma+=fogShape.x*wisp*.10;
 float a=(1.-exp(-sigma*thick))*fogSize.y;
 if(a<.0015)discard;
 // Light comes up from below and gets through where the banks are thin.
 float deep=clamp(-p.y/${BELOW_M.toFixed(1)},0.,1.);
 float open=1.-bank;
 float edge=open*(.35+.65*small.b);
 // The clouds of the sky behind are seen in the thick fog too.
 float folds=0.;
 if(away>.01){
  vec2 far=ray.xz/(abs(ray.y)+.42)+ray.y*vec2(.68,-.50);
  vec4 sky=texture2DLodEXT(areaNoise,far*.62+fogPlace.xy*.35+(big.ba-.5)*.10-fogPlace.zw*.5,0.);
  folds=smoothstep(.44,.84,sky.r*.7+small.g*.3);
 }
 vec3 c=fogColor*(.12+1.5*cloud*cloud)+fogGlow*(edge*edge*(.08+.58*deep)+.03*small.r)*(1.-.5*away);
 c+=fogGlow*away*(.015+.58*folds*folds+.26*folds*small.b);
 c+=fogGlow*wisp*.90;
 float billow=.015+2.7*cloud*cloud*cloud*(.4+1.2*small.g);
 c+=fogStrikeHue*fogSize.w*(.035*billow+.05*deep*edge+.20*away*folds*folds);
 if(fogStrike.w>.001){
  vec3 d=p-fogStrike.xyz;float gap=dot(d,d);
  c+=fogStrikeHue*fogStrike.w*(.95*exp(-gap/2600.)+.11*exp(-gap/9000.))*billow;
 }
 for(int i=0;i<${FOG_LIGHTS};i++){
  if(float(i)>=fogLights)break;
  vec3 d=p-fogLightAt[i].xyz;float reach=fogLightAt[i].w,q=1.-min(1.,dot(d,d)/(reach*reach));
  c+=fogLightHue[i].rgb*q*q*q*(.35+.9*cloud);
 }
 // Half a step of colour, so that no bands are seen in the dark.
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(ceiling(c)*a+grain/255./4.,a);
}`;

/** Something that shines into the fog. */
export interface FogLight {
  /** In the scene, metres from the ship: x to the right, y up, z towards the south. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly reach: number;
  readonly color: readonly [number, number, number];
}
/** A rock or a ship, in the scene, metres from the own ship. */
export interface FogBody {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}
export interface AreaFogNow {
  readonly rocks?: readonly FogBody[];
  readonly ships?: readonly FogBody[];
  readonly fog: AmbienceFog;
  /** The ship in the system, metres, and seconds. */
  readonly x: number;
  readonly y: number;
  readonly age: number;
  readonly strike?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** 0 to 1. */
    readonly light: number;
    readonly hue: readonly [number, number, number];
    /** In the fog beside the ship: else only the glow of the sky reaches it. */
    readonly near: boolean;
  };
  readonly lights?: readonly FogLight[];
}
/** The first and the last depth at which a camera can see fog. */
export function fogSpan(
  eyeY: number,
  ahead: { y: number },
  right: { y: number },
  up: { y: number },
  reachM: number,
): [number, number] {
  let first = Infinity,
    last = 0;
  const most = reachM * 2.4 + Math.max(0, eyeY - ABOVE_M);
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1]) {
      const fall = ahead.y + right.y * x + up.y * y,
        over = (ABOVE_M - eyeY) / fall,
        under = (-BELOW_M - eyeY) / fall,
        inside = eyeY < ABOVE_M && eyeY > -BELOW_M;
      if (Math.abs(fall) < 1e-4) {
        if (inside) ((first = 0), (last = most));
        continue;
      }
      const near = inside ? 0 : Math.min(over, under),
        far = Math.max(over, under);
      if (far <= 0 || near < 0) continue;
      first = Math.min(first, near);
      last = Math.max(last, far);
    }
  if (!last) return [1, 2];
  first = Math.max(4, first);
  return [first, Math.max(first * 1.05, Math.min(last, first + most))];
}

export function createAreaFog(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const mesh = setMeshRole(new Mesh("area-fog", scene), "environment"),
    positions: number[] = [],
    indices: number[] = [];
  for (let i = SLICES - 1; i >= 0; i--) {
    const v = positions.length / 3;
    positions.push(-1, -1, i, 1, -1, i, 1, 1, i, -1, 1, i);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  mesh.setVerticesData("position", positions);
  mesh.setIndices(indices);
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = AREA_FOG_ORDER;
  const material = new ShaderMaterial(
    "area-fog",
    scene,
    { vertexSource, fragmentSource },
    {
      attributes: ["position"],
      uniforms: [
        ...["worldViewProjection", "ahead", "right", "up", "span", "eye"],
        ...["fogPlace", "fogShape", "fogSize", "fogColor", "fogGlow"],
        ...["fogStrike", "fogStrikeHue"],
        ...["fogLights", "fogLightAt", "fogLightHue"],
        ...["wispOver", "wispClear"],
      ],
      samplers: ["areaNoise"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.setTexture("areaNoise", noise);
  mesh.material = material;
  mesh.setEnabled(false);
  const axes = createViewAxes(),
    eye = new Vector3(),
    span = new Vector4(),
    // It never begins on a corner of the picture, where the banks repeat.
    place = new Vector4(0.37, 0.61, 0, 0),
    shape = new Vector4(),
    size = new Vector4(),
    strikeAt = new Vector4(),
    color = new Vector3(),
    at = new Array<number>(FOG_LIGHTS * 4).fill(0),
    hue = new Array<number>(FOG_LIGHTS * 4).fill(0);
  let last: { x: number; y: number; age: number } | undefined;
  material.setArray4("fogLightAt", at);
  material.setArray4("fogLightHue", hue);
  material.setFloat("fogLights", 0);
  const over = new Array<number>(WISPS_OVER * 4).fill(0),
    clear = new Array<number>(WISPS_CLEAR * 4).fill(0);
  /** The nearest of them; an empty place lies far away and is of no size. */
  const nearest = (
    name: string,
    into: number[],
    all: readonly FogBody[] = [],
  ) => {
    const n = into.length / 4,
      far = ({ x, z, radius }: FogBody) => Math.hypot(x, z) - radius,
      kept =
        all.length > n
          ? [...all].sort((a, b) => far(a) - far(b)).slice(0, n)
          : all;
    for (let i = 0; i < n; i++) {
      const b = kept[i];
      into.splice(i * 4, 4, b?.x ?? 1e5, 0, b?.z ?? 1e5, b?.radius ?? 0);
    }
    material.setArray4(name, into);
  };
  nearest("wispOver", over);
  nearest("wispClear", clear);
  return {
    mesh,
    ready: () => material.isReady(mesh),
    /** `shown` 0 to 1: how far it has come in since it was built. */
    update(shown: number, camera: Camera | null, now: AreaFogNow) {
      const { fog } = now,
        on = !!camera && shown > 0.001 && fog.density > 0.002;
      mesh.setEnabled(on);
      if (!on) return;
      eye.copyFrom(camera.globalPosition);
      mesh.position.copyFrom(eye);
      const { ahead, right, up } = axes.of(
        camera,
        scene.getEngine().getRenderWidth() /
          Math.max(1, scene.getEngine().getRenderHeight()),
      );
      const [first, end] = fogSpan(eye.y, ahead, right, up, fog.reachM);
      material.setVector3("ahead", ahead);
      material.setVector3("right", right);
      material.setVector3("up", up);
      material.setVector4("span", span.set(first, end, SLICES, eye.y));
      material.setVector3("eye", eye);
      // Four banks and lanes to a turn of the picture. It goes on from where it is: when the size of the
      // banks changes, they grow round the ship and do not run past it. North is -z in the scene.
      const turns = 1 / (fog.scaleM * 4),
        go = last ?? now,
        drift = Math.max(0, now.age - go.age) * fog.driftMs * turns;
      last = { x: now.x, y: now.y, age: now.age };
      place.x = (place.x + (now.x - go.x) * turns) % WHOLE;
      place.y = (place.y - (now.y - go.y) * turns) % WHOLE;
      place.z = (place.z + drift) % WHOLE;
      place.w = (place.w - drift * 0.6) % WHOLE;
      material.setVector4("fogPlace", place);
      material.setVector4(
        "fogShape",
        shape.set(fog.density, fog.clearM, fog.reachM, fog.lanes),
      );
      nearest("wispOver", over, now.rocks);
      nearest("wispClear", clear, now.ships);
      const { strike } = now,
        light = strike?.light ?? 0;
      material.setVector4("fogSize", size.set(turns, shown, now.age, light));
      material.setVector3("fogColor", color.set(...fog.color).clone());
      // Seen from above the banks lie behind everything: a third darker there than from the helm.
      const high = Math.min(1, Math.max(0, (eye.y - 10) / 50));
      material.setVector3(
        "fogGlow",
        color
          .set(...fog.glow)
          .scaleInPlace(1 - 0.32 * high)
          .clone(),
      );
      material.setVector4(
        "fogStrike",
        strikeAt.set(
          ...([strike?.x ?? 0, strike?.y ?? 0, strike?.z ?? 0] as const),
          strike?.near ? light : 0,
        ),
      );
      material.setVector3(
        "fogStrikeHue",
        color.set(...(strike?.hue ?? [0, 0, 0])).clone(),
      );
      const lights = now.lights ?? [],
        n = Math.min(FOG_LIGHTS, lights.length);
      for (let i = 0; i < n; i++) {
        const l = lights[i]!;
        at.splice(i * 4, 4, l.x, l.y, l.z, l.reach);
        hue.splice(i * 4, 4, ...l.color, 0);
      }
      material.setFloat("fogLights", n);
      if (n) {
        material.setArray4("fogLightAt", at);
        material.setArray4("fogLightHue", hue);
      }
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
