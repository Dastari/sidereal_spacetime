/**
 * (#2969) The body of the one surface shader, written once in a small dialect that
 * is turned into GLSL and WGSL: `F x=` a number, `V2/V3/V4 x=` a vector, `I x=` a whole number,
 * `FN F name(F a, V3 b)` a function, `IN(x)` a varying, `UP(x)` a uniform.
 *
 * Everything is worked out in metres of the object that carries the mesh, so nothing swims when a ship
 * flies, and slopes are added as gradients on the surface, so no tangents and no seams are needed.
 */
import { FAR_BORDER } from "./piece-faces";
import { layerOf } from "./relief-layers";

/** So many burnt places of one ship are drawn; the strongest when there are more. A room has one at most. */
export const SURFACE_FIRES = 16;
const n = (x: number) => (Number.isInteger(x) ? x + ".0" : String(x));
const layer = (name: Parameters<typeof layerOf>[0]) => n(layerOf(name));

/** So many parts stand beside each other in the picture of their states. */
export const STATE_ROW = 1024;

/** Names from the vertex to the pixel. Whole numbers are the same in all corners of a triangle. */
export const SURFACE_VARYINGS = [
  "vSurfPlace", // place in the object, edge
  "vSurfNormal", // direction in the object, part row
  "vSurfKeys", // material, colour one, colour two, paint row
  "vSurfPlate", // how far to the four borders of the flat plate this pixel lies on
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
/** The same, as colours. */
export const SURFACE_COLOURS = ["surfSheen", "surfGlow"];

/** The first number of a corner that is a lamp: the next two are its place among the lamps of its ship. */
export const LAMP_ROW = 255;
/** Lamps of one ship with a colour of their own. Each has two places in the palette, behind the colours. */
export const SURFACE_LAMPS = 512;
/** Behind the lamps a row keeps the burnt places, two points each. */
export const FIRE_COLUMN = 256 + 2 * SURFACE_LAMPS;

export const FUNCTIONS = `
FN V4 surfRow(I column, I row) { return FETCH(surfaceTable, column, row); }
#ifdef SURFACE_FINE
FN V4 surfMap(V2 at, F layerNumber, V2 dx, V2 dy) { return SAMPLE(surfaceRelief, at, layerNumber, dx, dy); }
#else
/** Without fine relief the picture holds only the marks of use. */
FN V4 surfMap(V2 at, F layerNumber, V2 dx, V2 dy) { F own=layerNumber-FIRST_MARK; return SAMPLE(surfaceRelief, at, own, dx, dy); }
#endif
/** The same noise as the flames and the marks of a room fire (room-fire/shaders.ts). */
FN F surfHash(V2 at) { V3 q=fract(V3(at.x,at.y,at.x)*0.1031); q=q+dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
FN F surfNoise(V2 at) {
  V2 i=floor(at); V2 f=at-i; f=f*f*(3.0-2.0*f);
  return mix(mix(surfHash(i),surfHash(i+V2(1.0,0.0)),f.x),mix(surfHash(i+V2(0.0,1.0)),surfHash(i+V2(1.0,1.0)),f.x),f.y);
}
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
/** What polished metal mirrors in a room: a dark floor, walls of panels and posts, and lamp strips under the ceiling that
 * stay where they are while somebody walks by. 1 is the brightness of the lamps. */
FN F surfRoom(V3 r, V3 p, F tall, F rough, F quick) {
  F soft=0.06+rough*0.9;
  // On a rod or a hinge the whole room lies within a few pixels: there it is one calm grey instead of stripes.
  F room=mix(0.12,0.42,surfStep(-0.55-soft,soft*0.7,r.y))*(1.0-0.35*surfStep(0.2,1.0,r.y));
  // The wall across the room has panels and posts, so that a flat plate is never one flat grey.
  F panel=fract((p.x+p.z+(r.x+r.z)*2.2+r.y*0.7)*0.8);
  room=room*mix(1.0,0.45+1.2*surfStep(0.0,0.5+soft*0.3,min(panel,1.0-panel)*1.6),clamp(1.35-rough,0.0,1.0)*(1.0-0.85*quick));
  F rise=max(r.y,0.12);
  F far=clamp((2.4-tall)/rise,0.0,9.0);
  F along=(p.z+r.z*far)/1.7;
  F strip=abs(along-floor(along)-0.5)*1.7;
  F lamp=mix(1.0-surfStep(0.1,0.14+rough*1.3,strip),0.3,quick);
  return room+lamp*surfStep(0.02,0.3+rough,r.y)*mix(0.55,0.3,surfStep(0.1,0.6,rough));
}
`;

/** After Babylon knows colour and normal, before any light. */
export const BEFORE_LIGHTS = `
{
  V3 smoothN=normalW;
  V3 p=IN(vSurfPlace).xyz;
  // Screen-space derivatives stay in uniform control flow for WGSL.
  V3 px=DDX(p); V3 py=DDY(p);
  V3 dpx=DDX(IN(vPositionW)); V3 dpy=DDY(IN(vPositionW));
  I paint=INT(IN(vSurfKeys).w+0.5);
  F isLamp=0.0;
#ifndef SURFACE_SKIN
  isLamp=step(LAMP_ROW-0.5,IN(vSurfKeys).x);
#endif
  F relieved=0.0; F water=0.0; F tall=0.0;
  F metal=0.0; F rough=0.5; F f0=0.04; F iorVal=1.46;
  F studio=1.0; F glint=1.0; F shadeDeep=1.0; F sheenScale=0.0;
  V3 base=V3(1.0,1.0,1.0);
  V3 slopeW=V3(0.0,0.0,0.0);
  V3 xW=IN(vSurfX).xyz; V3 yW=IN(vSurfY).xyz; V3 zW=cross(xW,yW)*IN(vSurfX).w;
#ifdef SURFACE_SKIN
  F skinDim=1.0;
#ifdef CABIN_BOUNCE
  skinDim=max(abs(IN(vCabinLight).a),0.02);
#endif
  V3 skinBefore=surfaceAlbedo;
#endif
  surfGlow=V3(0.0,0.0,0.0);
  if (isLamp>0.5) {
#ifndef SURFACE_SKIN
    // A lamp or a screen is smooth and shines: its lens, how rough it is, its light, and how high its bar stands.
    I at=256+2*(INT(IN(vSurfKeys).y+0.5)+256*INT(IN(vSurfKeys).z+0.5));
    V4 lens=FETCH(surfacePalette,at,paint); V4 glow=FETCH(surfacePalette,at+1,paint);
    normalW=smoothN; surfaceAlbedo=lens.rgb;
    surfMetal=0.0; surfRough=lens.a; surfF0=0.034967; surfIor=1.46;
    surfStudio=1.0; surfGlint=1.0; surfShade=1.0; surfSheen=V3(0.0,0.0,0.0);
    surfGlow=glow.rgb*step(IN(vSurfPlace).w,glow.a);
#endif
  } else {
    I row=INT(IN(vSurfKeys).x+0.5);
    I part=INT(IN(vSurfNormal).w+0.5);
    V4 look=surfRow(0,row); V4 build=surfRow(1,row); V4 kind=surfRow(2,row);
    V4 more=surfRow(6,row);
    V4 state=FETCH(surfaceState,(part%STATE_ROW)*2,part/STATE_ROW); V4 state2=FETCH(surfaceState,(part%STATE_ROW)*2+1,part/STATE_ROW);
#ifdef SURFACE_SKIN
    // Layered floors and walls bring their paint in the corners and their seams, rivets and marks in two pictures of
    // their own (structure/skin.ts), and both are in the colour, the direction and the roughness by now.
    V3 first=surfaceAlbedo/skinDim;
    // The pile of a carpet is as bright as its paint on the whole; grips are a little paler than their plate.
    F pile=step(1.5,kind.z);
    V3 second=first*mix(1.14,0.9,pile)+V3(0.004,0.004,0.004);
    first=first*mix(1.0,1.16,pile);
#else
    V3 first=FETCH(surfacePalette,INT(IN(vSurfKeys).y+0.5),paint).rgb;
    V3 second=FETCH(surfacePalette,INT(IN(vSurfKeys).z+0.5),paint).rgb;
#endif

    F edge=IN(vSurfPlace).w;
    V3 nObj=normalize(IN(vSurfNormal).xyz);
    V3 a=abs(nObj); F axis=surfAxis(a);
    F facing=surfPart(a,axis); F flatFace=surfStep(0.9,0.985,facing);
#if defined(SURFACE_FINE) || defined(SURFACE_ROUND)
    V3 b=a;
    if (axis<0.5) { b=V3(0.0,a.y,a.z); } else { if (axis<1.5) { b=V3(a.x,0.0,a.z); } else { b=V3(a.x,a.y,0.0); } }
    F axis2=surfAxis(b); F side=surfPart(b,axis2);
    F blend=0.5*(1.0-surfStep(0.0,0.35,facing-side));
#endif

    // How big a pixel is comes from the place itself: on a bevel the direction of the picture changes between two pixels.
    V2 m=surfPlane(p,axis); V2 dmx=surfPlane(px,axis); V2 dmy=surfPlane(py,axis);
#ifdef SURFACE_ROUND
    V2 m2=surfPlane(p,axis2); V2 dm2x=surfPlane(px,axis2); V2 dm2y=surfPlane(py,axis2);
#endif
    F upward=nObj.y; F wall=1.0-surfStep(0.35,0.75,abs(nObj.y));

    // How far to the border of this plate. A bevel is all border.
    V4 plate=IN(vSurfPlate)*FAR_BORDER;
    F border=min(min(plate.x,plate.z),min(plate.y,plate.w));
    F rim=max(edge,1.0-surfStep(0.004,0.02,border));

    // Fine relief. Patterns stop at the edge of the flat plate; grain goes round it.
    F density=build.z; F patterned=kind.y; F depth=kind.x; F strength=build.w;
    F relief=mix(1.0,flatFace*surfStep(0.0,0.012,border),patterned);
#ifdef SURFACE_SKIN
    // No grips across a seam, a hatch or a vent.
    relief=relief*mix(1.0,surfStep(0.985,0.998,dot(skinFlat,normalW)),patterned);
#endif
    F height=0.5;
    V3 slope=V3(0.0,0.0,0.0);
    F gloss=0.0;
#ifdef SURFACE_FINE
    V2 uv=m*density; V2 ux=dmx*density; V2 uy=dmy*density;
#ifdef SURFACE_PARALLAX
    F away=length(scenePosition-IN(vPositionW));
    F near=1.0-surfStep(SURFACE_NEAR,SURFACE_FAR,away);
    if (depth>0.0 && relief>0.0 && near>0.0) {
      V3 eye=V3(dot(viewDirectionW,xW),dot(viewDirectionW,yW),dot(viewDirectionW,zW));
      // Towards the horizon the walk gets no longer, so nothing smears out.
      F down=max(abs(surfPart(eye,axis)),0.3);
      V2 walk=surfPlane(eye,axis)*(-depth*density*near*relief/down);
      F level=0.0; F last=0.0; F lastGap=1.0; F gap=0.0;
      LOOP(12) {
        level=(FLOAT(i)+1.0)/12.0;
        gap=(1.0-surfMap(uv+walk*level,kind.w,ux,uy).b)-level;
        if (gap<=0.0) { break; }
        last=level; lastGap=gap;
      }
      F reach=mix(last,level,clamp(lastGap/max(lastGap-gap,0.0001),0.0,1.0));
      uv=uv+walk*reach;
    }
#endif
    V4 fine=surfMap(uv,kind.w,ux,uy);
    height=fine.b;
    slope=surfLift(surfSlope(fine)*(strength*relief*0.5*(1.0-blend)),axis);
    gloss=(fine.a-0.5)*2.0*relief;
#endif
#ifdef SURFACE_ROUND
    if (blend>0.01 && patterned<0.5) {
      V4 other=surfMap(m2*density,kind.w,dm2x*density,dm2y*density);
      slope=slope+surfLift(surfSlope(other)*(strength*0.5*blend),axis2);
      gloss=mix(gloss,(other.a-0.5)*2.0,blend);
    }
#endif
    // Deep places get less light. A plate with raised grips is no deep place, only the foot of a grip is.
    F foot=1.0-0.16*surfStep(0.02,0.2,height)*(1.0-surfStep(0.3,0.6,height));
    F pit=mix(0.42,1.0,surfStep(0.0,0.7,height));
    if (kind.z>0.5 && kind.z<1.5) { pit=foot; }
    shadeDeep=mix(1.0,pit,relief*clamp(depth*60.0,0.0,1.0));

    base=first;
    if (kind.z>1.5) { base=mix(second,first,surfStep(0.2,0.7,height)); }
    else { if (kind.z>0.5) { base=mix(first,second,surfStep(0.4,0.65,height)*relief); } }
    metal=look.x; rough=clamp(look.y*(1.0+gloss*0.22),0.04,1.0); f0=look.z; iorVal=look.w;
    studio=build.x; glint=build.y; sheenScale=more.y;
#ifdef SURFACE_SKIN
    // Large plates stay calm, or they would show the lamps of the studio instead of their colour.
    F painted=1.0-step(0.5,look.x);
    rough=mix(rough,clamp(skinRough*(1.0+gloss*0.22),0.04,1.0),painted);
    studio=mix(studio,SKIN_STUDIO,painted); glint=mix(glint,SKIN_GLINT,painted);
#endif

#ifdef SURFACE_FINE
    V4 masks=surfMap(m*0.45,${layer("masks")},dmx*0.45,dmy*0.45);
    // Hardly there: no two plates are quite the same.
    base=base*(1.0+(masks.r-0.5)*0.05);
#endif

    // Things look as their part does (damage of a ship) or as their place does (drawn by whoever laid it out).
    V4 home=FETCH(surfacePalette,PLACE_A,paint); V4 home2=FETCH(surfacePalette,PLACE_B,paint);
    tall=p.y-home2.x;
#ifndef SURFACE_SKIN
    if (home.w>0.5) {
      V2 spot=(p.xz-home.xy)*home.z;
      F page=FLOAT(paint); V2 still=V2(0.0,0.0);
      V4 drawn=SAMPLE(surfaceWear, spot, page, still, still);
      state=V4(max(state.x,drawn.r),max(state.y,drawn.g),max(state.z,drawn.b),state.w);
      state2.z=max(state2.z,drawn.a);
    }
#endif
    F aged=max(max(max(state.x,state.y),max(state.z,state.w)),max(max(state2.x,state2.y),state2.z));
    // Where a room burnt: black in the middle of the floor and torn outwards; on walls and machines soot climbs from there.
    F charred=0.0; F sooty=0.0; F ashes=0.0;
    I fires=INT(home2.y+0.5);
    if (fires>0) {
      // On the deck the rims of its plates are floor too.
      F low=1.0-surfStep(0.06,0.3,tall); F flat2=max(surfStep(0.5,0.85,upward),1.0-surfStep(0.03,0.07,tall));
      LOOP(BURNT_PLACES) {
        if (i<fires) {
          V4 fire=FETCH(surfacePalette,BURNT_A+i*2,paint); V4 room=FETCH(surfacePalette,BURNT_A+i*2+1,paint);
          V2 off=p.xz-fire.xy; F far=length(off); F reach=0.34+1.36*fire.z;
          F beyond=max(max(room.x-p.x,p.x-room.y),max(room.z-p.z,p.z-room.w));
          if (far<reach*2.0 && beyond<mix(0.25,0.04,flat2)) {
            V2 way=off/max(far,0.01); F deep=clamp((fire.z-0.12)/0.55,0.0,1.0);
            F ray=surfNoise(way*1.7+V2(20.0+fire.w*61.0,50.0))*0.6+surfNoise(way*4.2+V2(50.0,20.0+fire.w*23.0))*0.4-0.5;
            V2 at=m/reach; F grain=surfNoise(at*7.0+V2(fire.w*19.0,40.0))*0.6+surfNoise(at*17.0+V2(40.0,fire.w*5.0))*0.4-0.5;
            F high=tall/(0.95+1.15*fire.z);
            // The floor, and what lies higher: there only soot comes down.
            F d=far/reach*(1.05-0.75*ray)+0.22*grain;
            F core=(1.0-surfStep(0.4,0.56,d+0.34*grain))*low*flat2;
            // Walls and sides: less on what looks away from the fire. Black below, thinner and wider above.
            F towards=mix(0.45,1.0,surfStep(-0.7,0.2,0.0-dot(nObj.xz,way)))*(1.0-flat2);
            F e=far/(reach*(0.8+0.35*high))+0.35*ray+0.25*grain;
            // A ledge gets as black as the wall that it belongs to.
            F dust=mix((1.0-surfStep(0.45,1.35,e))*(1.0-surfStep(0.7,1.1,high)),1.0-surfStep(0.35,1.25,d),low)*0.85*flat2;
            F climb=(1.0-surfStep(0.45,1.35,e))*(1.0-surfStep(0.4,1.2,high+0.5*ray+0.25*grain))*towards*0.9;
            core=max(core,(1.0-surfStep(0.5,0.85,e+0.2*grain))*(1.0-surfStep(0.15,0.6,high+0.5*ray+0.3*grain))*towards);
            charred=max(charred,core*mix(0.6,1.0,deep)); sooty=max(sooty,max(dust,climb)*mix(0.65,1.0,deep));
            ashes=max(ashes,surfStep(0.08,0.28,grain)*core*low);
          }
        }
      }
      aged=max(aged,max(charred,sooty));
    }
    V3 weather=V3(0.0,0.0,0.0);
    if (aged>0.001) {
      V4 ages=surfRow(3,row); V4 takes=surfRow(4,row); V4 under=surfRow(5,row);
#ifndef SURFACE_FINE
      V4 masks=surfMap(m*0.45,${layer("masks")},dmx*0.45,dmy*0.45);
#endif
      // Every part starts elsewhere in the pictures, so that no mark comes back beside itself.
      F id=IN(vSurfNormal).w;
      V2 own=V2(fract(id*0.6180),fract(id*0.4142));
      V4 chips=surfMap(m*2.3+own,${layer("masks")},dmx*2.3,dmy*2.3);
      V4 marks=surfMap(m*1.6+own,${layer("marks")},dmx*1.6,dmy*1.6);
      // Large quiet areas: where water stands, where fire was.
      F wide=surfMap(m*0.21+V2(0.13,0.41),${layer("masks")},dmx*0.21,dmy*0.21).r;
      F used=state.x*ages.x; F broken=state.w; F busy=surfStep(0.4,0.9,wide*0.65+masks.r*0.35);
      F hasMetal=1.0-step(under.x,-0.5);
      // Of one stuff: rubbed places are paler and more matt. Otherwise the metal below shows.
      V3 below=mix(base*0.8+V3(0.075,0.075,0.075),under.rgb,hasMetal);

      // Where a thing is used: under feet, where boots and carts knock against it, where hands take hold.
      F ground=surfStep(0.8,0.95,upward)*(1.0-surfStep(0.15,0.3,tall));
      F beside=1.0-surfStep(0.02,0.22,border);
      F kicks=wall*(1.0-surfStep(0.1,0.42,tall));
      F hands=max(wall*surfStep(0.75,0.95,tall)*(1.0-surfStep(1.2,1.45,tall)),surfStep(0.8,0.95,upward)*surfStep(0.6,0.75,tall))*beside;

      // Dull where it is rubbed, darker where hands and boots are.
      F rubbed=used*clamp(ground*surfStep(0.3,0.95,masks.r*0.7+masks.g*0.3)+hands*surfStep(0.25,0.8,marks.b)+kicks*0.5+0.25*surfStep(0.5,1.0,masks.r),0.0,1.0);
      rough=mix(rough,min(rough+0.24,0.92),rubbed*(1.0-metal*0.6));
      base=base*(1.0-0.13*rubbed);
      // Dirt lies in corners, along borders, low down and in the grooves.
      F corner=(1.0-surfStep(0.0,0.09,border))*0.6+(1.0-surfStep(0.05,0.55,tall))*wall*0.5+0.35*ground;
      F grime=clamp((state2.z*(0.25+corner)+used*0.12*corner)*(0.35+0.9*masks.r)+(used*0.4+state2.z*0.6)*(1.0-height)*relief*step(0.0001,depth),0.0,0.85);
      base=mix(base,base*0.35+V3(0.012,0.010,0.008),grime); rough=mix(rough,0.8,grime*0.8);

      // The skin goes first at edges, most of all where hands and boots are.
      F strain=0.35+0.65*max(max(kicks,hands),max(ground,busy));
      F raised=kind.z*step(kind.z,1.5)*surfStep(0.5,0.8,height)*relief;
      F gone=clamp(used*rim*strain*0.62+used*ground*busy*busy*0.03,0.0,0.9);
      F flake=surfStep(1.0-gone,1.0-gone+0.05,mix(chips.a,marks.a,0.35));
      F fringe=surfStep(1.0-gone-0.045,1.0-gone-0.01,mix(chips.a,marks.a,0.35))*min(gone*30.0,1.0)-flake;
      // Boots and carts leave long dark marks low on a wall; hands leave short bright ones beside a grip.
      F scuffs=surfStep(0.15,0.6,marks.r)*kicks*surfStep(0.15,0.75,used+0.25*masks.g-0.1);
      base=mix(base,base*0.45+V3(0.01,0.01,0.011),scuffs*0.7); rough=mix(rough,0.7,scuffs);
      F scratch=surfStep(0.2,0.7,marks.g)*surfStep(0.1,0.8,used*(hands*1.3+ground*busy*0.8+rim*0.7));
      // Feet polish the high parts of a grip plate first.
      F polished=raised*surfStep(0.3,0.9,used*mix(0.45,1.0,busy)*1.5)*(0.55+0.45*masks.g);

      // A hit has one middle: a hole, dark bare steel, a bright torn rim, gouges that run away from it and a
      // scorched ring. The harder the part was hit, the more of them there are and the larger they get.
      F torn=0.0; F lip=0.0; F hole=0.0; F scorch=0.0; F crack=0.0;
      if (broken>0.001) {
        V4 blow=surfMap(m*0.75+own,${layer("damage")},dmx*0.75,dmy*0.75);
        F limit=1.0-broken*mix(0.3,0.52,surfStep(0.35,0.65,wide*0.6+masks.r*0.4));
        // Never the same outline twice: the paint breaks where it is weak.
        F into=blow.b-limit+(chips.a-0.5)*0.09+(masks.g-0.5)*0.07; F fuzzy=0.008+3.0*(length(dmx)+length(dmy));
        torn=surfStep(0.0-fuzzy,fuzzy,into);
        // The rim is bent up on some sides only. Cloth and carpet have none, they char.
        F soft=surfStep(0.4,0.7,takes.x);
        lip=torn*(1.0-surfStep(0.01,0.04+fuzzy,into))*surfStep(0.3,0.62,marks.b*0.5+chips.g*0.5)*(1.0-soft);
        hole=max(surfStep(0.27,0.3+fuzzy,into)*mix(0.35,1.0,wall),torn*soft*0.8);
        scorch=surfStep(-0.3,-0.03,into+(masks.g-0.5)*0.16)*(1.0-torn);
        F felt=surfStep(-0.4,0.0,into);
        weather=weather+surfLift(surfSlope(blow)*(1.5*felt*ages.z*(1.0-soft)),axis);
        crack=surfStep(0.35,0.6,blow.a-max(limit-0.42,0.0)*1.4)*(1.0-torn)*(1.0-soft);
        // The blast lifts the paint of the edges near it too.
        F split=broken*rim*0.12; flake=max(flake,surfStep(1.0-split,1.0-split+0.05,chips.a));
      }
      F bare=clamp(flake+polished+scratch*0.6+torn+crack*0.8,0.0,1.0);
      base=mix(base,mix(base*0.86,V3(0.36,0.35,0.33),hasMetal*0.7),clamp(fringe,0.0,1.0)*step(metal,0.5));
      base=mix(base,below,bare);
      metal=mix(metal,under.w,bare*hasMetal);
      rough=mix(rough,more.x+(masks.g-0.5)*0.16,bare);
      f0=mix(f0,0.04,bare*hasMetal);
      glint=mix(glint,0.4,bare*hasMetal); studio=mix(studio,0.75,bare*hasMetal);
      relieved=relieved-0.0011*flake*step(metal-0.2,under.w)-0.0005*scratch;
      // Steel that a shot went through is dark and rough; only the torn rim is bright.
      base=mix(base,mix(base*0.3,V3(0.095,0.094,0.098),hasMetal),torn);
      rough=mix(rough,0.6,torn);
      base=mix(base,base*0.4,crack); relieved=relieved-0.0015*crack;
      base=mix(base,mix(first*1.2+V3(0.05,0.05,0.05),V3(0.62,0.62,0.64),hasMetal),lip*0.9); rough=mix(rough,0.3,lip);
      relieved=relieved+0.0018*lip;
      base=mix(base,V3(0.006,0.006,0.007),hole); metal=metal*(1.0-hole); rough=mix(rough,0.95,hole);
      base=mix(base,base*0.16+V3(0.006,0.005,0.005),scorch*0.9*(1.0-0.75*crack)); rough=mix(rough,0.85,scorch);

      // Soot of shots and fire.
      F soot=surfStep(1.0-0.8*state2.x*takes.y,1.55-0.8*state2.x*takes.y,wide*0.72+masks.r*0.16+masks.g*0.12);
      base=mix(base,V3(0.014,0.013,0.013),soot*0.9); rough=mix(rough,0.88,soot); metal=metal*(1.0-0.8*soot);
      if (sooty+charred>0.001) {
        // Paint near a fire lifts in blisters; what burnt longest is black.
        F blister=surfStep(0.45,0.75,chips.a)*charred;
        base=mix(base,base*V3(0.12,0.11,0.105)+V3(0.007,0.007,0.0075),sooty);
        base=mix(base,V3(0.0045,0.004,0.004),charred*0.98); base=mix(base,V3(0.05,0.048,0.048),ashes*0.2);
        rough=mix(rough,0.86,max(sooty*0.8,charred)); metal=metal*(1.0-0.9*max(sooty,charred));
        // Soot swallows light, also the shine of a lamp above it.
        F dull=1.0-0.85*max(sooty,charred); f0=f0*dull; glint=glint*dull; studio=studio*dull; shadeDeep=shadeDeep*(1.0-0.45*charred);
        relieved=relieved+0.0009*blister;
      }

      // Rust starts where the skin is gone and runs down the walls from the upper edge.
      F damp=state.y*ages.y;
      if (damp>0.001) {
        V4 crust=surfMap(m*1.7+own,${layer("rust")},dmx*1.7,dmy*1.7);
        F eaten=clamp(damp*(0.10+0.5*rim+0.3*beside*masks.r+0.75*bare+0.35*(1.0-height)*relief*step(0.0001,depth)),0.0,0.95);
        F red=surfStep(1.0-eaten,1.12-eaten,crust.b*0.6+masks.r*0.4);
        F below2=surfStep(0.0,0.05,plate.w)*(1.0-surfStep(0.15,1.1,plate.w));
        F run=surfStep(1.0-damp*0.6,1.25-damp*0.6,masks.b)*wall*below2;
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
        F low=surfMap(m*0.3,${layer("water")},dmx*0.3,dmy*0.3).a*0.85+masks.g*0.15;
        // How deep it stands. It fills the grooves first, so the grips of a plate break its edge.
        F deep=(low-(1.0-wet*0.5))*surfStep(0.8,0.97,upward)*(1.0-porous);
        F film=surfStep(-0.2,0.02,deep)*surfStep(0.8,0.97,upward)*(1.0-porous);
        F pool=surfStep(0.0,0.13,deep-0.1*height*relief*step(0.0001,depth));
        base=base*(1.0-0.55*porous*wet*(0.6+0.4*masks.r));
        rough=mix(rough,rough*0.85,wet*(1.0-pool)*(1.0-porous*0.5));
        // Runs on walls, beads on everything that lies free.
        V4 bead=surfMap(m*4.2+own,${layer("water")},dmx*4.2,dmy*4.2);
        F beads=surfStep(0.12,0.3,bead.b)*surfStep(1.0-wet*0.6,1.2-wet*0.6,wide*0.6+masks.g*0.4)*(1.0-film)*(1.0-porous)*surfStep(-0.3,0.1,upward+wall)
          *(1.0-step(0.0001,depth))*(1.0-surfStep(0.002,0.007,length(dmx)+length(dmy)));
        F trail=surfStep(1.0-wet*0.16,1.05-wet*0.16,masks.b)*wall*(1.0-porous);
        rough=mix(rough,0.07,max(beads,trail*0.8));
        base=base*(1.0-0.04*beads-0.03*trail);
        weather=weather*(1.0-pool)+surfLift(surfSlope(bead)*(0.5*beads),axis);
        slope=slope*(1.0-0.94*pool);
        relieved=relieved*(1.0-pool);
        base=base*(1.0-0.12*wet)*(1.0-0.14*film)*(1.0-0.3*pool);
        rough=mix(mix(rough,rough*0.72,film),0.1,pool); glint=glint*(1.0-0.65*film);
        metal=metal*(1.0-0.5*pool); f0=mix(f0,0.05,pool); studio=mix(studio,0.65,pool); water=pool; glint=mix(glint,0.25,pool);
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
    slopeW=xW*slope.x+yW*slope.y+zW*slope.z;
    slopeW=slopeW-smoothN*dot(slopeW,smoothN);
  }
  F hx=DDX(relieved); F hy=DDY(relieved);
  V3 bentN=smoothN;
  if (isLamp<0.5) {
    V3 stepW=V3(0.0,0.0,0.0);
    if (abs(hx)+abs(hy)>0.000001) {
      V3 r1=cross(dpy,smoothN); V3 r2=cross(smoothN,dpx); F det=dot(dpx,r1);
      stepW=(r1*hx+r2*hy)*(sign(det)/max(abs(det),0.0000001));
      F steep=length(stepW); stepW=stepW*(min(steep,0.8)/max(steep,0.0001));
    }
    bentN=normalize(smoothN-slopeW-stepW);
    // Never turned away from the eye: that gives black specks at a grazing angle.
    F look2=dot(bentN,viewDirectionW);
    if (look2<0.02) { bentN=normalize(bentN+viewDirectionW*(0.02-look2)); }
  }
  // What is too fine for the pixel makes the surface duller instead of glittering.
  V3 tx=DDX(bentN); V3 ty=DDY(bentN);
  if (isLamp<0.5) {
    F spread=min(0.18,0.32*(dot(tx,tx)+dot(ty,ty)));
    rough=sqrt(sqrt(clamp(rough*rough*rough*rough+spread*spread+spread*rough*rough,0.0,1.0)));
    // The light of a room is baked without fine relief: tilt it towards the ceiling lamps.
    surfShade=clamp(1.0+dot(bentN-smoothN,V3(0.5,0.62,-0.38))*0.85,0.35,1.5)*shadeDeep;
    normalW=bentN;
    surfaceAlbedo=max(base,V3(0.0,0.0,0.0));
#ifdef SURFACE_SKIN
    surfaceAlbedo=surfaceAlbedo*skinDim;
#ifdef CABIN_BOUNCE
    cabinDiffuse=cabinDiffuse*surfaceAlbedo/max(skinBefore,V3(0.0001,0.0001,0.0001));
#endif
#endif
    surfMetal=clamp(metal,0.0,1.0); surfRough=clamp(rough,0.035,1.0); surfF0=f0; surfIor=iorVal;
    surfSheen=V3(0.0,0.0,0.0);
    if (surfMetal>0.001 || water>0.001) {
      V3 eyeW=viewDirectionW; V3 back=bentN*(2.0*dot(bentN,eyeW))-eyeW;
      F quick=surfStep(0.05,0.35,2.0*(length(tx)+length(ty)));
      F gleam=surfRoom(V3(dot(back,xW),dot(back,yW),dot(back,zW)),p,tall,surfRough,quick);
      surfSheen=surfaceAlbedo*(surfMetal*gleam*sheenScale*shadeDeep);
      // Still water mirrors the room too, more the flatter one looks at it.
      F slant=1.0-clamp(dot(bentN,eyeW),0.0,1.0);
      surfSheen=surfSheen+V3(0.86,0.92,1.0)*(water*gleam*(0.03+0.48*slant*slant*slant));
    }
    surfStudio=studio*shadeDeep; surfGlint=glint*shadeDeep;
  }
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
        /LOOP\((\w+)\)/g,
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
      .replace(/FAR_BORDER/g, n(FAR_BORDER))
      .replace(/LAMP_ROW/g, n(LAMP_ROW))
      .replace(/FIRST_MARK/g, layer("masks"))
      .replace(/STATE_ROW/g, String(STATE_ROW))
      .replace(/BURNT_PLACES/g, String(SURFACE_FIRES))
      .replace(/BURNT_A/g, String(FIRE_COLUMN))
      .replace(/PLACE_A/g, "254")
      .replace(/PLACE_B/g, "255")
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
export const readers = (
  gpu: boolean,
  names = ["surfaceTable", "surfaceState", "surfacePalette"],
) =>
  names
    .map((name) =>
      gpu
        ? `fn surf_${name}(column: i32, row: i32) -> vec4f { return textureLoad(${name}, vec2i(column,row), 0); }`
        : `vec4 surf_${name}(int column, int row) { return texelFetch(${name}, ivec2(column,row), 0); }`,
    )
    .join("\n");
