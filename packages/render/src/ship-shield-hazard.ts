/**
 * Steady environmental loads on ship shields: star radiation, plasma storms, and thermal areas.
 * Produces small, light versions of the existing shield wave (rim + localized dome) client-side
 * without adding server writes or touching `shieldImpacts` (which drives combat music/hit audio).
 */
import { ENERGY_COLOR } from "@sidereal/content/energy-color";
import { SHIELD_OFFSET_M, shieldSectorOf } from "@sidereal/sim/combat-damage";
import type { P2 } from "@sidereal/sim/eva";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { dice } from "./ship-impacts";
import {
  Shape,
  type CombatBatch,
  type RibbonPoint,
} from "./ship-activation-batch";
import {
  frontOf,
  shieldEnvelopeOf,
  shieldTint,
  type ShieldTarget,
} from "./ship-shield-wave";

export type ShieldHazardKind = "radiation" | "plasma" | "thermal";

export interface ShieldHazardSector {
  readonly sector: number;
  /** 0..1 charge fraction when powered; 0 when unpowered or empty. */
  readonly charge: number;
}

export interface ShieldHazardLoad {
  readonly shipId: string;
  readonly kind: ShieldHazardKind;
  /** 0 at the edge and outside, 1 in the heart. */
  readonly dose: number;
  /** Load share from server hazard rules (`h.share(depth)`), 0..1. */
  readonly share: number;
  /** `performance.now()` timestamp when harm really begins (after the warning grace). */
  readonly startsAtMs: number;
  /** World XY of the radiating star (for directional hits); omitted for all-sides storms. */
  readonly sourceX?: number;
  readonly sourceY?: number;
  /** Optional 0xRRGGBB colour hint from the star's look or the storm's ambience. */
  readonly color?: number;
  /** Shield sectors of this ship. Empty or all 0 = no charged field. */
  readonly sectors: readonly ShieldHazardSector[];
  /** True while the bare hull is taking harm with no shield left. */
  readonly bare?: boolean;
}

const PLASMA_HEX = Number.parseInt(ENERGY_COLOR.plasma.slice(1), 16);
const DEFAULT_RADIATION = 0xffb44c;
const DEFAULT_THERMAL = 0xff801a;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const rgb = (c: number): readonly [number, number, number] => [
  (c >> 16) & 255,
  (c >> 8) & 255,
  c & 255,
];
const pack = (r: number, g: number, b: number) =>
  (Math.round(Math.min(255, Math.max(0, r))) << 16) |
  (Math.round(Math.min(255, Math.max(0, g))) << 8) |
  Math.round(Math.min(255, Math.max(0, b)));

function mixRgb(a: number, b: number, t: number) {
  const [ar, ag, ab] = rgb(a),
    [br, bg, bb] = rgb(b);
  return pack(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

function scaleRgb(c: number, gain: number) {
  const [r, g, b] = rgb(c);
  return pack(r * gain, g * gain, b * gain);
}

/**
 * Colours for a steady hazard hit on a shield of `strength` (0..1).
 * The ship's own shield stays recognisable (cool when full, red when low),
 * tinted by the kind of harm; plasma shifts away from cyan so cyan never sits beside magenta.
 */
export function hazardShieldColors(
  kind: ShieldHazardKind,
  strength: number,
  hint?: number,
) {
  const base = shieldTint(strength);
  if (kind === "plasma") {
    const harm = hint ?? PLASMA_HEX;
    const [r0, g0, b0] = rgb(base);
    // Pull full/high shields out of cyan toward cobalt-indigo so cyan never sits next to magenta.
    const cool = Math.max(0, (b0 - r0) / 255);
    const safeBase = pack(r0 + cool * 76, g0 * (1 - 0.52 * cool), b0);
    return {
      wave: mixRgb(safeBase, harm, 0.3),
      flash: mixRgb(harm, safeBase, 0.32),
      spark: mixRgb(harm, 0xffe0f6, 0.25),
    };
  }
  if (kind === "thermal") {
    const harm = hint ?? DEFAULT_THERMAL;
    return {
      wave: mixRgb(base, harm, 0.2),
      flash: mixRgb(harm, 0xffd080, 0.22),
      spark: mixRgb(harm, 0xffd890, 0.3),
    };
  }
  const harm = hint ?? DEFAULT_RADIATION;
  return {
    wave: mixRgb(base, harm, 0.16),
    flash: mixRgb(harm, 0xfff4d8, 0.26),
    spark: mixRgb(harm, 0xfff0cc, 0.32),
  };
}

/** Effective 0..1 visual intensity for a hazard load (quiet at the edge, vivid in the heart). */
export function hazardIntensity(
  load: Pick<ShieldHazardLoad, "kind" | "dose" | "share">,
) {
  const dose = clamp(load.dose),
    share = clamp(load.share);
  if (dose <= 0 && share <= 0) return 0;
  if (load.kind === "radiation")
    return share > 0 ? clamp(0.25 * share + 0.75 * Math.sqrt(dose)) : 0;
  return dose > 0 ? dose : share;
}

function hashSeed(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 9973;
}

/**
 * Intersects a parallel ray from `dir` (unit vector in ship-local XY toward the star)
 * at cross-section fraction `cross` (0..1) with the front (star-facing) edge of the convex rim.
 */
function starFacingPoint(
  rim: readonly P2[],
  dirX: number,
  dirY: number,
  cross: number,
): [number, number] | undefined {
  if (rim.length < 3) return;
  const perpX = -dirY,
    perpY = dirX;
  let sMin = Infinity,
    sMax = -Infinity;
  for (const [x, y] of rim) {
    const s = x * perpX + y * perpY;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
  }
  if (!(sMax > sMin)) return;
  const sTarget = sMin + (sMax - sMin) * cross;
  let bestF = -Infinity,
    hitX = 0,
    hitY = 0;
  for (let i = 0; i < rim.length; i++) {
    const [ax, ay] = rim[i]!,
      [bx, by] = rim[(i + 1) % rim.length]!;
    const sa = ax * perpX + ay * perpY,
      sb = bx * perpX + by * perpY;
    if ((sa <= sTarget && sb >= sTarget) || (sb <= sTarget && sa >= sTarget)) {
      const span = sb - sa,
        u = Math.abs(span) > 1e-6 ? clamp((sTarget - sa) / span) : 0.5,
        x = ax + (bx - ax) * u,
        y = ay + (by - ay) * u,
        f = x * dirX + y * dirY;
      if (f > bestF) {
        bestF = f;
        hitX = x;
        hitY = y;
      }
    }
  }
  return bestF > -Infinity ? [hitX, hitY] : undefined;
}

type Envelope = ReturnType<typeof shieldEnvelopeOf>;
type Loop = Envelope["entry"]["loops"][number];

function snapToLoop(loop: Loop, localX: number, localY: number) {
  let d = Infinity,
    origin = 0,
    hitX = localX,
    hitY = localY,
    nx = 0,
    ny = 1;
  const { points } = loop;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!,
      next = points[(i + 1) % points.length]!,
      dx = next.x - p.x,
      dy = next.y - p.y,
      size2 = dx * dx + dy * dy || 1,
      u = clamp(((localX - p.x) * dx + (localY - p.y) * dy) / size2),
      x = p.x + dx * u,
      y = p.y + dy * u,
      error = (x - localX) ** 2 + (y - localY) ** 2;
    if (error < d) {
      d = error;
      origin = p.distance + Math.sqrt(size2) * u;
      hitX = x;
      hitY = y;
      nx = p.nx + (next.nx - p.nx) * u;
      ny = p.ny + (next.ny - p.ny) * u;
    }
  }
  const len = Math.hypot(nx, ny) || 1;
  return { origin, hitX, hitY, nx: nx / len, ny: ny / len };
}

function pointAtDistance(loop: Loop, targetDistance: number) {
  const { points, length } = loop;
  const target = ((targetDistance % length) + length) % length;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!,
      next = points[(i + 1) % points.length]!,
      nextDist = i + 1 === points.length ? length : next.distance;
    if (target >= p.distance && target <= nextDist) {
      const span = nextDist - p.distance || 1,
        u = clamp((target - p.distance) / span),
        nx = p.nx + (next.nx - p.nx) * u,
        ny = p.ny + (next.ny - p.ny) * u,
        len = Math.hypot(nx, ny) || 1;
      return {
        origin: target,
        hitX: p.x + (next.x - p.x) * u,
        hitY: p.y + (next.y - p.y) * u,
        nx: nx / len,
        ny: ny / len,
      };
    }
  }
  const p = points[0]!;
  return { origin: 0, hitX: p.x, hitY: p.y, nx: p.nx, ny: p.ny };
}

interface HazardPulse {
  root: TransformNode;
  ship: string;
  loop: Loop;
  spans: readonly P2[][];
  origin: number;
  hitX: number;
  hitY: number;
  roof: number;
  start: number;
  durationMs: number;
  reach: number;
  width: number;
  power: number;
  waveTint: number;
  domeTint: number;
  domeDiameter: number;
  hasDome: boolean;
  flashTint: number;
  flashRadius: number;
  flashPower: number;
}

interface HullSpark {
  root: TransformNode;
  ship: string;
  localX: number;
  localY: number;
  nx: number;
  ny: number;
  roof: number;
  start: number;
  durationMs: number;
  colour: number;
  seed: number;
  count: number;
}

/** Minimum gap (ms) between dome ripples so large-area changes stay strictly below 3/s. */
const DOME_MIN_GAP_MS = 520;
const MAX_SPARKS = 6;

const blank = (): RibbonPoint => ({
  x: 0,
  z: 0,
  nx: 0,
  nz: 0,
  distance: 0,
  energy: 0,
});

function writeRibbonPoint(
  out: RibbonPoint,
  rootX: number,
  rootZ: number,
  c: number,
  s: number,
  px: number,
  py: number,
  nx: number,
  ny: number,
  distance: number,
  path: number,
  radius: number,
  width: number,
  fade: number,
  t: number,
  spanScale: number,
) {
  const phase = (path - radius) / width;
  const front = Math.max(0, 1 - Math.abs(phase));
  const echo = Math.max(0, 1 - Math.abs(phase + 1.55));
  const near = Math.max(0, 1 - path / (width * 1.9));
  const wake = phase < 0 ? Math.max(0, 1 + phase / 3.8) : front;
  const strong =
    fade *
    (front * front * 0.85 +
      echo * echo * 0.3 +
      wake * wake * 0.28 +
      near * near * (1 - t) * 0.72);
  const intensity = strong / (1 + 0.45 * strong);
  const span = (0.68 + 0.42 * front) * spanScale;
  out.x = rootX + c * px - s * py;
  out.z = rootZ - s * px - c * py;
  out.nx = span * (c * nx - s * ny);
  out.nz = span * (-s * nx - c * ny);
  out.energy = intensity;
  out.distance = distance;
}

export function createShieldHazardWaves() {
  const clocks = new Map<string, { nextAt: number; seed: number }>();
  const pulses: HazardPulse[] = [];
  const sparks: HullSpark[] = [];
  let a = blank(),
    b = blank(),
    lastDomeAt = -Infinity;

  return {
    get busy() {
      return pulses.length > 0 || sparks.length > 0;
    },
    update(
      loads: readonly ShieldHazardLoad[],
      resolve: (id: string) => ShieldTarget | undefined,
      frameX: number,
      frameY: number,
      now: number,
      batch: CombatBatch,
      scale: number,
      reduced: boolean,
      calm: boolean,
      pieces: number,
      cabinShip?: string,
    ) {
      if (!loads.length && !pulses.length && !sparks.length) {
        if (clocks.size) clocks.clear();
        return;
      }
      const gentle = reduced || calm;
      // Low (pieces = 0.4) still spawns fewer waves, never none.
      const rateScale =
        Math.max(0.42, Math.min(1, pieces || 1)) * (gentle ? 0.55 : 1);
      const maxPulses = pieces <= 0.45 ? 2 : pieces <= 0.75 ? 3 : 4;

      // Clean clocks for hazards no longer active.
      if (clocks.size > loads.length) {
        for (const key of clocks.keys()) {
          if (!loads.some((l) => `${l.shipId}|${l.kind}` === key))
            clocks.delete(key);
        }
      }

      for (const load of loads) {
        const level = hazardIntensity(load);
        if (level <= 0.005 || now < load.startsAtMs) continue;
        const target = resolve(load.shipId);
        if (!target || target.root.isDisposed()) continue;

        const key = `${load.shipId}|${load.kind}`;
        let clock = clocks.get(key);
        if (!clock) {
          const seed = hashSeed(key) + 1;
          clock = {
            seed,
            // First sparkle appears quickly once harm begins so the player notices immediately.
            nextAt: now + 40 + 180 * dice(seed * 13.7),
          };
          clocks.set(key, clock);
        }
        if (now < clock.nextAt) continue;

        // Mean interval: quiet at edge (~1800 ms), brisk in heart (~260 ms on High).
        const baseInterval = 260 + 1540 * (1 - level) ** 1.45;
        const minInterval = gentle ? 680 : 180;
        const meanInterval = Math.max(minInterval, baseInterval / rateScale);
        clock.seed += 1;
        const jitter = 0.55 + 0.9 * dice(clock.seed * 17.3 + 5);
        // Never burst after a paused tab or frame hitch.
        clock.nextAt = Math.max(now, clock.nextAt) + meanInterval * jitter;
        if (clock.nextAt < now + minInterval * 0.5)
          clock.nextAt = now + meanInterval * jitter;

        const { local, model, entry } = shieldEnvelopeOf(
          target,
          SHIELD_OFFSET_M,
        );
        const loop = entry.loops[0];
        if (!loop) continue;

        // Pick contact point on the rim.
        const rPlace = dice(clock.seed * 31.7 + 11);
        let contact:
          | {
              origin: number;
              hitX: number;
              hitY: number;
              nx: number;
              ny: number;
            }
          | undefined;
        if (
          load.kind === "radiation" &&
          load.sourceX !== undefined &&
          load.sourceY !== undefined
        ) {
          const shipWx = frameX + target.root.position.x,
            shipWy = frameY - target.root.position.z,
            wx = load.sourceX - shipWx,
            wy = load.sourceY - shipWy,
            dist = Math.hypot(wx, wy);
          if (dist > 1e-3) {
            const c = Math.cos(target.root.rotation.y),
              s = Math.sin(target.root.rotation.y),
              // World vector (wx, wy) -> ship-local XY via R(-yaw).
              dirX = (c * wx + s * wy) / dist,
              dirY = (-s * wx + c * wy) / dist,
              hit = starFacingPoint(loop.rim, dirX, dirY, 0.08 + 0.84 * rPlace);
            if (hit) contact = snapToLoop(loop, hit[0], hit[1]);
          }
        }
        contact ??= pointAtDistance(loop, rPlace * loop.length);

        const hasAnyCharge = load.sectors.some((s) => s.charge > 0.001);
        if (hasAnyCharge) {
          const sec = shieldSectorOf([contact.hitX, contact.hitY]);
          const sectorRow = load.sectors.find((s) => s.sector === sec);
          const charge = sectorRow?.charge ?? 0;
          if (charge <= 0.001) continue;

          const colors = hazardShieldColors(load.kind, charge, load.color);
          const diameter = Math.max(1, 2 * model.radiusM);
          const hasDome =
            !local &&
            !gentle &&
            load.shipId !== cabinShip &&
            entry.spans.length > 0 &&
            now - lastDomeAt >= DOME_MIN_GAP_MS;
          if (hasDome) lastDomeAt = now;

          if (pulses.length >= maxPulses) pulses.shift();
          pulses.push({
            root: target.root,
            ship: load.shipId,
            loop,
            spans: hasDome ? entry.spans : [],
            origin: contact.origin,
            hitX: contact.hitX,
            hitY: contact.hitY,
            roof: entry.roof,
            start: now,
            durationMs: gentle ? 440 : 680 + 260 * level,
            reach: Math.min(
              loop.length * (0.14 + 0.14 * level),
              Math.max(4.5, model.radiusM * (0.7 + 0.5 * level)),
            ),
            width: Math.max(0.85, frontOf(loop.length) * 0.72),
            power: gentle ? 0.28 + 0.28 * level : 0.38 + 0.52 * level,
            waveTint: colors.wave,
            domeTint: scaleRgb(colors.wave, 0.44 + 0.32 * level),
            domeDiameter: diameter * (0.48 + 0.24 * level),
            hasDome,
            flashTint: colors.flash,
            flashRadius: (0.58 + 0.42 * level) * Math.min(2, scale),
            flashPower: gentle ? 0.12 : 0.36 + 0.32 * level,
          });
        } else if (load.bare && load.shipId !== cabinShip) {
          // Shield is gone: a few small exterior hull sparks where harm strikes the hull.
          const colors = hazardShieldColors(load.kind, 0, load.color);
          if (sparks.length >= MAX_SPARKS) sparks.shift();
          sparks.push({
            root: target.root,
            ship: load.shipId,
            localX: contact.hitX - contact.nx * SHIELD_OFFSET_M,
            localY: contact.hitY - contact.ny * SHIELD_OFFSET_M,
            nx: contact.nx,
            ny: contact.ny,
            roof: entry.roof - SHIELD_OFFSET_M,
            start: now,
            durationMs: gentle ? 280 : 340 + 140 * level,
            colour: colors.spark,
            seed: clock.seed,
            count: pieces <= 0.45 ? 2 : gentle ? 2 : 3 + Math.round(level),
          });
        }
      }

      // Draw active small shield waves.
      for (let k = pulses.length - 1; k >= 0; k--) {
        const pulse = pulses[k]!;
        const t = (now - pulse.start) / pulse.durationMs;
        if (
          t >= 1 ||
          pulse.root.isDisposed() ||
          resolve(pulse.ship)?.root !== pulse.root
        ) {
          pulses.splice(k, 1);
          continue;
        }
        if (t < 0) continue;

        const { root, loop, origin, width } = pulse;
        const c = Math.cos(root.rotation.y),
          s = Math.sin(root.rotation.y);

        if (pulse.hasDome && !gentle && pulse.ship !== cabinShip) {
          for (const span of pulse.spans) {
            batch.shieldSurface(
              span,
              pulse.roof,
              root.position.x,
              root.position.z,
              c,
              s,
              pulse.hitX,
              pulse.hitY,
              pulse.domeDiameter,
              pulse.domeTint,
              t,
            );
          }
        }

        const radius = gentle ? 0 : t * pulse.reach;
        const fade = (1 - t * t) * pulse.power;
        const { points, length } = loop;
        const cutoff = radius + width * 2.5;
        const spanScale = Math.min(2.2, scale);
        const rx = root.position.x,
          rz = root.position.z;
        let prevPath = Infinity,
          drawing = false;

        for (let i = 0; i <= points.length; i++) {
          const p = points[i % points.length]!,
            distance = i === points.length ? length : p.distance,
            d = Math.abs(distance - origin),
            path = Math.min(d, length - d);
          if (path > cutoff && prevPath > cutoff) {
            prevPath = path;
            drawing = false;
            continue;
          }
          if (!drawing && i > 0) {
            const o = points[i - 1]!;
            writeRibbonPoint(
              a,
              rx,
              rz,
              c,
              s,
              o.x,
              o.y,
              o.nx,
              o.ny,
              o.distance,
              prevPath,
              radius,
              width,
              fade,
              t,
              spanScale,
            );
            drawing = true;
          }
          if (drawing && i > 0) {
            const o = points[i - 1]!;
            const u = (radius - prevPath) / (path - prevPath || 1);
            if (u > 0.001 && u < 0.999) {
              writeRibbonPoint(
                b,
                rx,
                rz,
                c,
                s,
                o.x + (p.x - o.x) * u,
                o.y + (p.y - o.y) * u,
                o.nx + (p.nx - o.nx) * u,
                o.ny + (p.ny - o.ny) * u,
                o.distance + (distance - o.distance) * u,
                radius,
                radius,
                width,
                fade,
                t,
                spanScale,
              );
              batch.ribbon(Shape.Shield, pulse.roof, a, b, pulse.waveTint);
              const tmp = a;
              a = b;
              b = tmp;
            }
          }
          writeRibbonPoint(
            b,
            rx,
            rz,
            c,
            s,
            p.x,
            p.y,
            p.nx,
            p.ny,
            distance,
            path,
            radius,
            width,
            fade,
            t,
            spanScale,
          );
          if (drawing)
            batch.ribbon(Shape.Shield, pulse.roof, a, b, pulse.waveTint);
          const tmp = a;
          a = b;
          b = tmp;
          drawing = true;
          prevPath = path;
        }

        // Small contact sparkle at the exact hit spot (no big flash).
        const flashIntensity = (1 - t) ** 3 * pulse.flashPower;
        if (flashIntensity > 0.004) {
          const fx = root.position.x + c * pulse.hitX - s * pulse.hitY;
          const fz = root.position.z - s * pulse.hitX - c * pulse.hitY;
          batch.flash(
            fx,
            pulse.roof,
            fz,
            pulse.flashRadius,
            pulse.flashTint,
            flashIntensity,
          );
        }
      }

      // Draw sparse bare-hull sparks when shield charge is gone.
      for (let k = sparks.length - 1; k >= 0; k--) {
        const sp = sparks[k]!;
        const t = (now - sp.start) / sp.durationMs;
        if (
          t >= 1 ||
          sp.ship === cabinShip ||
          sp.root.isDisposed() ||
          resolve(sp.ship)?.root !== sp.root
        ) {
          sparks.splice(k, 1);
          continue;
        }
        const c = Math.cos(sp.root.rotation.y),
          s = Math.sin(sp.root.rotation.y),
          wx = sp.root.position.x + c * sp.localX - s * sp.localY,
          wz = sp.root.position.z - s * sp.localX - c * sp.localY,
          outX = c * sp.nx - s * sp.ny,
          outZ = -s * sp.nx - c * sp.ny,
          baseAng = Math.atan2(outX, outZ),
          sScale = Math.min(2, scale);
        if (!gentle && t < 0.45) {
          batch.flash(
            wx,
            sp.roof,
            wz,
            0.38 * sScale,
            sp.colour,
            (1 - t / 0.45) ** 2 * 0.36,
          );
        }
        for (let i = 0; i < sp.count; i++) {
          const h = dice(sp.seed * 41 + i * 19),
            g = dice(sp.seed * 23 + i * 7),
            v = t / (0.65 + 0.35 * h);
          if (v >= 1) continue;
          const ang = baseAng + (g - 0.5) * 1.45,
            dx = Math.sin(ang),
            dz = Math.cos(ang),
            far = (0.7 + 1.15 * h) * sScale,
            d = far * (1 - (1 - v) ** 2),
            tail = Math.min(d, 0.42 * far * (1 - v));
          batch.strip(
            Shape.Tracer,
            wx + dx * (d - tail),
            sp.roof,
            wz + dz * (d - tail),
            dx,
            dz,
            tail,
            0.055 * sScale,
            sp.colour,
            0.95 * (1 - v),
          );
        }
      }
    },
  };
}
