/** The light bars on the front of a battery, and the rings of a capacitor, show what it
 * holds (#1220): they burn from the bottom, amber and then red when little is left, and a
 * light runs up the capacitor rings while it charges. A level bar pulses only below the fill line. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { markPulsing, setGlowStrength } from "../glow-strength";
import type { Playback, StoreCharge } from "../orbital-motion";
import { DARK_ROOM } from "./running-dark";

export const isChargeLamp = (piece: string, material: string) =>
  material.startsWith("emit_a~power") ||
  (/^module\.fuel-tank\.t[2-5]\./.test(piece) &&
    material.startsWith("emit_g")) ||
  (piece.startsWith("module.battery.") && material.startsWith("emit_g")) ||
  (piece.startsWith("module.capacitor.") && material.startsWith("emit_a"));

/** Original cassette bars run from -168 to -10 mm in the local socket,
 * on rails 420 mm either side of centre in the large bank. Extend the
 * light across the unused half of its recess without changing the source. */
export function batteryDisplay(positions: ArrayLike<number>, twin: boolean) {
  const copy = Float32Array.from(positions);
  for (let i = 0; i < copy.length; i += 3) {
    const rail = twin ? Math.sign(copy[i]) * 0.42 : 0;
    copy[i] = rail + 2 * (copy[i] - rail + 0.089);
  }
  return copy;
}

export const LOW_CHARGE = 0.25;
export const EMPTY_CHARGE = 0.1;
const AMBER = new Color3(1, 0.3, 0),
  RED = new Color3(1, 0.01, 0.004);
/** Amber and red burn less bright than the green, or they turn pale. */
const WARNING_STRENGTH = 0.4;
/** Seconds the running light stays on one bar, and rests after the last. */
const STEP_S = 0.42,
  REST_S = 0.9;
/** Two bars, or rings, never stand closer than this. */
const GAP_M = 0.05;

/** How many of `bars` burn. Whatever is left in it keeps one alight. */
export const barsLit = (level: number, bars: number) =>
  level <= 0 ? 0 : Math.min(bars, Math.max(1, Math.round(level * bars)));

/** The bar the running light is on, above the `lit` ones. */
export function runningBar(seconds: number, lit: number, bars: number) {
  const dark = bars - lit,
    at = Math.floor((seconds % (dark * STEP_S + REST_S)) / STEP_S);
  return dark > 0 && at < dark ? lit + at : undefined;
}

/** Sorts the triangles from the bottom up and gives the first index of every bar, and the end. */
export function chargeBars(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): { indices: number[]; starts: number[] } {
  const triangles = Array.from({ length: indices.length / 3 }, (_, i) => {
    const corners = [0, 1, 2].map((c) => indices[i * 3 + c]);
    return {
      corners,
      y: corners.reduce((sum, v) => sum + positions[v * 3 + 1], 0) / 3,
    };
  }).sort((a, b) => a.y - b.y);
  const starts = triangles.flatMap(({ y }, i) =>
    !i || y - triangles[i - 1].y > GAP_M ? [i * 3] : [],
  );
  return {
    indices: triangles.flatMap((t) => t.corners),
    starts: [...starts, indices.length],
  };
}

/** Kept on `metadata.chargeBars` for whoever draws the bars in another mesh (surface/lamp-batch.ts). */
export interface ChargeBars {
  /** The first index of every bar, and the end. */
  readonly starts: readonly number[];
  /** Which bars burn. */
  readonly on: boolean[];
  /** The others, and their look. */
  readonly unlit: Mesh;
  readonly out: PBRMaterial;
}

export function storeLights(
  meshes: readonly AbstractMesh[],
  controls: Playback,
) {
  const stores = meshes.flatMap((mesh) => {
    const mount: string | undefined = mesh.metadata?.chargeLamp,
      lamp = mesh.material,
      positions = mesh.getVerticesData("position"),
      found = mesh.getIndices();
    if (
      !mount ||
      mesh.metadata?.orbitalJoint?.startsWith("power") ||
      !(mesh instanceof Mesh) ||
      !(lamp instanceof PBRMaterial) ||
      !positions ||
      !found
    )
      return [];
    const { indices, starts } = chargeBars(positions, found),
      piece = mesh.metadata.authoredStudy?.placementRanges[0].piece,
      levelBar =
        piece?.startsWith("module.fuel-tank.") ||
        piece?.startsWith("module.battery."),
      // The small lamps on the foot of a capacitor are no ring.
      foot = piece?.startsWith("module.capacitor.") ? 1 : 0;
    mesh.setIndices(indices);
    const out = lamp.clone(lamp.name + ":out"),
      unlit = mesh.clone(mesh.name + ":out");
    out.emissiveIntensity = 0;
    out.albedoColor = lamp.albedoColor.scale(0.16);
    unlit.material = out;
    unlit.metadata = { role: mesh.metadata.role };
    unlit.isVisible = false;
    mesh.onDisposeObservable.addOnce(() => {
      unlit.dispose();
      out.dispose(false, false);
    });
    markPulsing(lamp);
    const burning: boolean[] = starts.slice(1).map(() => true);
    mesh.metadata.chargeBars = {
      ...{ starts, on: burning, unlit, out },
    } satisfies ChargeBars;
    const parts = (of: Mesh) => {
      of.subMeshes = [];
      return [0, 1].map(() => {
        const part = new SubMesh(
          ...([0, 0, positions.length / 3, 0, indices.length, of, of] as const),
        );
        // Bounds of its own, those of all bars. Else a part of them is not drawn while the ship lies still.
        const { minimum, maximum } = of.getBoundingInfo();
        return part.setBoundingInfo(
          new BoundingInfo(minimum, maximum, of.getWorldMatrix()),
        );
      });
    };
    return [
      {
        mount,
        levelBar,
        lamp,
        mesh,
        unlit,
        starts,
        burning,
        foot,
        bars: starts.length - 1 - foot,
        on: parts(mesh),
        off: parts(unlit),
        own: lamp.emissiveColor.clone(),
        glass: lamp.albedoColor.clone(),
        wrote: undefined as Color3 | undefined,
        strength: lamp.emissiveIntensity,
        shown: "",
      },
    ];
  });
  if (!stores.length) return;
  let clock = 0;
  /** Says whether something looks different now. */
  return (delta: number) => {
    let changed = false;
    clock += controls.paused ? 0 : Math.min(0.1, Math.max(0, delta));
    for (const store of stores) {
      const { mount, lamp, mesh, unlit, starts, foot, bars, on, off } = store;
      const charge: StoreCharge =
          controls.state === "off" ||
          controls.supply === 0 ||
          controls.damage?.get(mount) === 1 ||
          controls.mountFaults?.get(mount) === "off"
            ? { level: 0, charging: false }
            : // Keep an unreported level gauge dark.
              (controls.charge?.get(mount) ?? {
                level: store.levelBar ? 0 : 1,
                charging: false,
              }),
        lit = barsLit(charge.level, bars),
        charging = charge.charging && !controls.paused,
        pulse =
          charging && store.levelBar && lit
            ? Math.round(3 * Math.sin(clock * 4))
            : 0,
        runner =
          charging && !store.levelBar
            ? runningBar(clock, lit, bars)
            : undefined,
        share = 1 - (1 - DARK_ROOM.screen) * (controls.darkRooms ?? 0);
      // The theme of the ship may have painted it since.
      if (!store.wrote?.equals(lamp.emissiveColor)) {
        store.own.copyFrom(lamp.emissiveColor);
        store.shown = "";
      }
      const colour =
          charge.level > LOW_CHARGE || (charge.charging && !lit)
            ? store.own
            : charge.level > EMPTY_CHARGE
              ? AMBER
              : RED,
        shown = `${lit}:${pulse}:${runner}:${share}:${colour === store.own ? "" : colour.r + colour.g}`;
      if (shown === store.shown) continue;
      store.shown = shown;
      changed = true;
      const cut = (part: SubMesh, from: number, to: number) => {
        part.indexStart = starts[from];
        part.indexCount = starts[to] - starts[from];
      };
      const top = foot + lit,
        at = foot + (runner ?? lit),
        end = foot + bars;
      cut(on[0], lit ? 0 : foot, top);
      cut(on[1], at, runner === undefined ? at : at + 1);
      cut(off[0], lit ? top : 0, at);
      cut(off[1], runner === undefined ? at : at + 1, end);
      for (let i = 0; i < end; i++)
        store.burning[i] =
          i < foot ? lit > 0 : i < top || (i === at && runner !== undefined);
      mesh.isVisible = lit > 0 || runner !== undefined;
      unlit.isVisible = lit < bars;
      lamp.emissiveColor.copyFrom(colour);
      store.wrote = colour.clone();
      // The pale green glass would wash amber and red out.
      if (colour === store.own) lamp.albedoColor.copyFrom(store.glass);
      else
        colour.scaleToRef(
          0.6 * Math.max(...store.glass.asArray()),
          lamp.albedoColor,
        );
      setGlowStrength(
        lamp,
        store.strength *
          share *
          (1 + pulse * 0.1) *
          (colour === store.own ? 1 : WARNING_STRENGTH),
      );
    }
    return changed;
  };
}
