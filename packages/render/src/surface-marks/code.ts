/**
 * (#3024) The shader of the marks, in the small dialect of `surface/surface-code.ts`. It runs inside of the
 * materials that are there already, so a mark follows corners, posts and slanted panels, is cut off with a wall
 * that is cut down, opens with it for the player and is lit like it.
 *
 * Only the triangles that carry a mark are drawn a second time with it (`pieces.ts`); everything else keeps its program.
 * Of these every pixel asks a grid which marks lie near it, and those without one end before any light.
 */
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import { readers, surfaceCode } from "../surface/surface-code";
import {
  CELL_M,
  FRAMES,
  HEAD_BITS,
  HEADS,
  LISTED,
  LOOKS_AT,
  OWN_AT,
  POOL_AT,
  SLOT_AT,
  WIDE,
} from "./grid";
import { PANES_DRAWN } from "./panes";
import { STEEPEST, SURFACE_LEVEL, VARIANTS, NOISE_LAYER } from "./looks";

const n = (x: number) => (Number.isInteger(x) ? x + ".0" : String(x));
/** So much of the last seconds of a mark at a station goes with dots. */
export const FADE_S = 30;

export const FUNCTIONS = `
FN V4 markTexel(I at) { return FETCH(markData, at-(at/${WIDE})*${WIDE}, at/${WIDE}); }
FN F markStep(F low, F high, F x) { F t=clamp((x-low)/(high-low),0.0,1.0); return t*t*(3.0-2.0*t); }
FN V4 markPicture(V2 at, F layer, V2 dx, V2 dy) { return SAMPLE(markAtlas, at, layer, dx, dy); }
`;

/** Where the marks of a pixel stand in the list: walks through the frames up to `first`. */
const FIND = `
  LOOP(${FRAMES}) {
    if (FLOAT(i)>MARK(markState).x-0.5) { break; }
    V4 low=MARK(markFrames)[i*5+3]; V4 high=MARK(markFrames)[i*5+4];
    V4 r0=MARK(markFrames)[i*5]; V4 r1=MARK(markFrames)[i*5+1]; V4 r2=MARK(markFrames)[i*5+2];
    V3 at=IN(vPositionW);
    V3 p=V3(dot(r0.xyz,at)+r0.w,dot(r1.xyz,at)+r1.w,dot(r2.xyz,at)+r2.w);
    if (p.x<low.x || p.y<low.y || p.z<low.z || p.x>high.x || p.y>high.y || p.z>high.z) { continue; }
    V3 cell=floor(p/${n(CELL_M)});
    V3 key=V3(cell.x,cell.y+low.w,cell.z);
    I hashed=(INT(key.x)*73856093)^(INT(key.y)*19349663)^(INT(key.z)*83492791);
    V4 head=markTexel(hashed&${HEADS - 1});
    if (head.x!=key.x || head.y!=key.y || head.z!=key.z || head.w<0.0) { head=markTexel((hashed>>${HEAD_BITS}u)&${HEADS - 1}); }
    if (head.x!=key.x || head.y!=key.y || head.z!=key.z || head.w<0.0) { continue; }
    I first=${POOL_AT}+INT(head.w+0.5)*4;
`;

/** Ends every pixel that no mark covers, before colour, lamps and shadows are worked out for it. */
export const EARLY = `
#ifdef SURFACE_MARKS
{
  F markNear=0.0;
  ${FIND}
    LOOP(${LISTED}) {
      V4 a=markTexel(first+i*4);
      V4 b=markTexel(first+i*4+1); V4 c=markTexel(first+i*4+2);
      V3 d=p-(cell+V3(0.5,0.5,0.5))*${n(CELL_M)}-a.xyz;
      F off=dot(d,b.xyz);
      if (abs(off)<c.z && dot(d,d)-off*off<a.w*a.w) { markNear=1.0; break; }
      if (a.w<0.0) { break; }
    }
    if (markNear>0.5) { break; }
  }
  if (markNear<0.5) { discard; }
}
#endif
`;

export const BEFORE_LIGHTS = `
#ifdef SURFACE_MARKS
markGone=0.0; markMetal=0.0; markRough=0.5; markGlow=V3(0.0,0.0,0.0); markDim=1.0; markCover=0.0;
{
  V3 dpx=DDX(IN(vPositionW)); V3 dpy=DDY(IN(vPositionW));
  ${FIND}
    V3 nor=V3(dot(r0.xyz,normalW),dot(r1.xyz,normalW),dot(r2.xyz,normalW));
    V3 eye=V3(dot(r0.xyz,viewDirectionW),dot(r1.xyz,viewDirectionW),dot(r2.xyz,viewDirectionW));
    V3 px=V3(dot(r0.xyz,dpx),dot(r1.xyz,dpx),dot(r2.xyz,dpx));
    V3 py=V3(dot(r0.xyz,dpy),dot(r1.xyz,dpy),dot(r2.xyz,dpy));
    F noiseSlot=markTexel(${SLOT_AT}+${NOISE_LAYER}).x;
    LOOP(${LISTED}) {
      V4 a=markTexel(first+i*4);
      V3 d=p-(cell+V3(0.5,0.5,0.5))*${n(CELL_M)}-a.xyz;
      F wide=abs(a.w);
      V4 c=markTexel(first+i*4+2);
      if (dot(d,d)<wide*wide+c.z*c.z) {
        V4 b=markTexel(first+i*4+1); V4 e=markTexel(first+i*4+3);
        // The number of a pixel in a row of dots that are spread evenly.
        F dots=fract(dot(floor(MARK_PIXEL.xy),V2(0.7548777,0.5698403)));
        F left=clamp((e.z-MARK(markState).y)/${n(FADE_S)},0.0,1.0);
        F off=dot(d,b.xyz);
        F layer=c.x; F turned=b.w;
#ifdef SURFACE_REVISION
        // This pixel knows what it is made of, better than the server: a hole through a frame and its panel looks like both.
        // Guard against LAMP_ROW (255) and out-of-range rows so we never read past OWN_AT.
        I surfRow=INT(IN(vSurfKeys).x+0.5);
        if (surfRow>=0 && surfRow<${SURFACE_MATERIALS.length}) {
          F own=markTexel(${OWN_AT}+surfRow).x;
          if (own<-0.5) { left=0.0; }
          else { layer=own*${n(VARIANTS)}+layer-floor(layer/${n(VARIANTS)}+0.001)*${n(VARIANTS)}; }
        }
#endif
        F slot=markTexel(${SLOT_AT}+INT(layer+0.5)).x;
        if (slot<-0.5) { layer=c.x; slot=markTexel(${SLOT_AT}+INT(layer+0.5)).x; }
        if (abs(off)<c.z && dot(nor,b.xyz)>0.6 && dots<left && slot>=-0.5 && noiseSlot>=-0.5) {
          V3 upward=V3(0.0,1.0,0.0); if (abs(b.y)>0.9) { upward=V3(0.0,0.0,-1.0); }
          V3 t0=normalize(cross(upward,b.xyz)); V3 u0=cross(b.xyz,t0);
          I row=${LOOKS_AT}+INT(layer/${n(VARIANTS)}+0.001)*4;
          F tall=c.y/(${n(SURFACE_LEVEL)}*wide);
#ifdef SURFACE_REVISION
          V4 own2=markTexel(row+3);
          tall=min(0.075/wide,own2.z)/${n(SURFACE_LEVEL)};
          if (own2.w>0.5) { turned=floor(turned/1.5707963+0.5)*1.5707963; }
#endif
          F cr=cos(turned); F sr=sin(turned);
          V3 tx=t0*cr+u0*sr; V3 ty=u0*cr-t0*sr;
          V2 q=V2(dot(d,tx),dot(d,ty))/wide;
          V2 qx=V2(dot(px,tx),dot(px,ty))*(0.5/wide); V2 qy=V2(dot(py,tx),dot(py,ty))*(0.5/wide);
#ifdef SURFACE_MARKS_DEEP
          // How large one pixel is here; what is smaller than a few of them shows no depth.
          F fine=1.0-markStep(0.03,0.09,length(qx)+length(qy));
          if (fine>0.0) {
            // Walk down along the line of sight, from the height of the rim, until the ground is met.
            V2 lean=V2(dot(eye,tx),dot(eye,ty))*(-tall*fine/max(dot(eye,b.xyz),0.22));
            V2 start=q-lean*${n(1 - SURFACE_LEVEL)};
            F last=0.0; F reach=0.0; F found=0.0;
            LOOP(14) {
              F now=(FLOAT(i)+1.0)/14.0;
              F gap=1.0-now-markPicture((start+lean*now)*0.5+V2(0.5,0.5),slot,qx,qy).b;
              if (gap<=0.0) { reach=now; found=1.0; break; }
              last=now; reach=now;
            }
            // Between the last two places: halves of halves, so that steep walls have no steps.
            if (found>0.5) {
              F low1=last; F high1=reach;
              LOOP(5) {
                reach=(low1+high1)*0.5;
                if (1.0-reach-markPicture((start+lean*reach)*0.5+V2(0.5,0.5),slot,qx,qy).b>0.0) { low1=reach; } else { high1=reach; }
              }
            }
            q=start+lean*reach;
          }
#endif
          V4 m=markPicture(q*0.5+V2(0.5,0.5),slot,qx,qy);
          F far=length(q);
          if (far<1.0) {
            V4 bare=markTexel(row); V4 inside=markTexel(row+1); V4 halo=markTexel(row+2); V4 more=markTexel(row+3);
            V4 dust=markPicture(q*0.8+V2(layer*0.37,layer*0.61),noiseSlot,qx*1.6,qy*1.6);
            V3 base=surfaceAlbedo;
            F around=1.0-markStep(more.x*0.45,more.x,far+(dust.r-0.5)*0.55);
            V3 round=halo.rgb;
            base=mix(base,round,halo.w*around);
            F soot=c.w*(1.0-markStep(0.12,0.95,far+(dust.g-0.5)*0.8));
            base=mix(base,V3(0.012,0.011,0.011),soot*0.86);
            V3 below=bare.rgb; if (bare.r<0.0) { below=surfaceAlbedo*0.7+V3(0.16,0.16,0.165); }
            F gone=m.a*(1.0-0.35*soot);
            base=mix(base,below*(0.82+0.36*dust.b),gone);
            F deep=1.0-markStep(inside.w*0.55,inside.w,m.b);
            base=mix(base,inside.rgb,deep);

            V2 slope=(m.rg*2.0-V2(1.0,1.0))*(${n(STEEPEST)}*tall);
            F steep=length(slope); slope=slope*(min(steep,2.2)/max(steep,0.0001));
            V3 bent=normalize(b.xyz-tx*slope.x-ty*slope.y);
            // Lamps hang above and a little to one side, as in the baked light of a room.
            V3 lamp=V3(0.5,0.62,-0.38);
            F lit=clamp(1.0+dot(bent-b.xyz,lamp)*0.95,0.28,1.75);
            // Deep places get less light, the more so where the wall of the hole stands towards the lamps.
            F open=mix(0.16,1.0,markStep(0.0,${n(SURFACE_LEVEL * 0.92)},m.b));
#ifdef SURFACE_MARKS_DEEP
            V2 toLamp=V2(dot(lamp,tx),dot(lamp,ty));
            F wall=markPicture((q+toLamp*0.2)*0.5+V2(0.5,0.5),slot,qx,qy).b-m.b;
            open=open*(1.0-0.55*markStep(0.03,0.4,wall));
#endif
            V3 seen=max(base*(lit*open),V3(0.0,0.0,0.0));
#ifdef CABIN_BOUNCE
            cabinDiffuse=cabinDiffuse/max(surfaceAlbedo,V3(0.004,0.004,0.004))*seen;
#endif
            surfaceAlbedo=seen;
            normalW=normalize(r0.xyz*bent.x+r1.xyz*bent.y+r2.xyz*bent.z);
            F touched=max(max(gone,deep),soot*0.6);
            F nextMetal=bare.w*(1.0-deep)*(1.0-soot);
            F nextRough=mix(mix(more.y,0.9,deep),0.85,soot);
            F prior=step(0.001,markGone);
            markMetal=mix(nextMetal,mix(markMetal,nextMetal,touched),prior);
            markRough=mix(nextRough,mix(markRough,nextRough,touched),prior);
            markGone=max(markGone,touched);
            markDim=markDim*(1.0-touched);
            markCover=mix(markCover,1.0,clamp(gone+0.5*halo.w*around+soot*0.5,0.0,1.0)*0.9);
            // What was molten glows until it is cold: orange, then a dull red that dies in the thin places first.
            F hot=clamp((e.x-MARK(markState).y)*e.y,0.0,1.0);
            if (hot>0.0) {
              F there=1.0-markStep(0.12+0.4*hot,0.3+0.4*hot,far+(dust.a-0.5)*0.35);
              markGlow=markGlow+V3(1.0,0.06+0.36*hot*hot,0.012+0.1*hot*hot*hot)*(there*hot*hot*2.4);
            }
          }
        }
      }
      if (a.w<0.0) { break; }
    }
  }
}
#endif
`;

/** Glass that lies in pieces is not drawn in its frame any more: its pieces are (`panes.ts`). The hole is as large as
 * the glass, leans and climbs with it, and is so thin that nothing beside it is cut (#3338). */
export const PANE_HOLES = `
#ifdef SURFACE_PANES
if (MARK(markState).z>0.5) {
  LOOP(${PANES_DRAWN}) {
    if (FLOAT(i)>MARK(markState).z-0.5) { break; }
    V4 a=MARK(markPanes)[i*3]; V4 b=MARK(markPanes)[i*3+1]; V4 c=MARK(markPanes)[i*3+2];
    I f=INT(a.w+0.5)*5;
    V4 r0=MARK(markFrames)[f]; V4 r1=MARK(markFrames)[f+1]; V4 r2=MARK(markFrames)[f+2];
    V3 at=IN(vPositionW);
    V3 d=V3(dot(r0.xyz,at)+r0.w,dot(r1.xyz,at)+r1.w,dot(r2.xyz,at)+r2.w)-a.xyz;
    F along=d.x*b.x+d.z*b.y; F ahead=d.z*b.x-d.x*b.y; F up=d.y-along*c.x;
    if (abs(along)<b.z && abs(up*c.z-ahead*c.y)<b.w && abs(ahead*c.z+up*c.y)<c.w) { discard; }
  }
}
#endif
`;

/** So much nearer than the same triangles without marks, whichever of the two is drawn first. */
export const NEARER = "0.000002";
export const GLOBALS = [
  "markGone",
  "markMetal",
  "markRough",
  "markDim",
  "markCover",
];
export const markCode = (source: string, gpu: boolean) =>
  surfaceCode(source, gpu)
    .replace(/MARK_PIXEL/g, gpu ? "fragmentInputs.position" : "gl_FragCoord")
    .replace(/MARK\((\w+)\)/g, gpu ? "scene.$1" : "$1");
export const markReader = (gpu: boolean) => readers(gpu, ["markData"]);
