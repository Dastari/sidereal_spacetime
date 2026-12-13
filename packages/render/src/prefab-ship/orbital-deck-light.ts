import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { AuthoredRange } from "./wayfarer-authored-study";

type Surface = {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  wall: boolean;
};
type Lamp = {
  x: number;
  y: number;
  z: number;
  channel: "emit_a" | "emit_b";
  power: number;
};
const floor = G.deck.floorTopTexels * TEXEL;
const ours = new WeakSet<Mesh>();

// Crews use the faction signal hue as a dye, never as an emissive finish.
// Keep the medical cross, linen and safety markings at their authored colours.
export function berthDye(name: string, signal: readonly number[]) {
  const binding = name === "x_quarters_blue_fold";
  if (!binding && name !== "fabric_blue") return;
  return signal.map((v) => (binding ? 0.125 : 0.012) + 0.48 * v * v);
}

const linen = new Set([
  "fabric_blue",
  "fabric_white",
  "x_quarters_mattress",
  "x_quarters_blue_fold",
  "x_lounge_can_red",
]);

// Authored batches are already in ship-local metres, including all clipping and
// rotations. Record only nearby contacts and lamp faces, never the exterior,
// moving machinery or service overlays. Work is paid once at build/theme change.
export function bakeOrbitalDeckLighting(
  meshes: readonly Mesh[],
  theme: ShipThemeId,
) {
  const surfaces = new Map<string, Surface>();
  const lamps: Lamp[] = [];
  const targets: Mesh[] = [];
  const sheltered = new Map<Mesh, Uint8Array>();
  for (const mesh of meshes) {
    const ranges = mesh.metadata.authoredStudy
      .placementRanges as AuthoredRange[];
    const wall = ranges.every((r) => r.role === "wall");
    const deck = ranges.every(
      (r) => r.role === "floor" && r.piece.startsWith("floor."),
    );
    const prop = ranges.every((r) => r.piece.startsWith("prop.props_"));
    if (!wall && !deck && !prop) continue;
    const name = mesh.material?.name ?? "";
    const channel = name.startsWith("emit_a")
      ? "emit_a"
      : name.startsWith("emit_b")
        ? "emit_b"
        : undefined;
    if (
      !channel &&
      !/^(scr_|SR_tex|trace\.)/.test(name) &&
      (deck ||
        wall ||
        linen.has(name) ||
        ["primary", "secondary", "metal", "trim"].includes(name))
    )
      targets.push(mesh);
    if (deck) continue;
    const pos = mesh.getVerticesData("position")!,
      idx = mesh.getIndices()!;
    for (const r of ranges) {
      if (!r.indexCount) continue;
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (let j = r.indexStart; j < r.indexStart + r.indexCount; j++) {
        const i = idx[j] * 3;
        x0 = Math.min(x0, pos[i]);
        x1 = Math.max(x1, pos[i]);
        y0 = Math.min(y0, pos[i + 1]);
        y1 = Math.max(y1, pos[i + 1]);
        z0 = Math.min(z0, pos[i + 2]);
        z1 = Math.max(z1, pos[i + 2]);
      }
      // Each fitted bunk contributes both tiers to one material range.
      // Mark the lower tier in that range, independent of scale and deck.
      if (linen.has(name) && r.piece === "prop.props_quarters.bunk_bed") {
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
      if (channel && (wall || !name.includes("@low"))) {
        lamps.push({
          x: (x0 + x1) / 2,
          y: (y0 + y1) / 2,
          z: (z0 + z1) / 2,
          channel,
          power: wall ? 1 : 0.65,
        });
      }
      if (y0 > floor + 0.19) continue;
      const old = surfaces.get(r.object);
      if (old) {
        old.x0 = Math.min(old.x0, x0);
        old.x1 = Math.max(old.x1, x1);
        old.z0 = Math.min(old.z0, z0);
        old.z1 = Math.max(old.z1, z1);
      } else surfaces.set(r.object, { x0, x1, z0, z1, wall });
    }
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
  for (const l of lamps)
    nearby(l.x - 1.75, l.z - 1.75, l.x + 1.75, l.z + 1.75, l);
  const slots = SHIP_THEMES[theme].slots;
  for (const mesh of targets) {
    if (mesh.isVerticesDataPresent("color") && !ours.has(mesh)) continue;
    const pos = mesh.getVerticesData("position")!;
    const colours = new Float32Array(mesh.getTotalVertices() * 4);
    const deck = mesh.metadata.role === "floor";
    const cloth = linen.has(mesh.material?.name ?? "");
    const mask = sheltered.get(mesh);
    const normals = cloth ? mesh.getVerticesData("normal") : undefined;
    const scale = cloth ? 0.28 : mesh.metadata.role === "equipment" ? 0.63 : 1;
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 4) {
      const x = pos[i],
        y = pos[i + 1],
        z = pos[i + 2];
      const bin = bins.get(key(x, z));
      let occlusion = 0,
        cool = 0,
        warm = 0;
      if (bin) {
        if (deck)
          for (const s of bin.solids) {
            const dx = Math.max(s.x0 - x, 0, x - s.x1),
              dz = Math.max(s.z0 - z, 0, z - s.z1);
            const falloff = 1 / (1 + 19 * (dx * dx + dz * dz));
            occlusion = Math.max(occlusion, (s.wall ? 0.59 : 0.74) * falloff);
          }
        for (const l of bin.lights) {
          const dx = x - l.x,
            dz = z - l.z,
            dy = y - l.y;
          const r2 = dx * dx + dz * dz + dy * dy * (deck ? 0.19 : 1);
          const fade = Math.max(0, 1 - r2 / 3);
          const bounce = (l.power * fade * fade) / (1 + 0.9 * r2);
          if (l.channel === "emit_b") warm = Math.max(warm, bounce);
          else cool = Math.max(cool, bounce);
        }
      }
      if (!deck) occlusion = 0.51 * Math.max(0, 1 - (y - floor) * 2.6);
      // The skirts and compressed seams receive less overhead light.
      const up = normals ? Math.max(0, normals[i + 1]) : 1;
      const weave = cloth ? (0.53 + 0.47 * up) * (mask?.[i / 3] ? 0.49 : 1) : 1;
      const base = (1 - occlusion) * weave;
      for (let c = 0; c < 3; c++)
        colours[j + c] =
          base *
          (1 +
            scale *
              (cool * 1.38 * slots.emit_a.colour[c] +
                warm * 4.55 * slots.emit_b.colour[c]));
      colours[j + 3] = 1;
    }
    if (ours.has(mesh)) mesh.updateVerticesData("color", colours);
    else {
      mesh.setVerticesData("color", colours, true);
      ours.add(mesh);
    }
  }
  return Array.from(surfaces.values()).filter((s) => !s.wall);
}
