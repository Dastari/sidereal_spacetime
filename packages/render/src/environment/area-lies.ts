/**
 * Where the fog of areas lies round the ship: a small map of its density that stays fixed to the system. From far
 * out a bank is seen lying in space before the ship is in it, and on the way out one sees where it ends. A few
 * places are asked in each picture, so a jump fills it within a second.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import type { prepareFogDensity } from "@sidereal/sim/ambience";

/** Places along each side, and metres between them: the furthest view and a bit more. */
export const LIES_CELLS = 48,
  LIES_STEP_M = 72;
const SPAN_M = LIES_CELLS * LIES_STEP_M,
  A_PICTURE = 128;
const wrap = (n: number) => ((n % LIES_CELLS) + LIES_CELLS) % LIES_CELLS;

/** What draws the fog from far out reads of it. */
export interface AreaLies {
  readonly map?: RawTexture;
  readonly where: Vector4;
}
export function createAreaLies(scene: Scene) {
  const count = LIES_CELLS ** 2,
    pixels = new Uint8Array(count),
    /** For which place each point was asked. */
    askedX = new Int32Array(count).fill(-(2 ** 31)),
    askedY = new Int32Array(count).fill(-(2 ** 31)),
    /** Where the middle of the map is, in turns of it, the thickest density in it, and 1 / its size. */
    where = new Vector4(0, 0, 0, 1 / SPAN_M);
  let map: RawTexture | undefined,
    next = 0,
    forX = NaN,
    forY = NaN,
    /** Points that were not looked at since the ship went on. */
    toAsk = 0,
    thickest: { density: number; x: number; y: number } | undefined;
  return {
    where,
    get map() {
      return map;
    },
    /** Where the thickest fog in view lies: what it looks like is asked there. */
    get thickest() {
      return thickest;
    },
    forget() {
      askedX.fill(-(2 ** 31));
      forX = NaN;
      pixels.fill(0);
      thickest = undefined;
      where.z = 0;
    },
    /** How much thicker the fog gets with each metre to the east and to the north, as a share of what is here. */
    slope(
      x: number,
      y: number,
      at: ReturnType<typeof prepareFogDensity>,
    ): [number, number] {
      const off = LIES_STEP_M / 2,
        here = (dx: number, dy: number) =>
          at({ x: x + dx, y: y + dy, height: 0 }),
        share = 1 / (2 * off * Math.max(0.02, here(0, 0)));
      return [
        (here(off, 0) - here(-off, 0)) * share,
        (here(0, off) - here(0, -off)) * share,
      ];
    },
    update(x: number, y: number, at: ReturnType<typeof prepareFogDensity>) {
      const midX = Math.round(x / LIES_STEP_M),
        midY = Math.round(y / LIES_STEP_M),
        half = LIES_CELLS / 2;
      if (midX !== forX || midY !== forY) toAsk = count;
      forX = midX;
      forY = midY;
      let changed = false;
      for (let left = A_PICTURE; toAsk > 0 && left > 0; toAsk--) {
        const i = next;
        next = (next + 1) % count;
        // The place nearest to the ship that this point stands for.
        const cx = midX - half + wrap((i % LIES_CELLS) - midX + half),
          cy = midY - half + wrap(Math.floor(i / LIES_CELLS) - midY + half);
        if (askedX[i] === cx && askedY[i] === cy) continue;
        askedX[i] = cx;
        askedY[i] = cy;
        left--;
        const density = at({
            x: cx * LIES_STEP_M,
            y: cy * LIES_STEP_M,
            height: 0,
          }),
          value = Math.round(Math.min(1, density) * 255);
        if (pixels[i] !== value) ((pixels[i] = value), (changed = true));
      }
      if (changed) {
        let best = 0,
          most = 0;
        // Of two that are alike the nearer one, or it would change as the ship flies along.
        pixels.forEach((value, i) => {
          if (!value) return;
          const off = Math.hypot(askedX[i]! - midX, askedY[i]! - midY),
            much = value * (1 - off / LIES_CELLS);
          if (much > most) ((most = much), (best = i));
        });
        thickest = most
          ? {
              density: pixels[best]! / 255,
              x: askedX[best]! * LIES_STEP_M,
              y: askedY[best]! * LIES_STEP_M,
            }
          : undefined;
        if (map) map.update(pixels);
        else {
          map = new RawTexture(
            pixels,
            LIES_CELLS,
            LIES_CELLS,
            Constants.TEXTUREFORMAT_R,
            scene,
            false,
            false,
            Texture.BILINEAR_SAMPLINGMODE,
          );
          map.name = "area-lies";
          map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
        }
      }
      // A point of the picture lies in the middle of its square.
      const turn = (v: number) => {
        const t = (v / LIES_STEP_M + 0.5) / LIES_CELLS;
        return t - Math.floor(t);
      };
      where.set(turn(x), turn(y), thickest?.density ?? 0, 1 / SPAN_M);
    },
    dispose: () => map?.dispose(),
  };
}

/** The fog that is drawn from outside: that of the ship once it is in it, before that the one it sees. It never
 * changes in one step. */
export function createSeenFog() {
  let now: AmbienceFog | undefined;
  return (
    own: AmbienceFog,
    other: AmbienceFog | undefined,
    dtS: number,
  ): AmbienceFog | undefined => {
    const goal = own.density > 0.002 ? own : other;
    if (!goal) return (now = undefined);
    const share = now ? 1 - Math.exp(-dtS / 0.8) : 1,
      from = now ?? goal,
      num = (a: number, b: number) => a + (b - a) * share,
      rgb = (a: AmbienceFog["color"], b: AmbienceFog["color"]) =>
        [num(a[0], b[0]), num(a[1], b[1]), num(a[2], b[2])] as const;
    return (now = {
      ...goal,
      color: rgb(from.color, goal.color),
      glow: rgb(from.glow, goal.glow),
      reachM: num(from.reachM, goal.reachM),
      clearM: num(from.clearM, goal.clearM),
      lanes: num(from.lanes, goal.lanes),
      scaleM: num(from.scaleM, goal.scaleM),
    });
  };
}
