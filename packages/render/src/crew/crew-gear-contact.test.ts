import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";
import { createVoxelHeldItem } from "./voxel-held-item";

/** What a posed body does to the gear it wears, measured on the real meshes. */
const DT = 0.016;
const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/" + url.slice("/assets/".length),
        import.meta.url,
      ),
    ),
  );

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});

type Triangles = Float32Array;
/** Cells of the depth maps, metres. */
const CELL = 1 / 64;

async function dressed(set: string, item?: string) {
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("deck", scene),
    bytes(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
    },
  );
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  outfit.apply({ equippedComponents: CHARACTER_COMPONENT_SETS[set] });
  await vi.waitFor(() => expect(outfit.pending).toBe(0), {
    interval: 5,
    timeout: 20000,
  });
  let motion: VoxelCrewMotion = { moving: false, seated: false };
  const held = createVoxelHeldItem(scene, crew, {
    resting: () => !motion.combat,
    loadVisual: (s, parent, id, options) =>
      createVoxelItemVisual(s, parent, id, {
        ...options,
        source: bytes(
          crewStudyUrl(
            CREW_STUDY.items["item." + id.replaceAll("-", "_")].files.lod0.file,
          ),
        ),
      }),
  });
  if (item) {
    held.set(item);
    await vi.waitFor(() => expect(held.visual).toBeTruthy(), {
      interval: 5,
      timeout: 20000,
    });
  }
  const bind = (bone: string) =>
    crew
      .skeleton!.bones.find((b) => b.name === bone)!
      .getAbsoluteInverseBindMatrix();
  /** Rest pose of the whole body to where this joint has carried it. */
  const carried = (bone: string) =>
    bind(bone).multiply(crew.joints.get(bone)!.computeWorldMatrix(true));
  /** Rest-pose triangles that move rigidly with one of these bones. */
  const worn = (bones: RegExp, name = /./) => {
    const out: number[] = [];
    for (const mesh of crew.root.getChildMeshes()) {
      if (!mesh.isEnabled() || !mesh.skeleton || !name.test(mesh.name))
        continue;
      const at = mesh.getVerticesData("position"),
        index = mesh.getVerticesData("matricesIndices"),
        weight = mesh.getVerticesData("matricesWeights"),
        corners = mesh.getIndices();
      if (!at || !index || !weight || !corners) continue;
      const on = (v: number) =>
        [0, 1, 2, 3].some(
          (k) =>
            weight[v * 4 + k] > 0.5 &&
            bones.test(mesh.skeleton!.bones[index[v * 4 + k]]?.name ?? ""),
        );
      for (let i = 0; i < corners.length; i += 3) {
        const tri = [corners[i], corners[i + 1], corners[i + 2]];
        if (tri.every(on))
          for (const v of tri)
            out.push(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]);
      }
    }
    return new Float32Array(out);
  };
  const props = (): { mesh: AbstractMesh; at: Triangles }[] =>
    (held.visual?.root.getChildMeshes() ?? []).flatMap((mesh) => {
      const at = mesh.isEnabled() && mesh.getVerticesData("position"),
        corners = mesh.getIndices();
      if (!at || !corners) return [];
      const out = new Float32Array(corners.length * 3);
      corners.forEach((v: number, i: number) => {
        for (let k = 0; k < 3; k++) out[i * 3 + k] = at[v * 3 + k];
      });
      return [{ mesh, at: out }];
    });
  let yaw = 0;
  const step = (
    vx: number,
    vy: number,
    more: Partial<VoxelCrewMotion> = {},
  ) => {
    const speed = Math.hypot(vx, vy);
    if (speed && !more.combat) yaw = -Math.atan2(vx, vy);
    crew.root.rotation.y = yaw;
    crew.root.position.x += vx * DT;
    crew.root.position.z -= vy * DT;
    motion = {
      moving: speed > 0,
      seated: false,
      speed: more.sprinting ? 1 : speed / WALK_SPEED_MPS,
      travelYaw: speed ? Math.atan2(vx, vy) + yaw : undefined,
      ...more,
    };
    if (more.combat && !("aimPoint" in more))
      motion.aimPoint = crew.root.position.add(
        new Vector3(-Math.sin(yaw) * 6, 1.08, -Math.cos(yaw) * 6),
      );
    crew.update(motion);
    scene.render();
    for (const n of crew.root.getChildTransformNodes(false))
      n.computeWorldMatrix(true);
  };
  /** Degrees the face points below the horizon. */
  const down = (bone = "head") => {
    const to = Vector3.TransformNormal(new Vector3(0, 0, -1), carried(bone));
    return (-Math.asin(to.y / to.length()) * 180) / Math.PI;
  };
  /** Degrees the barrel points above the horizon. */
  const barrel = () => {
    const to = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      crew.joints.get("prop.R")!.computeWorldMatrix(true),
    );
    return (Math.asin(to.y / to.length()) * 180) / Math.PI;
  };
  const dispose = () => {
    held.dispose();
    outfit.dispose();
    crew.dispose();
  };
  return { crew, held, step, down, barrel, carried, worn, props, dispose };
}
type Dressed = Awaited<ReturnType<typeof dressed>>;

/** Where each line of sight from behind passes in and out of the triangles, sorted. */
function crossings(at: Triangles, m?: Matrix, within?: Map<number, number[]>) {
  const map = new Map<number, number[]>();
  const p = [0, 1, 2].map(() => Vector3.Zero());
  for (let i = 0; i < at.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const j = i + k * 3;
      if (m)
        Vector3.TransformCoordinatesFromFloatsToRef(
          at[j],
          at[j + 1],
          at[j + 2],
          m,
          p[k],
        );
      else p[k].copyFromFloats(at[j], at[j + 1], at[j + 2]);
    }
    const [a, b, c] = p;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-10) continue;
    // Off the voxel lattice, so no line runs along an edge.
    const first = (n: number) => Math.ceil(n / CELL - 0.3711),
      last = (n: number) => Math.floor(n / CELL - 0.3711);
    for (
      let x = first(Math.min(a.x, b.x, c.x));
      x <= last(Math.max(a.x, b.x, c.x));
      x++
    )
      for (
        let y = first(Math.min(a.y, b.y, c.y));
        y <= last(Math.max(a.y, b.y, c.y));
        y++
      ) {
        const key = x * 4096 + y;
        if (within && !within.has(key)) continue;
        const px = (x + 0.3711) * CELL,
          py = (y + 0.3711) * CELL;
        const u = ((px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y)) / area,
          v = ((b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y)) / area;
        if (u < 0 || v < 0 || u + v >= 1) continue;
        const z = a.z + u * (b.z - a.z) + v * (c.z - a.z);
        const list = map.get(key);
        if (list) list.push(z);
        else map.set(key, [z]);
      }
  }
  for (const list of map.values()) list.sort((a, b) => a - b);
  return map;
}

/** Litres two solids have in common, from where the same grid of lines enters and leaves each. */
function shared(a: Map<number, number[]>, b: Map<number, number[]>) {
  let length = 0;
  for (const [cell, one] of a) {
    const two = b.get(cell);
    if (!two) continue;
    for (let i = 0; i + 1 < one.length; i += 2)
      for (let j = 0; j + 1 < two.length; j += 2)
        length += Math.max(
          0,
          Math.min(one[i + 1], two[j + 1]) - Math.max(one[i], two[j]),
        );
  }
  return length * CELL * CELL * 1000;
}
/** Litres of the head and headgear inside the pack. */
function packOverlap(d: Dressed) {
  const head = d.worn(/^head$/),
    pack = crossings(d.worn(/./, /back\./));
  return () =>
    shared(
      crossings(
        head,
        d.carried("head").multiply(d.carried("chest").clone().invert()),
        pack,
      ),
      pack,
    );
}

/** Points at most this far apart, metres, over the triangles. */
function sampled(at: Triangles, pitch = 0.015) {
  const out: Vector3[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < at.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => Vector3.FromArray(at, i + k));
    const n = Math.max(
      1,
      Math.ceil(
        Math.max(
          Vector3.Distance(a, b),
          Vector3.Distance(a, c),
          Vector3.Distance(b, c),
        ) / pitch,
      ),
    );
    for (let u = 0; u <= n; u++)
      for (let v = 0; u + v <= n; v++) {
        const p = a
          .scale(1 - (u + v) / n)
          .add(b.scale(u / n))
          .add(c.scale(v / n));
        const key = `${Math.round(p.x / pitch)},${Math.round(p.y / pitch)},${Math.round(p.z / pitch)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(p);
      }
  }
  return out;
}
/** Smallest distance between body parts and the held or slung item, metres. */
function itemGap(d: Dressed, bones: string[]) {
  const parts = bones.map((bone) => ({
    bone,
    at: sampled(d.worn(new RegExp(`^${bone.replace(".", "\\.")}$`))),
  }));
  const items = d.props().map(({ mesh, at }) => ({ mesh, at: sampled(at) }));
  return () => {
    let best = Infinity;
    const chest = d.carried("chest").clone().invert();
    const gun = items.flatMap(({ mesh, at }) => {
      const m = mesh.computeWorldMatrix(true).multiply(chest);
      return at.map((p) => Vector3.TransformCoordinates(p, m));
    });
    const R = 0.05,
      grid = new Map<number, Vector3[]>();
    const key = (x: number, y: number, z: number) =>
      (Math.floor(x / R) + 64) * 16384 +
      (Math.floor(y / R) + 64) * 128 +
      Math.floor(z / R) +
      64;
    for (const p of gun) {
      const k = key(p.x, p.y, p.z);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
    }
    for (const { bone, at } of parts) {
      const m = d.carried(bone).multiply(chest);
      for (const q of at) {
        const p = Vector3.TransformCoordinates(q, m);
        for (let x = -1; x < 2; x++)
          for (let y = -1; y < 2; y++)
            for (let z = -1; z < 2; z++)
              for (const g of grid.get(
                key(p.x + x * R, p.y + y * R, p.z + z * R),
              ) ?? [])
                best = Math.min(best, Vector3.DistanceSquared(p, g));
      }
    }
    return Math.sqrt(best);
  };
}
/** Litres of the held item inside the head and what is worn on it. */
function headOverlap(d: Dressed) {
  const head = d.worn(/^head$/),
    items = d.props();
  return () => {
    const chest = d.carried("chest").clone().invert();
    const gear = crossings(head, d.carried("head").multiply(chest));
    return items.reduce(
      (sum, { mesh, at }) =>
        sum +
        shared(
          crossings(at, mesh.computeWorldMatrix(true).multiply(chest), gear),
          gear,
        ),
      0,
    );
  };
}

const SPRINT = { sprinting: true },
  AIM = { combat: true };
type Case = [string, number, Partial<VoxelCrewMotion>];

it.each(Object.keys(CHARACTER_COMPONENT_SETS))(
  "keeps the eyes level and the head off the pack in the %s set",
  async (set) => {
    const d = await dressed(set, "rifle");
    const overlap = packOverlap(d);
    const cases: [...Case, number][] = [
      ["standing", 0, {}, 3],
      ["jogging", WALK_SPEED_MPS, {}, 6],
      ["sprinting", SPRINT_SPEED_MPS, SPRINT, 8],
      ["aiming", 0, AIM, 1],
      ["aiming on the move", WALK_SPEED_MPS, AIM, 2],
    ];
    for (const [name, speed, more, most] of cases) {
      for (let i = 0; i < 40; i++) d.step(0, speed, more);
      for (let i = 0; i < 40; i++) {
        d.step(0, speed, more);
        expect(Math.abs(d.down()), name).toBeLessThan(most);
        // The body still leans into a sprint; only the head stays up.
        if (name === "sprinting")
          expect(d.down("chest"), name).toBeGreaterThan(24);
        // The marine helmet and pack are modelled overlapping by about a tenth of a litre.
        if (i % 5 === 0)
          expect(overlap(), name).toBeLessThan(
            set === "marine" && name === "standing" ? 0.12 : 0.03,
          );
      }
    }
  },
  30000,
);

const LONG = [
  "compact-carbine",
  "rifle",
  "shotgun",
  "heavy-gun",
  "beam-rifle",
  "rail-rifle",
];

it.each(["pistol", "smg", ...LONG])(
  "aims a %s past the helmet with both hands on it",
  async (gun) => {
    // The deepest helmet, the longest visor, and a bare head.
    for (const set of ["marine", "recon", "none"]) {
      const d = await dressed(set, gun);
      const inside = headOverlap(d);
      for (const speed of [0, WALK_SPEED_MPS]) {
        for (let i = 0; i < 40; i++) d.step(0, speed, AIM);
        for (let i = 0; i < 36; i++) {
          d.step(0, speed, AIM);
          expect(d.crew.supportError, set).toBeLessThan(0.004);
          if (i % 6 === 0)
            // The heavy gun is at the end of both arms and still brushes the marine jaw.
            expect(inside(), set).toBeLessThan(
              set === "marine" && gun === "heavy-gun" ? 0.03 : 0.005,
            );
        }
      }
      d.dispose();
    }
  },
  30000,
);

it.each(["pistol", "smg", ...LONG])(
  "holds a %s level when nobody can say what it aims at",
  async (gun) => {
    // Other players' crew arrive without the point they aim at.
    const BLIND = { combat: true, aimPoint: undefined };
    for (const set of ["marine", "none"]) {
      const d = await dressed(set, gun);
      const inside = headOverlap(d);
      for (const speed of [0, WALK_SPEED_MPS]) {
        for (let i = 0; i < 60; i++) d.step(0, speed, BLIND);
        for (let i = 0; i < 36; i++) {
          d.step(0, speed, BLIND);
          expect(Math.abs(d.barrel()), set).toBeLessThan(0.5);
          expect(d.crew.supportError, set).toBeLessThan(0.004);
          if (i % 6 === 0)
            expect(inside(), set).toBeLessThan(
              set === "marine" && gun === "heavy-gun" ? 0.03 : 0.005,
            );
        }
      }
      d.dispose();
    }
  },
  30000,
);

it("kicks a rifle up from the line it was aimed along", async () => {
  const d = await dressed("marine", "rifle");
  for (let i = 0; i < 60; i++) d.step(0, 0, { ...AIM, shotSequence: 0 });
  const before = d.barrel();
  const kick: number[] = [];
  for (let i = 0; i < 36; i++) {
    d.step(0, 0, { ...AIM, shotSequence: 1 });
    kick.push(d.barrel() - before);
  }
  expect(Math.max(...kick)).toBeGreaterThan(2);
  expect(Math.max(...kick)).toBeLessThan(6);
  expect(Math.min(...kick)).toBeGreaterThan(-3);
}, 30000);

it.each(LONG)(
  "swings both arms clear of a slung %s",
  async (gun) => {
    // The deepest pack, the shallowest, and none.
    for (const set of ["marine", "pilot", "none"]) {
      const d = await dressed(set, gun);
      const gap = itemGap(d, [
        "upper_arm.R",
        "forearm.R",
        "hand.R",
        "upper_arm.L",
        "forearm.L",
        "hand.L",
      ]);
      const cases: Case[] = [
        ["walking", 1.8, {}],
        ["jogging", WALK_SPEED_MPS, {}],
        ["sprinting", SPRINT_SPEED_MPS, SPRINT],
      ];
      for (const [name, speed, more] of cases) {
        for (let i = 0; i < 30; i++) d.step(0, speed, more);
        for (let i = 0; i < 40; i++) {
          d.step(0, speed, more);
          if (i % 4 === 0)
            expect(gap(), `${set} ${name}`).toBeGreaterThan(
              set === "none" ? 0.012 : 0.035,
            );
        }
      }
      d.dispose();
    }
  },
  30000,
);
