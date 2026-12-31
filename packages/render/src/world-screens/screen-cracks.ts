/**
 * (#3338) How the glass of a screen looks once it was shot, written once and turned into GLSL and WGSL. The names that
 * begin with `h` are its own; the others are those of the screen shader (screen-material.ts), which has these parts in
 * the same places in both languages. A whole screen passes all of it by.
 */
import { surfaceCode } from "../surface/surface-code";
import { DYING_S } from "./screen-hurt";

/** `ray`: where the cracks run out from the hit, of thirteen. `star` gives how much of a crack is here, the dice of the
 * piece of glass between them, and how far out it is, in lengths of the star, straight from crack to crack.
 * `p`: metres from the hit; `px`: metres of the glass in a pixel of the player. */
const FUNCTIONS = `
FN F ray(F k) { return k+0.62*(hash(V2(k-13.0*floor(k/13.0),3.0))-0.5); }
FN V3 star(V2 p, F far, F px) {
  F away=length(p)/far;
  F turn=ATAN(p.y,p.x)*2.0690143+6.5;
  F first=floor(turn+0.5)-1.0; F mine=first-1.0; F line=0.0;
  LOOP(3) {
    F k=first+FLOAT(i);
    F own=hash(V2(k-13.0*floor(k/13.0),9.0));
    // Each has a length and kinks of its own.
    F kink=0.42*(abs(fract(away*(1.7+own)+own*7.0)-0.5)-0.25)*min(away*4.0,1.0);
    F off=turn-ray(k)-kink;
    if (off>=0.0) { mine=k; }
    F reach=0.45+2.6*own*own;
    line=max(line,(1.0-smoothstep(px*0.35,px*1.25,abs(off)*away*far*0.4833))*(1.0-smoothstep(reach*0.75,reach,away))*(0.45+0.55*own));
  }
  F piece=mine-13.0*floor(mine/13.0);
  F straight=away*cos((turn-0.5*(ray(mine)+ray(mine+1.0)))*0.4833);
  F level=log2(max(straight,0.02)*9.0)*1.2+0.7*hash(V2(piece,8.0));
  F ring=floor(level+0.5);
  F there=step(hash(V2(piece+ring*7.0,5.0)),0.86-0.13*ring)*step(-0.5,ring);
  line=max(line,there*0.75*(1.0-smoothstep(px*0.35,px*1.25,abs(level-ring)*straight*far*0.578)));
  return V3(line,hash(V2(piece+3.0,floor(level)+20.0)),straight);
}`;

/** Before the picture is read: the star, how much of the picture still lives, and where each piece shows it. */
const BEFORE = `
  F hBroken=step(2.5,UNI(hurt).z); F hAge=UNI(hurt).w; F hLive=1.0; F hTear=UNI(state).y; F hBeat=floor(UNI(state).z*3.0);
  V3 hStar=V3(0.0,0.5,9.0); V2 hShift=V2(0.0,0.0); F hPx=max(max(metres.x,metres.y),0.0009); F hFar=1.0; F hHole=0.0;
  if (UNI(hurt).z>0.5) {
    V2 p=(glassAt-UNI(hurt).xy)*UNI(cells).zw;
    hFar=(0.26+0.4*min(UNI(cells).z,UNI(cells).w))*min(0.04+0.3*UNI(hurt).z,0.9);
    hStar=star(V2(p.x,-p.y),hFar,hPx);
    if (hBroken>0.5) {
      hBeat=50.0+floor(hAge*14.0);
      hTear=max(hTear,1.4*(1.0-step(DYING,hAge)));
      hLive=step(0.3+0.55*hAge,hash(V2(floor(hAge*22.0),3.0)))*(1.0-step(DYING,hAge))*(1.2-hAge);
      if (hAge<0.07) { hLive=1.8; }
    }
    hShift=(V2(hStar.y,fract(hStar.y*7.3))-V2(0.5,0.5))*0.022*(1.0-smoothstep(0.9,1.5,hStar.z));
  }`;

/** The picture is in `color` and `alpha`: what of it is dead, the pieces, the powder and the hole over it. */
const AFTER = `
  if (UNI(hurt).z>0.5) {
    V2 p=(glassAt-UNI(hurt).xy)*UNI(cells).zw;
    F dust=hash(floor(p/max(hPx*1.5,0.002)));
    V2 tilt=V2(cos(hStar.y*41.0),sin(hStar.y*41.0));
    V3 way=normalize(IN(vToEye));
    // Some pieces catch the light of the room, others when the player has gone a step.
    F catches=pow(clamp(1.0-abs(dot(way.xy,tilt)+0.5*fract(hStar.y*17.0)-0.25),0.0,1.0),14.0);
    V3 dead=V3(0.007,0.010,0.017)+V3(0.52,0.66,0.80)*(0.004+0.018*fract(hStar.y*5.0)+0.11*catches);
    // The cells die round the hit, piece by piece, and in the end all of them.
    F inkTo=0.13+0.12*UNI(hurt).z+hBroken*max(hAge-0.1,0.0)*2.2;
    hInk=1.0-smoothstep(inkTo-0.02,inkTo+0.02,hStar.z+0.16*hStar.y);
    F shows=clamp(1.0-hInk,0.0,1.0)*min(hLive,1.0);
    F over=max(hLive-1.0,0.0)*2.0;
    // A few columns of it hang.
    F column=floor(p.x/0.006);
    F hangs=step(0.90,hash(V2(column,UNI(hurt).z)))*(1.0-smoothstep(0.02,0.06+0.05*UNI(hurt).z,abs(p.x)))*(1.0-hBroken);
    color=mix(color,UNI(light)*(0.35+0.5*hash(V2(column,4.0))),hangs*0.6);
    color=mix(dead,color*(1.0+over)+UNI(light)*over*0.35,shows);
    // Pieces are missing where it was hit, some further out than others. The edges of the rest are white, and powder is
    // left on them.
    F torn=fract(hStar.y*13.0);
    F holeTo=0.035+0.02*torn+hBroken*(0.05+0.2*torn*torn);
    F hole=1.0-smoothstep(holeTo-0.004,holeTo+0.004,hStar.z); hHole=hole;
    F lip=1.0-smoothstep(0.4,1.3,abs(hStar.z-holeTo)*hFar/hPx);
    F powder=(1.0-smoothstep(holeTo,holeTo+0.11,hStar.z+0.07*dust))*(0.2+0.8*dust);
    color=color+V3(0.36,0.42,0.46)*powder*0.5;
    // Behind them is the board of the device, nearly black and a little deeper.
    V2 deep=p+way.xy*0.016;
    F traces=step(0.86,fract(deep.x/0.013+0.5*step(0.5,fract(deep.y/0.05))))+step(0.9,fract(deep.y/0.021));
    color=mix(color,V3(0.003,0.005,0.006)+V3(0.008,0.024,0.018)*traces,hole);
    color=color+V3(0.46,0.55,0.62)*lip*0.7*(0.4+0.6*fract(hStar.y*29.0));
    color=color+V3(0.46,0.55,0.62)*hStar.x*(1.0-hole)*(0.5+0.5*close);
    // Now and then what is left of its light tries once more along one edge.
    F again=UNI(state).z/2.7;
    F glow=hBroken*step(DYING+1.0,hAge)*step(0.01,again)*step(0.8,hash(V2(floor(again),3.0+floor(UNI(hurt).x*97.0))))*(1.0-step(0.19,fract(again)))*step(0.42,hash(V2(floor(UNI(state).z*19.0),7.0)));
    F edgeTo=glassAt.y; if (UNI(hurt).y<0.5) { edgeTo=1.0-glassAt.y; }
    F beside=(glassAt.x-0.2-0.6*fract(UNI(hurt).y*31.0))*UNI(cells).z/0.3;
    color=color+UNI(light)*glow*0.5*(1.0-smoothstep(0.0,0.1,edgeTo*UNI(cells).w))*exp(-beside*beside)*(1.0-hole);
    alpha=max(alpha,clamp(max(max(hStar.x*0.8,powder),max(hole,hangs*0.6)),0.0,1.0));
    alpha=mix(1.0,alpha,shows);
  }`;

export function crackCode(gpu: boolean) {
  const words = (source: string) =>
    surfaceCode(source, gpu)
      .replace(/UNI\((\w+)\)/g, gpu ? "uniforms.$1" : "$1")
      .replace(/ATAN/g, gpu ? "atan2" : "atan")
      .replace(/DYING/g, String(DYING_S));
  return {
    functions: words(FUNCTIONS),
    before: words(BEFORE),
    after: words(AFTER),
  };
}
