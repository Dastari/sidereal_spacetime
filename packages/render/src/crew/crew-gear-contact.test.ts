import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  CHARACTER_COMPONENT_SETS,
  type EquippedCharacterComponents,
} from "@sidereal/content/character-components";
import { ARSENAL_WEARABLES } from "@sidereal/content/crew-arsenal";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_SIDE_MOUNT } from "@sidereal/content/crew-pack-mounts";
import {
  CREW_STUDY,
  crewStudyUrl,
  LEGENDARY_GUN_CATALOG,
  MILITARY_GUN_CATALOG,
} from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { COVER_HEIGHT_M } from "@sidereal/sim/cover";
import { VAULT_LANDING_M, vaultPlace, vaultSeconds } from "@sidereal/sim/vault";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import { createStudyCrewOutfit } from "./crew-study-outfit";
import { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewMotion } from "./voxel-crew-clips";
import { createVoxelHeldItem } from "./voxel-held-item";
import { every } from "@sidereal/content/test-every";
import { drawNothing } from "./crew-test-support";

/** What a posed body does to the gear it wears, measured on the real meshes. */
const DT = 0.016;
const files = new Map<string, Uint8Array>();
const bytes = (url: string) => {
  const known =
    files.get(url) ??
    new Uint8Array(
      readFileSync(
        new URL(
          "../../../../assets/runtime/" + url.slice("/assets/".length),
          import.meta.url,
        ),
      ),
    );
  files.set(url, known);
  return known.slice();
};

let engine: NullEngine, scene: Scene;
/** One body for the whole file. It changes its clothes; loading it anew took most of the time. */
let body: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined,
  outfit: ReturnType<typeof createStudyCrewOutfit> | undefined,
  last: { dispose(): void } | undefined;
beforeAll(() => {
  engine = new NullEngine();
  engine.getDeltaTime = () => DT * 1000;
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  drawNothing(scene);
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
});
/** Catalogue entries given a size of their own by the test. */
const sized: { handScale?: number }[] = [];
const sideMount = CREW_SIDE_MOUNT.on;
afterEach(() => {
  CREW_SIDE_MOUNT.on = sideMount;
});
afterAll(() => {
  last?.dispose();
  outfit?.dispose();
  body?.dispose();
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});

type Triangles = Float32Array;
/** Cells of the depth maps, metres. */
const CELL = 1 / 64;

async function dressed(
  set: string | EquippedCharacterComponents,
  item?: string,
  /** Stretches the item: thickness, height, length. */
  shape = Vector3.One(),
  /** The size its catalogue entry asks for in the hand. */
  size?: number,
) {
  last?.dispose();
  for (const entry of sized.splice(0)) delete entry.handScale;
  const used = !!body;
  const crew = (body ??= await createVoxelCrewVisual(
    scene,
    new TransformNode("deck", scene),
    bytes(crewStudyUrl(CREW_STUDY.body.file)),
    {
      faceAtlas: false,
      studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
    },
  ));
  const clothes = (outfit ??= createStudyCrewOutfit(scene, crew, {
    face: false,
  }));
  clothes.apply({
    equippedComponents:
      typeof set === "string" ? CHARACTER_COMPONENT_SETS[set] : set,
  });
  await vi.waitFor(() => expect(clothes.pending).toBe(0), {
    interval: 1,
    timeout: 20000,
  });
  // It stands still again before it takes the next thing in its hands. Without reduced motion it
  // would begin to look round, as anybody does who has stood for a while.
  crew.root.position.setAll(0);
  crew.root.rotation.y = 0;
  for (let i = 0; used && i < 30; i++) {
    crew.update({ moving: false, seated: false, reducedMotion: true });
    scene.render();
  }
  let motion: VoxelCrewMotion = { moving: false, seated: false };
  const entry = CREW_STUDY.items["item." + item?.replaceAll("-", "_")];
  if (size) sized.push(Object.assign(entry, { handScale: size }));
  const held = createVoxelHeldItem(scene, crew, {
    resting: () => !motion.combat,
    // Where the camera of the game stands on foot.
    distance: () => 40,
    loadVisual: async (s, parent, id, options) => {
      const visual = await createVoxelItemVisual(s, parent, id, {
        ...options,
        source: bytes(
          crewStudyUrl(
            CREW_STUDY.items["item." + id.replaceAll("-", "_")].files.lod0.file,
          ),
        ),
      });
      // The front grip is where the clips expect it, whatever is built round it.
      if (!shape.equals(Vector3.One()))
        visual.supportTarget?.setParent(visual.root);
      for (const node of visual.root.getChildren(
        (n) => n instanceof TransformNode && n !== visual.supportTarget,
      ))
        (node as TransformNode).scaling.multiplyInPlace(shape);
      return visual;
    },
  });
  if (item) {
    held.set(item);
    await vi.waitFor(() => expect(held.visual).toBeTruthy(), {
      interval: 1,
      timeout: 20000,
    });
  }
  let stale = true,
    nodes: TransformNode[] = [],
    of: unknown;
  /** Brings the joints and the item to where the last frame left them. Only what is asked about
   * a frame needs this, and it takes longer than the frame. */
  const fresh = () => {
    if (!stale) return;
    stale = false;
    if (!nodes.length || of !== held.visual) {
      of = held.visual;
      const joints = new Set<unknown>(crew.joints.values()),
        item = held.visual?.root;
      nodes = crew.root
        .getChildTransformNodes(false)
        .filter((n) => joints.has(n) || n === item || n.isDescendantOf(item!));
    }
    for (const n of nodes) n.computeWorldMatrix(true);
  };
  const bind = (bone: string) =>
    crew
      .skeleton!.bones.find((b) => b.name === bone)!
      .getAbsoluteInverseBindMatrix();
  /** Rest pose of the whole body to where this joint has carried it. */
  const carried = (bone: string) => {
    fresh();
    return bind(bone).multiply(crew.joints.get(bone)!.computeWorldMatrix(true));
  };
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
  /** Whatever is in the hand or on the back. */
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
  /** A point in front of the body, this far above its feet. */
  const ahead = (up: number) =>
    crew.root.position.add(
      new Vector3(-Math.sin(yaw) * 6, up, -Math.cos(yaw) * 6),
    );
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
    if (more.combat && !("aimPoint" in more)) motion.aimPoint = ahead(1.08);
    crew.update(motion);
    scene.render();
    stale = true;
  };
  /** Degrees the face points below the horizon. */
  const down = (bone = "head") => {
    const to = Vector3.TransformNormal(new Vector3(0, 0, -1), carried(bone));
    return (-Math.asin(to.y / to.length()) * 180) / Math.PI;
  };
  /** Degrees the barrel points above the horizon. */
  const barrel = () => {
    fresh();
    const to = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      crew.joints.get("prop.R")!.computeWorldMatrix(true),
    );
    return (Math.asin(to.y / to.length()) * 180) / Math.PI;
  };
  const dispose = () => {
    last = undefined;
    held.dispose();
  };
  last = { dispose };
  return {
    outfit: clothes,
    get crew() {
      fresh();
      return crew;
    },
    get held() {
      fresh();
      return held;
    },
    fresh,
    step,
    ahead,
    down,
    barrel,
    carried,
    worn,
    props,
    dispose,
  };
}
type Dressed = Awaited<ReturnType<typeof dressed>>;

/** Where each line of sight from behind passes in and out of the solid, sorted. The blocks gear is
 * built of may overlap or lie inside each other. */
function crossings(at: Triangles, m?: Matrix, within?: Map<number, number[]>) {
  const hits = new Map<number, [z: number, side: number][]>();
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
        const hit: [number, number] = [z, Math.sign(area)];
        const list = hits.get(key);
        if (list) list.push(hit);
        else hits.set(key, [hit]);
      }
  }
  // The first surface a line meets is a way in, whichever way round the model is wound.
  let wound = 0;
  for (const list of hits.values()) {
    list.sort((a, b) => a[0] - b[0]);
    wound += list[0][1];
  }
  const map = new Map<number, number[]>();
  for (const [key, list] of hits) {
    const ends: number[] = [];
    let deep = 0;
    for (const [z, side] of list) {
      const was = deep > 0;
      deep += wound < 0 ? -side : side;
      if (was !== deep > 0) ends.push(z);
    }
    map.set(key, ends);
  }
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
it("carries the worn pack over the upper edge of thin cover on the way down", async () => {
  for (const back of ["field-pack", "wardrobe-suit-pack"]) {
    const d = await dressed({ back });
    const pack = sampled(d.worn(/^chest$/, /back\./));
    expect(pack.length).toBeGreaterThan(0);
    for (const quick of [false, true]) {
      const nearM = quick ? 0.9 : 0.4,
        farM = nearM + 0.2;
      const over = {
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: farM + VAULT_LANDING_M[quick ? "leap" : "climb"],
        nearM,
        farM,
        highNearM: nearM,
        highFarM: farM,
        heightM: COVER_HEIGHT_M,
        quick,
      };
      for (let i = 0; i < 45; i++)
        d.step(0, quick ? SPRINT_SPEED_MPS : 1.7, { sprinting: quick });
      const p = new Vector3();
      for (let seconds = 0; seconds < vaultSeconds(over); seconds += DT) {
        d.crew.root.position.z = -vaultPlace(over, seconds).y;
        d.step(0, 0, { vault: { over, seconds } });
        const chest = d.carried("chest");
        // Test the lip itself. Once landed the pack may rest against the vertical face.
        const crosses = pack.some((point) => {
          Vector3.TransformCoordinatesToRef(point, chest, p);
          return (
            -p.z > nearM &&
            -p.z < farM &&
            p.y <= over.heightM &&
            p.y > over.heightM - 0.04
          );
        });
        expect(crosses, back + " at " + seconds + " s").toBe(false);
      }
    }
  }
});

/** Smallest distance between body parts and the held or slung item, metres. */
function itemGap(d: Dressed, bones: string[]) {
  const parts = bones.map((bone) => ({
    bone,
    at: sampled(d.worn(new RegExp(`^${bone.replace(".", "\\.")}$`))),
  }));
  const items = d.props().map(({ mesh, at }) => ({ mesh, at: sampled(at) }));
  // It rides on the chest, so its points only have to be sorted once.
  const slung = d.carried("chest").clone().invert();
  const gun = items.flatMap(({ mesh, at }) => {
    const m = mesh.computeWorldMatrix(true).multiply(slung);
    return at.map((p) => Vector3.TransformCoordinates(p, m));
  });
  const R = 0.05,
    grid = new Map<number, Vector3[]>();
  const key = (x: number, y: number, z: number) =>
    (Math.floor(x / R) + 64) * 16384 +
    (Math.floor(y / R) + 64) * 128 +
    Math.floor(z / R) +
    64;
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.scale(-1);
  for (const p of gun) {
    const k = key(p.x, p.y, p.z);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
    low.minimizeInPlace(p);
    high.maximizeInPlace(p);
  }
  return () => {
    let best = Infinity;
    const chest = d.carried("chest").clone().invert();
    for (const { bone, at } of parts) {
      const m = d.carried(bone).multiply(chest);
      for (const q of at) {
        const p = Vector3.TransformCoordinates(q, m);
        if (
          p.x < low.x - R ||
          p.y < low.y - R ||
          p.z < low.z - R ||
          p.x > high.x + R ||
          p.y > high.y + R
        )
          continue;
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
const headOverlap = (d: Dressed) =>
  // A closed visor has a joint of its own and goes where the head does.
  heldOverlap(
    d,
    "head",
    Float32Array.from([
      ...d.worn(/^head$/),
      ...d.worn(/^part\./, /helmet|headwear/),
    ]),
  );
/** Litres of the held item inside something that a joint carries. */
function heldOverlap(d: Dressed, joint: string, worn: Triangles) {
  const items = d.props(),
    gear = crossings(worn);
  return () => {
    // As the joint sees it, so that the gear has to be measured only once.
    const from = d.carried(joint).clone().invert();
    return items.reduce(
      (sum, { mesh, at }) =>
        sum +
        shared(
          crossings(at, mesh.computeWorldMatrix(true).multiply(from), gear),
          gear,
        ),
      0,
    );
  };
}

const SPRINT = { sprinting: true },
  AIM = { combat: true };
type Case = [string, number, Partial<VoxelCrewMotion>];

it(
  "keeps the eyes level and the head off the pack in every set",
  () =>
    every(Object.keys(CHARACTER_COMPONENT_SETS), async (set) => {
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
        // Somebody who stands for longer than a second looks round, also down.
        const before = name === "standing" ? { reducedMotion: true } : more;
        for (let i = 0; i < 40; i++) d.step(0, speed, before);
        for (let i = 0; i < 40; i++) {
          d.step(0, speed, more);
          expect(Math.abs(d.down()), name).toBeLessThan(most);
          // The body still leans into a sprint; only the head stays up.
          if (name === "sprinting")
            expect(d.down("chest"), name).toBeGreaterThan(24);
          // The neck may not make up for more lean than this.
          expect(d.down("chest") - d.down(), name).toBeLessThan(25);
          if (i % 5 === 0) expect(overlap(), name).toBeLessThan(0.01);
        }
      }
    }),
  30000,
);

it(
  "aims level in free flight with the head clear of the pack and the gun",
  () =>
    every(["marine", "pilot", "none"], async (set) => {
      const eva = {
        phase: "free",
        forward: 0,
        strafe: 0,
        turn: 0,
        walking: false,
        cycling: false,
      } as const;
      for (const gun of ["pistol", "rifle", "heavy-gun"]) {
        const d = await dressed(set, gun);
        const inGun = headOverlap(d),
          inPack = packOverlap(d);
        for (let i = 0; i < 80; i++) {
          d.step(0, 0, { eva, combat: true });
          if (i < 60 || i % 5) continue;
          expect(inGun(), gun).toBeLessThan(0.15);
          if (set !== "none") expect(inPack(), gun).toBeLessThan(0.15);
          expect(Math.abs(d.barrel()), gun).toBeLessThan(6);
          expect(Math.abs(d.down()), gun).toBeLessThan(25);
        }
        d.dispose();
      }
    }),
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

it(
  "aims every gun past the helmet with both hands on it",
  () =>
    every(["pistol", "smg", ...LONG], async (gun) => {
      // The deepest helmet, the longest visor, and a bare head.
      for (const set of ["marine", "recon", "none"]) {
        const d = await dressed(set, gun);
        const inside = headOverlap(d);
        for (const speed of [0, WALK_SPEED_MPS]) {
          for (let i = 0; i < 40; i++) d.step(0, speed, AIM);
          for (let i = 0; i < 36; i++) {
            d.step(0, speed, AIM);
            expect(d.crew.supportError, set).toBeLessThan(0.004);
            if (i % 6 === 0) expect(inside(), set).toBeLessThan(0.005);
          }
        }
        d.dispose();
      }
    }),
  30000,
);

/** One closed helmet of every family there is. */
const CLOSED = Object.entries(CREW_STUDY.parts)
  .filter(([, p]) => p.slot === "helmet" && p.hair_mode === "hidden")
  .map(([id]) => id.replace(/[._]/g, "-"))
  .filter((id) => !/-(uncommon|rare|superior)$/.test(id))
  .map((id) => `wardrobe-${id}`)
  .filter((id) => ARSENAL_WEARABLES.some((w) => id === `wardrobe-${w.id}`));

it(
  "aims past every closed helmet",
  () =>
    every(["pistol", "rifle"], async (gun) => {
      const d = await dressed("none", gun);
      const up = () => ({ ...AIM, aimPoint: d.ahead(1.08 + 6 * 0.2) });
      for (const helmet of CLOSED) {
        d.outfit.apply({ equippedComponents: { helmet } });
        await vi.waitFor(() => expect(d.outfit.pending).toBe(0), {
          interval: 2,
          timeout: 20000,
        });
        const inside = headOverlap(d);
        for (const [speed, aim] of [
          [WALK_SPEED_MPS, () => AIM],
          [0, up],
        ] as const) {
          for (let i = 0; i < 16; i++) d.step(0, speed, aim());
          for (let i = 0; i < 9; i++) {
            d.step(0, speed, aim());
            if (i % 4 === 0) expect(inside(), helmet).toBeLessThan(0.001);
          }
          expect(d.crew.supportError, helmet).toBeLessThan(0.004);
        }
      }
    }),
  120000,
);

it(
  "brings every kind of gun up to a point high on a wall, also on a near one",
  () =>
    every(["pistol", "smg", "rifle", "heavy-gun"], async (gun) => {
      const steepest = gun === "heavy-gun" ? 28 : gun === "smg" ? 33 : 38;
      for (const set of ["marine", "none"]) {
        const d = await dressed(set, gun);
        const inside = headOverlap(d);
        for (const [far, up] of [
          [10, 1.3],
          [5, 1.75],
          [5, 3.4],
          [1.6, 2.2],
          [1.6, 3],
        ] as const) {
          const at = d.crew.root.position.add(new Vector3(0, up, -far)),
            aim = { ...AIM, aimPoint: at };
          for (let i = 0; i < 40; i++) d.step(0, 0, aim);
          const from = d.crew.joints.get("prop.R")!.getAbsolutePosition(),
            line =
              (Math.atan2(
                at.y - from.y,
                Math.hypot(at.x - from.x, at.z - from.z),
              ) *
                180) /
              Math.PI,
            where = `${set}, ${up} m up at ${far} m`;
          // Steeper than this the arms stop, and only the laser goes on.
          expect(d.barrel(), where).toBeGreaterThan(
            Math.min(line, steepest) - 1.5,
          );
          expect(d.barrel(), where).toBeLessThan(line + 1.5);
          expect(d.crew.supportError, where).toBeLessThan(0.004);
          expect(inside(), where).toBeLessThan(0.02);
        }
        d.dispose();
      }
    }),
  30000,
);

it(
  "keeps the heavy gun out of the head as it is aimed up",
  () =>
    every(["none", "engineer", "marine", "recon"], async (set) => {
      const d = await dressed(set, "heavy-gun");
      const inside = headOverlap(d);
      for (const speed of [0, WALK_SPEED_MPS])
        for (const degrees of [3, 6, 9, 12, 16]) {
          const up = 1.08 + 6 * Math.tan((degrees * Math.PI) / 180);
          const aim = () => ({ ...AIM, aimPoint: d.ahead(up) });
          for (let i = 0; i < 36; i++) d.step(0, speed, aim());
          for (let i = 0; i < 18; i++) {
            d.step(0, speed, aim());
            expect(d.crew.supportError, `${degrees}`).toBeLessThan(0.004);
            if (i % 6 === 0)
              expect(inside(), `${degrees} at ${speed}`).toBeLessThan(0.02);
          }
          // The eyes follow the barrel; the head is not tipped down out of its way.
          expect(-d.down()).toBeGreaterThan(degrees - 2);
        }
    }),
  30000,
);

it(
  "holds every gun level when nobody can say what it aims at",
  () =>
    every(["pistol", "smg", ...LONG], async (gun) => {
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
            if (i % 6 === 0) expect(inside(), set).toBeLessThan(0.005);
          }
        }
        d.dispose();
      }
    }),
  30000,
);

it("lowers an aimed gun into a sprint, and strafes with it, without a jerk of the arm", () =>
  every(["rifle", "pistol", "smg", "heavy-gun", "beam-rifle"], async (gun) => {
    const d = await dressed("none", gun);
    try {
      for (const pointed of [true, false]) {
        const joints = ["spine", "chest"]
          .concat(["shoulder.R", "upper_arm.R", "forearm.R", "hand.R"])
          .map((name) => d.crew.joints.get(name)!);
        const last = joints.map((n) => n.rotationQuaternion!.clone()),
          rates = joints.map(() => Vector3.Zero());
        /** Largest change in any joint's turning rate from one frame to the next, rad/s. */
        const jerk = (frames: number, vx: number, vy: number, more: object) => {
          let most = 0;
          for (let i = 0; i < frames; i++) {
            const at = d.crew.root.getAbsolutePosition();
            const aimPoint = pointed ? at.add(new Vector3(0, 1.08, -6)) : null;
            d.step(vx, vy, "combat" in more ? { ...more, aimPoint } : more);
            joints.forEach((n, k) => {
              const q = n.rotationQuaternion!,
                turn = q.multiply(last[k].conjugate());
              const rate = new Vector3(turn.x, turn.y, turn.z).scale(
                (turn.w < 0 ? -2 : 2) / DT,
              );
              most = Math.max(most, Vector3.Distance(rate, rates[k]));
              rates[k] = rate;
              last[k].copyFrom(q);
            });
          }
          return most;
        };
        const sprint = { sprinting: true };
        jerk(60, 0, 0, AIM);
        jerk(40, WALK_SPEED_MPS, 0, AIM);
        expect(jerk(40, -WALK_SPEED_MPS, 0, AIM)).toBeLessThan(30);
        expect(jerk(40, 0, 0, AIM)).toBeLessThan(30);
        expect(jerk(6, 0, SPRINT_SPEED_MPS, sprint)).toBeLessThan(30);
        // Raised again before it was down.
        expect(jerk(40, 0, 0, AIM)).toBeLessThan(30);
        expect(jerk(40, 0, SPRINT_SPEED_MPS, sprint)).toBeLessThan(30);
        jerk(40, 0, 0, AIM);
        expect(jerk(30, 0, 0, {})).toBeLessThan(30);
      }
    } finally {
      d.dispose();
    }
  }));

it(
  "raises every gun out of a sprint at the pace of an arm, and in time for the shot",
  () =>
    every(["pistol", "smg", ...LONG], async (gun) => {
      const d = await dressed("none", gun);
      const arms = ["upper_arm.R", "forearm.R", "hand.R"]
        .concat(["upper_arm.L", "forearm.L", "hand.L"])
        .map((name) => d.crew.joints.get(name)!);
      for (const how of [AIM, { ...AIM, aimPoint: undefined }])
        // Wherever the arms were in their swing.
        for (const frames of [40, 46, 53]) {
          for (let i = 0; i < frames; i++) d.step(0, SPRINT_SPEED_MPS, SPRINT);
          let last = arms.map((n) => n.rotationQuaternion!.clone()),
            level = Infinity;
          for (let i = 0; i < 40; i++) {
            d.step(0, 0, how);
            const now = arms.map((n) => n.rotationQuaternion!.clone());
            now.forEach((q, k) => {
              const cos = Math.min(1, Math.abs(Quaternion.Dot(q, last[k])));
              expect((2 * Math.acos(cos)) / DT, arms[k].name).toBeLessThan(28);
            });
            last = now;
            if (Math.abs(d.barrel()) < 3) level = Math.min(level, i * DT);
          }
          expect(level).toBeLessThan(0.26);
        }
    }),
  30000,
);

it(
  "holds larger and leaner guns in both hands and out of the face",
  () =>
    every(
      [
        ["a rifle at the larger size", "rifle", 0.85, Vector3.One()],
        ["a leaner, longer rifle", "rifle", 0.85, new Vector3(0.8, 0.8, 1.3)],
        ["a large beam rifle", "beam-rifle", 0.85, Vector3.One()],
        ["a large SMG", "smg", 0.85, Vector3.One()],
        ["a large heavy gun", "heavy-gun", 0.8, Vector3.One()],
      ],
      async (_, gun, size, shape) => {
        for (const set of ["marine", "recon", "none"]) {
          const d = await dressed(set, gun, shape, size);
          const inside = headOverlap(d);
          for (const degrees of [-12, 0, 10]) {
            const up = 1.08 + 6 * Math.tan((degrees * Math.PI) / 180);
            const aim = () => ({ ...AIM, aimPoint: d.ahead(up) });
            for (let i = 0; i < 40; i++) d.step(0, 0, aim());
            expect(d.crew.supportError, `${set} ${degrees}`).toBeLessThan(
              0.004,
            );
            expect(inside(), `${set} ${degrees}`).toBeLessThan(0.005);
            // Only a stock too long for the arms makes it smaller than asked for.
            expect(d.held.visual!.root.scaling.x).toBeLessThanOrEqual(size);
            expect(d.held.visual!.root.scaling.x).toBeGreaterThan(size * 0.8);
          }
          d.dispose();
        }
      },
    ),
  30000,
);

it(
  "keeps the other hand on every two-handed gun of the catalogues, slid back where the arm is too short",
  () =>
    every(
      [MILITARY_GUN_CATALOG, LEGENDARY_GUN_CATALOG].flatMap(({ items }) =>
        Object.entries(items)
          .filter(([, item]) => item.two_handed)
          .map(([id]) => id.slice("item.".length).replaceAll("_", "-")),
      ),
      async (gun) => {
        const d = await dressed("none", gun);
        // Every gun of the first catalogue does all four of these in the tests above.
        for (const [degrees, speed] of [
          [0, WALK_SPEED_MPS],
          [16, 0],
        ] as const) {
          const up = 1.08 + 6 * Math.tan((degrees * Math.PI) / 180);
          const aim = () => ({ ...AIM, aimPoint: d.ahead(up) });
          for (let i = 0; i < 40; i++) d.step(0, speed, aim());
          const hand = d.crew.joints.get("prop.L")!,
            socket = d.held.visual!.supportTarget!,
            back = d.crew.joints.get("prop.R")!;
          let last: number | undefined;
          for (let i = 0; i < 40; i++) {
            d.step(0, speed, aim());
            expect(d.crew.supportError, `${degrees}`).toBeLessThan(0.004);
            const along = Vector3.TransformNormal(
              new Vector3(0, 0, 1),
              back.computeWorldMatrix(true),
            ).normalize();
            const slid = Vector3.Dot(
              hand
                .getAbsolutePosition()
                .subtract(socket.computeWorldMatrix(true).getTranslation()),
              along,
            );
            // It follows the steps without a jump.
            if (last !== undefined)
              expect(Math.abs(slid - last), `${degrees}`).toBeLessThan(0.006);
            last = slid;
          }
        }
      },
    ),
  30000,
);

it(
  "holds the heavy gun between the shoulder plates of the broad sets",
  () =>
    every(["marine", "engineer", "security", "sapper", "cask"], async (set) => {
      const made = (slot: string) => [slot, `armor-${slot}-${set}-superior`];
      const d = await dressed(
        CHARACTER_COMPONENT_SETS[set] ??
          Object.fromEntries(["helmet", "chest", "shoulders"].map(made)),
        "heavy-gun",
      );
      const plates = (["L", "R"] as const).map((side) =>
        heldOverlap(
          d,
          `upper_arm.${side}`,
          d.worn(new RegExp(`^upper_arm\\.${side}$`)),
        ),
      );
      for (const speed of [0, WALK_SPEED_MPS])
        for (const degrees of [0, 12]) {
          const up = 1.08 + 6 * Math.tan((degrees * Math.PI) / 180);
          const aim = () => ({ ...AIM, aimPoint: d.ahead(up) });
          for (let i = 0; i < 40; i++) d.step(0, speed, aim());
          for (let i = 0; i < 24; i++) {
            d.step(0, speed, aim());
            expect(d.crew.supportError, `${degrees}`).toBeLessThan(0.004);
            if (i % 6 === 0)
              // The butt is pressed against the right shoulder; the left one is clear of the gun.
              for (const [side, most] of [1.25, 2.5].entries())
                expect(
                  plates[side](),
                  `${side ? "right" : "left"}, ${degrees} at ${speed}`,
                ).toBeLessThan(most);
          }
        }
    }),
  60000,
);

it("breathes and is late with a heavy gun, and still points where it is aimed", async () => {
  const late: number[] = [];
  for (const gun of ["pistol", "rifle", "heavy-gun"]) {
    const d = await dressed("none", gun);
    const inside = headOverlap(d);
    const grip = d.crew.joints.get("prop.R")!,
      head = d.crew.joints.get("head")!;
    /** How far the weapon strays about the head, metres, while the barrel stays on the point. */
    const strays = (frames: number, vx: number) => {
      const low = new Vector3(9, 9, 9),
        high = low.scale(-1);
      for (let i = 0; i < frames; i++) {
        d.step(vx, 0, AIM);
        d.fresh();
        const at = grip.getAbsolutePosition();
        const along = Vector3.TransformNormal(
          new Vector3(0, 0, -1),
          grip.getWorldMatrix(),
        ).normalize();
        const to = d.ahead(1.08).subtract(at).normalize();
        // A tenth of a degree is a centimetre at six metres.
        expect(Vector3.Cross(along, to).length(), gun).toBeLessThan(0.0018);
        expect(d.crew.supportError, gun).toBeLessThan(0.004);
        if (i % 6 === 0) expect(inside(), gun).toBeLessThan(0.005);
        const away = at.subtract(head.getAbsolutePosition());
        low.minimizeInPlace(away);
        high.maximizeInPlace(away);
      }
      return high.subtract(low);
    };
    for (let i = 0; i < 90; i++) d.step(0, 0, AIM);
    const still = strays(300, 0);
    expect(still.y, gun).toBeGreaterThan(0.002);
    expect(still.y, gun).toBeLessThan(0.008);
    strays(40, WALK_SPEED_MPS);
    const turned = strays(30, -WALK_SPEED_MPS);
    expect(turned.length(), gun).toBeLessThan(0.03);
    late.push(turned.x);
    d.dispose();
  }
  expect(late[2]).toBeGreaterThan(late[1]);
}, 30000);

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

/** Nearest and furthest of the triangles along each line of sight from behind, fine enough for a clip. */
function silhouette(at: Triangles, m?: Matrix, cell = 1 / 200) {
  const map = new Map<number, [number, number]>();
  const p = [0, 1, 2].map(() => Vector3.Zero());
  for (let i = 0; i < at.length; i += 9) {
    p.forEach((q, k) => {
      q.copyFromFloats(at[i + k * 3], at[i + k * 3 + 1], at[i + k * 3 + 2]);
      if (m) Vector3.TransformCoordinatesToRef(q, m, q);
    });
    const [a, b, c] = p;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-9) continue;
    const range = (axis: "x" | "y") => [
      Math.ceil(Math.min(a[axis], b[axis], c[axis]) / cell),
      Math.floor(Math.max(a[axis], b[axis], c[axis]) / cell),
    ];
    const [x0, x1] = range("x"),
      [y0, y1] = range("y");
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x * cell - a.x,
          py = y * cell - a.y;
        const u = (px * (c.y - a.y) - (c.x - a.x) * py) / area,
          v = ((b.x - a.x) * py - px * (b.y - a.y)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a.z + (b.z - a.z) * u + (c.z - a.z) * v;
        const key = (y + 2048) * 4096 + x + 2048,
          seen = map.get(key);
        if (!seen) map.set(key, [z, z]);
        else {
          seen[0] = Math.min(seen[0], z);
          seen[1] = Math.max(seen[1], z);
        }
      }
  }
  return map;
}
/** How a slung weapon lies: depth it sinks into the back, and how far apart along it the
 * places are where it is held within 5 mm, metres as shown in the game. */
function lying(d: Dressed) {
  const shown = d.crew.modelScale;
  const chest = d.carried("chest").clone().invert();
  const back = silhouette(d.worn(/^chest$/, /^(?!sling-strap$)/));
  const near = 0.005 / shown;
  const held = new Map([...back].map(([k, [, high]]) => [k, high]));
  // The hips turn under the chest that carries it, so it rests a voxel clear of the belt.
  const belt = silhouette(d.worn(/^(spine|pelvis)$/, /^(?!sling-strap$)/));
  const muzzle = Vector3.TransformNormal(
    new Vector3(0, 0, -1),
    d.held.visual!.root.computeWorldMatrix(true).multiply(chest),
  ).normalize();
  let sunk = 0,
    off = Infinity,
    low = Infinity,
    high = -Infinity;
  for (const { mesh, at } of d.props())
    for (const [k, [front]] of silhouette(
      at,
      mesh.computeWorldMatrix(true).multiply(chest),
    )) {
      const s =
        (((k % 4096) - 2048) / 200) * muzzle.x +
        ((Math.floor(k / 4096) - 2048) / 200) * muzzle.y;
      const hips = belt.get(k)?.[1];
      if (hips !== undefined && Math.abs(front - hips - 1 / 32) < near) {
        low = Math.min(low, s);
        high = Math.max(high, s);
      }
      const z = held.get(k);
      if (z === undefined || z < 0) continue;
      // Rays that graze an edge say nothing about depth.
      if (z - front > 0.002) sunk++;
      off = Math.min(off, front - z);
      if (Math.abs(front - z) > near) continue;
      low = Math.min(low, s);
      high = Math.max(high, s);
    }
  return {
    /** Square centimetres of the weapon more than 2 mm inside the back. */
    sunk: (sunk * shown * shown) / 4,
    apart: (high - low) * shown,
    /** Air between the back and the nearest of the weapon. */
    off: off * shown,
  };
}

/** How a weapon hangs beside the pack, voxels; undefined when it lies on the back. */
function hanging(d: Dressed) {
  const rest = Matrix.Invert(d.carried("chest")),
    span = [Infinity, -Infinity, Infinity, -Infinity],
    p = new Vector3();
  for (const { mesh, at } of d.props()) {
    const m = mesh.computeWorldMatrix(true).multiply(rest);
    for (let i = 0; i < at.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        at[i],
        at[i + 1],
        at[i + 2],
        m,
        p,
      ).scaleInPlace(32);
      span[0] = Math.min(span[0], p.x);
      span[1] = Math.max(span[1], p.x);
      span[2] = Math.min(span[2], p.y);
      span[3] = Math.max(span[3], p.y);
    }
  }
  if (span[0] < 0) return;
  const pack = d.worn(/./, /back\./);
  let side = 0;
  for (let i = 0; i < pack.length; i += 3)
    if (pack[i + 1] * 32 > span[2] && pack[i + 1] * 32 < span[3])
      side = Math.max(side, pack[i] * 32);
  return { gap: span[0] - side, out: span[1] };
}

it(
  "rests every slung weapon on the back of every set",
  () =>
    every([...Object.keys(CHARACTER_COMPONENT_SETS), "none"], async (set) => {
      for (const gun of LONG) {
        const d = await dressed(set, gun);
        d.step(0, 0);
        const h = hanging(d);
        if (h) {
          // Against the side of the pack, and hardly further out than the arm in front of it.
          expect(h.gap, gun).toBeGreaterThan(0);
          expect(h.gap, gun).toBeLessThan(0.4);
          expect(h.out, gun).toBeLessThan(16.6);
          d.dispose();
          continue;
        }
        const s = lying(d);
        expect(s.sunk, gun).toBeLessThan(3);
        // On a bare back the hips turn under it, so it lies just clear of the chest.
        expect(s.off, gun).toBeLessThan(set === "none" ? 0.05 : 0.005);
        if (set !== "none") expect(s.apart, gun).toBeGreaterThan(0.12);
        d.dispose();
      }
    }),
  30000,
);

it(
  "rests a weapon of any shape",
  () =>
    every(
      [
        ["a thin one", new Vector3(0.5, 0.7, 0.9)],
        ["a fat one", new Vector3(2, 1, 0.8)],
        ["a long one", new Vector3(1.2, 1.1, 1.25)],
        ["a tall one", new Vector3(1, 1.5, 1)],
      ],
      async (_, shape) => {
        for (const set of ["marine", "medic", "captain", "none"]) {
          const d = await dressed(set, "rifle", shape);
          d.step(0, 0);
          const h = hanging(d);
          if (h) expect(h.gap, set).toBeGreaterThan(0);
          const s = lying(d);
          if (!h) expect(s.sunk, set).toBeLessThan(3);
          if (set === "none") expect(s.off).toBeLessThan(0.08);
          else if (!h) expect(s.apart, set).toBeGreaterThan(0.1);
          d.dispose();
        }
      },
    ),
  30000,
);

it(
  "swings both arms clear of every slung weapon",
  () =>
    every(LONG, async (gun) => {
      // The thickest arms, the two shallowest packs, and none.
      for (const set of ["marine", "pilot", "captain", "none"]) {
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
              // The thickest sleeves pass a gun beside the pack closely.
              expect(gap(), `${set} ${name}`).toBeGreaterThan(
                set === "marine" ? 0.005 : 0.01,
              );
          }
        }
        d.dispose();
      }
    }),
  30000,
);

it(
  "keeps the head of a crouched body clear of every slung weapon",
  () =>
    every(LONG, async (gun) => {
      // Two that carry it on the back: every other pack of the first sets has room beside it.
      for (const set of ["suit pack", "none"]) {
        const d = await dressed(
          set === "none"
            ? set
            : { ...CHARACTER_COMPONENT_SETS.pilot, back: "wardrobe-suit-pack" },
          gun,
        );
        for (const speed of [0, 0.6 * WALK_SPEED_MPS]) {
          for (let i = 0; i < 40; i++) d.step(0, speed, { crouching: true });
          const gap = itemGap(d, ["head", "pelvis", "thigh.R", "thigh.L"]);
          for (let i = 0; i < 24; i++) {
            d.step(0, speed, { crouching: true });
            if (i % 6 === 0) expect(gap(), set).toBeGreaterThan(0.01);
          }
        }
        d.dispose();
      }
    }),
  30000,
);

it(
  "hangs every larger weapon beside a pack of the usual width, clear of the arm",
  () =>
    every(LONG, async (gun) => {
      CREW_SIDE_MOUNT.on = true;
      const d = await dressed(
        { ...CHARACTER_COMPONENT_SETS.pilot, back: "wardrobe-t1-back" },
        gun,
        undefined,
        0.85,
      );
      d.step(0, 0);
      const h = hanging(d)!;
      expect(h.gap).toBeGreaterThan(0);
      // In line with the arms, and the heaviest gun hardly past them.
      expect(h.out).toBeLessThan(16.6);
      for (const [speed, more] of [
        [WALK_SPEED_MPS, {}],
        [SPRINT_SPEED_MPS, SPRINT],
        [0.6 * WALK_SPEED_MPS, { crouching: true }],
      ] as const) {
        for (let i = 0; i < 30; i++) d.step(0, speed, more);
        // It slides down the back of a body that ducks.
        const gap = itemGap(d, ["upper_arm.R", "forearm.R", "hand.R", "head"]);
        for (let i = 0; i < 40; i++) {
          d.step(0, speed, more);
          if (i % 4 === 0) expect(gap()).toBeGreaterThan(0.01);
        }
      }
      d.dispose();
    }),
  30000,
);

it(
  "carries a slung weapon on a strap over every set",
  () =>
    every([...Object.keys(CHARACTER_COMPONENT_SETS), "none"], async (set) => {
      const d = await dressed(set, "rifle");
      const strap = () => d.worn(/./, /^sling-strap$/);
      d.step(0, 0);
      expect(strap().length).toBeGreaterThan(0);
      // Two clips on the side of a pack do without one.
      if (hanging(d)) return expect(strap().length).toBe(2 * 12 * 9);
      // It crosses the chest outside whatever is worn there, and close to it.
      const front = silhouette(
        d.worn(/^(chest|spine|neck)$/, /^(?!sling-strap$)/),
      );
      let cells = 0,
        hidden = 0;
      for (const [k, [near]] of silhouette(strap())) {
        const worn = front.get(k)?.[0];
        // Only the half that lies in front of the body.
        if (worn === undefined || near > 0) continue;
        cells++;
        if (near > worn + 0.002) hidden++;
      }
      expect(cells).toBeGreaterThan(100);
      expect(hidden / cells).toBeLessThan(0.05);
      // In the hand it needs none.
      for (let i = 0; i < 40; i++) d.step(0, 0, AIM);
      expect(strap().length).toBe(0);
    }),
  30000,
);

it(
  "takes every gun between the hand and the body without a jump",
  () =>
    every(["pistol", "smg", ...LONG], async (item) => {
      const at = await dressed("recon", item);
      const { crew, held } = at;
      const place = () => {
        at.fresh();
        const m = held
          .visual!.root.computeWorldMatrix(true)
          .multiply(Matrix.Invert(at.carried("chest")));
        return m.getTranslation();
      };
      const run = (n: number, more: Partial<VoxelCrewMotion>) => {
        let most = 0,
          last = place(),
          frames = 0;
        for (let i = 0; i < n; i++) {
          at.step(0, more.sprinting ? SPRINT_SPEED_MPS : 0, more);
          const now = place(),
            went = Vector3.Distance(now, last);
          most = Math.max(most, went);
          if (went > 0.03) frames++;
          last = now;
        }
        return { most, frames };
      };
      run(60, { combat: true });
      const stowing = run(40, {});
      run(40, { sprinting: true });
      const drawing = run(30, { combat: true });
      if (process.env.MEASURE)
        console.log(
          `@@ ${item} stow ${stowing.most.toFixed(3)} (${stowing.frames}) draw ${drawing.most.toFixed(3)} (${drawing.frames})`,
        );
      // Carried on the body it used to be half a metre away one frame later.
      expect(stowing.most).toBeLessThan(0.135);
      expect(drawing.most).toBeLessThan(0.23);
      // A shot in the middle of it leaves from the hand.
      run(40, {});
      run(3, { combat: true });
      const early = held.muzzle()!.position;
      held.playItem("fire");
      expect(Vector3.Distance(held.muzzle()!.position, early)).toBeLessThan(
        1e-6,
      );
      run(3, { combat: true });
      expect(held.visual!.root.position.length()).toBeLessThan(1e-6);
      expect(crew.upright).toBe(true);
      at.dispose();
    }),
  30000,
);

it(
  "shows the shell from the game camera past the gloves",
  () =>
    every(["recon", "marine", "none"], async (set) => {
      const at = await dressed(set, "shotgun");
      const { crew, held } = at;
      const gloves = ["hand.L", "fingers.L", "index.L", "thumb.L"].map(
        (bone): [string, Triangles] => [
          bone,
          at.worn(new RegExp(`^${bone.replace(".", "\\.")}$`)),
        ],
      );
      expect(gloves[0][1].length).toBeGreaterThan(0);
      for (let i = 0; i < 60; i++) at.step(0, 0, { combat: true });
      held.reload();
      const seen: number[] = [];
      for (let i = 0; i < 60; i++) {
        at.step(0, 0, { combat: true });
        const f = (crew.acting?.seconds ?? 9) * 24;
        if (f < 20 || f > 22 || i % 2) continue;
        at.fresh();
        const shell = held
          .visual!.root.getChildMeshes()
          .find((m) => m.name === "reload-shell")!;
        expect(shell.isEnabled()).toBe(true);
        const { minimum, maximum } = shell.getBoundingInfo().boundingBox;
        const world = shell.computeWorldMatrix(true);
        const glove = gloves.flatMap(([bone, points]) => {
          const by = at.carried(bone);
          return Array.from({ length: points.length / 3 }, (_, k) =>
            Vector3.TransformCoordinates(
              new Vector3().fromArray(points, k * 3),
              by,
            ),
          );
        });
        // The camera looks down at 50 degrees, here from the front right of the body.
        const up = (50 * Math.PI) / 180;
        const side = (45 * Math.PI) / 180;
        const toCamera = new Vector3(
          Math.sin(side) * Math.cos(up),
          Math.sin(up),
          -Math.cos(side) * Math.cos(up),
        );
        let open = 0,
          all = 0;
        for (const x of [0.1, 0.5, 0.9])
          for (let z = 0.05; z < 1; z += 0.1) {
            const from = Vector3.TransformCoordinates(
              new Vector3(
                minimum.x + (maximum.x - minimum.x) * x,
                maximum.y,
                minimum.z + (maximum.z - minimum.z) * z,
              ),
              world,
            );
            const ray = new Ray(from, toCamera, 1);
            let hidden = false;
            for (let k = 0; k < glove.length && !hidden; k += 3)
              hidden = !!ray.intersectsTriangle(
                glove[k],
                glove[k + 1],
                glove[k + 2],
              );
            all++;
            if (!hidden) open++;
          }
        seen.push(open / all);
      }
      expect(seen.length).toBeGreaterThan(1);
      // A shell that lay in the palm showed a tenth of itself here.
      expect(Math.min(...seen)).toBeGreaterThan(0.35);
      at.dispose();
    }),
  30000,
);

it(
  "changes the magazine of every gun with the hand",
  () =>
    every(["pistol", "smg", ...LONG], async (item) => {
      const at = await dressed("recon", item);
      const { crew, held } = at;
      const aim = { combat: true };
      for (let i = 0; i < 60; i++) at.step(0, 0, aim);
      const nodes = () =>
        held
          .visual!.root.getChildTransformNodes(false)
          .filter((n) => /^part\.(mag|cell|canister)$|^reload-/.test(n.name));
      const rest = nodes().map((n) => n.position.clone());
      const inHand = () => {
        at.fresh();
        const part = nodes()[0];
        return part?.isEnabled()
          ? part
              .computeWorldMatrix(true)
              .multiply(
                Matrix.Invert(
                  crew.joints.get("prop.L")!.computeWorldMatrix(true),
                ),
              )
              .getTranslation()
          : undefined;
      };
      expect(held.reload()).toBe(true);
      const grip: Vector3[] = [];
      let most = 0,
        last: Vector3 | undefined;
      for (let i = 0; i < 100; i++) {
        at.step(0, 0, aim);
        const f = (crew.acting?.seconds ?? 9) * 24;
        if (f > 13.5 && f < 16.5) {
          const p = inHand();
          if (p) grip.push(p);
        }
        // Never a jump on its way from the belt to the weapon.
        if (f > 13.5 && f < 26) {
          const p = nodes()[0]?.getAbsolutePosition().clone();
          if (p && last) most = Math.max(most, Vector3.Distance(p, last));
          last = p;
        }
      }
      const spread = grip.reduce(
        (m, p) => Math.max(m, Vector3.Distance(p, grip[0])),
        0,
      );
      if (process.env.MEASURE)
        console.log(
          `@@ ${item} grip ${grip.length} spread ${spread.toFixed(4)} reach ${grip[0]?.length().toFixed(3)} step ${most.toFixed(3)}`,
        );
      expect(grip.length).toBeGreaterThan(3);
      expect(spread).toBeLessThan(0.002);
      expect(grip[0].length()).toBeLessThan(0.3);
      expect(most).toBeLessThan(0.12);
      const home = () =>
        nodes()
          .filter((n) => n.name.startsWith("part."))
          .forEach((n, i) => {
            expect(n.isEnabled()).toBe(true);
            expect(Vector3.Distance(n.position, rest[i])).toBeLessThan(1e-4);
          });
      home();
      // Put away half way through, nothing is left hanging out.
      held.reload();
      for (let i = 0; i < 30; i++) at.step(0, 0, aim);
      for (let i = 0; i < 80; i++) at.step(0, 0, {});
      home();
      expect(
        nodes().some((n) => n.name === "reload-shell" && n.isEnabled()),
      ).toBe(false);
      at.dispose();
    }),
  30000,
);
