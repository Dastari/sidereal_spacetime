import { labelJumpShader } from "../jump-pipelines";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { BODIES_BELOW_Y, createBodiesFirst } from "./bodies-first";
import type { Scene } from "@babylonjs/core/scene";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { setMeshRole } from "../mesh-roles";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
} from "../webgpu-pipeline-prewarm";
import {
  enqueueBehindIce,
  showBehindIce,
} from "./reviewed-native/planet-ice-copy";
import type { WallLight } from "./jump-light";
import { jumpLook, type JumpColour, type JumpMoment } from "./jump-look";
import { noise, skyPlates, skyVertex } from "./shaders";
import type { createDistantStarfield } from "./starfield";

/**
 * The sky during a jump (#248). It takes the place of the ordinary sky, behind everything, so the
 * bent light can never touch the ship, the people or the panels. Every pixel follows its line of sight:
 * past the ship's bubble, past or into the mouth, then to the ordinary sky or to the walls of the other
 * space. The sky pictures are read once per pixel, as in the ordinary sky.
 */
export const hyperspaceFragment = /* glsl */ `
precision highp float;
#ifdef JUMP_SKY_CUBE
uniform samplerCube skyCube;
#endif
${skyPlates}
${noise}
uniform vec3 eye;    // camera from the ship's middle
uniform vec3 bow;    // way of travel
uniform vec4 mouth;  // from the ship's middle, and radius
uniform vec4 bubble; // half length, half width, strength, brightness of the edge
uniform vec3 flow;   // metres travelled, distance of the walls, cross-fade
uniform vec2 look;   // mouth holds ordinary space, bend of the mouth
uniform vec3 deep;uniform vec3 body;uniform vec3 stream;uniform vec3 spark;
#ifdef JUMP_OVER
uniform float over; // how far this sky lies over the bodies below the ship
#endif

// The nearest cell of a cut ball: flat faces, as our planets have.
vec3 cut(vec3 n,float cells){return normalize(floor(n*cells)+.5);}
float line(float d,float w){return exp(-d*d/(w*w));}

/** How far a bar stands out of the wall, 0 to 1 in four steps. x: along, y: which lane. */
float stand(float u,float lane,float side,float reach){
 float h=hash31(vec3(lane,side,5.));
 float l=reach*(.45+1.2*h);
 return floor(hash31(vec3(floor(u/l+h*17.),lane,side+41.))*4.)/3.;
}
/** Walls of long square bars of light, in steps, as everything in our world is built. */
vec3 bars(vec2 at,float side,float reach,vec3 smear,out float glow){
 // Seven, so that one lies in the middle: two would meet in a seam under the ship.
 float half_=reach*.4142,wide=half_*2./7.,w=(at.y+half_)/wide;
 float lane=floor(w),f=w-lane,u=at.x;
 float h=stand(u,lane,side,reach),low=stand(u,lane-1.,side,reach),high=stand(u,lane+1.,side,reach);
 float hl=hash31(vec3(lane,side,5.)),l=reach*(.45+1.2*hl),run=fract(u/l+hl*17.);
 vec3 c=mix(deep,body,smoothstep(0.,.7,h));
 c=mix(c,body*.55+stream*.42,smoothstep(.7,1.,h));
 // Each bar brightens towards its front end, so the wall shows which way we fly.
 c*=.35+1.05*run*run;
 c+=smear*(.5+h);
 // Shade under a higher neighbour, light on an edge that stands free.
 c*=1.-.75*max(0.,low-h)*(1.-smoothstep(0.,.5,f))-.75*max(0.,high-h)*(1.-smoothstep(0.,.5,1.-f));
 glow=(step(low+.1,h)*line(f,.045)+step(high+.1,h)*line(1.-f,.045))*(.2+.8*run)*h;
 glow+=line((1.-run)*l/reach,.012)*h*.9;
 return c;
}
/** Runs of light along the walls, in square steps. x: along, y: across. */
float runs(vec2 at,float side,float wide,float longest,float seed,float share){
 float lane=floor(at.y/wide);
 float h=hash31(vec3(lane,side,seed));
 float l=longest*(.35+h);
 float u=at.x*(1.+h*.6)/l+h*37.;
 float c=floor(u),f=fract(u);
 float on=step(1.-share,hash31(vec3(c,lane+side*19.,seed+3.)));
 float across=abs(fract(at.y/wide)-.5);
 float tail=floor((1.-f)*9.)/9.;
 return on*tail*tail*tail*(1.-smoothstep(.18+.2*h,.24+.2*h,across));
}

/** Stars of the place the ship comes out at, as the ball of ordinary space gathers them. */
float gathered(vec3 n){
 vec3 g=n*44.,c=floor(g);float h=hash31(c);
 vec3 f=g-c-.5-(vec3(hash31(c+7.),hash31(c+13.),hash31(c+29.))-.5)*.5;
 return step(.5,h)*(.4+2.2*fract(h*37.))*exp(-dot(f,f)*110.);
}

vec3 otherSpace(vec3 o,vec3 d,vec3 smear){
 vec3 across=vec3(-bow.z,0.,bow.x);
 vec2 o2=vec2(dot(o,across),o.y),d2=vec2(dot(d,across),d.y);
 float ahead=dot(d,bow),start=dot(o,bow),reach=flow.y,run=flow.x;
 float towards=smoothstep(-.75,.75,ahead);
 // Which of the eight sides the line of sight meets first.
 float t=1e6,side=0.;vec2 normal=vec2(0.,-1.);
 for(int i=0;i<8;i++){
  float a=float(i)*.78539816;vec2 n=vec2(sin(a),-cos(a));
  float k=dot(d2,n);
  if(k>1e-4){float s=(reach-dot(o2,n))/k;if(s<t){t=s;side=float(i);normal=n;}}
 }
 vec2 hit=o2+d2*t;float v=dot(hit,vec2(-normal.y,normal.x));
 float u=start+ahead*t+run,far=exp(-t/(reach*7.));
 float glow;
 vec3 color=bars(vec2(u,v),side,reach,smear,glow);
 color+=mix(stream,body*2.,.3)*glow*1.2;
 // Fine and broad runs of light, the fine ones faster: that reads as depth.
 color+=stream*runs(vec2(u+run*.7,v),side,reach*.052,reach*1.6,2.,.26)*1.15;
 color+=mix(vec3(1.),stream,.35)*runs(vec2(u+run*1.6,v+3.),side,reach*.017,reach*1.1,11.,.16)*1.3;
 color+=spark*runs(vec2(u+run*1.1,v+9.),side,reach*.026,reach*.7,23.,.05)*1.7;
 // The eight long corners.
 float corner=reach*.4142-abs(v);
 float beat=.55+.45*step(.4,hash31(vec3(floor(u/(reach*.35)),side,3.)));
 color+=(stream*line(corner,reach*.011)*1.5+body*line(corner,reach*.06)*.55)*beat;
 color*=far;
 // Warm and light where we go, deep where we came from.
 color=color*(.62+.75*towards)+mix(body,stream,.6)*pow(max(ahead,0.),6.)*.5;
 return color;
}

void main(){
 vec3 d=normalize(vLocal),o=eye;
 float edge=0.,shade=1.;
 // 1. The ship's bubble, longer than wide. Seen past it, light bends round; seen through it, it is calm and dim.
 if(bubble.z>0.){
  float k=bubble.y/bubble.x-1.;
  vec3 e=o+bow*dot(o,bow)*k,g=d+bow*dot(d,bow)*k;
  float t=-dot(e,g)/dot(g,g);
  if(t>0.){
   vec3 near=(e+g*t)/bubble.y;float rho=length(near);
   vec3 away=o+d*t;away-=d*dot(away,d);away/=max(length(away),1e-4);
   // It pushes the light aside like a bow wave: bright in front, open behind.
   float front=smoothstep(-.35,.95,dot(near,bow)/max(rho,1e-3));
   if(rho<1.){
    vec3 face=normalize(near-normalize(g)*sqrt(1.-rho*rho));
    d=normalize(d-(face-d*dot(face,d))*.1*bubble.z);
    shade=mix(1.,.42+.45*rho*rho*rho,bubble.z);
   }else{
    d=normalize(d-away*.3*bubble.z/(rho*rho));
    shade=mix(1.,smoothstep(.8,1.7,rho)*.1+.9,bubble.z);
   }
   edge+=(line(rho-1.,.014)*.8+line(max(rho-1.,0.),.16)*(rho<1.?.1:.35))*front*front*bubble.w;
  }
 }
 // 2. The mouth: a ball that holds the other kind of space.
 vec3 c=mouth.xyz-o;float R=mouth.w,far=length(c);
 bool within=far<R;bool hit=within;float ring=0.,window=0.,near=0.;
 // From close by the edge is everywhere and the view into the ball is straight, as it is inside.
 float apart=R>0.?smoothstep(0.,1.2,far/R-1.):0.;
 if(R>0.&&!within){
  float t=dot(c,d);vec3 off=d*t-c;float l=length(off),rho=l/R;
  if(t>0.&&rho<1.){
   hit=true;
   vec3 face=(off-d*sqrt(R*R-l*l))/R;
   vec3 q=mix(face,cut(face,4.),look.x>.5?0.:.3);
   d=normalize(d-(q-d*dot(q,d))*.75*apart);
   // Ordinary space is dark: from afar the ball gathers its light, or it would look like a hole.
   near=R/far;window=look.x*(1.-smoothstep(.3,.85,near))*(1.-.45*rho*rho);
   ring=pow(rho,9.)*(look.x>.5?.06:.3);
   vec3 r=abs(fract(face*4.)-.5);ring+=smoothstep(.46,.5,max(r.x,max(r.y,r.z)))*(look.x>.5?.05:.12)*rho;
  }else if(t>0.){
   d=normalize(d-off/l*look.y*1.15*R/(far*rho));
  }
  if(t>0.)ring+=(line(rho-1.,.006+.012*apart)+line(rho-1.,rho<1.?.05:.2)*.3)*min(1.,look.y*1.6+.25);
  ring*=apart;
 }
 bool other=hit!=(look.x>.5);
 if(R<=0.)other=look.x>.5;
 // 3. The sky pictures: as they are, or smeared along the way we travel.
 vec3 lane=normalize(d-bow*dot(d,bow)*.94);
 float drift=(dot(o,bow)+flow.x)*.0011+hash31(floor(lane*9.))*.35;
 vec3 smeared=normalize(lane+vec3(sin(drift),-.55,cos(drift))*.55);
 vec3 p=other?smeared:d;
 #ifdef JUMP_SKY_CUBE
 vec3 gas=textureCube(skyCube,p).rgb;
 #else
 vec3 gas=vec3(.03,.02,.07)*noise3(p*4.);
 #endif
 vec3 sky=gas*gasStrength+skyPictures(p);
 vec3 ordinary=vec3(.005,.008,.028)+sky*(1.+3.5*window);
 if(window>0.)ordinary+=(vec3(.05,.09,.2)+mix(vec3(1.),stream,.25)*gathered(d)*(1.-smoothstep(.2,.45,near)))*window;
 vec3 color=other?otherSpace(o,d,sky):ordinary;
 if(flow.z>0.)color=mix(ordinary,otherSpace(o,d,sky),flow.z);
 color=color*shade+mix(stream,vec3(1.),.35)*edge+mix(stream,body*2.2,.35)*ring+vec3(.4)*ring*ring*ring;
 #ifdef JUMP_OVER
 gl_FragColor=vec4(color,over);
 #else
 gl_FragColor=vec4(color,1.);
 #endif
}
`;

/**
 * Planets, moons, stars and fields lie at least 180 m below the plane the ships fly in; the ring gate reaches
 * 45 m down. A second sheet of the jump's sky at this height is behind ships and gates and before all bodies,
 * so they fade while it does, whatever they are made of (#1062). It is drawn for about a second at each end of
 * a jump and at no other time.
 */
export const JUMP_SHEET_Y = BODIES_BELOW_Y;
const SHEET_VERTEX = `precision highp float;attribute vec3 position;
uniform mat4 viewProjection;uniform mat4 world;uniform float drop;varying vec3 vLocal;
void main(){vLocal=vec3(position.x,-drop,position.z);gl_Position=viewProjection*world*vec4(position,1.);}`;
/** The sheet can hide this body: all of it is below. */
export const belowJumpSheet = (body: { height: number; radius: number }) =>
  body.height + body.radius < JUMP_SHEET_Y;

/** Our nebula's violet with cyan light and amber sparks; for a red gate, embers with rose light. */
const COLOURS: Record<
  JumpColour,
  Record<"deep" | "body" | "stream" | "spark", Vector3>
> = {
  blue: {
    deep: new Vector3(0.022, 0.012, 0.085),
    body: new Vector3(0.36, 0.07, 0.62),
    stream: new Vector3(0.14, 0.78, 1),
    spark: new Vector3(1, 0.56, 0.12),
  },
  red: {
    deep: new Vector3(0.06, 0.008, 0.03),
    body: new Vector3(0.6, 0.035, 0.12),
    stream: new Vector3(1, 0.26, 0.2),
    spark: new Vector3(1, 0.72, 0.2),
  },
};

/** What they throw on the ship. */
const WALL_LIGHT: Record<JumpColour, Color3> = {
  blue: new Color3(0.42, 0.4, 1),
  red: new Color3(1, 0.32, 0.36),
};

type Starfield = ReturnType<typeof createDistantStarfield>;
export interface JumpSkyFrame {
  /** Camera and ship in the scene, and the ship's heading. */
  camera: Vector3;
  heading: number;
  reducedMotion: boolean;
}

export interface JumpSkyState {
  /** Nothing of ordinary space is left in the picture. */
  readonly covers: boolean;
  /** Bodies below the ship are not seen at all, or how much of them is, 0 to 1. */
  readonly bodies: number;
  /** They are drawn under the sheet although nothing is seen of them yet: they are built in time. */
  readonly building: boolean;
  readonly light?: WallLight;
}
const NO_JUMP: JumpSkyState = { covers: false, bodies: 1, building: false };

/** Built on the way to a gate or while a drive charges, at the latest with the first jump. Outside a jump the
 * ordinary sky is drawn and this costs nothing. */
export function createJumpSky(
  scene: Scene,
  sky: Mesh,
  starfield: Starfield,
  pictures: {
    cube?: () => BaseTexture | undefined;
    nebula: BaseTexture;
    violet: BaseTexture;
  },
) {
  let material: ShaderMaterial | undefined;
  // The visible sphere must keep its normal material. WebGPU builds its
  // pipeline from a mesh, so give it the same buffers under a disabled node.
  let staged: Mesh | undefined;
  let ordinary = sky.material;
  const eye = new Vector3(),
    bow = new Vector3(),
    mouth = new Vector4(),
    bubble = new Vector4(),
    flow = new Vector3(),
    look = new Vector2(),
    starMouth = new Vector4(),
    lens = new Vector4();
  let sheet: { mesh: Mesh; material: ShaderMaterial } | undefined;
  function build(over = false) {
    const cube = pictures.cube?.();
    const made = new ShaderMaterial(
      over ? "jump-sky-over" : "jump-sky",
      scene,
      useNativeShaders(scene)
        ? {
            vertexSource: over ? SHEET_VERTEXWGSL : wgsl.skyVertex,
            fragmentSource: hyperspaceFragmentWGSL,
          }
        : {
            vertexSource: over ? SHEET_VERTEX : skyVertex,
            fragmentSource: hyperspaceFragment,
          },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position"],
        uniforms: [
          ...["world", "viewProjection", "tint", "tint2", "gasStrength"],
          ...["eye", "bow", "mouth", "bubble", "flow", "look"],
          ...Object.keys(COLOURS.blue),
          ...(over ? ["over", "drop"] : []),
        ],
        samplers: [...(cube ? ["skyCube"] : []), "nebula", "nebula2"],
        defines: [
          ...(cube ? ["#define JUMP_SKY_CUBE"] : []),
          ...(over ? ["#define JUMP_OVER"] : []),
        ],
        needAlphaBlending: over,
      },
    );
    labelJumpShader(made.shaderPath, over ? "jump-sky-over" : "jump-sky");
    made.disableDepthWrite = true;
    if (cube) made.setTexture("skyCube", cube);
    made.setTexture("nebula", pictures.nebula);
    made.setTexture("nebula2", pictures.violet);
    return made;
  }
  function buildSheet() {
    const mesh = setMeshRole(new Mesh("jump-sky-over", scene), "environment"),
      data = new VertexData(),
      R = 4000;
    data.positions = [-R, 0, -R, R, 0, -R, R, 0, R, -R, 0, R];
    data.indices = [0, 1, 2, 0, 2, 3];
    data.applyToMesh(mesh);
    mesh.alphaIndex = 1;
    mesh.parent = sky.parent;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.receiveShadows = false;
    const made = build(true);
    made.backFaceCulling = false;
    mesh.material = made;
    mesh.setEnabled(false);
    return { mesh, material: made };
  }
  const bodiesFirst = createBodiesFirst(() => sky.parent);
  let skyWarmWaited = 0,
    sheetWarmWaited = 0;
  function ensureStaged() {
    if (!material || !scene.getEngine().isWebGPU || staged || !sky.geometry)
      return;
    staged = new Mesh("jump-sky", scene);
    staged.setEnabled(false);
    staged.isPickable = false;
    staged.parent = sky.parent;
    staged.sideOrientation = sky.sideOrientation;
    sky.geometry.applyToMesh(staged);
    staged.material = material;
    setMeshRole(staged, "environment");
    showBehindIce(staged);
  }
  function stop() {
    skyWarmWaited = 0;
    sheetWarmWaited = 0;
    sheet?.mesh.setEnabled(false);
    bodiesFirst(false);
    if (!material || sky.material !== material) return;
    sky.material = ordinary;
    starfield.jump();
    starfield.mesh.setEnabled(true);
  }
  return {
    get material() {
      return material;
    },
    get ordinaryMaterial() {
      return sky.material === material ? ordinary : sky.material;
    },
    /** One of the two skies at a time, so that the page never waits for both. True when nothing is left. */
    prepare(): boolean {
      // Which sky picture there is belongs to the shader: wait for it.
      if (!material && pictures.cube && !pictures.cube()) return false;
      material ??= build();
      ensureStaged();
      if (!material.isReady(staged ?? sky)) return false;
      if (!sheet) {
        if (staged) {
          enqueueWebGPUPipelinePrewarm(scene, staged, "jump");
          enqueueBehindIce(scene, staged, "jump");
        }
        // Low hides the ordinary stars, but the mouth of the jump shows them.
        if (!starfield.mesh.isEnabled(false))
          enqueueWebGPUPipelinePrewarm(scene, starfield.mesh, "jump");
        sheet = buildSheet();
        return false;
      }
      if (!sheet.material.isReady(sheet.mesh)) return false;
      enqueueWebGPUPipelinePrewarm(scene, sheet.mesh, "jump");
      return true;
    },
    prewarmMeshes() {
      return staged && sheet ? [staged, sheet.mesh] : [];
    },
    update(
      moment: JumpMoment | undefined,
      frame: JumpSkyFrame,
      tints: { tint: Vector3; tint2: Vector3; gas: number },
    ): JumpSkyState {
      if (!moment) {
        stop();
        return NO_JUMP;
      }
      material ??= build();
      const prewarm = getWebGPUPipelinePrewarm(scene);
      if (sky.material !== material) {
        ensureStaged();
        // The jump begins with nothing to see, so the ordinary sky can stay until this one is compiled.
        if (!material.isReady(staged ?? sky)) return NO_JUMP;
        if (staged) enqueueBehindIce(scene, staged, "jump");
        if (
          prewarm?.supported &&
          staged &&
          skyWarmWaited < 10 &&
          !prewarm.ensureMeshReady([staged], "jump")
        ) {
          skyWarmWaited++;
          return NO_JUMP;
        }
        ordinary = sky.material;
        sky.material = material;
      }
      eye.copyFrom(frame.camera);
      bow.set(-Math.sin(frame.heading), 0, -Math.cos(frame.heading));
      const away = eye.length(),
        reach = away * 2.2 + moment.ship.length * 2;
      const now = jumpLook(moment, reach, frame.reducedMotion);
      mouth.set(bow.x * now.ahead, 0, bow.z * now.ahead, now.radius);
      const length = moment.ship.length * 1.25,
        width = moment.ship.width * 1.3;
      bubble.set(length, width, now.bubble, now.bubble * 0.75);
      flow.set(now.travelled, Math.max(70, away * 1.3), now.veil);
      look.set(now.holds === "ordinary" ? 1 : 0, now.bend);
      // Made with the sky, so that it is compiled when the bodies begin to fade.
      sheet ??= buildSheet();
      // Seen from below it would be nowhere: there the bodies come and go with the walls.
      const drop = frame.camera.y - JUMP_SHEET_Y,
        fades = drop > 1 && sheet.material.isReady(sheet.mesh),
        building = fades && moment.phase === "exit" && now.covered;
      let under = fades && now.over > 0 && (now.over < 1 || building);
      if (
        under &&
        !sheet.mesh.isEnabled() &&
        prewarm?.supported &&
        sheetWarmWaited < 10 &&
        !prewarm.ensureMeshReady([sheet.mesh], "jump")
      ) {
        sheetWarmWaited++;
        under = false;
      }
      sheet.mesh.setEnabled(under);
      bodiesFirst(under);
      if (under) {
        sheet.mesh.position.set(frame.camera.x, JUMP_SHEET_Y, frame.camera.z);
        sheet.material.setFloat("over", now.over).setFloat("drop", drop);
      }
      for (const m of under ? [material, sheet.material] : [material]) {
        m.setVector4("mouth", mouth).setVector4("bubble", bubble);
        m.setVector3("flow", flow).setVector2("look", look);
        for (const [name, value] of Object.entries(
          COLOURS[moment.colour ?? "blue"],
        ))
          m.setVector3(name, value);
        m.setVector3("eye", eye).setVector3("bow", bow);
        m.setVector3("tint", tints.tint);
        m.setVector3("tint2", tints.tint2);
        m.setFloat("gasStrength", tints.gas);
      }
      starMouth.set(
        mouth.x - eye.x,
        mouth.y - eye.y,
        mouth.z - eye.z,
        now.radius,
      );
      const far = Math.hypot(starMouth.x, starMouth.y, starMouth.z);
      // On the way out the stars already show in the ball of ordinary space.
      const walled = now.covered && moment.phase === "travel";
      lens.set(
        far > now.radius
          ? Math.sqrt(now.bend * 1.15) * (now.radius / Math.max(1, far))
          : 0,
        Math.sqrt(now.bubble * 0.36 * (width / Math.max(1, away))) * 0.5,
        walled ? 0 : 1 - now.veil,
        look.x,
      );
      starfield.jump({ mouth: starMouth, lens, cameraFromShip: eye });
      starfield.mesh.setEnabled(!walled);
      return {
        covers: now.covered,
        bodies: fades ? 1 - now.over : now.covered ? 0 : 1,
        building,
        light: {
          colour: WALL_LIGHT[moment.colour ?? "blue"],
          amount: now.light,
        },
      };
    },
    dispose() {
      stop();
      staged?.dispose();
      sheet?.mesh.dispose();
      sheet?.material.dispose();
      sheet = undefined;
      material?.dispose();
      material = undefined;
    },
  };
}

export const hyperspaceFragmentWGSL = /* wgsl */ `
#ifdef JUMP_SKY_CUBE
var skyCubeSampler: sampler;
var skyCube: texture_cube<f32>;
#endif
${wgsl.skyPlates}
${wgsl.noise}
uniform eye: vec3f;
uniform bow: vec3f;
uniform mouth: vec4f;
uniform bubble: vec4f;
uniform flow: vec3f;
uniform look: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform stream: vec3f;
uniform spark: vec3f;
#ifdef JUMP_OVER
uniform over: f32;
#endif
fn cut(n: vec3f, cells: f32) -> vec3f {
  return normalize(floor(n * cells) + .5);
}
fn line(d: f32, w: f32) -> f32 {
  return exp(-d * d / (w * w));
}
fn stand(u: f32, lane: f32, side: f32, reach: f32) -> f32 {
  let h = hash31(vec3f(lane, side, 5.));
  let l = reach * (.45 + 1.2 * h);
  return floor(hash31(vec3f(floor(u / l + h * 17.), lane, side + 41.)) * 4.) / 3.;
}
fn bars(at: vec2f, side: f32, reach: f32, smear: vec3f) -> vec4f {
  let half_ = reach * .4142;
  let wide = half_ * 2. / 7.;
  let w = (at.y + half_) / wide;
  let lane = floor(w);
  let f = w - lane;
  let u = at.x;
  let h = stand(u, lane, side, reach);
  let low = stand(u, lane - 1., side, reach);
  let high = stand(u, lane + 1., side, reach);
  let hl = hash31(vec3f(lane, side, 5.));
  let l = reach * (.45 + 1.2 * hl);
  let run = fract(u / l + hl * 17.);
  var c: vec3f = mix(uniforms.deep, uniforms.body, smoothstep(0., .7, h));
  c = mix(c, uniforms.body * .55 + uniforms.stream * .42, smoothstep(.7, 1., h));
  c *= .35 + 1.05 * run * run;
  c += smear * (.5 + h);
  c *= 1. - .75 * max(0., low - h) * (1. - smoothstep(0., .5, f)) - .75 * max(0., high - h) * (1. - smoothstep(0., .5, 1. - f));
  var glow: f32 = (step(low + .1, h) * line(f, .045) + step(high + .1, h) * line(1. - f, .045)) * (.2 + .8 * run) * h;
  glow += line((1. - run) * l / reach, .012) * h * .9;
  return vec4f(c, glow);
}
fn runs(at: vec2f, side: f32, wide: f32, longest: f32, seed: f32, share: f32) -> f32 {
  let lane = floor(at.y / wide);
  let h = hash31(vec3f(lane, side, seed));
  let l = longest * (.35 + h);
  let u = at.x * (1. + h * .6) / l + h * 37.;
  let c = floor(u);
  let f = fract(u);
  let on = step(1. - share, hash31(vec3f(c, lane + side * 19., seed + 3.)));
  let across = abs(fract(at.y / wide) - .5);
  let tail = floor((1. - f) * 9.) / 9.;
  return on * tail * tail * tail * (1. - smoothstep(.18 + .2 * h, .24 + .2 * h, across));
}
fn gathered(n: vec3f) -> f32 {
  let g = n * 44.;
  let c = floor(g);
  let h = hash31(c);
  let f = g - c - .5 - (vec3f(hash31(c + 7.), hash31(c + 13.), hash31(c + 29.)) - .5) * .5;
  return step(.5, h) * (.4 + 2.2 * fract(h * 37.)) * exp(-dot(f, f) * 110.);
}
fn otherSpace(o: vec3f, d: vec3f, smear: vec3f) -> vec3f {
  let across = vec3f(-uniforms.bow.z, 0., uniforms.bow.x);
  let o2 = vec2f(dot(o, across), o.y);
  let d2 = vec2f(dot(d, across), d.y);
  let ahead = dot(d, uniforms.bow);
  let start = dot(o, uniforms.bow);
  let reach = uniforms.flow.y;
  let run = uniforms.flow.x;
  let towards = smoothstep(-.75, .75, ahead);
  var t: f32 = 1e6;
  var side: f32 = 0.;
  var normal: vec2f = vec2f(0., -1.);
  for (var i: i32 = 0; i < 8; i++) {
    let a = f32(i) * .78539816;
    let n = vec2f(sin(a), -cos(a));
    let k = dot(d2, n);
    if (k > 1e-4) {
      let s = (reach - dot(o2, n)) / k;
      if (s < t) {
        t = s;
        side = f32(i);
        normal = n;
      }
    }
  }
  let hit = o2 + d2 * t;
  let v = dot(hit, vec2f(-normal.y, normal.x));
  let u = start + ahead * t + run;
  let far = exp(-t / (reach * 7.));
  let bar = bars(vec2f(u, v), side, reach, smear);
  let glow = bar.w;
  var color: vec3f = bar.rgb;
  color += mix(uniforms.stream, uniforms.body * 2., .3) * glow * 1.2;
  color += uniforms.stream * runs(vec2f(u + run * .7, v), side, reach * .052, reach * 1.6, 2., .26) * 1.15;
  color += mix(vec3f(1.), uniforms.stream, .35) * runs(vec2f(u + run * 1.6, v + 3.), side, reach * .017, reach * 1.1, 11., .16) * 1.3;
  color += uniforms.spark * runs(vec2f(u + run * 1.1, v + 9.), side, reach * .026, reach * .7, 23., .05) * 1.7;
  let corner = reach * .4142 - abs(v);
  let beat = .55 + .45 * step(.4, hash31(vec3f(floor(u / (reach * .35)), side, 3.)));
  color += (uniforms.stream * line(corner, reach * .011) * 1.5 + uniforms.body * line(corner, reach * .06) * .55) * beat;
  color *= far;
  color = color * (.62 + .75 * towards) + mix(uniforms.body, uniforms.stream, .6) * pow(max(ahead, 0.), 6.) * .5;
  return color;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var d: vec3f = normalize(fragmentInputs.vLocal);
  let o = uniforms.eye;
  var edge: f32 = 0.;
  var shade: f32 = 1.;
  if (uniforms.bubble.z > 0.) {
    let k = uniforms.bubble.y / uniforms.bubble.x - 1.;
    let e = o + uniforms.bow * dot(o, uniforms.bow) * k;
    let g = d + uniforms.bow * dot(d, uniforms.bow) * k;
    let t = -dot(e, g) / dot(g, g);
    if (t > 0.) {
      let near = (e + g * t) / uniforms.bubble.y;
      let rho = length(near);
      var away: vec3f = o + d * t;
      away -= d * dot(away, d);
      away /= max(length(away), 1e-4);
      let front = smoothstep(-.35, .95, dot(near, uniforms.bow) / max(rho, 1e-3));
      if (rho < 1.) {
        let face = normalize(near - normalize(g) * sqrt(1. - rho * rho));
        d = normalize(d - (face - d * dot(face, d)) * .1 * uniforms.bubble.z);
        shade = mix(1., .42 + .45 * rho * rho * rho, uniforms.bubble.z);
      } else {
        d = normalize(d - away * .3 * uniforms.bubble.z / (rho * rho));
        shade = mix(1., smoothstep(.8, 1.7, rho) * .1 + .9, uniforms.bubble.z);
      }
      edge += (line(rho - 1., .014) * .8 + line(max(rho - 1., 0.), .16) * (select(.35, .1, rho < 1.))) * front * front * uniforms.bubble.w;
    }
  }
  let c = uniforms.mouth.xyz - o;
  let R = uniforms.mouth.w;
  let far = length(c);
  let within = far < R;
  var hit: bool = within;
  var ring: f32 = 0.;
  var window: f32 = 0.;
  var near: f32 = 0.;
  let apart = select(0., smoothstep(0., 1.2, far / R - 1.), R > 0.);
  if (R > 0. && !within) {
    let t = dot(c, d);
    let off = d * t - c;
    let l = length(off);
    let rho = l / R;
    if (t > 0. && rho < 1.) {
      hit = true;
      let face = (off - d * sqrt(R * R - l * l)) / R;
      let q = mix(face, cut(face, 4.), select(.3, 0., uniforms.look.x > .5));
      d = normalize(d - (q - d * dot(q, d)) * .75 * apart);
      near = R / far;
      window = uniforms.look.x * (1. - smoothstep(.3, .85, near)) * (1. - .45 * rho * rho);
      ring = pow(rho, 9.) * (select(.3, .06, uniforms.look.x > .5));
      let r = abs(fract(face * 4.) - .5);
      ring += smoothstep(.46, .5, max(r.x, max(r.y, r.z))) * (select(.12, .05, uniforms.look.x > .5)) * rho;
    } else if (t > 0.) {
      d = normalize(d - off / l * uniforms.look.y * 1.15 * R / (far * rho));
    }
    if (t > 0.) { ring += (line(rho - 1., .006 + .012 * apart) + line(rho - 1., select(.2, .05, rho < 1.)) * .3) * min(1., uniforms.look.y * 1.6 + .25); }
    ring *= apart;
  }
  var other: bool = hit != (uniforms.look.x > .5);
  if (R <= 0.) { other = uniforms.look.x > .5; }
  let lane = normalize(d - uniforms.bow * dot(d, uniforms.bow) * .94);
  let drift = (dot(o, uniforms.bow) + uniforms.flow.x) * .0011 + hash31(floor(lane * 9.)) * .35;
  let smeared = normalize(lane + vec3f(sin(drift), -.55, cos(drift)) * .55);
  let p = select(d, smeared, other);
#ifdef JUMP_SKY_CUBE
  let gas = textureSample(skyCube, skyCubeSampler, p).rgb;
#else
  let gas = vec3f(.03, .02, .07) * noise3(p * 4.);
#endif
  let sky = gas * uniforms.gasStrength + skyPictures(p);
  var ordinary: vec3f = vec3f(.005, .008, .028) + sky * (1. + 3.5 * window);
  if (window > 0.) { ordinary += (vec3f(.05, .09, .2) + mix(vec3f(1.), uniforms.stream, .25) * gathered(d) * (1. - smoothstep(.2, .45, near))) * window; }
  var color: vec3f = select(ordinary, otherSpace(o, d, sky), other);
  if (uniforms.flow.z > 0.) { color = mix(ordinary, otherSpace(o, d, sky), uniforms.flow.z); }
  color = color * shade + mix(uniforms.stream, vec3f(1.), .35) * edge + mix(uniforms.stream, uniforms.body * 2.2, .35) * ring + vec3f(.4) * ring * ring * ring;
#ifdef JUMP_OVER
  fragmentOutputs.color = vec4f(color, uniforms.over);
#else
  fragmentOutputs.color = vec4f(color, 1.);
#endif
}
`;

const SHEET_VERTEXWGSL = /* wgsl */ `
attribute position: vec3f;
uniform viewProjection: mat4x4f;
uniform world: mat4x4f;
uniform drop: f32;
varying vLocal: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vLocal = vec3f(vertexInputs.position.x, -uniforms.drop, vertexInputs.position.z);
  vertexOutputs.position = uniforms.viewProjection * uniforms.world * vec4f(vertexInputs.position, 1.);
}
`;
