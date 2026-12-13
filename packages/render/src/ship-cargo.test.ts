import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { afterEach, expect, it, vi } from "vitest";
import { createShipCargo, type ShipCargoPlacement } from "./ship-cargo";
import { createConstructionLighting } from "./construction-instance";

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../assets/runtime/" + url.slice(8), import.meta.url),
    ),
  );
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const row: ShipCargoPlacement = {
  id: "alpha",
  deckId: "main",
  shipId: "wren",
  x: 1,
  y: 1,
  quarterTurns: 0,
  sizeClass: "cargo-crate-medium",
  revision: 1n,
};

function fixture(prefab = false) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const vessel = new TransformNode("vessel", scene),
    lighting = createConstructionLighting(scene, []);
  const doc = prefab
    ? PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!
    : undefined;
  const changed = vi.fn();
  const cargo = createShipCargo(
    scene,
    vessel,
    { shipId: "wren", deckId: "main", floor: prefab ? 0.1875 : 3.1875, doc },
    { loaded: lighting.addActor, changed },
  );
  const fetchFile = vi.fn(async (url: string) => new Response(bytes(url)));
  vi.stubGlobal("fetch", fetchFile);
  cleanup.push(() => {
    cargo.dispose();
    scene.dispose();
    engine.dispose();
  });
  const meshes = () =>
    vessel
      .getChildMeshes()
      .filter(
        (m): m is Mesh => m instanceof Mesh && m.metadata?.role === "cargo",
      );
  const bounds = (id: string) => {
    const min = new Vector3(Infinity, Infinity, Infinity),
      max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of meshes()) {
      if (!mesh.metadata.shipCargoIds.includes(id)) continue;
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      min.minimizeInPlace(box.minimumWorld);
      max.maximizeInPlace(box.maximumWorld);
    }
    return {
      min,
      max,
      center: min.add(max).scale(0.5),
      size: max.subtract(min),
    };
  };
  return {
    cargo,
    scene,
    lighting,
    vessel,
    doc,
    meshes,
    bounds,
    fetchFile,
    changed,
  };
}

it("loads one real Blender GLB per class, mounts all four shapes within their rotated footprints and preserves deck height", async () => {
  const { cargo, meshes, bounds, fetchFile, scene, lighting, vessel } =
    fixture();
  const rows = [
    row,
    { ...row, id: "small", x: 3, sizeClass: "cargo-crate-small" },
    { ...row, id: "large", x: 4, sizeClass: "cargo-crate-large" },
    { ...row, id: "locker", x: 7, sizeClass: "cargo-locker-wall" },
  ];
  cargo.update(rows, "main", true);
  await vi.waitFor(
    () =>
      expect(
        new Set(meshes().flatMap((m) => m.metadata.shipCargoIds)).size,
      ).toBe(4),
    { timeout: 5000 },
  );
  expect(fetchFile).toHaveBeenCalledTimes(4);
  for (const r of rows) expect(bounds(r.id).min.y).toBeCloseTo(3.1875);
  expect(bounds("alpha").size.x).toBeCloseTo(1.65);
  expect(bounds("small").size.x).toBeLessThan(1);
  expect(bounds("large").size.z).toBeGreaterThan(1);
  expect(bounds("locker").max.z).toBeCloseTo(-1.03);
  expect(bounds("locker").size.y).toBeCloseTo(1.72);
  const casters = lighting.primaryLight.getShadowGenerator()!.getShadowMap()!
    .renderList!;
  expect(casters.length).toBe(meshes().length);
  cargo.update(rows, "main", false);
  expect(meshes().every((m) => !m.isEnabled())).toBe(true);
  cargo.update(rows, "main", true);
  expect(meshes().every((m) => m.isEnabled())).toBe(true);
  vessel.setEnabled(false);
  expect(meshes().every((m) => !m.isEnabled())).toBe(true);
  cargo.update([], "main", true);
  expect(meshes()).toHaveLength(0);
  expect(scene.meshes).toHaveLength(0);
  expect(casters).toHaveLength(0);
});

it("updates thin-instance bounds in place, handles removals and stale revisions, and excludes other decks and ships", async () => {
  const { cargo, meshes, fetchFile, bounds, changed } = fixture();
  const excluded = [
    { ...row, shipId: "elsewhere" },
    { ...row, deckId: "upper" },
    { ...row, x: 15 },
    { ...row, x: NaN },
    { ...row, quarterTurns: 5 },
    { ...row, sizeClass: "bad" },
  ];
  cargo.update(excluded, "main", true);
  expect(fetchFile).not.toHaveBeenCalled();
  const other = { ...row, x: 4, id: "beta" };
  cargo.update([row, other], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const first = meshes()[0];
  expect(first.thinInstanceCount).toBe(2);
  expect(first.metadata.shipCargoIds).toEqual(["alpha", "beta"]);
  const moved = { ...row, x: 10, quarterTurns: 1, revision: 2n };
  cargo.update([moved], "main", true);
  expect(meshes()[0]).toBe(first);
  expect(first.thinInstanceCount).toBe(1);
  expect(bounds("alpha").center.x).toBeCloseTo(10.5);
  expect(bounds("alpha").center.z).toBeCloseTo(-2);
  expect(bounds("alpha").size.z).toBeCloseTo(1.65);
  changed.mockClear();
  cargo.update([row], "main", true);
  expect(changed).not.toHaveBeenCalled();
  expect(bounds("alpha").center.x).toBeCloseTo(10.5);
  expect(fetchFile).toHaveBeenCalledTimes(1);
  cargo.update([moved], "upper", true);
  expect(first.isDisposed()).toBe(true);
});

it("maps the lower-left prefab cell to ship-local X and -Z around the hull origin", async () => {
  const { cargo, doc, bounds, meshes } = fixture(true);
  const [ox, oy] = prefabOrigin(doc!);
  const [x, y] = doc!.rooms.find((r) => !r.deck)!.rect.map(Math.floor);
  cargo.update([{ ...row, x, y }], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const { center, min, size } = bounds(row.id);
  expect(center.x).toBeCloseTo(oy - y - 0.5);
  expect(center.z).toBeCloseTo(ox - x - 1);
  expect(min.y).toBeCloseTo(0.1875);
  expect(size.z).toBeCloseTo(1.65);
});

it("keeps the locker against the rotated edge and rejects an altered prop", async () => {
  const { cargo, meshes, bounds, fetchFile } = fixture();
  const locker = { ...row, sizeClass: "cargo-locker-wall" };
  cargo.update([locker], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  for (const quarterTurns of [1, 2, 3]) {
    cargo.update(
      [{ ...locker, quarterTurns, revision: BigInt(quarterTurns + 1) }],
      "main",
      true,
    );
    const { min, max } = bounds(row.id);
    if (quarterTurns === 1) expect(max.x).toBeCloseTo(1.97);
    if (quarterTurns === 2) expect(min.z).toBeCloseTo(-1.97);
    if (quarterTurns === 3) expect(min.x).toBeCloseTo(1.03);
  }
  expect(fetchFile).toHaveBeenCalledTimes(1);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  fetchFile.mockResolvedValueOnce(new Response("changed"));
  cargo.update([{ ...row, revision: 5n }], "main", true);
  await vi.waitFor(() =>
    expect(warn).toHaveBeenCalledWith(
      "Ship cargo visual unavailable",
      row.sizeClass,
      expect.objectContaining({
        message: expect.stringContaining("Changed cargo prop"),
      }),
    ),
  );
  expect(meshes()).toHaveLength(0);
});

it("aborts late placement loads on vessel teardown without leaving a mesh or root", async () => {
  const { cargo, scene } = fixture();
  let signal: AbortSignal | undefined, finish!: (r: Response) => void;
  vi.stubGlobal("fetch", (_url: string, options: RequestInit) => {
    signal = options.signal!;
    return new Promise<Response>((resolve) => {
      finish = resolve;
    });
  });
  cargo.update([row], "main", true);
  cargo.dispose();
  expect(signal?.aborted).toBe(true);
  finish(new Response(null, { status: 404 }));
  await new Promise((r) => setTimeout(r, 0));
  expect(scene.meshes).toHaveLength(0);
  expect(
    scene.transformNodes.some((n) => n.name.startsWith("ship-cargo:")),
  ).toBe(false);
});
