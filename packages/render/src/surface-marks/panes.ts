/**
 * (#3025) Panes of glass that crack and burst. The server says how a pane is and where it was hit last; where each piece
 * flies, falls, slides and lies then follows from the time alone, on the graphics card. So everybody sees the same
 * pieces, whoever comes later finds them lying, and nothing is worked out for a frame.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";
import { useNativeShaders } from "../native-shaders";
import { surfaceCode } from "../surface/surface-code";
import { panePieces, type GlassKind } from "./pane-pieces";

/** A pane that can break, in the metres of its ship or station: x, up, -y. */
export interface Pane {
  id: string;
  /** Its ship or station. */
  on: string;
  /** The middle, on the floor in front of it. */
  middle: readonly [number, number, number];
  /** Direction of its width; the front looks along `cross(way, up)`. */
  way: readonly [x: number, z: number];
  half: number;
  /** Heights over the floor. */
  low: number;
  high: number;
  kind: GlassKind;
}
export type PaneStage = "star" | "cracked" | "broken";
export interface PaneNow extends Pane {
  stage: PaneStage;
  /** The last hit, along the pane and over the floor, and the side it came from: 1 the front, -1 the back. */
  hit: readonly [along: number, up: number];
  from: 1 | -1;
  atMs: number;
  /** Nothing falls here. */
  weightless?: boolean;
}
export interface PaneSeen {
  shown?: boolean;
  /** Metres over the floor at which the wall is cut down for the view. */
  cutM?: number;
  /** 0 to 1. */
  light?: number;
}
/** At most so many panes lie in pieces at once, and so many pieces are one pane. */
export const PANES_DRAWN = 12;
export const PANE_PIECES = { high: 900, low: 260 } as const;
/** Seconds that the pieces lie on the floor before they are swept up one by one, and how long that takes. */
export const LIE_S = 45,
  SWEEP_S = 12;

/** Half as thick as the wall under a pane, with what stands out of it. */
const WALL_HALF_M = 0.24;
const VERTEX = `
  V4 piece=ATT(shardPiece); V4 more=ATT(shardMore);
  F age=UNI(paneTime).x; F side=UNI(paneTime).y; F loose=UNI(paneTime).z; F afloat=UNI(paneTime).w;
  V2 hit=UNI(paneHit).xy;
  V2 off=piece.xy-hit; F far=length(off); V2 out2=off/max(far,0.08);
  F one=piece.w; F two=more.x;
  // The hole opens where it was hit and runs outwards; some pieces hang on a little longer.
  F wait=far*0.055+one*0.07+two*two*two*0.55*step(0.5,far);
  F t=max(age-wait,0.0)*loose*(1.0-more.y);
  F push=exp(-far*1.25);
  F back=1.0; if (two>0.84) { back=-0.45; }
  V3 v=V3(out2.x*(0.25+1.7*push)*(0.4+one),out2.y*1.1*push+0.5*push*two,-side*back*(0.35+3.4*push)*(0.45+0.8*two));
  F rest=0.008+0.012*one;
  F tall=max(piece.y-rest,0.0);
  V3 moved=V3(0.0,0.0,0.0); F done=0.0; F size=1.0;
  F end=1.5707963*sign(one-0.5)+6.2831853*floor(two*1.99)*sign(two-0.5);
  F yaw=(one-0.5)*5.0;
  F tilt=0.0; F turn2=0.0;
  if (t>0.0) {
    if (afloat>0.5) {
      moved=v*(1.0-exp(-t*0.5))*1.1;
      tilt=t*(one-0.5)*2.6*exp(-t*0.05); turn2=t*(two-0.5)*2.2*exp(-t*0.05);
    } else {
      F land=(v.y+sqrt(v.y*v.y+19.62*tall))/9.81;
      done=clamp(t/max(land,0.02),0.0,1.0);
      F fell=min(t,land); F lain=max(t-land,0.0);
      F drag=0.09+0.16*two;
      // Nothing slides past the sides of the window, where a door or a post stands, nor stays in the wall below it.
      F way=land+drag; F side2=UNI(paneCut).y-0.08;
      F to=piece.x+v.x*way; F past=max(abs(to)-side2,0.0);
      if (past>0.0) { v.x=(sign(to)*max(side2-0.03-min(past,1.0)*(0.15+0.5*two),0.0)-piece.x)/way; }
      F least=(${WALL_HALF_M}+0.05+0.16*one)/way;
      if (abs(v.z)<least) { v.z=least*sign(v.z); }
      moved=V3(v.x*(fell+drag*(1.0-exp(-lain/drag))),v.y*fell-4.905*fell*fell,v.z*(fell+drag*(1.0-exp(-lain/drag))));
      // One small hop, and then it lies.
      moved.y=moved.y+0.05*one*abs(sin(min(lain*11.0,6.2831853)))*exp(-lain*6.0);
      tilt=end*done; turn2=yaw*done;
    }
    F gone=age-UNI(paneHit).z-one*${SWEEP_S.toFixed(1)};
    size=1.0-clamp(gone*2.5,0.0,1.0);
  } else {
    // Cracked: every piece hangs a hair askew and catches the light in its own way.
    tilt=(one-0.5)*0.05*UNI(paneHit).w; turn2=(two-0.5)*0.05*UNI(paneHit).w;
  }
  V3 p=(ATT(position)-V3(piece.xy,0.0))*size; V3 n0=ATT(normal);
  F ct=cos(tilt); F st=sin(tilt); F cy=cos(turn2); F sy=sin(turn2);
  p=V3(p.x,p.y*ct-p.z*st,p.y*st+p.z*ct); n0=V3(n0.x,n0.y*ct-n0.z*st,n0.y*st+n0.z*ct);
  p=V3(p.x*cy+p.z*sy,p.y,p.z*cy-p.x*sy); n0=V3(n0.x*cy+n0.z*sy,n0.y,n0.z*cy-n0.x*sy);
  V3 q=V3(piece.xy,0.0)+moved+p;
  // In a wall that is cut down for the view the teeth above the cut are not there.
  F hidden=step(UNI(paneCut).x,piece.y)*(1.0-step(0.0001,t));
  V4 world4=UNI(world)*V4(q,1.0);
  OUT(vNormal)=V4((UNI(world)*V4(n0,0.0)).xyz,more.w);
  OUT(vPlace)=V4(world4.xyz,more.z);
  OUT(vLook)=V4(one,two,piece.z,step(0.0001,t));
  POSITION=UNI(viewProjection)*world4;
  if (hidden>0.5) { POSITION=V4(2.0,2.0,2.0,1.0); }
`;
const FRAGMENT = `
  V3 n=normalize(IN(vNormal).xyz); V3 eye=normalize(UNI(paneEye).xyz-IN(vPlace).xyz);
  if (dot(n,eye)<0.0) { n=-n; }
  F side=IN(vNormal).w; F rim=IN(vPlace).w; V4 look=IN(vLook);
  F milk=UNI(paneGlass).w;
  // Lines of the same width near and far.
  F wide=fwidth2(rim)*1.1; F size=max(look.z,0.02);
  F line=smoothstep(1.0-max(wide,0.0022/size*2.0),1.0,rim)*(1.0-side);
  F slant=1.0-abs(dot(n,eye)); F mirror=0.04+0.8*slant*slant*slant*slant;
  V3 back=n*(2.0*dot(n,eye))-eye;
  F glint=pow(max(dot(back,normalize(V3(0.35,0.86,-0.3))),0.0),90.0)*1.5+pow(max(dot(back,normalize(V3(-0.6,0.72,0.35))),0.0),60.0)*0.8;
  F lamp=0.62+0.38*max(dot(n,V3(0.35,0.86,-0.3)),0.0);
  V3 tint=UNI(paneGlass).rgb;
  F lies=look.w;
  F body=mix(0.10,0.34,lies)+milk*(0.10+0.16*look.x);
  F bright=line*(0.5+0.35*milk)+side*0.62+mirror*0.5;
  F cover=clamp(body+bright*0.8,0.0,0.96);
  V3 col=mix(tint*lamp,V3(0.86,0.95,0.97),clamp(bright,0.0,1.0))*cover+V3(1.0,1.0,1.0)*min(glint,1.0)*(0.35+0.5*lies);
  col=col*UNI(paneLight).x;
  COLOUR=V4(col,cover);
`;
const UNIFORMS = [
    "world",
    "viewProjection",
    "paneTime",
    "paneHit",
    "paneCut",
    "paneEye",
    "paneGlass",
    "paneLight",
  ],
  VARYINGS = ["vNormal", "vPlace", "vLook"];
/** The text for one language. */
export function paneShaders(gpu: boolean) {
  const words = (source: string) =>
      surfaceCode(source, gpu)
        .replace(/ATT\((\w+)\)/g, gpu ? "vertexInputs.$1" : "$1")
        .replace(/UNI\((\w+)\)/g, gpu ? "uniforms.$1" : "$1")
        .replace(/OUT\((\w+)\)/g, gpu ? "vertexOutputs.$1" : "$1")
        .replace(/POSITION/g, gpu ? "vertexOutputs.position" : "gl_Position")
        .replace(/COLOUR/g, gpu ? "fragmentOutputs.color" : "gl_FragColor")
        .replace(/fwidth2/g, "fwidth"),
    uniform = (name: string) => {
      const matrix = name === "world" || name === "viewProjection";
      return gpu
        ? `uniform ${name}: ${matrix ? "mat4x4f" : "vec4f"};`
        : `uniform ${matrix ? "mat4" : "vec4"} ${name};`;
    },
    varying = VARYINGS.map((v) =>
      gpu ? `varying ${v}: vec4f;` : `varying vec4 ${v};`,
    ).join("\n"),
    attributes = (
      [
        ["position", 3],
        ["normal", 3],
        ["shardPiece", 4],
        ["shardMore", 4],
      ] as const
    )
      .map(([name, n]) =>
        gpu ? `attribute ${name}: vec${n}f;` : `attribute vec${n} ${name};`,
      )
      .join("\n"),
    all = UNIFORMS.map(uniform).join("\n"),
    head = gpu ? "" : "precision highp float;\n";
  return {
    vertexSource: gpu
      ? `${attributes}\n${all}\n${varying}\n@vertex fn main(input: VertexInputs) -> FragmentInputs {${words(VERTEX)}}`
      : `${head}${attributes}\n${all}\n${varying}\nvoid main(){${words(VERTEX)}}`,
    fragmentSource: gpu
      ? `${all}\n${varying}\n@fragment fn main(input: FragmentInputs) -> FragmentOutputs {${words(FRAGMENT)}}`
      : `${head}${all}\n${varying}\nvoid main(){${words(FRAGMENT)}}`,
  };
}

const TINT: Record<GlassKind, readonly [number, number, number]> = {
  tempered: [0.42, 0.66, 0.66],
  laminated: [0.4, 0.58, 0.68],
};
const seedOf = (id: string) => {
  let h = 5381;
  for (let i = 0; i < id.length; i++)
    h = (Math.imul(h, 33) + id.charCodeAt(i)) | 0;
  return h >>> 1;
};
interface Drawn {
  now: PaneNow;
  mesh: Mesh;
  material: ShaderMaterial;
  key: string;
}
export type BreakingPanes = ReturnType<typeof createBreakingPanes>;
export function createBreakingPanes(
  scene: Scene,
  { most = PANE_PIECES.high as number } = {},
) {
  const native = useNativeShaders(scene),
    drawn = new Map<string, Drawn>(),
    time = new Vector4(),
    hit = new Vector4(),
    cut = new Vector4(99, 0, 0, 0),
    eye = new Vector4(),
    glass = new Vector4(),
    light = new Vector4(1, 0, 0, 0);
  function make(name: string) {
    const material = new ShaderMaterial(name, scene, paneShaders(native), {
      shaderLanguage: native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "shardPiece", "shardMore"],
      uniforms: UNIFORMS,
      needAlphaBlending: true,
    });
    material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
    return material;
  }
  function build(now: PaneNow, node: TransformNode) {
    const { positions, normals, indices, piece, trait } = panePieces({
        ...{ half: now.half, low: now.low, high: now.high, hit: now.hit },
        ...{ kind: now.kind, most, seed: seedOf(now.id) },
      }),
      mesh = new Mesh(`pane:${now.id}`, scene),
      data = new VertexData();
    data.positions = positions;
    data.normals = normals;
    data.indices = indices;
    data.applyToMesh(mesh);
    mesh.setVerticesData("shardPiece", piece, false, 4);
    mesh.setVerticesData("shardMore", trait, false, 4);
    setMeshRole(mesh, "effect");
    mesh.isPickable = false;
    // Pieces fly further than the pane is large.
    mesh.alwaysSelectAsActiveMesh = false;
    const reach = 5;
    mesh.buildBoundingInfo(
      new Vector3(-now.half - reach, -0.2, -reach),
      new Vector3(now.half + reach, now.high + 1, reach),
    );
    mesh.doNotSyncBoundingInfo = true;
    mesh.parent = node;
    mesh.position.set(...now.middle);
    mesh.rotation.y = -Math.atan2(now.way[1], now.way[0]);
    const material = make(`pane:${now.id}`);
    mesh.material = material;
    return { now, mesh, material };
  }
  let warm: Drawn | undefined;
  function dress({ now, mesh, material }: Drawn, ms: number, seen?: PaneSeen) {
    const { shown = true, cutM = 99, light: lamps = 1 } = seen ?? {};
    mesh.setEnabled(shown);
    if (!shown) return;
    const broken = now.stage === "broken";
    time.set(
      broken ? Math.max(0, (ms - now.atMs) / 1000) : 0,
      now.from,
      broken ? 1 : 0,
      now.weightless ? 1 : 0,
    );
    hit.set(now.hit[0], now.hit[1], LIE_S, 1);
    cut.x = cutM;
    cut.y = now.half;
    const camera = scene.activeCamera?.globalPosition,
      origin = scene.floatingOriginOffset;
    if (camera)
      eye.set(camera.x - origin.x, camera.y - origin.y, camera.z - origin.z, 0);
    glass.set(...TINT[now.kind], now.kind === "tempered" ? 0.7 : 0.15);
    light.x = lamps;
    material.setVector4("paneTime", time);
    material.setVector4("paneHit", hit);
    material.setVector4("paneCut", cut);
    material.setVector4("paneEye", eye);
    material.setVector4("paneGlass", glass);
    material.setVector4("paneLight", light);
  }
  return {
    /** Panes that are more than starred. Others are taken away. */
    show(
      list: readonly PaneNow[],
      nodeOf: (id: string) => TransformNode | undefined,
    ) {
      const wanted = list
          .filter(({ stage }) => stage !== "star")
          .sort((a, b) => b.atMs - a.atMs)
          .slice(0, PANES_DRAWN),
        left = new Set(drawn.keys());
      for (const now of wanted) {
        const node = nodeOf(now.on);
        if (!node) continue;
        // The pieces follow from the place of the hit: another hit, other pieces.
        const key = `${now.hit.map((v) => v.toFixed(2)).join()}`,
          known = drawn.get(now.id);
        left.delete(now.id);
        if (known && known.key === key) {
          known.now = now;
          continue;
        }
        known?.mesh.dispose(false, true);
        drawn.set(now.id, { ...build(now, node), key });
      }
      for (const id of left) {
        drawn.get(id)!.mesh.dispose(false, true);
        drawn.delete(id);
      }
    },
    /** Each frame. `seen`: how the wall of a pane is drawn now; nothing said is whole and lit. */
    update(ms = Date.now(), seen?: (pane: PaneNow) => PaneSeen | undefined) {
      for (const pane of drawn.values()) dress(pane, ms, seen?.(pane.now));
    },
    /** Draws a pane that nobody can see for a few pictures: so its shader is there before the first one bursts. */
    prepare(node: TransformNode) {
      if (warm || drawn.size) return;
      const id = "prepare",
        now: PaneNow = {
          ...{ id, on: id, middle: [0, 0, 0], way: [1, 0], half: 0.2 },
          ...{ low: 1, high: 1.2, kind: "tempered", stage: "cracked" },
          ...{ hit: [0, 1.1], from: 1, atMs: 0 },
        };
      warm = { ...build(now, node), key: id };
      warm.mesh.alwaysSelectAsActiveMesh = true;
      dress(warm, 0, { cutM: 0 });
      let pictures = 0;
      const seen = scene.onAfterRenderObservable.add(() => {
        if (!warm?.material.isReady(warm.mesh) || ++pictures < 3) return;
        scene.onAfterRenderObservable.remove(seen);
        warm.mesh.dispose(false, true);
        warm = undefined;
      });
    },
    /** Pieces that lie on the floor at a place, metres of the ship or station: x, up, -y. For the sound of a step. */
    shardsAt(x: number, up: number, z: number, ms = Date.now()) {
      for (const { now } of drawn.values()) {
        const age = (ms - now.atMs) / 1000,
          [dx, dz] = [x - now.middle[0], z - now.middle[2]];
        if (
          now.stage === "broken" &&
          !now.weightless &&
          age > 0.6 &&
          age < LIE_S + SWEEP_S / 2 &&
          Math.abs(up - now.middle[1]) < 0.5 &&
          Math.abs(dx * now.way[0] + dz * now.way[1]) < now.half + 0.4 &&
          Math.abs(dz * now.way[0] - dx * now.way[1]) < 1.3
        )
          return now.kind;
      }
    },
    /** Broken panes are in the picture: pieces fly, or the light on them follows the eye. */
    get inSight() {
      for (const { mesh } of drawn.values()) if (mesh.isEnabled()) return true;
      return !!warm;
    },
    get meshes() {
      return [...drawn.values()].map(({ mesh }) => mesh);
    },
    dispose() {
      for (const { mesh } of drawn.values()) mesh.dispose(false, true);
      drawn.clear();
    },
  };
}
