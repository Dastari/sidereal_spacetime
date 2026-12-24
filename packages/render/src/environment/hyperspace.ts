import type { Scene } from "@babylonjs/core/scene";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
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
uniform vec4 flow;   // metres travelled, seconds, distance of the walls, cross-fade
uniform vec4 look;   // cut 1 or river 0, mouth holds ordinary space, bend of the mouth, calm
uniform vec3 deep;uniform vec3 body;uniform vec3 stream;uniform vec3 spark;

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
 float half_=reach*.4142,wide=half_*.25,w=(at.y+half_)/wide;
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

vec3 otherSpace(vec3 o,vec3 d,vec3 smear){
 vec3 across=vec3(-bow.z,0.,bow.x);
 vec2 o2=vec2(dot(o,across),o.y),d2=vec2(dot(d,across),d.y);
 float ahead=dot(d,bow),start=dot(o,bow),reach=flow.z,run=flow.x;
 float towards=smoothstep(-.75,.75,ahead);
 vec3 color;
 if(look.x>.5){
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
  color=bars(vec2(u,v),side,reach,smear,glow);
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
 }else{
  // One round wall of flowing light; veins of it like light under water.
  float a=dot(d2,d2),b=dot(o2,d2),t=(-b+sqrt(max(0.,b*b-a*(dot(o2,o2)-reach*reach))))/max(a,1e-5);
  vec2 hit=(o2+d2*t)/reach;float u=(start+ahead*t+run)/reach,far=exp(-t/(reach*7.));
  vec3 q=vec3(hit*2.6,u*.55);
  float slow=noise3(q*.9+vec3(0.,0.,flow.y*.05));
  vec3 w=q+vec3(slow*1.3,-slow*1.1,0.);
  float cloud=fbm(w*1.4);
  float vein=1.-abs(2.*noise3(w*vec3(3.1,3.1,1.1)+slow)-1.);
  float fine=1.-abs(2.*noise3(w*vec3(8.,8.,1.6)+cloud*2.)-1.);
  color=mix(deep,body,smoothstep(.3,.75,cloud))+smear*1.5;
  color+=stream*(pow(vein,14.)*1.1+pow(fine,18.)*.6*cloud);
  color+=spark*pow(vein,40.)*.9*smoothstep(.45,.7,slow);
  color*=far;
 }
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
 bool within=far<R;bool hit=within;float ring=0.;
 // From close by the edge is everywhere and the view into the ball is straight, as it is inside.
 float apart=R>0.?smoothstep(0.,1.2,far/R-1.):0.;
 if(R>0.&&!within){
  float t=dot(c,d);vec3 off=d*t-c;float l=length(off),rho=l/R;
  if(t>0.&&rho<1.){
   hit=true;
   vec3 face=(off-d*sqrt(R*R-l*l))/R;
   vec3 q=look.x>.5?mix(face,cut(face,4.),.3):face;
   d=normalize(d-(q-d*dot(q,d))*.75*apart);
   ring=pow(rho,9.)*(look.y>.5?.06:.3);
   if(look.x>.5){vec3 r=abs(fract(face*4.)-.5);ring+=smoothstep(.46,.5,max(r.x,max(r.y,r.z)))*(look.y>.5?.05:.12)*rho;}
  }else if(t>0.){
   d=normalize(d-off/l*look.z*1.15*R/(far*rho));
  }
  if(t>0.)ring+=(line(rho-1.,.006+.012*apart)+line(rho-1.,rho<1.?.05:.2)*.3)*min(1.,look.z*1.6+.25);
  ring*=apart;
 }
 bool other=hit!=(look.y>.5);
 if(R<=0.)other=look.y>.5;
 // 3. The sky pictures: as they are, or smeared along the way we travel.
 vec3 lane=normalize(d-bow*dot(d,bow)*.94);
 float drift=(dot(o,bow)+flow.x)*.0011+look.x*hash31(floor(lane*9.))*.35;
 vec3 smeared=normalize(lane+vec3(sin(drift),-.55,cos(drift))*.55);
 vec3 p=other?smeared:d;
 #ifdef JUMP_SKY_CUBE
 vec3 gas=textureCube(skyCube,p).rgb;
 #else
 vec3 gas=vec3(.03,.02,.07)*noise3(p*4.);
 #endif
 vec3 sky=gas*gasStrength+skyPictures(p);
 vec3 ordinary=vec3(.005,.008,.028)+sky;
 vec3 color=other?otherSpace(o,d,sky):ordinary;
 if(flow.w>0.)color=mix(ordinary,otherSpace(o,d,sky),flow.w);
 color=color*shade+mix(stream,vec3(1.),.35)*edge+mix(stream,body*2.2,.35)*ring+vec3(.4)*ring*ring*ring;
 gl_FragColor=vec4(color,1.);
}
`;

/** Our nebula's violet with cyan light and amber sparks; for a red gate, embers with rose light. */
const COLOURS: Record<JumpColour, Record<string, Vector3>> = {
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

type Starfield = ReturnType<typeof createDistantStarfield>;
export interface JumpSkyFrame {
  /** Camera and ship in the scene, and the ship's heading. */
  camera: Vector3;
  heading: number;
  reducedMotion: boolean;
}

/** Built with the first jump. Outside a jump the ordinary sky is drawn and this costs nothing. */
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
  let ordinary = sky.material;
  const eye = new Vector3(),
    bow = new Vector3(),
    mouth = new Vector4(),
    bubble = new Vector4(),
    flow = new Vector4(),
    look = new Vector4(),
    starMouth = new Vector4(),
    lens = new Vector4();
  function build() {
    const cube = pictures.cube?.();
    const made = new ShaderMaterial(
      "jump-sky",
      scene,
      { vertexSource: skyVertex, fragmentSource: hyperspaceFragment },
      {
        attributes: ["position"],
        uniforms: [
          ...["world", "viewProjection", "tint", "tint2", "gasStrength"],
          ...["eye", "bow", "mouth", "bubble", "flow", "look"],
          ...Object.keys(COLOURS.blue),
        ],
        samplers: [...(cube ? ["skyCube"] : []), "nebula", "nebula2"],
        defines: cube ? ["#define JUMP_SKY_CUBE"] : [],
        needAlphaBlending: false,
      },
    );
    made.disableDepthWrite = true;
    if (cube) made.setTexture("skyCube", cube);
    made.setTexture("nebula", pictures.nebula);
    made.setTexture("nebula2", pictures.violet);
    return made;
  }
  function stop() {
    if (!material || sky.material !== material) return;
    sky.material = ordinary;
    starfield.jump();
    starfield.mesh.setEnabled(true);
  }
  return {
    get material() {
      return material;
    },
    /** Returns true while nothing of ordinary space is left to draw. */
    update(
      moment: JumpMoment | undefined,
      frame: JumpSkyFrame,
      tints: { tint: Vector3; tint2: Vector3; gas: number },
    ) {
      if (!moment) {
        stop();
        return false;
      }
      material ??= build();
      if (sky.material !== material) {
        // The jump begins with nothing to see, so the ordinary sky can stay until this one is compiled.
        if (!material.isReady(sky)) return false;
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
      flow.set(
        now.travelled,
        moment.elapsed,
        Math.max(70, away * 1.3),
        now.veil,
      );
      look.set(
        moment.style === "river" ? 0 : 1,
        now.holds === "ordinary" ? 1 : 0,
        now.bend,
        frame.reducedMotion ? 1 : 0,
      );
      for (const [name, value] of Object.entries({
        mouth,
        bubble,
        flow,
        look,
      }))
        material.setVector4(name, value);
      for (const [name, value] of Object.entries(
        COLOURS[moment.colour ?? "blue"],
      ))
        material.setVector3(name, value);
      material.setVector3("eye", eye).setVector3("bow", bow);
      material.setVector3("tint", tints.tint);
      material.setVector3("tint2", tints.tint2);
      material.setFloat("gasStrength", tints.gas);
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
        look.y,
      );
      starfield.jump({ mouth: starMouth, lens, cameraFromShip: eye });
      starfield.mesh.setEnabled(!walled);
      return now.covered;
    },
    dispose() {
      stop();
      material?.dispose();
      material = undefined;
    },
  };
}
