import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Material } from "@babylonjs/core/Materials/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF/2.0";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { weaponCycle } from "@sidereal/sim/ship-defense";
import { afterAll, describe, expect, it } from "vitest";
import components from "@sidereal/content/ship-components.v1.json";
import { ENERGY_COLOR } from "@sidereal/content/weapon-feel";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { STATION_SLOTS } from "../station/geometry";
import {
  createGunMaterials,
  GUN_STATES,
  gunKitIds,
  gunKitPiece,
  gunMuzzles,
  loadGunKitPiece,
  turretFor,
  type GunState,
} from ".";
import { firedMuzzles } from "../ship-activation";
import { every } from "@sidereal/content/test-every";

const folder = new URL(
  "../../../../assets/runtime/gun-kit/r002/",
  import.meta.url,
);
const bytes = async (file: string) =>
  new Uint8Array(readFileSync(new URL(file, folder)));
const engine = new NullEngine(),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
afterAll(() => {
  scene.dispose();
  engine.dispose();
});
/** The mount standard: metres and triangles by size. */
const STANDARD = {
  sm: { tiles: 1, tip: 2, height: 1.3, gun: [1200, 400], mount: [200, 70] },
  md: { tiles: 2, tip: 4, height: 2.6, gun: [2400, 800], mount: [400, 130] },
  lg: { tiles: 3, tip: 6, height: 4, gun: [3800, 1250], mount: [700, 230] },
  xl: { tiles: 4, tip: 8, height: 5, gun: [5000, 1650], mount: [1000, 330] },
} as const;
const standard = (id: string) =>
  STANDARD[id.split(".").at(-1) as keyof typeof STANDARD];
const all = gunKitIds().filter((id) => !id.startsWith("mount.")),
  sides = all.filter((id) => gunKitPiece(id)!.side),
  guns = all.filter((id) => !sides.includes(id)),
  mounts = gunKitIds().filter((id) => id.startsWith("mount."));

/** Corners and triangles of a piece as it stands at rest, each triangle turned
 * so that the side that is drawn is its front. */
function shape(id: string, parts: ReadonlyMap<string, Mesh>) {
  const points: number[][] = [],
    faces: number[][] = [];
  for (const [node, mesh] of parts) {
    const { side, axis, pivot } = gunKitPiece(id)!,
      [px, py, pz] =
        side && (node === "yaw" || node === "barrel")
          ? axis!
          : side || node === "yaw" || node === "frame"
            ? [0, 0, 0]
            : pivot!,
      from = points.length,
      at = mesh.getVerticesData(VertexBuffer.PositionKind)!,
      index = mesh.getIndices()!,
      front =
        mesh.sideOrientation === Material.CounterClockWiseSideOrientation
          ? [0, 1, 2]
          : [0, 2, 1];
    for (let i = 0; i < at.length; i += 3)
      points.push([at[i]! + px, at[i + 1]! + py, at[i + 2]! + pz]);
    for (let i = 0; i < index.length; i += 3)
      faces.push(front.map((k) => index[i + k]! + from));
  }
  return { points, faces };
}

it("ships every file unchanged and nothing else", async () => {
  const files = gunKitIds().flatMap((id) => gunKitPiece(id)!.files);
  expect(readdirSync(folder).sort()).toEqual(files.map((f) => f.file).sort());
  for (const { file, bytes: size, sha256 } of files) {
    const raw = await bytes(file);
    expect(raw.byteLength, file).toBe(size);
    expect(createHash("sha256").update(raw).digest("hex"), file).toBe(sha256);
  }
});

it("has every gun of the catalogue and every mount", () => {
  const kinds = new Set(all.map((id) => id.split(".")[0]));
  expect([...kinds].sort()).toEqual([
    "autocannon",
    "flak-cannon",
    "laser-cannon",
    "mining-laser",
    "missile-pod",
    "plasma-turret",
    "point-defense",
    "railgun",
    "side-cannon",
    "torpedo-launcher",
  ]);
  expect([...all].sort()).toEqual(
    components.components
      .map(({ id }) => id)
      .filter((id) => kinds.has(id.split(".")[0]!))
      .sort(),
  );
  expect(mounts).toHaveLength(7);
  // A ring carries one size less than its own.
  expect(
    ["autocannon.lg", "point-defense.md", "flak-cannon.sm"].map(turretFor),
  ).toEqual(["mount.turret.xl", "mount.turret.lg", "mount.turret.md"]);
  expect(turretFor("railgun.xl")).toBeUndefined();
  // Side guns stand on the hull and never on a ring.
  expect(sides).toHaveLength(5);
  for (const id of sides) expect(turretFor(id)).toBeUndefined();
  // The count of barrels or torpedoes tells the size.
  expect(sides.map((id) => [id, gunMuzzles(id).length])).toEqual(
    expect.arrayContaining([
      ["torpedo-launcher.md", 1],
      ["torpedo-launcher.lg", 2],
      ["side-cannon.sm", 1],
      ["side-cannon.md", 2],
      ["side-cannon.lg", 3],
    ]),
  );
  for (const id of guns)
    expect(gunMuzzles(id).length, id).toBe(
      id === "autocannon.md" || id === "flak-cannon.md"
        ? 2
        : id === "autocannon.lg" || id === "flak-cannon.lg"
          ? 3
          : 1,
    );
});

describe.each([
  [0, "near"],
  [1, "far"],
] as const)("version %i, %s", (lod, _name) => {
  it("every gun keeps to the size of its mount", () =>
    every(guns, async (id) => {
      const parts = await loadGunKitPiece(scene, id, !!lod, bytes),
        { points, faces } = shape(id, parts),
        { tiles, tip, height, gun } = standard(id);
      expect([...parts.keys()]).toEqual(
        id.startsWith("point")
          ? ["yaw", "barrel", "spin"]
          : id.startsWith("missile")
            ? ["yaw"]
            : ["yaw", "barrel"],
      );
      expect(faces.length).toBe(gunKitPiece(id)!.triangles[lod]);
      expect(faces.length).toBeLessThanOrEqual(gun[lod]);
      const most = (of: (p: number[]) => number, from = points) =>
        Math.max(...from.map(of));
      expect(most(([x]) => Math.abs(x!))).toBeLessThanOrEqual(tiles / 2 + 0.01);
      expect(most(([, y]) => y!)).toBeLessThanOrEqual(height);
      expect(Math.min(...points.map(([, y]) => y!))).toBeCloseTo(0, 3);
      expect(most(([, , z]) => -z!)).toBeLessThanOrEqual(tip);
      // Low parts stay over the tiles: turning on a ring one size larger, and still on a fixed plate.
      const low = (roof: number) => points.filter(([, y]) => y! < 1 - roof);
      expect(
        most(([x, , z]) => Math.hypot(x!, z!), low(0.375)),
      ).toBeLessThanOrEqual((tiles + 1) / 2);
      expect(most(([, , z]) => Math.abs(z!), low(0.25))).toBeLessThanOrEqual(
        tiles / 2 + 0.01,
      );
      // The body may sweep over 0.6 of the ring's width, the barrels farther.
      const body = shape(id, new Map([["yaw", parts.get("yaw")!]])).points;
      expect(most(([x, , z]) => Math.hypot(x!, z!), body)).toBeLessThanOrEqual(
        (tiles + 1) * 0.6,
      );
      // Shots start at the end of the barrels.
      for (const [x, y, z] of gunMuzzles(id)) {
        // A pod has tubes and no barrels.
        if (parts.has("barrel")) {
          expect(z).toBeCloseTo(-most((p) => -p[2]!), 1);
          expect(y).toBeCloseTo(gunKitPiece(id)!.pivot![1], 3);
        }
        expect(Math.abs(x)).toBeLessThan(tiles / 2);
      }
    }));

  it("every side gun keeps to the space its component names", () =>
    every(sides, async (id) => {
      const parts = await loadGunKitPiece(scene, id, !!lod, bytes),
        { points, faces } = shape(id, parts),
        { gun, mount } = standard(id),
        [[left, out, low], [right, , high]] = components.components.find(
          (c) => c.id === id,
        )!.mount.envelopeM as [number[], number[]];
      expect([...parts.keys()].sort()).toEqual(
        id.startsWith("torpedo")
          ? ["doorD", "doorU", "frame", "load"]
          : ["barrel", "frame", "yaw"],
      );
      expect(faces.length).toBe(gunKitPiece(id)!.triangles[lod]);
      expect(faces.length).toBeLessThanOrEqual(gun[lod] + mount[lod]);
      for (const [x, y, z] of points) {
        expect(x).toBeGreaterThanOrEqual(left! - 0.01);
        expect(x).toBeLessThanOrEqual(right! + 0.01);
        expect(y).toBeGreaterThanOrEqual(low! - 0.01);
        expect(y).toBeLessThanOrEqual(high! + 0.01);
        // The hull is behind it.
        expect(z).toBeLessThanOrEqual(0.001);
        expect(z).toBeGreaterThanOrEqual(out! - 0.01);
      }
      const tip = Math.min(...points.map(([, , z]) => z!));
      for (const [x, y, z] of gunMuzzles(id)) {
        expect(z).toBeCloseTo(tip, 1);
        expect(y).toBe(0);
        expect(Math.abs(x)).toBeLessThan(right!);
      }
    }));

  it("every mount fills its tiles", () =>
    every(mounts, async (id) => {
      const { points, faces } = shape(
          id,
          await loadGunKitPiece(scene, id, !!lod, bytes),
        ),
        { tiles, mount } = standard(id),
        top = id.includes("turret") ? 0.375 : 0.25;
      expect(faces.length).toBeLessThanOrEqual(mount[lod]);
      for (const axis of [0, 2]) {
        const reach = Math.max(...points.map((p) => Math.abs(p[axis]!)));
        expect(reach).toBeLessThanOrEqual(tiles / 2);
        expect(reach).toBeGreaterThan(tiles / 2 - 0.06);
      }
      expect(Math.max(...points.map(([, y]) => y!))).toBeCloseTo(top, 3);
      expect(gunKitPiece(id)!.sockets["socket.gun"]).toEqual([0, top, 0]);
    }));

  it("every part is closed from every side", () =>
    every(gunKitIds(), async (id) => {
      const { points, faces } = shape(
        id,
        await loadGunKitPiece(scene, id, !!lod, bytes),
      );
      // A look may slip exactly through an edge; an open side shows in dozens. The
      // hoops of a launcher are blocks laid end to end, with more such edges.
      expect(openSights(points, faces)).toBeLessThanOrEqual(
        id.startsWith("torpedo") ? 5 : 2,
      );
    }));
});

/** Of many looks at a shape from outside, how many meet the back of a face first. */
function openSights(points: number[][], faces: number[][], looks = 900) {
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!),
    cross = (a: number[], b: number[]) => [
      a[1]! * b[2]! - a[2]! * b[1]!,
      a[2]! * b[0]! - a[0]! * b[2]!,
      a[0]! * b[1]! - a[1]! * b[0]!,
    ],
    dot = (a: number[], b: number[]) =>
      a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const triangles = faces.map(([a, b, c]) => {
    const p = points[a!]!,
      u = sub(points[b!]!, p),
      v = sub(points[c!]!, p);
    return { p, u, v, n: cross(u, v) };
  });
  let open = 0;
  for (let i = 0; i < looks; i++) {
    // Evenly round the shape, each at another of its corners.
    const up = 1 - (2 * (i + 0.5)) / looks,
      turn = i * 2.399963,
      flat = Math.sqrt(1 - up * up),
      way = [-flat * Math.cos(turn), -up, -flat * Math.sin(turn)],
      aim = [0, 0, 0].map((_, k) =>
        [0.21, 0.33, 0.46].reduce(
          (sum, share, j) =>
            sum + points[(i * 7919 + j * 104729) % points.length]![k]! * share,
          0,
        ),
      ),
      eye = aim.map((v, k) => v - way[k]! * 30);
    let nearest = Infinity,
      behind = false;
    for (const { p, u, v, n } of triangles) {
      const h = cross(way, v),
        det = dot(u, h);
      if (Math.abs(det) < 1e-12) continue;
      const s = sub(eye, p),
        a = dot(s, h) / det;
      if (a < 0 || a > 1) continue;
      const q = cross(s, u),
        b = dot(way, q) / det;
      if (b < 0 || a + b > 1) continue;
      const t = dot(v, q) / det;
      if (t > 0 && t < nearest) {
        nearest = t;
        behind = dot(n, way) > 0;
      }
    }
    if (behind) open++;
  }
  return open;
}

it("has a muzzle for every barrel the server names", () => {
  for (const id of all) {
    const component = prefabComponentDefinition(id)!;
    if (id.startsWith("mining")) continue; // a tool, not a weapon
    for (const mode of ["rotating", "salvo"])
      for (let next = 0; next < 3; next++) {
        const { barrelCount, barrelMask } = weaponCycle(component, mode, next);
        // Two barrels that fire together count as one for the server.
        if (barrelCount === 1)
          expect(gunMuzzles(id).length, id).toBeGreaterThanOrEqual(1);
        else expect(gunMuzzles(id), id).toHaveLength(barrelCount);
        if (barrelCount > 1) expect(barrelMask >> barrelCount, id).toBe(0);
      }
  }
  // A barrel without a muzzle still fires from the gun, never from nowhere.
  expect(firedMuzzles(["a", "b", "c"], 0b101)).toEqual(["a", "c"]);
  expect(firedMuzzles(["a"], 0b100)).toEqual(["a"]);
});

it("lights the lamps of each state from one table", () => {
  const materials = createGunMaterials(scene, "federation");
  expect(materials.of("idle")).toBe(materials.of("idle"));
  expect(materials.of("off")).not.toBe(materials.of("idle"));
  expect(materials.of("off").albedoTexture).toBe(
    materials.of("idle").albedoTexture,
  );
  materials.dispose();
});

it("shows plasma in the colour of its shots, whatever the faction", () => {
  const texel = (factionId: string, state: GunState) => {
    const materials = createGunMaterials(scene, factionId),
      table = (materials.of(state).emissiveTexture as RawTexture)._texture!
        ._bufferView as Uint8Array,
      at = STATION_SLOTS.indexOf("emit_c") * 4,
      out = [...table.slice(at, at + 3)];
    materials.dispose();
    return out;
  };
  const light = texel("federation", "tracking"),
    [r, g, b] = [1, 3, 5].map((at) =>
      parseInt(ENERGY_COLOR.plasma.slice(at, at + 2), 16),
    ) as [number, number, number];
  expect(light[1]! / light[0]!).toBeCloseTo(g / r, 1);
  expect(light[2]! / light[0]!).toBeCloseTo(b / r, 1);
  for (const faction of ["riftjack", "aurelian", "industrial"])
    expect(texel(faction, "tracking")).toEqual(light);
  // Brighter from state to state, and dark without power.
  const strength = GUN_STATES.map((state) => texel("federation", state)[0]!);
  expect(strength[0]).toBeLessThan(strength[1]!);
  expect(strength[1]).toBeLessThan(strength[2]!);
  expect(texel("federation", "off")).toEqual([0, 0, 0]);
});
