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
import type { GlassFace } from "@sidereal/content/model-glass";
import type { GlassUse } from "@sidereal/sim/breakable-glass";
import { setMeshRole } from "../mesh-roles";
import { useNativeShaders } from "../native-shaders";
import { seePlayerUniforms } from "../see-player";
import { shaderBudget } from "../shader-budget";
import { surfaceCode } from "../surface/surface-code";
import type { ScreenHurt } from "../world-screens/screen-hurt";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createPaintedScreens } from "../world-screens/painted-screens";
import { panePieces, type GlassKind } from "./pane-pieces";
import { LIE_S, SWEEP_S } from "./shards";

/** A pane that can break, in the metres of its ship or station: x, up, -y. What is not said of it is as for a window
 * that stands upright in a wall. */
export interface Pane {
  id: string;
  /** Its ship or station. */
  on: string;
  /** Optional room or deck identifier to prevent key collisions across decks/rooms. */
  room?: string;
  /** The middle, on the floor in front of it. */
  middle: readonly [number, number, number];
  /** Direction of its width; the front looks along `cross(way, up)`. */
  way: readonly [x: number, z: number];
  half: number;
  /** Heights over the floor, in the middle of it. */
  low: number;
  high: number;
  kind: GlassKind;
  /** (#3338) What kind of thing it is in; a window when nothing is said. */
  use?: GlassUse;
  /** It hangs on a wall, and goes with that when it is cut low for the camera. */
  onWall?: boolean;
  /** In the leaf of a door: how far that goes along `way` until it is open. */
  opensM?: number;
  /** Its far end is so much higher: beside a stair. */
  riseM?: number;
  /** Tipped back over its lower edge, degrees. */
  leanDeg?: number;
  /** How high a screen is, measured on its glass: one that lies flat has only this. */
  tallM?: number;
  /** A screen that is part of a model: it has no glass of its own to show cracks. */
  paint?: boolean;
  /** So far below the floor its pieces fall, before and behind it: beside a void. */
  dropM?: readonly [front: number, back: number];
  /** No piece lies nearer to it than this, before and behind it: what it stands in or on is as deep. */
  clearM?: readonly [front: number, back: number];
  /** So far past its two ends pieces may lie. */
  pastM?: readonly [start: number, end: number];
  /** Behind it stands a case or a wall: all pieces fall to the front. */
  front?: boolean;
  /** Before it lies a desk or a counter, so high and so deep: about half of them stay on it. */
  ledge?: readonly [heightM: number, deepM: number];
  /** Beside it goes a stair, before it or behind it: how high each step is, how high they are at its middle and by how
   * much they climb for each metre along it, and at the top. All of it so far below its floor. */
  steps?: {
    front: boolean;
    riserM: number;
    middleM: number;
    slope: number;
    topM: number;
    belowM: number;
  };
  /** How exactly a hole has to meet this glass and nothing beside it, metres across it. */
  exactM?: number;
  /** Bent out of one sheet: every flat part of it, in metres of its ship or station. All of it goes at once. */
  faces?: readonly GlassFace[];
}
/** A flat rectangle that is cut out of the whole glass, in metres of its ship or station: x, up, -y. */
export interface Hole {
  middle: readonly [number, number, number];
  way: readonly [x: number, z: number];
  /** Half of its width, and of its height measured on the glass. */
  half: number;
  tall: number;
  /** Up for each metre along it. */
  slope: number;
  /** Of its lean. */
  sin: number;
  cos: number;
  exactM: number;
}
const holesOf = new WeakMap<Pane, readonly Hole[]>();
/** What the pieces of a pane leave open: one hole, or one for each flat part of a bent one. */
export function paneHoles(pane: Pane): readonly Hole[] {
  const known = holesOf.get(pane);
  if (known) return known;
  const { exactM = 0.1, leanDeg = 0, riseM = 0, faces } = pane,
    floor = pane.middle[1],
    // Beside a window there is only its frame, beside other glass there may be more glass.
    over = pane.exactM === undefined ? 0.02 : 0.004,
    hole = (
      [x, z]: readonly [number, number],
      way: Pane["way"],
      half: number,
      low: number,
      high: number,
      back: number,
      slope = 0,
    ): Hole => {
      const tall = Math.hypot(high - low, back) || 1;
      return {
        // Its middle lies behind its lower edge when it leans: the front looks along cross(way, up).
        middle: [
          x + (way[1] * back) / 2,
          floor + (low + high) / 2,
          z - (way[0] * back) / 2,
        ],
        ...{ way, slope, exactM, half: half + over, tall: tall / 2 + over },
        ...{ sin: back / tall, cos: (high - low) / tall },
      };
    },
    holes = faces?.length
      ? faces.map(({ a, b, low, high, back = 0 }) => {
          const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return hole(
            [(a[0] + b[0]) / 2, -(a[1] + b[1]) / 2],
            [(b[0] - a[0]) / long, (a[1] - b[1]) / long],
            ...([long / 2, low, high, back] as const),
          );
        })
      : [
          hole(
            [pane.middle[0], pane.middle[2]],
            ...([pane.way, pane.half, pane.low, pane.high] as const),
            (pane.high - pane.low) * Math.tan((leanDeg * Math.PI) / 180),
            riseM / (pane.half * 2),
          ),
        ];
  holesOf.set(pane, holes);
  return holes;
}
export type PaneStage = "star" | "cracked" | "broken";
export interface PaneNow extends Pane {
  stage: PaneStage;
  /** The last hit, along the pane and over the floor, or as high up its glass when it leans, and the side it came from:
   * 1 the front, -1 the back. */
  hit: readonly [along: number, up: number];
  from: 1 | -1;
  atMs: number;
  /** Nothing falls here. */
  weightless?: boolean;
  /** A screen that is part of a model, and what was done to it (#3345). */
  painted?: ScreenHurt;
}
export interface PaneSeen {
  shown?: boolean;
  /** Metres over the floor at which the wall is cut down for the view. */
  cutM?: number;
  /** 0 to 1. */
  light?: number;
  /** Seen from the deck below: only pieces that have fallen this far are not hidden by its ceiling, metres over its floor. */
  ceilingM?: number;
  /** A leaf of a door: how far it has gone along its width. */
  slideM?: number;
}
/** At most so many panes lie in pieces at once, and so many pieces are one pane. */
export const PANES_LOOSE = 12;
/** So many holes there are at once, and so many broken panes at most: the older ones are teeth in their frame. */
export const PANES_DRAWN = 48;
export const PANE_PIECES = { high: 900, low: 260 } as const;

/** Seconds until shards have landed, bounced, and slid to rest (in gravity vs weightless). */
const SETTLE_S = 4.0,
  WEIGHTLESS_SETTLE_S = 8.0;

/** Half as thick as the wall under a pane, with what stands out of it. */
const WALL_HALF_M = 0.24;
/** The pieces of the oldest of too many panes go in this time, before the eyes of the player. */
const HURRY_S = 2,
  FALLEN_S = 1.4;
/** So long pieces may be made in one picture: a blast breaks many panes at once. */
const BUILD_MS = 5;
/** Along the pane, up and to its front, from its middle on the floor. `hit` and `shardPiece` are heights in the glass,
 * which are heights over the floor unless it leans. */
const VERTEX = `
  V4 piece=ATT(shardPiece); V4 more=ATT(shardMore);
  F age=UNI(paneTime).x; F side=UNI(paneTime).y; F loose=UNI(paneTime).z; F afloat=UNI(paneTime).w;
  V2 hit=UNI(paneHit).xy;
  V2 off=piece.xy-hit; F far=length(off); V2 out2=off/max(far,0.08);
  F one=piece.w; F two=more.x;
  // Where it hangs: the glass may lean, and goes along with the leaf of its door.
  F back2=UNI(paneForm).x; F upright=sqrt(1.0-back2*back2); F lean=asin(back2);
  F above=piece.y-UNI(paneForm).y;
  V3 at=V3(piece.x+UNI(paneForm).z,UNI(paneForm).y+above*upright,-above*back2);
  // The hole opens where it was hit and runs outwards; some pieces hang on a little longer.
  F wait=far*0.055+one*0.07+two*two*two*0.55*step(0.5,far);
  F spark=step(1.5,more.y);
  F t=max(age-wait*(1.0-spark),0.0)*loose*max(step(more.y,0.5),spark);
  F push=exp(-far*1.25);
  F back=1.0; if (two>0.84) { back=-0.45; }
  V3 v=V3(out2.x*(0.25+1.7*push)*(0.4+one),out2.y*1.1*push+0.5*push*two,-side*back*(0.35+3.4*push)*(0.45+0.8*two));
  if (UNI(paneLay).w>0.5) { v.z=abs(v.z)*0.55; }
  if (spark>0.5) { v=V3(out2.x*(0.6+2.4*one),0.4+2.2*two,0.5+2.2*fract(one*7.0+two*3.0)); }
  F rest=0.008+0.012*one;
  V3 moved=V3(0.0,0.0,0.0); F done=0.0; F size=1.0;
  F end=1.5707963*sign(one-0.5)+6.2831853*floor(two*1.99)*sign(two-0.5);
  F yaw=(one-0.5)*5.0;
  F tilt=-lean; F turn2=0.0;
  if (t>0.0) {
    at.x=piece.x+UNI(paneForm).w;
    if (afloat>0.5) {
      moved=v*(1.0-exp(-t*0.5))*1.1;
      tilt=t*(one-0.5)*2.6*exp(-t*0.05)-lean; turn2=t*(two-0.5)*2.2*exp(-t*0.05);
    } else {
      F ahead=step(0.0,v.z);
      F drag=0.09+0.16*two;
      // The floor may lie deeper on this side, a desk may stand there, or a stair goes up along the glass.
      F ground=-mix(UNI(paneFall).y,UNI(paneFall).x,ahead);
      F clear=mix(UNI(paneFall).w,UNI(paneFall).z,ahead);
      F desk=UNI(paneDesk).x*ahead*step(two,0.6);
      if (UNI(paneDesk).x*ahead>0.0) {
        if (desk>0.0) { ground=desk; } else { clear=max(clear,UNI(paneDesk).y); }
      }
      // Steps before it have a height above nothing, those behind it one below.
      F tread=max(UNI(paneSteps).x*(2.0*ahead-1.0),0.0);
      if (tread>0.0) {
        F there=at.x+v.x*0.5;
        ground=clamp(floor((UNI(paneSteps).y+UNI(paneSteps).z*there)/tread+0.001)*tread,0.0,UNI(paneSteps).w)-UNI(paneDesk).z;
        v.x=v.x*0.5;
      }
      F tall=max(at.y-rest-ground,0.0);
      F land=(v.y+sqrt(v.y*v.y+19.62*tall))/9.81;
      done=clamp(t/max(land,0.02),0.0,1.0);
      F fell=min(t,land); F lain=max(t-land,0.0);
      // Nothing slides past the sides of the window, where a door or a post stands, nor stays in the wall below it.
      // The whole piece counts, not its middle: long ones would reach into the post beside them.
      F way=land+drag;
      if (tread>0.0) { v.x=v.x/way; }
      F to=at.x+v.x*way;
      F side2=max(mix(UNI(paneLay).x,UNI(paneLay).y,step(0.0,to))+more.y,0.06);
      // Beside what stands on it a desk may end.
      if (desk>0.0) { side2=min(side2,UNI(paneDesk).w); }
      F past=max(abs(to)-side2,0.0);
      // Those lie anywhere in its width, or there would be a heap at each end.
      if (past>0.0) { v.x=(sign(to)*side2*(1.0-min(past*3.0,1.0)*1.1*fract(two*7.3+one*3.1))-at.x)/way; }
      F least=(clear+0.05+0.16*one+max(-more.y-0.12,0.0)-at.z*(2.0*ahead-1.0))/way;
      // Over the edge of a deck it is past it before it comes by.
      if (ground<-0.1) { least=(clear+0.12+0.1*one)/max((v.y+sqrt(v.y*v.y+19.62*at.y))/9.81,0.05); }
      if (abs(v.z)<least) { v.z=least*(2.0*ahead-1.0); }
      if (desk>0.0) { v.z=(clear+0.03+(UNI(paneDesk).y-clear-0.05)*fract(one*5.0+two*11.0)-at.z)/way; }
      moved=V3(v.x*(fell+drag*(1.0-exp(-lain/drag))),v.y*fell-4.905*fell*fell,v.z*(fell+drag*(1.0-exp(-lain/drag))));
      // One small hop, and then it lies.
      moved.y=moved.y+0.05*one*abs(sin(min(lain*11.0,6.2831853)))*exp(-lain*6.0);
      tilt=end*done-lean*(1.0-done); turn2=yaw*done;
    }
    F gone=age-UNI(paneHit).z-one*UNI(paneLight).y;
    size=1.0-clamp(gone*2.5,0.0,1.0);
    if (spark>0.5) { size=1.0-clamp((t-0.12-0.4*two)*6.0,0.0,1.0); tilt=-0.5; turn2=one*6.0; }
  } else {
    // Cracked: every piece hangs a hair askew and catches the light in its own way.
    tilt=(one-0.5)*0.05*UNI(paneHit).w-lean; turn2=(two-0.5)*0.05*UNI(paneHit).w;
    // What burst before it was drawn is not there any more, and sparks never hang in the glass.
    if (spark>0.5) { size=0.0; }
  }
  V3 p=(ATT(position)-V3(piece.xy,0.0))*size; V3 n0=ATT(normal);
  F ct=cos(tilt); F st=sin(tilt); F cy=cos(turn2); F sy=sin(turn2);
  p=V3(p.x,p.y*ct-p.z*st,p.y*st+p.z*ct); n0=V3(n0.x,n0.y*ct-n0.z*st,n0.y*st+n0.z*ct);
  p=V3(p.x*cy+p.z*sy,p.y,p.z*cy-p.x*sy); n0=V3(n0.x*cy+n0.z*sy,n0.y,n0.z*cy-n0.x*sy);
  V3 q=at+moved+p;
  // In a wall that is cut down for the view the teeth above the cut are not there.
  F hidden=step(UNI(paneCut).x,at.y)*(1.0-step(0.0001,t));
  // Whoever stands below sees a piece once it is under the ceiling.
  if (t>0.0 && q.y>UNI(paneCut).y) { hidden=1.0; }
  V4 world4=UNI(world)*V4(q,1.0);
  OUT(vNormal)=V4((UNI(world)*V4(n0,0.0)).xyz,more.w);
  OUT(vPlace)=V4(world4.xyz,more.z);
  OUT(vLook)=V4(one,two,piece.z,step(0.0001,t)+spark);
  POSITION=UNI(viewProjection)*world4;
  if (hidden>0.5) { POSITION=V4(2.0,2.0,2.0,1.0); }
`;
const FRAGMENT = `
  V4 look=IN(vLook);
  F lies=min(look.w,1.0);
  // Standing glass opens in the same circle of dots around the player as the wall beside it.
  if (lies<0.5 && UNI(paneSee).w>0.0) {
    V3 spWay=UNI(paneEye).xyz-UNI(paneSee).xyz;
    F spFar=length(spWay);
    V3 spAt=IN(vPlace).xyz-UNI(paneSee).xyz;
    F spNear=dot(spAt,spWay)/max(spFar,0.001);
    F spAhead=mix(dot(spAt.xz,normalize(spWay.xz+V2(0.00001,0.0))),spNear+0.25,UNI(paneDots).y);
    if (spAhead>0.2 && spNear<spFar) {
      F spOff=length(spAt-spWay*(spNear/max(spFar,0.001)))*spFar/max(spFar-spNear,0.001);
      F spOpen=UNI(paneSee).w*(1.0-smoothstep(0.7,1.5,spOff))*smoothstep(0.2,0.3,spAhead)*smoothstep(-0.7,-0.45,spAt.y);
      V2 spCell=fract(V2(PANE_PIXEL.x+PANE_PIXEL.y,PANE_PIXEL.x-PANE_PIXEL.y)*0.7071/UNI(paneDots).x)-V2(0.5,0.5);
      if (spOpen>0.01 && dot(spCell,spCell)>0.5*(1.0-0.9*spOpen)) { discard; }
    }
  }
  V3 n=normalize(IN(vNormal).xyz); V3 eye=normalize(UNI(paneEye).xyz-IN(vPlace).xyz);
  if (dot(n,eye)<0.0) { n=-n; }
  F side=IN(vNormal).w; F rim=IN(vPlace).w;
  F milk=UNI(paneGlass).w;
  // Lines of the same width near and far.
  F wide=fwidth2(rim)*1.1; F size=max(look.z,0.02);
  F line=smoothstep(1.0-max(wide,0.0022/size*2.0),1.0,rim)*(1.0-side);
  F slant=1.0-abs(dot(n,eye)); F mirror=0.04+0.8*slant*slant*slant*slant;
  V3 back=n*(2.0*dot(n,eye))-eye;
  F glint=pow(max(dot(back,normalize(V3(0.35,0.86,-0.3))),0.0),90.0)*1.5+pow(max(dot(back,normalize(V3(-0.6,0.72,0.35))),0.0),60.0)*0.8;
  F lamp=0.62+0.38*max(dot(n,V3(0.35,0.86,-0.3)),0.0);
  V3 tint=UNI(paneGlass).rgb;
  F body=mix(0.10,0.34,lies)+milk*(0.10+0.16*look.x);
  F bright=line*(0.5+0.35*milk)+side*0.62+mirror*0.5;
  F cover=clamp(body+bright*0.8,0.0,0.96);
  V3 col=mix(tint*lamp,V3(0.86,0.95,0.97),clamp(bright,0.0,1.0))*cover+V3(1.0,1.0,1.0)*min(glint,1.0)*(0.35+0.5*lies);
  col=col*UNI(paneLight).x;
  if (look.w>1.5) { col=V3(2.6,1.25+0.9*look.y,0.35+0.8*look.y); cover=0.4; }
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
    "paneSee",
    "paneDots",
    "paneForm",
    "paneFall",
    "paneLay",
    "paneDesk",
    "paneSteps",
  ],
  VARYINGS = ["vNormal", "vPlace", "vLook"];
/** The text for one language. */
export function paneShaders(gpu: boolean) {
  const words = (source: string) =>
      surfaceCode(source, gpu)
        .replace(/ATT\((\w+)\)/g, gpu ? "vertexInputs.$1" : "$1")
        .replace(/UNI\((\w+)\)/g, gpu ? "uniforms.$1" : "$1")
        .replace(/OUT\((\w+)\)/g, gpu ? "vertexOutputs.$1" : "$1")
        .replace(
          /PANE_PIXEL/g,
          gpu ? "fragmentInputs.position" : "gl_FragCoord",
        )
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
  screen: [0.1, 0.14, 0.17],
};
/** How white its broken edges and small blocks are. */
const MILK: Record<GlassKind, number> = {
  ...{ tempered: 0.7, laminated: 0.15, screen: 0 },
};
const seedOf = (id: string) => {
  let h = 5381;
  for (let i = 0; i < id.length; i++)
    h = (Math.imul(h, 33) + id.charCodeAt(i)) | 0;
  return h >>> 1;
};
const paneCacheId = (now: PaneNow) =>
  `${now.on}:${now.room ?? ""}:${now.id}:${now.kind}`;
const paneGeomKey = (now: PaneNow, node: TransformNode, most: number) =>
  `${paneCacheId(now)}|${node.uniqueId}|${now.middle.map((v) => v.toFixed(2)).join(",")}|${now.way.map((v) => v.toFixed(3)).join(",")}|${now.half.toFixed(2)}|${now.low.toFixed(2)}|${now.high.toFixed(2)}|${now.riseM ?? 0}|${now.leanDeg ?? 0}|${now.hit.map((v) => v.toFixed(2)).join(",")}|${most}`;
/** The upper edge of the glass and the hit, measured in the glass itself: it leans or climbs. */
function inTheGlass(now: PaneNow) {
  const { low, high, tallM, hit, half, riseM = 0, leanDeg = 0 } = now,
    slope = riseM / (half * 2),
    flat = Math.cos((leanDeg * Math.PI) / 180);
  return {
    slope,
    high: low + (tallM ?? (high - low) / flat),
    hit: [hit[0], hit[1] - slope * hit[0]] as const,
  };
}

interface Drawn {
  now: PaneNow;
  node: TransformNode;
  mesh: Mesh;
  material: ShaderMaterial;
  key: string;
  waitingReady: boolean;
  /** So many corners belong to the teeth in the frame, and all of them. */
  teeth: number;
  all: number;
  /** Its own numbers: a material keeps the vector that it is given. */
  time: Vector4;
  hit: Vector4;
  cut: Vector4;
  light: Vector4;
  form: Vector4;
  /** Since when, seconds after it broke, its pieces are swept away in a hurry: newer ones lie there. */
  hurryS?: number;
  seen: PaneSeen;
  lastStage?: PaneStage;
  lastSee?: number;
  lastAtMs?: number;
  wasMoving?: boolean;
}
const SEEN_WHOLE: PaneSeen = {};
const alike = (a: PaneSeen, b: PaneSeen) =>
  a.shown === b.shown &&
  a.cutM === b.cutM &&
  a.light === b.light &&
  a.ceilingM === b.ceilingM &&
  a.slideM === b.slideM;
export type BreakingPanes = ReturnType<typeof createBreakingPanes>;
export function createBreakingPanes(
  scene: Scene,
  { most: initialMost = PANE_PIECES.high as number } = {},
) {
  let most = initialMost,
    prepared = false,
    preparedTargetRev = -1,
    structureDirty = false,
    anyMoving = false;
  const native = useNativeShaders(scene),
    painted = createPaintedScreens(scene),
    drawn = new Map<string, Drawn>(),
    /** Newest first: what is still to be cut into pieces. */
    waiting = new Map<string, { now: PaneNow; node: TransformNode }>(),
    eye = new Vector4(),
    see = new Vector4(),
    dots = new Vector4(4, 0, 0, 0);
  /** Another number whenever other panes are gone from their frames, or one of them has moved. */
  let holesRev = 0;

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
  function isPipelineReady(
    mesh: Mesh,
    material: ShaderMaterial,
    tag: "scene" | "eva",
  ): boolean {
    if (mesh.isDisposed() || !mesh.subMeshes?.length) return false;
    if (!material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!, false))
      return false;
    const prewarmer = getWebGPUPipelinePrewarm(scene);
    if (prewarmer?.supported) return prewarmer.ensureMeshReady([mesh], tag);
    return true;
  }
  function build(now: PaneNow, node: TransformNode, warmOnly = false) {
    const glass = inTheGlass(now),
      { positions, normals, indices, piece, trait, staying } = panePieces({
        ...{ half: now.half, low: now.low, ...glass },
        ...{ kind: now.kind, most: warmOnly ? 16 : most, seed: seedOf(now.id) },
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
    // Pieces fly further than the pane is large; keep bounding info synced so turning ships never drop the pane.
    mesh.alwaysSelectAsActiveMesh = false;
    const reach = 5,
      deep = Math.max(now.steps?.belowM ?? 0, ...(now.dropM ?? []));
    mesh.buildBoundingInfo(
      new Vector3(-now.half - reach, -0.2 - deep, -reach),
      new Vector3(now.half + reach, now.high + 1, reach),
    );
    mesh.doNotSyncBoundingInfo = false;
    mesh.parent = node;
    mesh.position.set(...now.middle);
    mesh.rotation.y = -Math.atan2(now.way[1], now.way[0]);
    const material = make(`pane:${now.id}`),
      own = {
        ...{ time: new Vector4(), light: new Vector4(1, SWEEP_S, 0, 0) },
        hit: new Vector4(glass.hit[0], glass.hit[1], LIE_S, 1),
        cut: new Vector4(99, 99, 0, 0),
        form: new Vector4(),
      },
      set = (name: string, x = 0, y = 0, z = 0, w = 0) =>
        material.setVector4(name, new Vector4(x, y, z, w)),
      [past, over] = now.pastM ?? [-0.05, -0.05],
      { steps } = now;
    mesh.material = material;
    own.form.x = Math.sin(((now.leanDeg ?? 0) * Math.PI) / 180);
    own.form.y = now.low;
    set("paneGlass", ...TINT[now.kind], MILK[now.kind]);
    set(
      "paneFall",
      ...(now.dropM ?? [0, 0]),
      ...(now.clearM ?? [WALL_HALF_M, WALL_HALF_M]),
    );
    set("paneLay", now.half + past, now.half + over, 0, now.front ? 1 : 0);
    set(
      "paneDesk",
      ...(now.ledge ?? ([0, 0] as const)),
      ...([steps?.belowM ?? 0, Math.max(0.06, now.half - 0.03)] as const),
    );
    if (steps)
      set(
        "paneSteps",
        steps.front ? steps.riserM : -steps.riserM,
        ...[steps.middleM, steps.slope, steps.topM],
      );
    else set("paneSteps");
    material.setVector4("paneTime", own.time);
    material.setVector4("paneHit", own.hit);
    material.setVector4("paneCut", own.cut);
    material.setVector4("paneLight", own.light);
    material.setVector4("paneForm", own.form);
    material.setVector4("paneEye", eye);
    material.setVector4("paneSee", see);
    material.setVector4("paneDots", dots);
    const layers = scene.effectLayers;
    if (layers?.length) {
      const excluded: { removeExcludedMesh(m: Mesh): void }[] = [];
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i] as unknown as {
          addExcludedMesh?: (m: Mesh) => void;
          removeExcludedMesh?: (m: Mesh) => void;
        };
        if (
          typeof layer.addExcludedMesh === "function" &&
          typeof layer.removeExcludedMesh === "function"
        ) {
          layer.addExcludedMesh(mesh);
          excluded.push(layer as { removeExcludedMesh(m: Mesh): void });
        }
      }
      if (excluded.length) {
        mesh.onDisposeObservable.addOnce(() => {
          for (let i = 0; i < excluded.length; i++)
            excluded[i]!.removeExcludedMesh(mesh);
        });
      }
    }
    const prewarmer = getWebGPUPipelinePrewarm(scene),
      targetRev = prewarmer?.targetRevision() ?? 0,
      alreadyWarm = prepared && preparedTargetRev === targetRev;
    let waitingReady = false;
    if (warmOnly) {
      mesh.setEnabled(false);
    } else if (prewarmer?.supported && !alreadyWarm) {
      // Never compile the pane pipeline synchronously on first burst: warm asynchronously first.
      mesh.setEnabled(false);
      waitingReady = true;
      if (isPipelineReady(mesh, material, "eva")) {
        prepared = true;
        preparedTargetRev = targetRev;
        waitingReady = false;
      }
    }
    return {
      ...{ now, node, mesh, material, waitingReady, ...own },
      ...{ teeth: staying, all: indices.length, seen: SEEN_WHOLE },
    };
  }
  /** Cuts panes into pieces as long as this picture has time for it, one at least. */
  function buildWaiting() {
    if (!waiting.size) return;
    const until = performance.now() + BUILD_MS;
    for (const [cacheId, { now, node }] of waiting) {
      waiting.delete(cacheId);
      if (node.isDisposed()) continue;
      const known = drawn.get(cacheId);
      known?.mesh.dispose(false, true);
      drawn.set(cacheId, {
        ...build(now, node),
        key: paneGeomKey(now, node, most),
      });
      structureDirty = true;
      holesRev++;
      if (performance.now() > until) break;
    }
  }
  let warm:
    { mesh: Mesh; material: ShaderMaterial; frames: number } | undefined;

  /** Seconds after which nothing but teeth is left of it. */
  const gone = ({ now, hurryS }: Drawn) =>
    now.stage !== "broken"
      ? Infinity
      : hurryS === undefined
        ? LIE_S + SWEEP_S + 0.6
        : hurryS + HURRY_S + 0.6;
  function isAnimating(entry: Drawn, age: number): boolean {
    const { now, hurryS } = entry;
    if (now.stage !== "broken") return false;
    const settle = now.weightless ? WEIGHTLESS_SETTLE_S : SETTLE_S;
    if (age < settle && age < gone(entry)) return true;
    return age >= (hurryS ?? LIE_S) - 0.1 && age <= gone(entry);
  }

  function dress(
    entry: Drawn,
    ms: number,
    seen: PaneSeen,
    seeStrength: number,
  ): boolean {
    const { now, mesh, material, time, hit, cut, light, form } = entry;
    if (entry.waitingReady) {
      if (!isPipelineReady(mesh, material, "eva")) return false;
      entry.waitingReady = false;
      holesRev++;
      const prewarmer = getWebGPUPipelinePrewarm(scene);
      prepared = true;
      preparedTargetRev = prewarmer?.targetRevision() ?? 0;
      structureDirty = true;
    }
    const broken = now.stage === "broken",
      age = broken ? Math.max(0, (ms - now.atMs) / 1000) : 0,
      // Once all is swept away only its teeth are drawn.
      corners = age > gone(entry) ? entry.teeth : entry.all,
      shown = (seen.shown ?? true) && corners > 0,
      moving = shown && isAnimating(entry, age);
    let stateChanged =
      !alike(entry.seen, seen) ||
      entry.lastStage !== now.stage ||
      entry.lastSee !== seeStrength ||
      entry.lastAtMs !== now.atMs ||
      entry.wasMoving !== moving;
    if (entry.seen.slideM !== seen.slideM) holesRev++;
    entry.seen = seen;
    entry.lastStage = now.stage;
    entry.lastSee = seeStrength;
    entry.lastAtMs = now.atMs;
    entry.wasMoving = moving;
    const part = mesh.subMeshes[0];
    if (part && part.indexCount !== corners) {
      part.indexCount = corners;
      stateChanged = true;
    }
    if (mesh.isEnabled(false) !== shown) mesh.setEnabled(shown);
    if (!shown) return stateChanged;
    if (!moving && !stateChanged) return false;
    time.set(age, now.from, broken ? 1 : 0, now.weightless ? 1 : 0);
    hit.z = entry.hurryS ?? LIE_S;
    light.x = seen.light ?? 1;
    light.y = entry.hurryS === undefined ? SWEEP_S : HURRY_S;
    // Under a ceiling nothing is seen of what stands above it.
    cut.x = seen.ceilingM === undefined ? (seen.cutM ?? 99) : -99;
    cut.y = seen.ceilingM ?? 99;
    form.z = seen.slideM ?? 0;
    // The pieces stay where the leaf was when it broke.
    if (!broken || age < 0.1) form.w = form.z;
    return moving || stateChanged;
  }

  /** No more than a dozen lie in loose pieces: those of older ones are swept away before they are due. */
  function hurry(ms: number) {
    if (drawn.size <= PANES_LOOSE) return;
    const loose = [...drawn.values()]
      .filter(
        (d) => d.now.stage === "broken" && (ms - d.now.atMs) / 1000 <= gone(d),
      )
      .sort((a, b) => b.now.atMs - a.now.atMs);
    for (const entry of loose.slice(PANES_LOOSE))
      // They have come down first.
      entry.hurryS ??= Math.min(
        LIE_S,
        Math.max(FALLEN_S, (ms - entry.now.atMs) / 1000),
      );
  }

  function stepWarm(root?: TransformNode) {
    const prewarmer = getWebGPUPipelinePrewarm(scene),
      targetRev = prewarmer?.targetRevision() ?? 0;
    if (prepared && preparedTargetRev === targetRev) return;
    if (warm) {
      if (
        warm.mesh.isDisposed() ||
        isPipelineReady(warm.mesh, warm.material, "scene") ||
        ++warm.frames >= 600
      ) {
        if (!warm.mesh.isDisposed() && warm.frames < 600) {
          prepared = true;
          preparedTargetRev = targetRev;
        }
        warm.mesh.dispose(false, true);
        warm = undefined;
      }
      return;
    }
    if (!root || root.isDisposed() || drawn.size) return;
    const budget = shaderBudget(scene);
    // Respect loading cover, 5s calm window after view changes, and per-frame shader budget.
    if (budget.covered || budget.due("background")) return;
    const started = performance.now(),
      id = "prepare",
      now: PaneNow = {
        ...{ id, on: id, middle: [0, 0, 0], way: [1, 0], half: 0.2 },
        ...{ low: 1, high: 1.2, kind: "tempered", stage: "cracked" },
        ...{ hit: [0, 1.1], from: 1, atMs: 0 },
      },
      built = build(now, root, true);
    warm = { mesh: built.mesh, material: built.material, frames: 0 };
    if (isPipelineReady(warm.mesh, warm.material, "scene")) {
      prepared = true;
      preparedTargetRev = targetRev;
      warm.mesh.dispose(false, true);
      warm = undefined;
    }
    budget.charge(started);
  }

  return {
    /** Panes that are more than starred. Others are taken away. */
    show(
      list: readonly PaneNow[],
      nodeOf: (id: string) => TransformNode | undefined,
    ) {
      let places = PANES_DRAWN,
        splinters = PANES_LOOSE;
      const left = new Set(drawn.keys()),
        // A screen leaves no hole and no teeth, so it takes no place from glass that does.
        wanted = list
          .filter(({ stage, kind }) =>
            kind === "screen" ? stage === "broken" : stage !== "star",
          )
          .sort((a, b) => b.atMs - a.atMs)
          .filter((pane) =>
            pane.kind === "screen"
              ? splinters-- > 0
              : (places -= paneHoles(pane).length) >= 0,
          );
      painted.show(list, nodeOf);
      waiting.clear();
      for (const now of wanted) {
        const node = nodeOf(now.on);
        if (!node || node.isDisposed()) continue;
        const cacheId = paneCacheId(now),
          known = drawn.get(cacheId);
        left.delete(cacheId);
        if (
          known &&
          known.key === paneGeomKey(now, node, most) &&
          !known.mesh.isDisposed()
        ) {
          if (known.now.atMs !== now.atMs) known.hurryS = undefined;
          known.now = now;
          continue;
        }
        waiting.set(cacheId, { now, node });
      }
      for (const id of left) {
        drawn.get(id)!.mesh.dispose(false, true);
        drawn.delete(id);
        structureDirty = true;
        holesRev++;
      }
      buildWaiting();
    },
    /** Change shard count live (Low/phone = 260, High = 900). */
    setMost(nextMost: number) {
      if (nextMost === most) return;
      most = nextMost;
      for (const [cacheId, entry] of [...drawn]) {
        const { now, node, hurryS, seen, form } = entry;
        entry.mesh.dispose(false, true);
        if (node.isDisposed()) {
          drawn.delete(cacheId);
          continue;
        }
        const key = paneGeomKey(now, node, most);
        const next = { ...build(now, node), key, hurryS, seen };
        next.form.w = form.w;
        drawn.set(cacheId, next);
      }
      structureDirty = true;
      holesRev++;
    },
    /** Each frame. Returns true only when visual state changed or shards are actively flying/sweeping. */
    update(
      ms = Date.now(),
      seen?: (pane: PaneNow) => PaneSeen | undefined,
      warmRoot?: TransformNode,
    ): boolean {
      stepWarm(warmRoot);
      const screens = painted.update(ms, (pane) => seen?.(pane));
      if (!drawn.size && !waiting.size && !structureDirty) return screens;
      buildWaiting();
      const seeStrength = seePlayerUniforms(scene, see, dots),
        camera = scene.activeCamera?.globalPosition,
        origin = scene.floatingOriginOffset;
      if (camera)
        eye.set(
          ...([camera.x - origin.x, camera.y - origin.y] as const),
          ...([camera.z - origin.z, 0] as const),
        );
      let changed = structureDirty || screens;
      structureDirty = false;
      anyMoving = false;
      hurry(ms);
      for (const [cacheId, pane] of [...drawn]) {
        if (pane.mesh.isDisposed() || pane.node.isDisposed()) {
          pane.mesh.dispose(false, true);
          drawn.delete(cacheId);
          changed = true;
          holesRev++;
          continue;
        }
        if (dress(pane, ms, seen?.(pane.now) ?? SEEN_WHOLE, seeStrength))
          changed = true;
        if (pane.wasMoving) anyMoving = true;
      }
      return changed;
    },
    /** The panes that are gone from their frames, and how far a leaf has taken them along. One whose pieces cannot be
     * drawn yet stays whole. */
    *holes(): Generator<{ pane: PaneNow; slideM: number }> {
      for (const { now, seen, waitingReady } of drawn.values())
        if (now.kind !== "screen" && !waitingReady)
          yield { pane: now, slideM: seen.slideM ?? 0 };
    },
    get holesRev() {
      return holesRev;
    },
    /** Quietly compiles the pane shader & WebGPU pipeline ahead of the first burst, via shaderBudget. */
    prepare(node: TransformNode) {
      stepWarm(node);
    },
    /** True only while shards are actively flying/sweeping (at rest = false, so fastSnapshot stays armed). */
    get warmed() {
      return prepared && !warm;
    },
    get inSight() {
      return anyMoving;
    },
    get prepared() {
      const prewarmer = getWebGPUPipelinePrewarm(scene),
        targetRev = prewarmer?.targetRevision() ?? 0;
      return prepared && preparedTargetRev === targetRev;
    },
    get most() {
      return most;
    },
    get meshes() {
      return [...drawn.values()].map(({ mesh }) => mesh);
    },
    dispose() {
      if (warm) {
        warm.mesh.dispose(false, true);
        warm = undefined;
      }
      for (const { mesh } of drawn.values()) mesh.dispose(false, true);
      drawn.clear();
      waiting.clear();
      painted.dispose();
    },
  };
}
