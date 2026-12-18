import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type {
  StationAssembly,
  StationAssemblyModule,
} from "@sidereal/content/station-assembly";
import { stationAssembly } from "@sidereal/content/station-assembly";
import { stationCutawayGeometry } from "./station-cutaway";
import { setMeshRole } from "./mesh-roles";
import { finishColour, type Finish } from "./atlas-paint";
import { orbitalSurface } from "./prefab-ship/orbital-surface";
import {
  assemblyPanels,
  type ModuleFrame,
  type Surface,
} from "./station-assembly-geometry";

const quarter = Math.PI / 2;
const sides = [-1, 1] as const;
const colours: Record<Surface, string> = {
  primary: "#dbdbed",
  secondary: "#424864",
  dark: "#161827",
  metal: "#727992",
  trim: "#a6acc0",
  accent: "#b62545",
  window: "#0b254e",
  solar: "#102066",
  ice: "#73ecff",
  amber: "#ffab3a",
  locator: "#ff2355",
};

// A single segmented spine runs between the two socket planes. Straight
// plates and curved annular plates use the same section and rib pitch.
function passage(node: StationAssemblyModule, f: ModuleFrame) {
  const { arc, length: l, width: w } = node;
  function strip(
    surface: Surface,
    start: number,
    end: number,
    v: number,
    width: number,
    z: number,
    h: number,
  ) {
    if (arc) {
      const sweep = arc.sweep / l;
      f.sector(
        surface,
        arc.radius - v * Math.sign(sweep),
        width,
        arc.start + start * sweep,
        (end - start) * sweep,
        z,
        h,
      );
    } else f.plate(surface, (start + end - l) / 2, v, z, end - start, width, h);
  }
  const count = Math.ceil(l / 4),
    step = l / count;
  for (let i = 0; i < count; i++) {
    const a = i * step,
      b = a + step;
    strip("dark", a, b, 0, w, -1.9, 3.52);
    strip("window", a + 0.12, b - 0.12, 0, 2.82, 1.62, 0.26);
    strip(
      i % 4 === 2 ? "accent" : "trim",
      a + 0.04,
      a + 0.47,
      0,
      3.98,
      1.62,
      0.61,
    );
    for (const sign of sides) {
      strip("primary", a + 0.48, b - 0.08, sign * 1.61, 0.77, 1.62, 0.47);
      strip("ice", a + 0.53, b - 0.21, sign * 0.91, 0.23, 1.88, 0.06);
      strip("secondary", a + 0.07, b - 0.14, sign * 1.84, 0.32, -1.99, 0.25);
    }
  }
}

function service(f: ModuleFrame, l: number) {
  const { plate } = f;
  plate("metal", 0, 0, -0.66, l, 1.62, 1.32);
  for (const sign of sides) {
    plate("secondary", 0, sign * 1.58, -0.65, l - 0.24, 0.75, 1.03);
    plate("trim", 0, sign * 0.54, 0.66, l - 0.29, 0.27, 0.22);
  }
  for (let i = 2; i < l; i += 4) {
    const u = i - l / 2;
    plate("metal", u, 0, -0.94, 1.4, 3.88, 1.89, 0.25, 0.16);
    plate(i === 2 ? "accent" : "primary", u, 0, 0.95, 1.12, 2.33, 0.43);
    plate("amber", u, 0, 1.38, 0.42, 1.18, 0.11);
  }
}
function solar(f: ModuleFrame, l: number, w: number) {
  const { plate } = f;
  plate("metal", 0, 0, -0.6, l, w, 0.38);
  const nx = Math.round(l / 4),
    ny = Math.round(w / 4);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const u = ((i + 0.5) * l) / nx - l / 2,
        v = ((j + 0.5) * w) / ny - w / 2;
      plate("solar", u, v, -0.22, l / nx - 0.17, w / ny - 0.17, 0.26);
      for (const sign of sides)
        plate(
          "secondary",
          u + sign * 0.76,
          v,
          0.04,
          0.085,
          w / ny - 0.2,
          0.065,
        );
    }
  plate("secondary", 0, 0, 0.05, l, 0.53, 0.45);
  for (const sign of sides) {
    plate("trim", 0, sign * (w / 2 - 0.15), 0.04, l, 0.3, 0.28);
    plate("primary", sign * (l / 2 - 0.36), 0, 0.04, 0.72, 1.76, 0.69);
    plate("ice", sign * (l / 2 - 0.36), 0, 0.73, 0.35, 1.06, 0.11);
  }
}

// Apertures in a shared belt are skipped wherever a passage meets a room.
// Collars are built separately on the exact generated socket normal.
function room(f: ModuleFrame, m: StationAssemblyModule) {
  const { length: l, width: w, kind } = m;
  const { plate } = f;
  const roof =
    kind === "hub"
      ? 5.4
      : kind === "operations"
        ? 4.62
        : kind === "habitat"
          ? 3.8
          : 3.34;
  const cut = Math.min(l, w) * 0.133;
  plate("secondary", 0, 0, -3.72, l - 0.86, w - 0.86, 1.8, cut, 0.27);
  plate("metal", 0, 0, -2.33, l - 0.36, w - 0.36, 0.73, cut, 0.2);
  plate("dark", 0, 0, -1.6, l - 0.45, w - 0.45, roof + 0.88, cut);
  plate("secondary", 0, 0, roof - 0.72, l - 0.18, w - 0.18, 0.72, cut, 0.28);
  plate("metal", 0, 0, roof, l - 2.8, w - 2.8, 0.36, cut * 0.67, 0.14);
  for (let side = 0; side < 4; side++) {
    const a = side * quarter;
    const edge = (side % 2 ? w : l) / 2,
      span = (side % 2 ? l : w) - cut * 2;
    const count = Math.max(2, Math.round(span / 3.9)),
      pitch = span / count;
    const ports = m.ports
      .filter((p) => Math.cos(p.angle - m.angle - a) > 0.99)
      .map((p) => ({
        u: (p.y - m.y) * Math.cos(p.angle) - (p.x - m.x) * Math.sin(p.angle),
        width: p.width,
      }));
    for (let i = 0; i < count; i++) {
      const v = -span / 2 + (i + 0.5) * pitch;
      const { plate: p } = f.child(0, 0, a).child(edge, v);
      const open = ports.some(
        (port) => Math.abs(v - port.u) < port.width / 2 + pitch / 2 - 0.06,
      );
      const arm = i === 1 && (side % 2 === 0 || count > 4);
      const paint = arm ? "accent" : i % 4 === 3 ? "secondary" : "primary";
      if (!open) {
        p(paint, -0.32, 0, -1.44, 0.64, pitch - 0.13, 2.02);
        p("metal", -0.31, 0, 0.58, 0.59, pitch - 0.24, 0.18);
        p("window", -0.12, 0, 0.86, 0.22, pitch - 0.22, 1.1);
        p(
          i % 3 === 0 ? "amber" : "ice",
          -0.04,
          0,
          1.12,
          0.08,
          pitch * 0.63,
          0.45,
        );
      }
      p(paint, -0.69, 0, roof - 0.98, 1.36, pitch - 0.09, 1.53, 0.16, 0.24);
      p("dark", -0.64, 0, roof + 0.55, 0.57, pitch * 0.59, 0.08);
      p(
        i % 2 ? "metal" : "amber",
        -0.64,
        0,
        roof + 0.63,
        0.25,
        pitch * 0.42,
        0.05,
      );
    }
  }
  // Reinforced diagonal corner return. The cut faces, lights and upper
  // corner catches stop inside the footprint even on offset side sockets.
  for (const sx of sides)
    for (const sy of sides) {
      const corner = f.child(
        sx * (l / 2 - cut * 0.72),
        sy * (w / 2 - cut * 0.72),
        Math.atan2(sy, sx),
      );
      corner.plate(
        "metal",
        0,
        0,
        -2.6,
        cut * 0.64,
        cut,
        roof + 3.08,
        0.22,
        0.32,
      );
      corner.plate(
        "secondary",
        0,
        0,
        roof + 0.48,
        cut * 0.47,
        cut * 0.84,
        0.25,
      );
      corner.plate("amber", 0, 0, roof + 0.73, 0.29, cut * 0.56, 0.12);
    }
  return roof + 0.36;
}

function mast(f: ModuleFrame, z: number, h: number) {
  f.drum("secondary", 0.83, z, 1.04, 0.17, 8);
  f.drum("metal", 0.34, z + 1, h, 0.1, 8);
  f.drum("trim", 0.21, z + h + 1, 1.55, 0, 6);
  f.drum("locator", 0.31, z + h + 2.5, 0.51, 0, 8);
}
function observatory(f: ModuleFrame, r: number, z: number) {
  f.drum("secondary", r, z, 1.42, 0.31, 16);
  f.drum("trim", r * 0.91, z + 1.42, 0.37, 0.07, 16);
  f.drum("dark", r * 0.85, z + 1.79, 0.29, 0, 16);
  f.drum("window", r * 0.75, z + 2.08, 1.63, 0.67, 16);
  f.drum("ice", r * 0.51, z + 3.71, 0.25, 0, 16);
  f.drum("primary", r * 0.44, z + 3.96, 0.83, 0.24, 16);
  f.drum("window", r * 0.3, z + 4.79, 0.48, 0.11, 12);
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    const frame = f.child(0, 0, a);
    frame.plate(
      i % 4 === 0 ? "accent" : "primary",
      r * 0.855,
      0,
      z + 1.79,
      r * 0.26,
      r * 0.213,
      0.58,
      0.16,
      0.22,
    );
    frame.plate("ice", r * 0.84, 0, z + 2.37, 0.42, r * 0.153, 0.08);
    frame.plate("metal", r * 0.542, 0, z + 3.71, r * 0.31, 0.26, 0.29);
    if (i % 4 === 0)
      mast(frame.child(r * 0.872, 0), z + 2.37, i % 8 === 0 ? 2.6 : 1.58);
  }
}
// Flush heat exchangers and stepped pressure caps are interchangeable
// within the same roof well. Neither changes the room or its sockets.
function radiator(f: ModuleFrame, z: number, l: number, w: number) {
  f.plate("secondary", 0, 0, z, l, w, 0.39, 0.28, 0.14);
  f.plate("dark", 0, 0, z + 0.39, l * 0.85, w * 0.8, 0.14);
  const count = Math.max(3, Math.round(l / 1.03));
  for (let i = 0; i < count; i++) {
    f.plate(
      "metal",
      l * 0.8 * ((i + 0.5) / count - 0.5),
      0,
      z + 0.53,
      (l * 0.4) / count,
      w * 0.69,
      0.26,
    );
  }
}
function hatch(f: ModuleFrame, z: number, r: number, accent: boolean) {
  f.drum("dark", r, z, 0.31, 0, 8);
  f.drum("trim", r * 0.86, z + 0.31, 0.24, 0.08, 8);
  f.drum(accent ? "accent" : "secondary", r * 0.65, z + 0.55, 0.37, 0.12, 8);
  f.plate("metal", 0, 0, z + 0.92, r * 0.8, 0.36, 0.16);
}
function rooftop(
  f: ModuleFrame,
  m: StationAssemblyModule,
  z: number,
  seed: number,
) {
  const { length: l, width: w, kind } = m;
  const { plate } = f;
  const mirror = seed & 1 ? 1 : -1;
  switch (kind) {
    case "hub":
      observatory(f, Math.min(l, w) * 0.411, z);
      for (const sx of sides)
        for (const sy of sides) {
          const socket = f.child(
            sx * l * 0.34,
            sy * w * 0.34,
            Math.atan2(sy, sx) + quarter,
          );
          radiator(socket, z, 4.8, 1.97);
        }
      break;
    case "habitat":
      for (const sign of sides) {
        const y = sign * w * 0.17;
        plate("secondary", 0, y, z, l - 4, w * 0.3, 1.32, 0.65, 0.35);
        plate("window", 0, y, z + 1.32, l - 5, w * 0.23, 0.92, 0.6, 0.35);
        for (let x = 4; x < l - 3; x += 3)
          plate("trim", x - l / 2, y, z + 1.32, 0.45, w * 0.24, 1.14);
        plate("ice", 0, y, z + 2.46, l - 6, 0.29, 0.08);
        const cap = f.child(sign * mirror * (l * 0.5 - 4.15), y);
        cap.plate("primary", 0, 0, z + 2.24, 3.15, w * 0.26, 0.83, 0.32, 0.26);
        if (sign === mirror) hatch(cap, z + 3.07, 1.16, true);
        else radiator(cap, z + 3.07, 2.64, w * 0.19);
        plate("trim", 0, sign * (w * 0.36), z, l - 5.5, 0.51, 0.64);
      }
      break;
    case "operations":
      plate("secondary", 0, 0, z, l * 0.61, w * 0.64, 1.86, 1.5, 0.47);
      plate("window", 0, 0, z + 1.86, l * 0.48, w * 0.55, 1.16, 1.18, 0.31);
      plate("primary", 0, 0, z + 3.02, l * 0.51, w * 0.57, 0.78, 1.24, 0.25);
      const r = Math.min(l, w) * 0.132;
      hatch(f.child(l * 0.083, 0), z + 3.8, r, mirror > 0);
      radiator(f.child(-l * 0.15, 0, quarter), z + 3.8, w * 0.18, l * 0.13);
      for (const sign of sides) {
        const edge = f.child(sign * (l * 0.5 - 2.35), 0, quarter);
        if (l >= 16) radiator(edge, z, w * 0.53, Math.min(l * 0.12, 1.83));
        plate(
          "secondary",
          l * 0.045,
          sign * w * 0.21,
          z + 3.8,
          l * 0.29,
          0.83,
          0.24,
        );
        plate(
          sign === mirror ? "accent" : "trim",
          l * 0.022,
          sign * w * 0.21,
          z + 4.04,
          l * 0.196,
          0.54,
          0.19,
        );
        mast(
          f.child(-l * 0.16, sign * w * 0.17),
          z + 3.8,
          sign === mirror ? 4.72 : 2.88,
        );
        plate(
          "ice",
          l * 0.233,
          sign * w * 0.13,
          z + 2.07,
          0.38,
          w * 0.19,
          0.58,
        );
      }
      break;
    case "freight": {
      const count = Math.max(2, Math.round((l - 4) / 4)),
        pitch = (l - 4) / count;
      for (let i = 0; i < count; i++) {
        const u = (i + 0.5) * pitch - (l - 4) / 2;
        const h = (i + seed) % 3 === 0 ? 2.14 : 1.27;
        const paint = (i + seed) % 3 === 1 ? "secondary" : "primary";
        plate(paint, u, 0, z, pitch - 0.23, w - 5, h, 0.47, 0.34);
        const bay = f.child(u, 0, quarter);
        if ((i + seed) % 3 === 0)
          hatch(bay, z + h, Math.min(1.29, pitch * 0.32), i === 0);
        else radiator(bay, z + h, (w - 5) * 0.4, pitch * 0.68);
        for (const sign of sides) {
          plate(
            "dark",
            u,
            sign * (w - 5) * 0.324,
            z + h,
            pitch * 0.8,
            1.35,
            0.21,
          );
          plate(
            "amber",
            u,
            sign * (w - 5) * 0.324,
            z + h + 0.21,
            pitch * 0.46,
            0.32,
            0.11,
          );
          plate(
            sign === mirror && i === 1 ? "accent" : "metal",
            u,
            sign * (w - 5) * 0.44,
            z + h,
            pitch * 0.57,
            0.46,
            0.28,
          );
        }
      }
      break;
    }
    case "dock": {
      const count = Math.max(1, Math.floor((w - 3) / 8)),
        pitch = (w - 3) / count;
      for (let i = 0; i < count; i++) {
        const c = f.child(0, (i + 0.5) * pitch - (w - 3) / 2);
        c.plate("dark", 0, 0, z, l - 4, pitch - 0.5, 0.32, 0.65);
        const landing = c.child(-l * 0.097, 0);
        const r = Math.min(pitch * 0.286, l * 0.202);
        landing.drum("trim", r + 0.26, z + 0.32, 0.16, 0, 12);
        landing.drum("dark", r, z + 0.48, 0.16, 0, 12);
        landing.drum("metal", r * 0.81, z + 0.64, 0.16, 0, 12);
        landing.drum("secondary", r * 0.58, z + 0.8, 0.12, 0, 12);
        for (let j = 0; j < 4; j++) {
          landing.sector(
            "amber",
            r * 0.878,
            0.28,
            j * quarter + 0.18,
            0.52,
            z + 0.64,
            0.09,
          );
          landing.sector(
            "amber",
            r * 0.878,
            0.28,
            j * quarter + 0.7,
            0.52,
            z + 0.64,
            0.09,
          );
        }
        for (const s of sides) {
          c.plate(
            "primary",
            0,
            s * pitch * 0.37,
            z + 0.32,
            l - 4.6,
            1.08,
            1.09,
            0.27,
            0.29,
          );
          c.plate("ice", 0, s * pitch * 0.37, z + 1.41, l - 6, 0.42, 0.16);
          c.plate(
            "secondary",
            s * (l * 0.5 - 3.4),
            s * pitch * 0.37,
            z + 1.41,
            2.08,
            1.17,
            0.69,
            0.18,
            0.21,
          );
          c.plate(
            "accent",
            s * (l * 0.5 - 3.4),
            s * pitch * 0.37,
            z + 2.1,
            1.08,
            0.74,
            0.19,
          );
          for (let n = 0; n < 3; n++)
            c.plate(
              "amber",
              l * 0.158 + ((l * 0.3 - 2) * n) / 2,
              s * 0.72,
              z + 0.32,
              0.54,
              0.48,
              0.14,
            );
        }
      }
      break;
    }
  }
}
// The shell is a distant silhouette. Reuse the compact recipe for its
// panel density and leave all human-scale geometry in the cutaway.
export function stationAssemblyGeometry(assembly: StationAssembly) {
  if (assembly.scale === 1) return shellGeometry(assembly);
  const { batches, bounds } = shellGeometry(
    stationAssembly(assembly.family, assembly.seed),
  );
  for (const { positions } of batches.values()) {
    for (let i = 0; i < positions.length; i++) positions[i] *= assembly.scale;
  }
  for (const k of Object.keys(bounds) as (keyof typeof bounds)[])
    bounds[k] *= assembly.scale;
  return { batches, bounds };
}
function shellGeometry(assembly: StationAssembly) {
  const builder = assemblyPanels();
  for (const node of assembly.modules) {
    const { x, y, angle, length: l, width: w, kind, arc } = node;
    const f = arc ? builder.frame(arc.x, arc.y, 0) : builder.frame(x, y, angle);
    if (kind === "corridor") passage(node, f);
    else if (kind === "service") service(f, l);
    else if (kind === "solar") solar(f, l, w);
    else
      rooftop(
        f,
        node,
        room(f, node),
        assembly.seed + Math.round(x * 0.23 + y * 0.37) + 1000,
      );
    for (const p of node.ports) {
      // One collar per paired socket. A 2 m service connection bridges
      // the inset cable trunk and the rear of a solar array.
      if (node.id > p.peerId) continue;
      const collar = builder.frame(p.x, p.y, p.angle);
      if (p.width < 4) {
        collar.plate("metal", 0, 0, -0.87, 1.76, p.width, 1.83, 0.18, 0.22);
        collar.plate("secondary", 0, 0, 0.96, 1.27, p.width - 0.3, 0.29);
        collar.plate("amber", 0, 0, 1.25, 0.42, p.width - 0.66, 0.11);
        continue;
      }
      collar.plate(
        "secondary",
        0,
        0,
        -2.13,
        1.68,
        p.width + 0.75,
        4.65,
        0.32,
        0.31,
      );
      collar.plate("accent", 0, 0, 2.52, 0.82, p.width + 0.24, 0.33);
      collar.plate("ice", 0, 0, 2.85, 0.48, p.width * 0.64, 0.15);
    }
  }
  return { batches: builder.batches, bounds: builder.bounds() };
}

export function createStationAssembly(
  scene: Scene,
  assembly: StationAssembly,
  finish?: Finish,
  maps?: Uint8Array,
  cutaway = false,
) {
  const { batches, bounds: b } =
    cutaway && assembly.scale !== 1
      ? stationCutawayGeometry(assembly)
      : stationAssemblyGeometry(assembly);
  const center = new Vector3(
    (b.minX + b.maxX) / 2,
    (b.minH + b.maxH) / 2,
    -(b.minY + b.maxY) / 2,
  );
  const radius =
    Math.hypot(b.maxX - b.minX, b.maxH - b.minH, b.maxY - b.minY) / 2;
  const root = new TransformNode("station-assembly", scene);
  const apply = maps ? orbitalSurface(scene, maps) : undefined;
  const materials = new Map<Surface, PBRMaterial>();
  for (const [surface, batch] of batches) {
    const mesh = setMeshRole(new Mesh("station-" + surface, scene), "hull");
    mesh.parent = root;
    mesh.isPickable = false;
    const data = new VertexData();
    Object.assign(data, batch);
    data.applyToMesh(mesh);
    const mat = new PBRMaterial(surface, scene);
    mesh.material = mat;
    materials.set(surface, mat);
    mat.metallic = 0.43;
    mat.roughness = 0.64;
    if (surface === "solar" || surface === "window") {
      mat.metallic = 0.58;
      mat.roughness = 0.32;
      mat.emissiveColor = Color3.FromHexString(
        surface === "solar" ? "#3754c9" : "#256fe2",
      ).toLinearSpace();
    } else if (
      surface === "amber" ||
      surface === "ice" ||
      surface === "locator"
    ) {
      mat.emissiveColor = Color3.FromHexString(
        colours[surface],
      ).toLinearSpace();
    } else {
      apply?.(mesh, mat, cutaway ? "deck" : "flight");
      mat.useParallax = false;
    }
  }
  function paint(value?: Finish) {
    for (const [slot, mat] of materials) {
      if (slot === "ice" || slot === "amber" || slot === "locator") {
        mat.albedoColor.set(0.015, 0.022, 0.035);
        continue;
      }
      const dye = value && finishColour(value, slot);
      mat.albedoColor = Color3.FromHexString(
        dye || colours[slot],
      ).toLinearSpace();
    }
  }
  function tick(seconds: number, powered: boolean) {
    for (const [surface, mat] of materials) {
      if (surface === "solar") mat.emissiveIntensity = 0.24;
      if (surface === "window") mat.emissiveIntensity = powered ? 0.26 : 0;
      if (surface === "amber" || surface === "ice")
        mat.emissiveIntensity = powered ? (surface === "ice" ? 2.08 : 1.78) : 0;
      if (surface === "locator") {
        const pulse = seconds % 2;
        mat.emissiveIntensity = !powered
          ? 0
          : pulse < 0.14 || (pulse > 0.25 && pulse < 0.39)
            ? 4.8
            : 0.09;
      }
    }
  }
  paint(finish);
  tick(0, true);
  return {
    root,
    center,
    radius,
    paint,
    tick,
    dispose() {
      root.dispose();
      for (const m of materials.values()) m.dispose(false, false);
      materials.clear();
    },
  };
}
