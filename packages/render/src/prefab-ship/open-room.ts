/**
 * The room behind the holes of a damaged ship. A room with so many holes that its air is gone (the rule of the
 * server, `hull-air.ts`) can be seen into: its floor, its walls and the machines that the design of the ship has
 * there. What its owner put in is not told to anybody outside, so it is not shown.
 *
 * Nothing is cut and no room is built. Each hole gets a small plate, and the shader follows the line of sight
 * from there into the room, so the room keeps its depth when the ship or the camera turns.
 */
import { useNativeShaders } from "../native-shaders";
import type { Scene } from "@babylonjs/core/scene";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { AirRoom } from "@sidereal/sim/hull-air";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { APPEAR_STEPS, canAppear, leaveOutDots } from "../appear-fade";
import { hullPaint } from "../struck-surface";
import { noise } from "./torn-metal";

/** The largest machines of a room that show. */
const MACHINES = 8;
/** From above a tall one would fill the whole hole. */
const MACHINE_TOP_M = 1.5;
const CEILING_M = 2.45;
/** Hull between the ceiling and the plate, as far as it shows. */
const HULL_M = 0.25;
/** The line of sight begins this far inside of the walls, metres: a hole in the hull lies beside its room. */
const INWARD_M = 0.9;
/** The room is drawn this much smaller, or a gash of a metre would show a metre of its floor. */
const SMALLER = 1.7;
/** Holes of one room that shade its edge. */
const HOLES = 40;
/** Two holes nearer than this are one opening. */
const JOINED_M = 0.95;

/** Corners of the torn edge of a hole and how far each is from its middle. */
export const HOLE_CORNERS = 22;
export const holeEdge = (corner: number, radius: number) => {
  const k = ((corner % HOLE_CORNERS) + HOLE_CORNERS) % HOLE_CORNERS;
  return radius * (0.62 + 0.42 * noise(k) + (k % 3 === 0 ? 0.14 : 0));
};

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 inside;
uniform mat4 world;
uniform mat4 view;
uniform mat4 viewProjection;
varying vec3 vInside;
varying vec3 vAt;
varying vec3 vWay;
varying float vAppear;
void main(){
  mat4 w=world;
  vAppear=(w[3].w-1.0)*${APPEAR_STEPS}.0;
  w[3].w=1.0;
  vec4 at=w*vec4(position,1.0);
  // The eye, and the line of sight as the ship sees it. (A ship is never drawn larger or smaller.)
  vec3 eye=-(view[3].xyz*mat3(view));
  vWay=(at.xyz-eye)*mat3(w);
  vInside=inside;
  vAt=position;
  // Nearer to the eye on the same line of sight: torn strips of one hole must not fill the next.
  at.xyz-=normalize(at.xyz-eye)*0.32;
  gl_Position=viewProjection*at;
}`;

const fragmentSource = `
precision highp float;
varying vec3 vInside;
varying vec3 vAt;
varying vec3 vWay;
varying float vAppear;
uniform vec3 low;
uniform vec3 high;
uniform vec3 opening;
uniform vec3 wall;
uniform vec3 band;
uniform vec3 trim;
uniform float lamps;
uniform vec4 holes[${HOLES}];
uniform vec4 machineLow[${MACHINES}];
uniform vec4 machineHigh[${MACHINES}];
uniform vec4 machinePaint[${MACHINES}];
float line(float x,float width){ return 1.0-smoothstep(width*0.5,width,abs(fract(x+0.5)-0.5)); }
void main(){
  ${leaveOutDots("vAppear", ShaderLanguage.GLSL)}
  vec3 way=normalize(vWay);
  vec3 step1=1.0/(abs(way)+vec3(1e-5))*(step(vec3(0.0),way)*2.0-1.0);
  vec3 begin=vInside;
  // Through the hull: insulation between ribs.
  float thick=max(0.0,begin.y-high.y)/max(1e-3,-way.y);
  vec3 p=begin+way*thick;
  // Dark along the torn edge of the whole gash.
  float rim=0.0;
  for(int i=0;i<${HOLES};i++){
    vec4 hole=holes[i];
    if(hole.w>0.0) rim=max(rim,1.0-length(vAt-hole.xyz)/hole.w);
  }
  rim=smoothstep(0.02,0.4,rim);
  vec3 colour;
  if(p.x<low.x||p.x>high.x||p.z<low.z||p.z>high.z||(begin.y>high.y&&way.y>=0.0)){
    colour=vec3(0.035,0.036,0.045)*(1.0+1.6*line((p.x+p.z)*2.2,0.16));
  }else{
    // The far side of the room.
    vec3 far3=(mix(low,high,step(vec3(0.0),way))-p)*step1;
    float t=min(far3.x,min(far3.y,far3.z));
    vec3 n=vec3(0.0);
    int hit=-1;
    vec4 a,b;
    for(int i=0;i<${MACHINES};i++){
      vec4 lo=machineLow[i],hi=machineHigh[i];
      if(hi.w<0.5) continue;
      vec3 one=(lo.xyz-p)*step1,two=(hi.xyz-p)*step1;
      vec3 near=min(one,two),away=max(one,two);
      float enter=max(near.x,max(near.y,near.z)),leave=min(away.x,min(away.y,away.z));
      if(enter<leave&&enter>0.0&&enter<t){ t=enter; hit=i; a=lo; b=hi;
        n=enter==near.y?vec3(0.0,1.0,0.0):enter==near.x?vec3(1.0,0.0,0.0):vec3(0.0,0.0,1.0); }
    }
    vec3 q=p+way*t;
    float lampLight=0.0;
    if(hit>=0){
      vec4 paint=machinePaint[0];
      for(int i=0;i<${MACHINES};i++) if(i==hit) paint=machinePaint[i];
      vec3 size=b.xyz-a.xyz,at=(q-a.xyz)/size;
      vec3 rest=min(at,1.0-at)*size+n*9.0;
      float edge=min(rest.x,min(rest.y,rest.z));
      colour=paint.rgb;
      if(n.y>0.5){
        // A darker panel let into its top.
        colour*=mix(1.2,0.6,smoothstep(0.09,0.12,edge));
        // Its lamps, in a row.
        vec2 row=(at.xz-0.5)*size.xz;
        if(size.x<size.z) row=row.yx;
        lampLight=step(abs(row.y),0.05)*step(abs(row.x),0.34)*step(abs(fract(row.x*4.5)-0.5),0.3);
      }else{
        colour*=n.x>0.5?0.62:0.78;
        // The foot, and a strip under the top.
        colour=mix(colour,vec3(0.05,0.052,0.062),step(q.y-low.y,0.14));
        colour=mix(colour,trim*0.8,step(abs(at.y-0.78),0.05)*step(0.5,size.y));
      }
      colour*=0.55+0.45*smoothstep(0.0,0.035,edge);
    }else if(t==far3.y){
      // Floor plates of one metre, with a dark edge along the walls.
      vec2 border=min(q.xz-low.xz,high.xz-q.xz);
      float side=min(border.x,border.y);
      float joint=max(line(q.x,0.035),line(q.z,0.035));
      float plate=fract(sin(dot(floor(q.xz),vec2(12.99,78.2)))*43758.5);
      colour=vec3(0.34,0.36,0.42)*(0.86+0.24*plate)*(1.0-0.6*joint);
      colour=mix(colour,band,step(side,0.3));
      colour=mix(colour,trim,step(abs(side-0.62),0.05));
      colour*=0.45+0.55*smoothstep(0.0,0.5,side);
      for(int i=0;i<${MACHINES};i++){
        vec4 lo=machineLow[i],hi=machineHigh[i];
        if(hi.w<0.5) continue;
        vec2 off=max(max(lo.xz-q.xz,q.xz-hi.xz),vec2(0.0));
        colour*=0.5+0.5*smoothstep(0.0,0.28,length(off));
      }
      n=vec3(0.0,1.0,0.0);
    }else{
      float up=q.y-low.y,along=t==far3.x?q.z:q.x;
      float panel=max(line(along*0.5,0.018),step(abs(up-1.6),0.02));
      colour=mix(band,wall,step(0.85,up));
      colour=mix(colour,trim,step(abs(up-0.85),0.06));
      colour*=(t==far3.x?0.8:0.95)*(1.0-0.75*panel)*(0.5+0.5*smoothstep(0.0,0.3,up));
      // The light strip under the ceiling.
      lampLight=step(abs(up-2.12),0.07)*step(0.08,abs(fract(along*0.5+0.5)-0.5));
    }
    // The lamps high on the walls, and the light of the stars that now falls in.
    vec3 room=high-low;
    vec2 beside=min(q.xz-low.xz,high.xz-q.xz);
    float glow=lamps*(1.9+1.3*exp(-min(beside.x,beside.y)*0.9));
    float pool=1.0-smoothstep(0.35,1.5,length(q.xz-opening.xz));
    colour*=vec3(1.0,0.9,0.74)*glow+vec3(0.62,0.7,0.85)*(0.16+0.6*pool);
    // A white wall right under a lamp keeps its panels.
    colour/=1.0+0.8*max(colour.r,max(colour.g,colour.b));
    colour=mix(colour,vec3(1.0,0.78,0.42)*(0.04+1.1*lamps),lampLight);
  }
  gl_FragColor=vec4(colour*mix(0.12,1.0,rim),1.0);
}`;

interface Machine {
  readonly low: Vector3;
  readonly high: Vector3;
  readonly paint: Color3;
}
const known = new WeakMap<object, readonly Machine[]>();
/** What stands on the deck of a design, once: a list for all ships of it. */
export function shipMachines(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): readonly Machine[] {
  const found = known.get(doc);
  if (found) return found;
  const paints = coloursOf(doc).machines,
    machines = prefabShipObjects(doc, catalog)
      .filter(
        ({ attach, view, min, max }) =>
          (attach === "interior" || attach === "socket") &&
          view !== "flight" &&
          min[2] < 1.6 &&
          max[2] - min[2] > 0.2,
      )
      .map(({ id, componentId, min, max }): Machine => {
        const [a, , c] = planRectToShip(doc, [
          ...([min[0], min[1], max[0], max[1]] as const),
        ]);
        const hash = [...(componentId ?? id)].reduce(
          (n, letter) => (n * 31 + letter.charCodeAt(0)) % 9973,
          7,
        );
        return {
          low: new Vector3(a![0], Math.max(0, min[2]), -c![1]),
          high: new Vector3(c![0], Math.min(MACHINE_TOP_M, max[2]), -a![1]),
          paint: paints[hash % paints.length]!,
        };
      });
  known.set(doc, machines);
  return machines;
}
function machinesIn(
  { bounds: [x0, y0, x1, y1] }: AirRoom,
  machines: readonly Machine[],
) {
  const volume = ({ low, high }: Machine) =>
    (high.x - low.x) * (high.y - low.y) * (high.z - low.z);
  return machines
    .filter(({ low, high }) => {
      const x = (low.x + high.x) / 2,
        y = -(low.z + high.z) / 2;
      return x > x0 && x < x1 && y > y0 && y < y1;
    })
    .sort((a, b) => volume(b) - volume(a))
    .slice(0, MACHINES);
}
type Painted = Pick<ShipPrefabDocumentV1, "theme">;
function coloursOf(doc: Painted) {
  const [primary, second, , accent] = hullPaint(doc).map((hex) =>
    Color3.FromInts(
      (hex >> 16) & 255,
      (hex >> 8) & 255,
      hex & 255,
    ).toLinearSpace(),
  );
  // Brighter than outside: a dark blue would be black under these lamps.
  const [r, g, b] = second!.asArray().map((v) => Math.min(0.8, 0.02 + v * 1.7)),
    secondary = new Color3(r, g, b),
    pale = primary!.scale(0.7),
    grey = new Color3(0.3, 0.31, 0.35);
  return {
    ...{ wall: primary!.scale(0.8), band: secondary, trim: accent! },
    machines: [pale, secondary, grey, accent!.scale(0.8), secondary, pale],
  };
}

/** A hole as it lies on the hull. */
export interface PlacedHole {
  readonly at: Vector3;
  readonly turn: Quaternion;
  readonly radius: number;
}
const ATTRIBUTE = "inside";

/** The plates over the holes of one room, as one mesh below `node`, whose frame is the ship. */
export function lookInto(
  scene: Scene,
  node: TransformNode | null,
  doc: Painted,
  room: AirRoom,
  machines: readonly Machine[],
  holes: readonly PlacedHole[],
  lamps: boolean,
) {
  const [x0, y0, x1, y1] = room.bounds,
    positions: number[] = [],
    inside: number[] = [],
    indices: number[] = [];
  /** One line of sight for the whole gash: from its place on the hull to one inside of the walls. */
  const axis = (key: "x" | "z", low: number, high: number) => {
    const at = holes.map((hole) => hole.at[key]),
      from = Math.min(...at),
      half = (Math.max(...at) - from) / 2,
      least = Math.min(INWARD_M, (high - low) / 2),
      room = (high - low) / 2 - least,
      by =
        half > 0.01 ? Math.min(SMALLER, Math.max(0.6, room / half)) : SMALLER,
      reach = Math.min(room, half * by),
      middle = Math.max(
        low + least + reach,
        Math.min(high - least - reach, from + half),
      );
    return (n: number) => middle + (n - from - half) * by;
  };
  const alongX = axis("x", x0, x1),
    alongZ = axis("z", -y1, -y0),
    begin = ({ x, y, z }: Vector3) =>
      [alongX(x), Math.min(y, CEILING_M + HULL_M), alongZ(z)] as const;
  const point = (at: Vector3) => {
    positions.push(at.x, at.y, at.z);
    inside.push(...begin(at));
    return positions.length / 3 - 1;
  };
  const opening = Vector3.Zero(),
    out = holes.map(({ turn }) =>
      Vector3.Forward().applyRotationQuaternion(turn),
    );
  holes.forEach((hole, i) => {
    const centre = point(hole.at),
      rim = Array.from({ length: HOLE_CORNERS }, (_, k) => {
        const a = (k / HOLE_CORNERS) * Math.PI * 2,
          r = holeEdge(k, hole.radius) * 0.94;
        return point(
          new Vector3(Math.cos(a) * r, Math.sin(a) * r, 0)
            .applyRotationQuaternion(hole.turn)
            .add(hole.at),
        );
      });
    rim.forEach((corner, k) =>
      indices.push(centre, corner, rim[(k + 1) % HOLE_CORNERS]!),
    );
    opening.addInPlaceFromFloats(...begin(hole.at));
    // What tore between two holes is gone as well.
    holes.slice(i + 1).forEach((other, j) => {
      const along = other.at.subtract(hole.at);
      if (along.length() > JOINED_M || along.length() < 0.05) return;
      // Over the edge of the roof only to its own other half, which comes next.
      if (j > 0 && Vector3.Dot(out[i]!, out[i + 1 + j]!) < 0.85) return;
      const n = out[i]!.add(out[i + 1 + j]!).normalize(),
        side = Vector3.Cross(along, n).normalize(),
        [a, b, c, d] = [-1, 1].flatMap((way) =>
          [hole, other].map((one) =>
            point(one.at.add(side.scale(way * one.radius * 0.6))),
          ),
        ) as [number, number, number, number];
      indices.push(a, b, c, b, d, c);
    });
  });
  const mesh = canAppear(new Mesh("ship-open-room", scene)),
    data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.setVerticesData(ATTRIBUTE, inside, false, 3);
  mesh.parent = node;
  mesh.isPickable = false;
  const material = new ShaderMaterial(
    "ship-open-room",
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", ATTRIBUTE],
      uniforms: [
        ...["world", "view", "viewProjection", "low", "high", "opening"],
        ...["wall", "band", "trim", "lamps", "holes"],
        ...["machineLow", "machineHigh", "machinePaint"],
      ],
    },
  );
  material.backFaceCulling = false;
  const paints = coloursOf(doc),
    shown = machinesIn(room, machines),
    list = (of: (machine: Machine) => readonly number[]) =>
      Array.from({ length: MACHINES }, (_, i) =>
        shown[i] ? of(shown[i]!) : [0, 0, 0, 0],
      ).flat();
  material
    .setVector3("low", new Vector3(x0, 0, -y1))
    .setVector3("high", new Vector3(x1, CEILING_M, -y0))
    .setVector3("opening", opening.scale(1 / holes.length))
    .setColor3("wall", paints.wall)
    .setColor3("band", paints.band)
    .setColor3("trim", paints.trim)
    .setFloat("lamps", lamps ? 1 : 0)
    .setArray4(
      "holes",
      Array.from({ length: HOLES }, (_, i) =>
        holes[i]
          ? [...holes[i]!.at.asArray(), holes[i]!.radius * 1.05]
          : [0, 0, 0, 0],
      ).flat(),
    )
    .setArray4(
      "machineLow",
      list(({ low }) => [...low.asArray(), 1]),
    )
    .setArray4(
      "machineHigh",
      list(({ high }) => [...high.asArray(), 1]),
    )
    .setArray4(
      "machinePaint",
      list(({ paint }) => [...paint.asArray(), 1]),
    );
  mesh.material = material;
  return mesh;
}

/** To build the shader ahead: the first gash comes in the middle of a fight. */
export function openRoomSample(scene: Scene) {
  const mesh = lookInto(
    ...([scene, null, { theme: "federation" }] as const),
    { id: "", bounds: [-2, -2, 2, 2] },
    [],
    [{ at: Vector3.Zero(), turn: Quaternion.Identity(), radius: 0.4 }],
    true,
  );
  mesh.isVisible = false;
  return mesh;
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute inside: vec3f;
uniform world: mat4x4f;
uniform view: mat4x4f;
uniform viewProjection: mat4x4f;
varying vInside: vec3f;
varying vAt: vec3f;
varying vWay: vec3f;
varying vAppear: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var w: mat4x4f = uniforms.world;
  vertexOutputs.vAppear = (w[3].w - 1.0) * ${APPEAR_STEPS}.0;
  w[3].w = 1.0;
  var at: vec4f = w * vec4f(vertexInputs.position, 1.0);
  let eye = -(uniforms.view[3].xyz * mat3x3f(uniforms.view[0].xyz, uniforms.view[1].xyz, uniforms.view[2].xyz));
  vertexOutputs.vWay = (at.xyz - eye) * mat3x3f(w[0].xyz, w[1].xyz, w[2].xyz);
  vertexOutputs.vInside = vertexInputs.inside;
  vertexOutputs.vAt = vertexInputs.position;
  at = vec4f(at.xyz-(normalize(at.xyz - eye) * 0.32), at.w);
  vertexOutputs.position = uniforms.viewProjection * at;
}`,
  fragmentSource: /* wgsl */ `
varying vInside: vec3f;
varying vAt: vec3f;
varying vWay: vec3f;
varying vAppear: f32;
uniform low: vec3f;
uniform high: vec3f;
uniform opening: vec3f;
uniform wall: vec3f;
uniform band: vec3f;
uniform trim: vec3f;
uniform lamps: f32;
uniform holes: array<vec4f, ${HOLES}>;
uniform machineLow: array<vec4f, ${MACHINES}>;
uniform machineHigh: array<vec4f, ${MACHINES}>;
uniform machinePaint: array<vec4f, ${MACHINES}>;
fn line(x: f32, width: f32) -> f32 {
  return 1.0 - smoothstep(width * 0.5, width, abs(fract(x + 0.5) - 0.5));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  ${leaveOutDots("fragmentInputs.vAppear", ShaderLanguage.WGSL)}
  let way = normalize(fragmentInputs.vWay);
  let step1 = 1.0 / (abs(way) + vec3f(1e-5)) * (step(vec3f(0.0), way) * 2.0 - 1.0);
  let begin = fragmentInputs.vInside;
  let thick = max(0.0, begin.y - uniforms.high.y) / max(1e-3, -way.y);
  let p = begin + way * thick;
  var rim: f32 = 0.0;
  for (var i: i32 = 0; i < ${HOLES}; i++) {
    let hole = uniforms.holes[i];
    if (hole.w > 0.0) { rim = max(rim, 1.0 - length(fragmentInputs.vAt - hole.xyz) / hole.w); }
  }
  rim = smoothstep(0.02, 0.4, rim);
  var colour: vec3f;
  if (p.x < uniforms.low.x || p.x > uniforms.high.x || p.z < uniforms.low.z || p.z > uniforms.high.z || (begin.y > uniforms.high.y && way.y >= 0.0)) {
    colour = vec3f(0.035, 0.036, 0.045) * (1.0 + 1.6 * line((p.x + p.z) * 2.2, 0.16));
  } else {
    let far3 = (mix(uniforms.low, uniforms.high, step(vec3f(0.0), way)) - p) * step1;
    var t: f32 = min(far3.x, min(far3.y, far3.z));
    var n: vec3f = vec3f(0.0);
    var hit: i32 = -1;
    var a: vec4f;
    var b: vec4f;
    for (var i: i32 = 0; i < ${MACHINES}; i++) {
      let lo = uniforms.machineLow[i];
      let hi = uniforms.machineHigh[i];
      if (hi.w < 0.5) { continue; }
      let one = (lo.xyz - p) * step1;
      let two = (hi.xyz - p) * step1;
      let near = min(one, two);
      let away = max(one, two);
      let enter = max(near.x, max(near.y, near.z));
      let leave = min(away.x, min(away.y, away.z));
      if (enter < leave && enter > 0.0 && enter < t) {
        t = enter;
        hit = i;
        a = lo;
        b = hi;
        n = select(select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), enter == near.x), vec3f(0.0, 1.0, 0.0), enter == near.y);
      }
    }
    let q = p + way * t;
    var lampLight: f32 = 0.0;
    if (hit >= 0) {
      var paint: vec4f = uniforms.machinePaint[0];
      for (var i: i32 = 0; i < ${MACHINES}; i++) { if (i == hit) { paint = uniforms.machinePaint[i]; } }
      let size = b.xyz - a.xyz;
      let at = (q - a.xyz) / size;
      let rest = min(at, 1.0 - at) * size + n * 9.0;
      let edge = min(rest.x, min(rest.y, rest.z));
      colour = paint.rgb;
      if (n.y > 0.5) {
        colour *= mix(1.2, 0.6, smoothstep(0.09, 0.12, edge));
        var row: vec2f = (at.xz - 0.5) * size.xz;
        if (size.x < size.z) { row = row.yx; }
        lampLight = step(abs(row.y), 0.05) * step(abs(row.x), 0.34) * step(abs(fract(row.x * 4.5) - 0.5), 0.3);
      } else {
        colour *= select(0.78, 0.62, n.x > 0.5);
        colour = mix(colour, vec3f(0.05, 0.052, 0.062), step(q.y - uniforms.low.y, 0.14));
        colour = mix(colour, uniforms.trim * 0.8, step(abs(at.y - 0.78), 0.05) * step(0.5, size.y));
      }
      colour *= 0.55 + 0.45 * smoothstep(0.0, 0.035, edge);
    } else if (t == far3.y) {
      let border = min(q.xz - uniforms.low.xz, uniforms.high.xz - q.xz);
      let side = min(border.x, border.y);
      let joint = max(line(q.x, 0.035), line(q.z, 0.035));
      let plate = fract(sin(dot(floor(q.xz), vec2f(12.99, 78.2))) * 43758.5);
      colour = vec3f(0.34, 0.36, 0.42) * (0.86 + 0.24 * plate) * (1.0 - 0.6 * joint);
      colour = mix(colour, uniforms.band, step(side, 0.3));
      colour = mix(colour, uniforms.trim, step(abs(side - 0.62), 0.05));
      colour *= 0.45 + 0.55 * smoothstep(0.0, 0.5, side);
      for (var i: i32 = 0; i < ${MACHINES}; i++) {
        let lo = uniforms.machineLow[i];
        let hi = uniforms.machineHigh[i];
        if (hi.w < 0.5) { continue; }
        let off = max(max(lo.xz - q.xz, q.xz - hi.xz), vec2f(0.0));
        colour *= 0.5 + 0.5 * smoothstep(0.0, 0.28, length(off));
      }
      n = vec3f(0.0, 1.0, 0.0);
    } else {
      let up = q.y - uniforms.low.y;
      let along = select(q.x, q.z, t == far3.x);
      let panel = max(line(along * 0.5, 0.018), step(abs(up - 1.6), 0.02));
      colour = mix(uniforms.band, uniforms.wall, step(0.85, up));
      colour = mix(colour, uniforms.trim, step(abs(up - 0.85), 0.06));
      colour *= (select(0.95, 0.8, t == far3.x)) * (1.0 - 0.75 * panel) * (0.5 + 0.5 * smoothstep(0.0, 0.3, up));
      lampLight = step(abs(up - 2.12), 0.07) * step(0.08, abs(fract(along * 0.5 + 0.5) - 0.5));
    }
    let room = uniforms.high - uniforms.low;
    let beside = min(q.xz - uniforms.low.xz, uniforms.high.xz - q.xz);
    let glow = uniforms.lamps * (1.9 + 1.3 * exp(-min(beside.x, beside.y) * 0.9));
    let pool = 1.0 - smoothstep(0.35, 1.5, length(q.xz - uniforms.opening.xz));
    colour *= vec3f(1.0, 0.9, 0.74) * glow + vec3f(0.62, 0.7, 0.85) * (0.16 + 0.6 * pool);
    colour /= 1.0 + 0.8 * max(colour.r, max(colour.g, colour.b));
    colour = mix(colour, vec3f(1.0, 0.78, 0.42) * (0.04 + 1.1 * uniforms.lamps), lampLight);
  }
  fragmentOutputs.color = vec4f(colour * mix(0.12, 1.0, rim), 1.0);
}`,
};
