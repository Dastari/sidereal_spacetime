/**
 * PROPOSAL, NOT FOR RELEASE (#2969). The body of the one surface shader, written once in a small dialect that
 * is turned into GLSL and WGSL: `F x=` a number, `V2/V3/V4 x=` a vector, `I x=` a whole number,
 * `FN F name(F a, V3 b)` a function, `IN(x)` a varying, `UP(x)` a uniform.
 *
 * Everything is worked out in metres of the object that carries the mesh, so nothing swims when a ship
 * flies, and slopes are added as gradients on the surface, so no tangents and no seams are needed.
 */
import { layerOf } from "./relief-maps";

const n = (x: number) => (Number.isInteger(x) ? x + ".0" : String(x));
const layer = (name: Parameters<typeof layerOf>[0]) => n(layerOf(name));

/** Names from the vertex to the pixel. Whole numbers are the same in all corners of a triangle. */
export const SURFACE_VARYINGS = [
  "vSurfPlace", // place in the object, edge
  "vSurfNormal", // direction in the object, part row
  "vSurfKeys", // material, colour one, colour two, paint row
  "vSurfPlate", // the flat plate this pixel lies on, in its two directions
  "vSurfX", // the object's x direction in the world
  "vSurfY",
] as const;

/** Values that later stages of Babylon's shader read. */
export const SURFACE_GLOBALS = [
  "surfMetal",
  "surfRough",
  "surfF0",
  "surfIor",
  "surfStudio",
  "surfGlint",
  "surfShade",
];

export const FUNCTIONS = `
FN V4 surfRow(I column, I row) { return FETCH(surfaceTable, column, row); }
FN V4 surfMap(V2 at, F layerNumber, V2 dx, V2 dy) { return SAMPLE(surfaceRelief, at, layerNumber, dx, dy); }
FN V2 surfSlope(V4 texel) { return texel.rg*2.0-V2(1.0,1.0); }
/** The two directions of the plane that a face looks out of. */
FN V2 surfPlane(V3 p, F axis) {
  if (axis<0.5) { return V2(p.z,p.y); }
  if (axis<1.5) { return V2(p.x,p.z); }
  return V2(p.x,p.y);
}
FN V3 surfLift(V2 g, F axis) {
  if (axis<0.5) { return V3(0.0,g.y,g.x); }
  if (axis<1.5) { return V3(g.x,0.0,g.y); }
  return V3(g.x,g.y,0.0);
}
FN F surfAxis(V3 a) {
  if (a.x>=a.y && a.x>=a.z) { return 0.0; }
  if (a.y>=a.z) { return 1.0; }
  return 2.0;
}
FN F surfPart(V3 v, F axis) {
  if (axis<0.5) { return v.x; }
  if (axis<1.5) { return v.y; }
  return v.z;
}
FN F surfStep(F low, F high, F x) { F t=clamp((x-low)/(high-low),0.0,1.0); return t*t*(3.0-2.0*t); }
`;

/** After Babylon knows colour and normal, before any light. */
export const BEFORE_LIGHTS = `
{
  I row=INT(IN(vSurfKeys).x+0.5);
  I part=INT(IN(vSurfNormal).w+0.5);
  I paint=INT(IN(vSurfKeys).w+0.5);
  V4 look=surfRow(0,row); V4 build=surfRow(1,row); V4 kind=surfRow(2,row);
  V4 ages=surfRow(3,row); V4 takes=surfRow(4,row); V4 under=surfRow(5,row); V4 more=surfRow(6,row);
  V4 state=FETCH(surfaceState,part*2,0); V4 state2=FETCH(surfaceState,part*2+1,0);
  V3 first=FETCH(surfacePalette,INT(IN(vSurfKeys).y+0.5),paint).rgb;
  V3 second=FETCH(surfacePalette,INT(IN(vSurfKeys).z+0.5),paint).rgb;

  V3 p=IN(vSurfPlace).xyz; F edge=IN(vSurfPlace).w;
  V3 nObj=normalize(IN(vSurfNormal).xyz);
  V3 xW=IN(vSurfX).xyz; V3 yW=IN(vSurfY).xyz; V3 zW=cross(xW,yW)*IN(vSurfX).w;
  V3 a=abs(nObj); F axis=surfAxis(a);
  F facing=surfPart(a,axis); F flatFace=surfStep(0.9,0.985,facing);
  V3 b=a;
  if (axis<0.5) { b=V3(0.0,a.y,a.z); } else { if (axis<1.5) { b=V3(a.x,0.0,a.z); } else { b=V3(a.x,a.y,0.0); } }
  F axis2=surfAxis(b); F side=surfPart(b,axis2);
  F blend=0.5*(1.0-surfStep(0.0,0.35,facing-side));

  V2 m=surfPlane(p,axis); V2 dmx=DDX(m); V2 dmy=DDY(m);
  V2 m2=surfPlane(p,axis2); V2 dm2x=DDX(m2); V2 dm2y=DDY(m2);
  F away=length(scenePosition-IN(vPositionW));
  F upward=nObj.y; F wall=1.0-surfStep(0.35,0.75,abs(nObj.y));

  // How far to the border of this plate. A bevel is all border.
  V4 plate=IN(vSurfPlate);
  F border=min(min(m.x-plate.x,plate.z-m.x),min(m.y-plate.y,plate.w-m.y));
  F rim=max(edge,1.0-surfStep(0.004,0.02,border));

  // Fine relief. Patterns stop at the edge of the flat plate; grain goes round it.
  F density=build.z; F patterned=kind.y; F depth=kind.x; F strength=build.w;
  F relief=mix(1.0,flatFace*surfStep(0.0,0.012,border),patterned);
  V2 uv=m*density; V2 ux=dmx*density; V2 uy=dmy*density;
  F shadeDeep=1.0; F height=0.5;
#ifdef SURFACE_PARALLAX
  F near=1.0-surfStep(SURFACE_NEAR,SURFACE_FAR,away);
  if (depth>0.0 && relief>0.0 && near>0.0) {
    V3 eye=V3(dot(viewDirectionW,xW),dot(viewDirectionW,yW),dot(viewDirectionW,zW));
    // Towards the horizon the walk gets no longer, so nothing smears out.
    F down=max(abs(surfPart(eye,axis)),0.3);
    V2 walk=surfPlane(eye,axis)*(-depth*density*near*relief/down);
    F level=0.0; F last=0.0; F lastGap=1.0; F found=0.0; F gap=0.0;
    LOOP(12) {
      if (found<0.5) {
        level=(FLOAT(i)+1.0)/12.0;
        gap=(1.0-surfMap(uv+walk*level,kind.w,ux,uy).b)-level;
        if (gap<=0.0) { found=1.0; } else { last=level; lastGap=gap; }
      }
    }
    F reach=mix(last,level,clamp(lastGap/max(lastGap-gap,0.0001),0.0,1.0));
    uv=uv+walk*reach;
  }
#endif
  V4 fine=V4(0.5,0.5,0.5,0.5);
#ifdef SURFACE_FINE
  fine=surfMap(uv,kind.w,ux,uy);
#endif
  height=fine.b;
  V3 slope=surfLift(surfSlope(fine)*(strength*relief*0.5*(1.0-blend)),axis);
  F gloss=(fine.a-0.5)*2.0*relief;
#ifdef SURFACE_ROUND
  if (blend>0.01 && patterned<0.5) {
    V4 other=surfMap(m2*density,kind.w,dm2x*density,dm2y*density);
    slope=slope+surfLift(surfSlope(other)*(strength*0.5*blend),axis2);
    gloss=mix(gloss,(other.a-0.5)*2.0,blend);
  }
#endif
  shadeDeep=mix(1.0,mix(0.42,1.0,surfStep(0.0,0.7,height)),relief*clamp(depth*60.0,0.0,1.0));

  V3 base=first;
  if (kind.z>1.5) { base=mix(second,first,surfStep(0.2,0.7,height)); }
  else { if (kind.z>0.5) { base=mix(first,second,surfStep(0.4,0.65,height)*relief); } }
  F metal=look.x; F rough=clamp(look.y*(1.0+gloss*0.22),0.04,1.0); F f0=look.z;
  F studio=build.x; F glint=build.y;

  V4 masks=surfMap(m*0.45,${layer("masks")},dmx*0.45,dmy*0.45);
  // Hardly there: no two plates are quite the same.
  base=base*(1.0+(masks.r-0.5)*0.05);

  F aged=max(max(max(state.x,state.y),max(state.z,state.w)),max(state2.x,state2.y));
  F relieved=0.0;
  V3 weather=V3(0.0,0.0,0.0);
  if (aged>0.001) {
    V4 chips=surfMap(m*2.3+V2(0.37,0.11),${layer("masks")},dmx*2.3,dmy*2.3);
    V4 marks=surfMap(m*1.1,${layer("damage")},dmx*1.1,dmy*1.1);
    // Large quiet areas: where people walk, where water stands, where fire was.
    F wide=surfMap(m*0.21+V2(0.13,0.41),${layer("masks")},dmx*0.21,dmy*0.21).r;
    F used=state.x*ages.x; F broken=state.w; F busy=surfStep(0.4,0.9,wide*0.65+masks.r*0.35);
    F lum=dot(base,V3(0.25,0.65,0.1));
    F hasMetal=1.0-step(under.x,-0.5);
    // Of one stuff: rubbed places are paler and more matt. Otherwise the metal below shows.
    V3 below=mix(base*0.8+V3(0.075,0.075,0.075),under.rgb,hasMetal);

    // Where feet and hands go it is dull; the edges stay cleaner and lose their skin first.
    F rubbed=used*surfStep(0.35,0.95,masks.r*0.7+masks.g*0.3);
    rough=mix(rough,min(rough+0.24,0.92),rubbed*(1.0-metal*0.6));
    base=base*(1.0-0.13*rubbed);
    // Dirt stays in the corners and in the low parts.
    F grime=used*(1.0-height)*relief*0.4*step(0.0001,depth);
    base=mix(base,V3(0.028,0.026,0.024),grime);

    F raised=kind.z*step(kind.z,1.5)*surfStep(0.5,0.8,height)*relief;
    F gone=clamp(used*busy*busy*(0.03+0.5*rim)+used*0.05*rim+broken*ages.x*(0.12*surfStep(0.55,0.95,masks.r)+0.25*rim),0.0,0.9);
    F flake=surfStep(1.0-gone,1.0-gone+0.05,chips.a);
    F fringe=surfStep(1.0-gone-0.045,1.0-gone-0.01,chips.a)*min(gone*30.0,1.0)-flake;
    F scratch=marks.b*surfStep(1.0-0.9*max(used*0.75,broken),1.0,masks.r*0.5+0.5);
    // Feet polish the high parts of a grip plate first.
    F polished=raised*surfStep(0.3,0.9,used*busy*1.5)*(0.55+0.45*masks.g);
    F bare=clamp(flake+polished+surfStep(0.1,0.5,scratch)*0.85,0.0,1.0);
    base=mix(base,mix(base*0.86,V3(0.36,0.35,0.33),hasMetal*0.7),clamp(fringe,0.0,1.0)*step(metal,0.5));
    base=mix(base,below,bare);
    metal=mix(metal,under.w,bare*hasMetal);
    rough=mix(rough,more.x+(masks.g-0.5)*0.16,bare);
    f0=mix(f0,0.04,bare*hasMetal);
    glint=mix(glint,0.4,bare*hasMetal); studio=mix(studio,0.75,bare*hasMetal);
    relieved=relieved-0.0011*flake*step(metal-0.2,under.w)-0.0009*scratch;

    // Dents bend the light, they do not colour anything.
    F bent=broken*ages.z*surfStep(0.45,0.85,wide*0.5+masks.r*0.5)*(1.0-0.55*surfStep(0.6,0.95,upward));
    weather=weather+surfLift(surfSlope(marks)*(0.75*bent),axis);
    // Cracks run through some of the plate only.
    F through=broken*ages.w*surfStep(0.5,0.75,masks.r*0.6+masks.g*0.4+broken*0.2);
    F crack=(1.0-surfStep(0.012,0.05,marks.a))*through;
    base=mix(base,base*0.12,crack); rough=mix(rough,0.8,crack); relieved=relieved-0.002*crack;

    // Soot of shots and fire.
    F soot=surfStep(1.0-0.8*state2.x*takes.y,1.55-0.8*state2.x*takes.y,wide*0.72+masks.r*0.16+masks.g*0.12);
    base=mix(base,V3(0.014,0.013,0.013),soot*0.9); rough=mix(rough,0.88,soot); metal=metal*(1.0-0.8*soot);

    // Rust starts where the skin is gone and runs down the walls.
    F damp=state.y*ages.y;
    if (damp>0.001) {
      V4 crust=surfMap(m*1.7,${layer("rust")},dmx*1.7,dmy*1.7);
      F eaten=clamp(damp*(0.12+0.5*rim+0.75*bare+0.35*(1.0-height)*relief*step(0.0001,depth)),0.0,0.95);
      F red=surfStep(1.0-eaten,1.12-eaten,crust.b*0.6+masks.r*0.4);
      F run=surfStep(1.0-damp*0.55,1.25-damp*0.55,masks.b)*wall*(0.35+0.65*masks.r);
      base=mix(base,base*V3(0.72,0.42,0.24),run*0.75*(1.0-red));
      V3 oxide=mix(V3(0.055,0.021,0.011),V3(0.30,0.095,0.025),surfStep(0.15,0.9,crust.a*0.65+crust.b*0.35));
      base=mix(base,oxide,red); metal=metal*(1.0-red); rough=mix(rough,0.86,red); f0=mix(f0,0.035,red);
      weather=weather+surfLift(surfSlope(crust)*(0.55*red),axis);
      relieved=relieved+0.0006*red;
    }

    // Water: soft things soak it up, hard ones get a film, drops and puddles.
    F wet=state.z;
    if (wet>0.001) {
      F porous=takes.x;
      F low=surfMap(m*0.3,${layer("water")},dmx*0.3,dmy*0.3).a;
      F pool=surfStep(1.0-wet*0.42,1.025-wet*0.42,low)*surfStep(0.8,0.97,upward)*(1.0-porous);
      base=base*(1.0-0.55*porous*wet*(0.6+0.4*masks.r));
      rough=mix(rough,rough*0.85,wet*(1.0-pool)*(1.0-porous*0.5));
      // Runs on walls, beads on everything that lies free.
      V4 bead=surfMap(m*4.2,${layer("water")},dmx*4.2,dmy*4.2);
      F beads=surfStep(0.12,0.3,bead.b)*surfStep(1.0-wet*0.8,1.25-wet*0.8,masks.g*0.5+0.5)*(1.0-pool)*(1.0-porous)*surfStep(-0.3,0.1,upward+wall)
        *(1.0-step(0.0001,depth))*(1.0-surfStep(0.002,0.007,length(dmx)+length(dmy)));
      F trail=surfStep(1.0-wet*0.16,1.05-wet*0.16,masks.b)*wall*(1.0-porous);
      rough=mix(rough,0.07,max(beads,trail*0.8));
      base=base*(1.0-0.04*beads-0.03*trail);
      weather=weather*(1.0-pool)+surfLift(surfSlope(bead)*(0.5*beads),axis);
      slope=slope*(1.0-0.94*pool);
      relieved=relieved*(1.0-pool);
      base=mix(base*(1.0-0.12*wet),base*0.66,pool); rough=mix(rough,0.05,pool);
      metal=metal*(1.0-0.5*pool); f0=mix(f0,0.05,pool); studio=mix(studio,1.6,pool);
      shadeDeep=mix(shadeDeep,1.0,pool*0.6);
    }

    // Rime grows from the edges.
    F rime=state2.y*takes.z;
    if (rime>0.001) {
      F ice=surfStep(1.0-rime,1.3-rime,masks.r*0.45+masks.g*0.25+0.3*rim+0.25*rime);
      base=mix(base,V3(0.66,0.72,0.78),ice*0.85); rough=mix(rough,0.72,ice); metal=metal*(1.0-ice);
    }
  }

  // Slopes in the plane of the object, then the small steps of flakes and scratches.
  slope=slope+weather;
  V3 slopeW=xW*slope.x+yW*slope.y+zW*slope.z;
  V3 smoothN=normalW;
  slopeW=slopeW-smoothN*dot(slopeW,smoothN);
  V3 dpx=DDX(IN(vPositionW)); V3 dpy=DDY(IN(vPositionW));
  F hx=DDX(relieved); F hy=DDY(relieved);
  V3 r1=cross(dpy,smoothN); V3 r2=cross(smoothN,dpx); F det=dot(dpx,r1);
  V3 stepW=(r1*hx+r2*hy)*(sign(det)/max(abs(det),0.0000001));
  F steep=length(stepW); stepW=stepW*(min(steep,0.8)/max(steep,0.0001));
  V3 bentN=normalize(smoothN-slopeW-stepW);
  // Never turned away from the eye: that gives black specks at a grazing angle.
  F look2=dot(bentN,viewDirectionW);
  if (look2<0.02) { bentN=normalize(bentN+viewDirectionW*(0.02-look2)); }
  // What is too fine for the pixel makes the surface duller instead of glittering.
  V3 tx=DDX(bentN); V3 ty=DDY(bentN);
  F spread=min(0.18,0.32*(dot(tx,tx)+dot(ty,ty)));
  rough=sqrt(sqrt(clamp(rough*rough*rough*rough+spread*spread+spread*rough*rough,0.0,1.0)));
  // The light of a room is baked without fine relief: tilt it towards the ceiling lamps.
  surfShade=clamp(1.0+dot(bentN-smoothN,V3(0.5,0.62,-0.38))*0.85,0.35,1.5)*shadeDeep;
  normalW=bentN;
  surfaceAlbedo=max(base,V3(0.0,0.0,0.0));
  surfMetal=clamp(metal,0.0,1.0); surfRough=clamp(rough,0.035,1.0); surfF0=f0; surfIor=look.w;
  surfStudio=studio*shadeDeep; surfGlint=glint*shadeDeep;
}
`;

const TYPES = {
  F: ["float", "f32"],
  V2: ["vec2", "vec2f"],
  V3: ["vec3", "vec3f"],
  V4: ["vec4", "vec4f"],
  I: ["int", "i32"],
} as const;
type Short = keyof typeof TYPES;

/** One dialect, two languages. */
export function surfaceCode(source: string, gpu: boolean) {
  const at = gpu ? 1 : 0,
    type = (t: string) => TYPES[t as Short][at];
  return (
    source
      .replace(/\/\*\*[\s\S]*?\*\/|\/\/.*$/gm, "")
      .replace(
        /FN (F|V2|V3|V4) (\w+)\(([^)]*)\)/g,
        (_, out: string, name: string, args: string) => {
          const list = args
            .split(",")
            .map((x) => x.trim().split(" ") as [string, string]);
          return gpu
            ? `fn ${name}(${list.map(([t, x]) => `${x}: ${type(t)}`).join(", ")}) -> ${type(out)}`
            : `${type(out)} ${name}(${list.map(([t, x]) => `${type(t)} ${x}`).join(", ")})`;
        },
      )
      .replace(
        /LOOP\((\d+)\)/g,
        gpu ? "for (var i=0; i<$1; i++)" : "for (int i=0; i<$1; i++)",
      )
      .replace(/FETCH\((\w+), ?/g, "surf_$1(")
      .replace(
        /SAMPLE\((\w+), (\w+), (\w+), (\w+), (\w+)\)/g,
        gpu
          ? "textureSampleGrad($1, $1Sampler, $2, i32($3+0.5), $4, $5)"
          : "textureGrad($1, vec3($2, $3), $4, $5)",
      )
      .replace(/IN\((\w+)\)/g, gpu ? "fragmentInputs.$1" : "$1")
      .replace(
        /scenePosition/g,
        gpu ? "scene.vEyePosition.xyz" : "vEyePosition.xyz",
      )
      .replace(/DDX\(/g, gpu ? "dpdx(" : "dFdx(")
      .replace(/DDY\(/g, gpu ? "dpdy(" : "dFdy(")
      .replace(/INT\(/g, gpu ? "i32(" : "int(")
      .replace(/FLOAT\(/g, gpu ? "f32(" : "float(")
      // Declarations before constructors: `V3 x=` against `V3(`.
      .replace(/\b(F|V2|V3|V4|I) (\w+)=/g, (_, t: string, name: string) =>
        gpu ? `var ${name}: ${type(t)}=` : `${type(t)} ${name}=`,
      )
      .replace(/\b(V2|V3|V4)\(/g, (_, t: string) => `${type(t)}(`)
  );
}

/** Reading one point of a picture that is a list of numbers. */
export const readers = (gpu: boolean) =>
  ["surfaceTable", "surfaceState", "surfacePalette"]
    .map((name) =>
      gpu
        ? `fn surf_${name}(column: i32, row: i32) -> vec4f { return textureLoad(${name}, vec2i(column,row), 0); }`
        : `vec4 surf_${name}(int column, int row) { return texelFetch(${name}, ivec2(column,row), 0); }`,
    )
    .join("\n");
