/**
 * What moves the fog of an area. Ships, engines, missiles, shots and blasts say where they are in each picture
 * they are drawn in; the flow of the fog (`fog-flow.ts`) takes it with its next step. Only what is drawn says
 * something, so the fog never tells of anything the player does not see. Without fog nobody is asked.
 *
 * Places are metres in the star system. In a source the second axis is that of the scene: south is positive.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabBounds,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

/** The most sources of one step. The first to go are the weakest. */
export const FOG_SOURCES = 28;
/** Only the nearest rocks part the stream. */
const FOG_ROCKS = 8;

/** One soft shape in the fog: a line with a radius. Metres and seconds, from the middle of the field. */
export interface FogSource {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Where it carries the fog, and how it turns round its middle (radians a second). */
  vx: number;
  vz: number;
  spin: number;
  /** How firmly it does so, 0 to 1. */
  grip: number;
  radius: number;
  /** Metres a second away from the line. */
  push: number;
  /** 0 to 1: glows, as behind an engine. */
  heat: number;
  /** 0 to 1: nothing is left where it is. */
  sink: number;
}
export interface FogHull {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  readonly lengthM: number;
  readonly widthM: number;
}
/** In its plan a ship lies along x. */
const sizes = new WeakMap<
  ShipPrefabDocumentV1,
  { lengthM: number; widthM: number }
>();
/** A ship as it is drawn. `at` is where the scene stands in the system. */
export function fogHull(
  id: string,
  doc: ShipPrefabDocumentV1,
  root: TransformNode,
  at: { x: number; y: number },
): FogHull {
  let size = sizes.get(doc);
  if (!size) {
    const [x0, y0, x1, y1] = prefabBounds(doc.volumes.map(volumeGeometry));
    sizes.set(doc, (size = { lengthM: x1 - x0, widthM: y1 - y0 }));
  }
  const { x, z } = root.position;
  return { id, x: at.x + x, y: at.y - z, heading: root.rotation.y, ...size };
}
/** Shots and missiles: their way since the last step. */
export interface FogTrail {
  readonly radius: number;
  readonly push: number;
  readonly sink: number;
}
export const MISSILE_TRAIL: FogTrail = { radius: 2.6, push: 12, sink: 1 };
export const SHOT_TRAIL: FogTrail = { radius: 1.5, push: 6, sink: 0.5 };
export const SHELL_TRAIL: FogTrail = { radius: 2, push: 8, sink: 0.7 };
export const RAIL_TRAIL: FogTrail = { radius: 2.6, push: 14, sink: 1 };
/** A blast pushes for this long. */
const BLAST_S = 0.16;
/** A hull carries the fog beside it with this share of its speed, and never faster than that. */
const CARRY = 0.36,
  CARRY_MS = 34;

export interface FogStir {
  readonly on: boolean;
  /** Said once in each picture by something that flies: its way is what lies between. */
  trail(key: object | string, x: number, y: number, how: FogTrail): void;
  /** A beam or a slug that is there from one end to the other at once. */
  line(ax: number, ay: number, bx: number, by: number, how: FogTrail): void;
  blast(
    x: number,
    y: number,
    radius: number,
    strength: number,
    to?: { x: number; y: number },
  ): void;
  /** An engine: scene metres from the own ship, where it blows to and how fast. */
  jet(
    x: number,
    z: number,
    toX: number,
    toZ: number,
    radius: number,
    speed: number,
    heat: number,
  ): void;
  /** All that happened since the last step, seen from the middle of the field. */
  take(
    dt: number,
    middle: { x: number; y: number },
    own: { x: number; y: number },
    hulls: readonly FogHull[],
    rocks: readonly { x: number; y: number; radius: number }[],
    wind: { x: number; z: number },
  ): readonly FogSource[];
  /** Without fog all is forgotten. */
  set(on: boolean): void;
}
interface Flying {
  x: number;
  y: number;
  toX: number;
  toY: number;
  how: FogTrail;
  said: boolean;
  /** Steps since it was last drawn: two steps may fall into one picture. */
  unsaid: number;
}
interface Blast {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  radius: number;
  strength: number;
  left: number;
}
const still = {
  ...{ vx: 0, vz: 0, spin: 0, grip: 0, push: 0, heat: 0, sink: 0 },
};
/** How much is seen of a source: what decides which ones stay. */
const weight = (s: FogSource) =>
  s.radius * (1 + s.push + s.sink * 6 + s.grip * (4 + Math.hypot(s.vx, s.vz)));

function create(): FogStir {
  let on = false,
    seconds = 0;
  const flying = new Map<object | string, Flying>(),
    hullWas = new Map<string, { x: number; y: number; heading: number }>();
  let lines: (Omit<Blast, "strength" | "left"> & { how: FogTrail })[] = [],
    blasts: Blast[] = [],
    jets: Parameters<FogStir["jet"]>[] = [];
  return {
    get on() {
      return on;
    },
    set(next) {
      if (on && !next) {
        flying.clear();
        hullWas.clear();
        lines = [];
        blasts = [];
        jets = [];
      }
      on = next;
    },
    trail(key, x, y, how) {
      if (!on) return;
      const known = flying.get(key);
      if (known) Object.assign(known, { toX: x, toY: y, how, said: true });
      else
        flying.set(key, {
          ...{ x, y, toX: x, toY: y, how },
          ...{ said: true, unsaid: 0 },
        });
    },
    line(ax, ay, bx, by, how) {
      if (on) lines.push({ ax, ay, bx, by, radius: how.radius, how });
    },
    blast(x, y, radius, strength, to) {
      if (!on || !(radius > 0) || !(strength > 0)) return;
      blasts.push({
        ...{ ax: x, ay: y, bx: to?.x ?? x, by: to?.y ?? y },
        ...{ radius, strength, left: BLAST_S },
      });
      if (blasts.length > FOG_SOURCES) blasts.shift();
    },
    jet(...said) {
      if (on) jets.push(said);
    },
    take(dt, middle, own, hulls, rocks, wind) {
      seconds = (seconds + dt) % 1000;
      const out: FogSource[] = [],
        X = (x: number) => x - middle.x,
        // The scene has north at -z.
        Z = (y: number) => middle.y - y;
      for (const h of hulls) {
        const was = hullWas.get(h.id);
        hullWas.set(h.id, { x: h.x, y: h.y, heading: h.heading });
        let vx = was ? (h.x - was.x) / dt : 0,
          vz = was ? (was.y - h.y) / dt : 0,
          turn = was ? h.heading - was.heading : 0;
        const speed = Math.hypot(vx, vz);
        // It was put there, it did not fly.
        if (speed > 1500) vx = vz = turn = 0;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt;
        const carry =
            Math.min(CARRY, CARRY_MS / Math.max(1, speed)) *
            (speed > 1500 ? 0 : 1),
          half = Math.max(0, h.lengthM / 2 - h.widthM / 2),
          ahead = { x: -Math.sin(h.heading), z: -Math.cos(h.heading) },
          moves = Math.min(1, speed / 25);
        out.push({
          ...still,
          ...{ ax: X(h.x) - ahead.x * half, az: Z(h.y) - ahead.z * half },
          ...{ bx: X(h.x) + ahead.x * half, bz: Z(h.y) + ahead.z * half },
          ...{ vx: vx * carry, vz: vz * carry },
          // A heading that grows turns the bow from north to west.
          spin: 0 - Math.max(-1.2, Math.min(1.2, turn)),
          grip: 0.2 + 0.5 * moves,
          radius: h.widthM / 2 + 2.5,
          push: 1.2 + 4.3 * moves,
          sink: 0.05 + 0.11 * moves,
        });
        // The fog behind a stern swings from side to side: whirls come off it in turn.
        const swing =
          Math.sin(seconds * 8.2 + h.lengthM) * 10 * Math.min(1, speed / 40);
        if (speed > 6)
          out.push({
            ...still,
            ...{ ax: X(h.x) - ahead.x * (half + h.widthM * 0.6) },
            ...{ az: Z(h.y) - ahead.z * (half + h.widthM * 0.6) },
            ...{ bx: X(h.x) - ahead.x * (half + h.widthM * 0.9) },
            ...{ bz: Z(h.y) - ahead.z * (half + h.widthM * 0.9) },
            ...{ vx: vx * carry - ahead.z * swing },
            ...{ vz: vz * carry + ahead.x * swing },
            ...{ grip: 0.5, radius: h.widthM * 0.65 },
          });
      }
      for (const id of hullWas.keys())
        if (!hulls.some((h) => h.id === id)) hullWas.delete(id);
      for (const [x, z, toX, toZ, radius, speed, heat] of jets) {
        const dx = toX - x,
          dz = toZ - z,
          far = Math.hypot(dx, dz) || 1,
          offX = X(own.x),
          offZ = Z(own.y);
        out.push({
          ...still,
          ...{ ax: x + offX, az: z + offZ, bx: toX + offX, bz: toZ + offZ },
          ...{ vx: (dx / far) * speed, vz: (dz / far) * speed },
          ...{ grip: 0.55, radius, push: 1.5, heat, sink: 0.05 * heat },
        });
      }
      jets = [];
      for (const [key, f] of flying) {
        if (!f.said) {
          if (++f.unsaid > 4) flying.delete(key);
          continue;
        }
        f.unsaid = 0;
        const { how } = f,
          // A long gap was not flown through, it was not seen.
          jump = Math.hypot(f.toX - f.x, f.toY - f.y) > 120;
        out.push({
          ...still,
          ...{ ax: X(jump ? f.toX : f.x), az: Z(jump ? f.toY : f.y) },
          ...{ bx: X(f.toX), bz: Z(f.toY) },
          ...{ radius: how.radius, push: how.push, sink: how.sink, heat: 0.5 },
        });
        f.x = f.toX;
        f.y = f.toY;
        f.said = false;
      }
      for (const { ax, ay, bx, by, how } of lines)
        out.push({
          ...still,
          ...{ ax: X(ax), az: Z(ay), bx: X(bx), bz: Z(by) },
          ...{ radius: how.radius, push: how.push, sink: how.sink, heat: 0.4 },
        });
      lines = [];
      for (const b of blasts) {
        const now = b.left / BLAST_S;
        out.push({
          ...still,
          ...{ ax: X(b.ax), az: Z(b.ay), bx: X(b.bx), bz: Z(b.by) },
          radius: b.radius * (1.15 - 0.35 * now),
          push: 46 * b.strength * now,
          sink: Math.min(1, 1.1 * b.strength),
          heat: 0.9 * b.strength * now,
        });
        b.left -= dt;
      }
      blasts = blasts.filter((b) => b.left > 0);
      const speed = Math.hypot(wind.x, wind.z);
      // The fog drifts, a rock does not: it comes against the stream.
      if (speed > 0.05)
        for (const r of [...rocks]
          .sort(
            (a, b) =>
              Math.hypot(X(a.x), Z(a.y)) -
              a.radius -
              Math.hypot(X(b.x), Z(b.y)) +
              b.radius,
          )
          .slice(0, FOG_ROCKS))
          out.push({
            ...still,
            ...{ ax: X(r.x), az: Z(r.y), bx: X(r.x), bz: Z(r.y) },
            ...{ vx: -wind.x, vz: -wind.z, grip: 0.35 },
            radius: r.radius + 1.5,
          });
      const reach = 190,
        near = out.filter(
          (s) =>
            Math.min(Math.hypot(s.ax, s.az), Math.hypot(s.bx, s.bz)) <
            reach + s.radius,
        );
      return near.length > FOG_SOURCES
        ? near.sort((a, b) => weight(b) - weight(a)).slice(0, FOG_SOURCES)
        : near;
    },
  };
}
const all = new WeakMap<Scene, FogStir>();
export function fogStir(scene: Scene): FogStir {
  let stir = all.get(scene);
  if (!stir) all.set(scene, (stir = create()));
  return stir;
}
