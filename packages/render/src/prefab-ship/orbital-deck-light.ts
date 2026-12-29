import {
  lampShadow,
  inLampShadow,
  type LampWall,
  type LampShadow,
} from "../lamp-walls";
import { roomLightingIndex } from "./pressure-light";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { Playback } from "../orbital-motion";
import { bindCabinBounce } from "./orbital-bounce";
import { prefabToShipLocal } from "./frames";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PrefabRoom, ShipThemeId } from "@sidereal/content/ship-prefab";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { AuthoredRange } from "./wayfarer-authored-study";

type Surface = {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  top: number;
  wall: boolean;
};
export type CabinLamp = {
  x: number;
  y: number;
  z: number;
  channel: "emit_a" | "emit_b" | "screen";
  power: number;
  direction?: [number, number];
};
type Lamp = CabinLamp & { shadow?: LampShadow };
const floor = G.deck.floorTopTexels * TEXEL;
const ours = new WeakSet<Mesh>();
// The glass in the authored kit is blue across paint schemes.
const glass = [0.02, 0.56, 1];
// Both the freestanding and fitted variants have fixed frames. Animated
// instrument traces and machinery retain their own materials and timing.
const bunk = (piece: string) =>
  piece === "prop.props_quarters.bunk_bed" || piece === "module.crew-bunk.sm";

// Crews use the faction signal hue as a dye, never as an emissive finish.
// Keep the medical cross, linen and safety markings at their authored colours.
export function berthDye(name: string, signal: readonly number[]) {
  const binding = name === "x_quarters_blue_fold";
  if (!binding && name !== "fabric_blue") return;
  return signal.map((v) => (binding ? 0.125 : 0.012) + 0.48 * v * v);
}

/** Meshes of the one surface material (#2969) hold many paints and say themselves how light falls on them. */
const paintName = (mesh: Mesh): string =>
  mesh.metadata?.surface?.light ?? mesh.material?.name ?? "";
const linen = new Set([
  "solid-linen",
  "fabric_blue",
  "fabric_white",
  "x_quarters_mattress",
  "x_quarters_blue_fold",
  "x_lounge_can_red",
]);

/** Pieces inside a room that take part in its light. Machines do not. */
const isRoomFitting = (piece: string) =>
  piece.startsWith("prop.props_") ||
  piece === "medical.infusion" ||
  piece.startsWith("module.console.") ||
  piece === "module.crew-bunk.sm";

/** Where the feet of machines are, for the shade below them. */
function standing(
  mesh: Mesh,
  ranges: readonly AuthoredRange[],
  into: Map<string, Surface>,
) {
  const own = ranges.filter(
    (r) =>
      r.indexCount &&
      r.object.startsWith("mount:") &&
      !isRoomFitting(r.piece) &&
      !/^(wall|floor|roof|hull|glass)$/.test(r.role),
  );
  if (!own.length) return;
  const at = mesh.getVerticesData("position"),
    indices = mesh.getIndices();
  if (!at || !indices) return;
  for (const { object, indexStart, indexCount } of own) {
    let s = into.get(object);
    for (let j = indexStart; j < indexStart + indexCount; j++) {
      const i = indices[j]! * 3,
        y = at[i + 1]!;
      if (y < floor - 0.05 || y > floor + 0.19) continue;
      const [x, z] = [at[i]!, at[i + 2]!];
      if (!s)
        into.set(
          object,
          (s = { x0: x, x1: x, z0: z, z1: z, top: floor, wall: false }),
        );
      s.x0 = Math.min(s.x0, x);
      s.x1 = Math.max(s.x1, x);
      s.z0 = Math.min(s.z0, z);
      s.z1 = Math.max(s.z1, z);
    }
  }
}

/** A corner sofa stands on two strips of floor: nothing darkens the free corner between them. */
const CORNER_SOFA = "prop.props_lounge.sofa_l",
  CORNER_SEAT_M = 1;
export function cornerFeet(s: Surface, points: readonly number[]): Surface[] {
  const { x0, x1, z0, z1 } = s,
    [mx, mz] = [x0 + CORNER_SEAT_M, z0 + CORNER_SEAT_M],
    [nx, nz] = [x1 - CORNER_SEAT_M, z1 - CORNER_SEAT_M];
  if (nx - x0 < 0.2 || nz - z0 < 0.2) return [s];
  for (const [low, near] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    let taken = false;
    for (let i = 0; i < points.length && !taken; i += 2)
      taken =
        (low ? points[i]! < nx - 0.1 : points[i]! > mx + 0.1) &&
        (near ? points[i + 1]! < nz - 0.1 : points[i + 1]! > mz + 0.1);
    if (!taken)
      return [
        { ...s, ...(low ? { x0: nx } : { x1: mx }) },
        {
          ...s,
          ...(near ? { z0: nz } : { z1: mz }),
          ...(low ? { x1: nx } : { x0: mx }),
        },
      ];
  }
  return [s];
}

export function bindCabinLens(
  mesh: Mesh,
  material: PBRMaterial,
  controls: Playback,
  theme: ShipThemeId,
) {
  const slots = SHIP_THEMES[theme].slots;
  bindCabinBounce(
    mesh,
    material,
    controls,
    slots.emit_b.colour,
    slots.emit_a.colour,
  );
  const weights = new Float32Array(mesh.getTotalVertices() * 4);
  for (let j = 3; j < weights.length; j += 4) weights[j] = 1;
  mesh.setVerticesData("cabinWeights", weights, true, 4);
}

// Authored batches are already in ship-local metres, including all clipping and
// rotations. Record only nearby contacts and lamp faces, never the exterior,
// moving machinery or service overlays. Work is paid once at build/theme change.
export function bakeOrbitalDeckLighting(
  meshes: readonly Mesh[],
  theme: ShipThemeId,
  cabin?: {
    walls: readonly LampWall[];
    plan: Pick<AuthoredTemplatePlan, "instances">;
    origin: readonly [number, number];
    controls: Playback;
    rooms?: readonly PrefabRoom[];
    /** Lamps of walls and floors that are not among the meshes. */
    lamps?: readonly CabinLamp[];
  },
) {
  const register = cabin?.rooms?.length
    ? roomLightingIndex(cabin.rooms, cabin.origin)
    : undefined;
  const slots = SHIP_THEMES[theme].slots;
  const surfaces = new Map<string, Surface>();
  /** Floor points of the corner sofas, by object. */
  const corners = new Map<string, number[]>();
  const lamps: Lamp[] = [...(cabin?.lamps ?? [])];
  // Identify the inside of every fitted hull plate in the same coordinate
  // system as its clipped vertices. The outside shares both lamp materials.
  /** What stands on the deck without taking part in the light of its room. */
  const machines = new Map<string, Surface>();
  const planes = new Map<
    string,
    { x: number; z: number; nx: number; nz: number }
  >();
  if (cabin)
    for (const r of cabin.plan.instances) {
      if (
        r.view === "flight" ||
        !r.piece.startsWith("belt.") ||
        r.matrix[2][2] < 1.5
      )
        continue;
      const [a, b] = r.matrix;
      const [x, , z] = prefabToShipLocal([a[3], b[3], 0], cabin.origin);
      const length = Math.hypot(a[1], b[1]);
      if (length > 0)
        planes.set(r.object, { x, z, nx: b[1] / length, nz: a[1] / length });
    }
  const targets: {
    mesh: Mesh;
    deck: boolean;
    wall: boolean;
    cabinSide?: Uint8Array;
  }[] = [];
  const sheltered = new Map<Mesh, Uint8Array>();
  for (const mesh of meshes) {
    const ranges = mesh.metadata.authoredStudy
      .placementRanges as AuthoredRange[];
    standing(mesh, ranges, machines);
    const shell = planes.size > 0 && ranges.some((r) => planes.has(r.object));
    const wall = shell || ranges.every((r) => r.role === "wall");
    const deck = ranges.every(
      (r) => r.role === "floor" && r.piece.startsWith("floor."),
    );
    // Fittings may share a mesh with a machine. Only their part of it is lit.
    const lit = wall ? ranges : ranges.filter((r) => isRoomFitting(r.piece));
    if (!deck && !lit.length) continue;
    const mixed = !deck && lit.length < ranges.length;
    const name = paintName(mesh);
    const channel = name.startsWith("emit_a")
      ? "emit_a"
      : name.startsWith("emit_b")
        ? "emit_b"
        : /^(scr_blue|SR_tex_bridge_scr_small_blue)/.test(name)
          ? "screen"
          : undefined;
    let cabinSide: Uint8Array | undefined;
    if (
      !channel &&
      !/^(scr_|SR_tex|trace\.)/.test(name) &&
      (deck ||
        wall ||
        linen.has(name) ||
        ["primary", "secondary", "metal", "trim"].includes(name))
    ) {
      if (shell || mixed) cabinSide = new Uint8Array(mesh.getTotalVertices());
      targets.push({ mesh, deck, wall, cabinSide });
    }
    // Lenses share the existing bounce shader. Unit visibility means the
    // lens receives no diffuse light and can be recoloured independently.
    const lens =
      register &&
      cabin &&
      (wall || deck) &&
      (channel === "emit_a" || channel === "emit_b") &&
      mesh.material instanceof PBRMaterial;
    if (lens && shell) cabinSide = new Uint8Array(mesh.getTotalVertices());
    if (deck && !lens) continue;
    const pos = mesh.getVerticesData("position")!,
      idx = mesh.getIndices()!;
    for (const r of deck ? [] : lit) {
      if (!r.indexCount) continue;
      const plane = planes.get(r.object);
      if (shell && !plane) continue;
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (let j = r.indexStart; j < r.indexStart + r.indexCount; j++) {
        const i = idx[j] * 3;
        if (plane) {
          if (
            (pos[i] - plane.x) * plane.nx + (pos[i + 2] - plane.z) * plane.nz <
            0.1
          )
            continue;
          if (cabinSide) cabinSide[idx[j]] = 1;
        } else if (mixed && cabinSide) cabinSide[idx[j]] = 1;
        x0 = Math.min(x0, pos[i]);
        x1 = Math.max(x1, pos[i]);
        y0 = Math.min(y0, pos[i + 1]);
        y1 = Math.max(y1, pos[i + 1]);
        z0 = Math.min(z0, pos[i + 2]);
        z1 = Math.max(z1, pos[i + 2]);
      }
      if (x0 === Infinity) continue;
      // Each fitted bunk contributes both tiers to one material range.
      // Mark the lower tier in that range, independent of scale and deck.
      if (linen.has(name) && bunk(r.piece)) {
        let mask = sheltered.get(mesh);
        if (!mask) {
          mask = new Uint8Array(mesh.getTotalVertices());
          sheltered.set(mesh, mask);
        }
        const mid = (y0 + y1) / 2;
        for (let j = r.indexStart; j < r.indexStart + r.indexCount; j++) {
          const v = idx[j];
          if (pos[v * 3 + 1] < mid) mask[v] = 1;
        }
      }
      // Low-power indicators on crates and switches do not light the room.
      // Keep the compact glass and reading lamps local to the fitting.
      const local = channel === "screen" || (!wall && name.includes("@low"));
      if (
        channel &&
        (!local ||
          channel === "screen" ||
          bunk(r.piece) ||
          r.piece === "prop.props_quarters.bed_single")
      ) {
        lamps.push({
          x: (x0 + x1) / 2,
          y: (y0 + y1) / 2,
          z: (z0 + z1) / 2,
          channel,
          direction: plane ? [plane.nx, plane.nz] : undefined,
          power: plane
            ? 1.35
            : local
              ? channel === "screen"
                ? 1
                : 0.4
              : wall
                ? 1
                : 0.65,
        });
      }
      if (r.piece === CORNER_SOFA) {
        const points = corners.get(r.object) ?? [];
        corners.set(r.object, points);
        for (let j = r.indexStart; j < r.indexStart + r.indexCount; j++)
          points.push(pos[idx[j] * 3], pos[idx[j] * 3 + 2]);
      }
      if (y0 > floor + 0.19) continue;
      const old = surfaces.get(r.object);
      if (old) {
        old.x0 = Math.min(old.x0, x0);
        old.x1 = Math.max(old.x1, x1);
        old.z0 = Math.min(old.z0, z0);
        old.z1 = Math.max(old.z1, z1);
        old.top = Math.max(old.top, y1);
      } else surfaces.set(r.object, { x0, x1, z0, z1, top: y1, wall });
    }
    if (lens && mesh.material instanceof PBRMaterial) {
      bindCabinLens(mesh, mesh.material, cabin.controls, theme);
      register(mesh, cabinSide);
    }
  }
  for (const [object, points] of corners) {
    const s = surfaces.get(object);
    if (!s) continue;
    surfaces.delete(object);
    cornerFeet(s, points).forEach((part, i) =>
      surfaces.set(`${object}:${i}`, part),
    );
  }
  const bins = new Map<number, { lights: Lamp[]; solids: Surface[] }>();
  const key = (x: number, z: number) => Math.floor(x) * 65536 + Math.floor(z);
  const nearby = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    light?: Lamp,
    solid?: Surface,
  ) => {
    for (let x = Math.floor(x0); x <= x1; x++)
      for (let z = Math.floor(z0); z <= z1; z++) {
        const id = key(x, z);
        let b = bins.get(id);
        if (!b) bins.set(id, (b = { lights: [], solids: [] }));
        if (light) b.lights.push(light);
        if (solid) b.solids.push(solid);
      }
  };
  for (const s of surfaces.values())
    nearby(s.x0 - 0.6, s.z0 - 0.6, s.x1 + 0.6, s.z1 + 0.6, undefined, s);
  for (const l of lamps) {
    const shadow = cabin && lampShadow(cabin.walls, l.x, l.z, 1.75);
    nearby(
      l.x - 1.75,
      l.z - 1.75,
      l.x + 1.75,
      l.z + 1.75,
      shadow ? { ...l, shadow } : l,
    );
  }
  for (const { mesh, wall, deck, cabinSide } of targets) {
    const material = mesh.material;
    const dynamic = cabin && material instanceof PBRMaterial;
    // The lamp coefficients can be exactly zero away from a wall. They
    // must never be interpreted as black pigment by another material pass.
    const buffer = dynamic ? "cabinWeights" : "color";
    if (
      !ours.has(mesh) &&
      (mesh.isVerticesDataPresent(buffer) ||
        (!mesh.metadata.paintSpans && mesh.isVerticesDataPresent("color")))
    )
      continue;
    if (dynamic)
      bindCabinBounce(
        mesh,
        material,
        cabin.controls,
        slots.emit_b.colour,
        slots.emit_a.colour,
      );
    const pos = mesh.getVerticesData("position")!;
    const colours = new Float32Array(mesh.getTotalVertices() * 4);
    const cloth = linen.has(paintName(mesh));
    const mask = sheltered.get(mesh);
    const normals = mesh.getVerticesData("normal");
    const scale = cloth ? 0.28 : wall || deck ? 1 : 0.63;
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 4) {
      if (cabinSide && !cabinSide[i / 3]) {
        if (!dynamic) colours.fill(1, j, j + 3);
        colours[j + 3] = 1;
        continue;
      }
      const x = pos[i],
        y = pos[i + 1],
        z = pos[i + 2];
      const bin = bins.get(key(x, z));
      let occlusion = 0,
        screen = 0,
        cool = 0,
        warm = 0;
      if (bin) {
        for (const s of bin.solids) {
          // Reciprocal contacts at furniture/wall junctions only. A batch can
          // contain several fittings, each inside its own support bounds.
          if (!deck && wall === s.wall) continue;
          const dx = Math.max(s.x0 - x, 0, x - s.x1),
            dz = Math.max(s.z0 - z, 0, z - s.z1),
            dy = Math.max(0, y - s.top);
          const d2 = dx * dx + dz * dz + dy * dy;
          const fade = Math.max(0, 1 - d2 / 0.36);
          const weight = deck ? (s.wall ? 0.72 : 0.85) : 0.6;
          occlusion = Math.max(occlusion, (weight * fade) / (1 + 17 * d2));
        }
        for (const l of bin.lights) {
          const dx = x - l.x,
            dz = z - l.z,
            dy = y - l.y;
          const monitor = l.channel === "screen";
          const depth = l.direction
            ? dx * l.direction[0] + dz * l.direction[1]
            : 0;
          if (depth < -0.097) continue;
          const r2 =
            dx * dx + dz * dz + dy * dy * (deck && !monitor ? 0.19 : 1);
          const fade = Math.max(0, 1 - r2 / (monitor ? 1.44 : 3));
          if (!fade || (l.shadow && inLampShadow(l.shadow, x, z))) continue;
          // Cornices throw down the bulkhead and across the nearest tile.
          const bounce = (l.power * fade * fade) / (1 + 0.9 * r2);
          if (monitor) screen = Math.max(screen, bounce);
          else if (l.channel === "emit_b") warm = Math.max(warm, bounce);
          else cool = Math.max(cool, bounce);
        }
      }
      // The kick plates, undersides and compressed seams receive less
      // overhead light. Retain the bright upper bevels as silhouette cues.
      const ny = normals?.[i + 1] ?? 1;
      const up = Math.max(0, ny);
      const exposure = cloth
        ? (0.53 + 0.47 * up) * (mask?.[i / 3] ? 0.49 : 1)
        : deck
          ? 1
          : 0.63 + 0.37 * ny;
      const foot = deck
        ? 1
        : 0.34 + 0.66 * Math.min(1, Math.max(0, y - floor) * 2.5);
      const base = (1 - occlusion) * exposure * foot;
      if (dynamic) {
        const visibility = (1 - 0.66 * occlusion) * scale * (deck ? 1.48 : 1);
        colours[j] = cool * visibility * 1.35;
        colours[j + 1] = warm * visibility * 2.75;
        colours[j + 2] = screen * visibility * 3.2;
        colours[j + 3] = base * (deck ? 0.91 : wall ? 0.84 : 0.94);
        continue;
      }
      for (let c = 0; c < 3; c++)
        colours[j + c] =
          base *
          (1 +
            scale *
              (screen * 3.8 * glass[c] +
                cool * 1.38 * slots.emit_a.colour[c] +
                warm * 4.55 * slots.emit_b.colour[c]));
      colours[j + 3] = 1;
    }
    if (dynamic && (wall || deck)) register?.(mesh, cabinSide);
    if (ours.has(mesh)) mesh.updateVerticesData(buffer, colours);
    else {
      mesh.setVerticesData(buffer, colours, true, 4);
      ours.add(mesh);
    }
  }
  return [...surfaces.values(), ...machines.values()].filter((s) => !s.wall);
}
